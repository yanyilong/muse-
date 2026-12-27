'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

const isChat = t => t.source === 'manager-chat';
const roundId = t => t.chatRoundId || t.id;
const digest = s => createHash('sha256').update(s).digest('hex');
const unavailable = '聊天归档无法读取或写入，原任务已保留。请检查可用空间，或从同一份升级备份恢复 chat-history.sqlite 和 accounts.json。';

// 2.2 saved the expected task IDs in a batch. Recover the original recipient
// list only from these jobs, never from today's (possibly edited) roster.
function recoverRecipients(tasks, batches) {
  const rounds = new Map();
  for (const task of tasks) if (isChat(task) && task.chatRoundId) {
    if (!rounds.has(task.chatRoundId)) rounds.set(task.chatRoundId, []);
    rounds.get(task.chatRoundId).push(task);
  }
  const receipts = new Map(batches.map(b => [b.id, b]));
  for (const members of rounds.values()) {
    if (members.every(t => t.chatRecipients?.length)) continue;
    const original = receipts.get(members[0].batchId)?.taskIds;
    const present = new Map(members.map(t => [t.id, t.accountId]));
    const recipients = original?.map(id => present.get(id)).filter(Boolean) || [...present.values()];
    for (const task of members) {
      task.chatRecipients = recipients;
      if (!original || recipients.length !== original.length) {
        task.chatIncomplete = true;
        task.chatRecipientCount = original?.length || null;
      }
    }
  }
}

// Keep live/failed rounds together in the scheduler. Bound the completed chat
// portion independently of non-chat jobs, which retain their old queue policy.
function compactChats(next) {
  if (next.tasks.length < 120) return;
  const chats = next.tasks.filter(isChat);
  if (chats.length < 120) return;
  const keep = new Set(chats.slice(-84).map(roundId));
  for (const task of chats) if (!['completed', 'cancelled'].includes(task.status)) keep.add(roundId(task));
  next.tasks = next.tasks.filter(t => !isChat(t) || keep.has(roundId(t)));
}

// This file is local to the same profile as accounts.json. A short-lived
// connection keeps upgrade copies self-contained (rollback journal, no WAL)
// and lets Windows close/remove disposable test profiles without open handles.
function access(root, marker, write, fn) {
  const file = path.join(root, 'chat-history.sqlite');
  let db, first;
  try {
    // Do not treat permission failures as evidence of an absent database.
    const exists = !!fs.statSync(file, { throwIfNoEntry:false });
    if (!exists && !marker && !write) return null;
    if (!exists && marker) throw Error('missing archive');
    const { DatabaseSync } = require('node:sqlite');
    // If the first transaction fails (disk full etc.), allow a clean retry.
    if (!exists) first = file + '.' + randomUUID() + '.tmp';
    db = new DatabaseSync(first || file, { readOnly: !write });
    if (write) {
      db.exec('PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
      if (!exists) {
        db.exec(`
          CREATE TABLE info (identity TEXT NOT NULL);
          CREATE TABLE turns (seq INTEGER PRIMARY KEY, turn TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, created TEXT NOT NULL);
          CREATE INDEX by_owner ON turns(owner, created DESC, seq DESC);
          CREATE INDEX by_time ON turns(created DESC, seq DESC);
          CREATE TABLE messages (id TEXT PRIMARY KEY, turn TEXT NOT NULL REFERENCES turns(turn),
            direct INTEGER NOT NULL, body TEXT NOT NULL, checksum TEXT NOT NULL);
          CREATE INDEX by_turn ON messages(turn);
          CREATE TABLE receipts (request TEXT PRIMARY KEY, body TEXT NOT NULL, checksum TEXT NOT NULL);
        `);
        db.prepare('INSERT INTO info VALUES (?)').run(randomUUID());
      }
    }
    const identity = db.prepare('SELECT identity FROM info').get()?.identity;
    if (!identity || (marker && (marker.identity !== identity ||
      db.prepare('SELECT count(*) AS n FROM messages').get().n < marker.count))) throw Error('incomplete archive');
    const result = fn(db, identity);
    if (write) {
      db.exec('COMMIT');
      if (first) {
        db.close();
        db = undefined;
        fs.renameSync(first, file);
        first = undefined;
      }
    }
    return result;
  } catch (cause) {
    throw new Error(unavailable, { cause });
  } finally {
    // Closing an uncommitted transaction rolls it back.
    db?.close();
    if (first) try { fs.unlinkSync(first); } catch {}
  }
}

function decode(row) {
  if (!row) return null;
  if (digest(row.body) !== row.checksum) throw Error('invalid archive record');
  return JSON.parse(row.body);
}

// Persist before removing from accounts.json. A crash between the two commits
// leaves duplicates only. Live queue records always win when reading them.
function archiveRemoved(root, previous, next) {
  if (!previous.tasks.length || previous.tasks === next.tasks) return;
  const live = new Set(next.tasks.map(t => t.id));
  const removed = previous.tasks.filter(t => isChat(t) && !live.has(t.id));
  if (!removed.length) return;
  const batches = new Set(removed.map(t => t.batchId).filter(Boolean));
  const receipts = previous.batches.filter(b => batches.has(b.id));
  next.chatArchive = access(root, previous.chatArchive, true, (db, identity) => {
    const turn = db.prepare('INSERT INTO turns (turn, owner, created) VALUES (?,?,?) ON CONFLICT(turn) DO NOTHING');
    const save = db.prepare(`INSERT INTO messages VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      direct=excluded.direct, body=excluded.body, checksum=excluded.checksum`);
    const read = db.prepare('SELECT body, checksum FROM messages WHERE id=?');
    for (const task of removed) {
      const key = roundId(task);
      turn.run(key, task.chatRoomId || task.accountId, task.createdAt);
      const direct = !task.chatRoomId && task.status === 'completed' && task.execution?.conversationURL ? 1 : 0;
      const body = JSON.stringify(task);
      save.run(task.id, key, direct, body, digest(body));
      const saved = read.get(task.id);
      if (saved?.body !== body || saved.checksum !== digest(body)) throw Error('archive verification failed');
    }
    const receipt = db.prepare('INSERT INTO receipts VALUES (?,?,?) ON CONFLICT(request) DO NOTHING');
    const savedReceipt = db.prepare('SELECT body, checksum FROM receipts WHERE request=?');
    for (const b of receipts) {
      const body = JSON.stringify(b);
      receipt.run(b.requestId, body, digest(body));
      const saved = decode(savedReceipt.get(b.requestId));
      if (saved?.id !== b.id || saved.fingerprint !== b.fingerprint) throw Error('archive receipt mismatch');
    }
    return { identity, count: db.prepare('SELECT count(*) AS n FROM messages').get().n };
  });
}

function chatHistory(root, state, { id, before, limit = 30 } = {}) {
  if ((id != null && (typeof id !== 'string' || !id || id.length > 80)) ||
      (before != null && !/^[1-9]\d{0,14}$/.test(String(before))) ||
      !Number.isInteger(limit) || limit < 1 || limit > 50) throw Error('聊天分页参数无效');
  return access(root, state.chatArchive, false, db => {
    const conditions = [], params = [];
    if (id) { conditions.push('owner=?'); params.push(id); }
    if (before) {
      const cursor = db.prepare('SELECT created, seq FROM turns WHERE seq=?').get(Number(before));
      if (!cursor) throw Error('invalid history cursor');
      conditions.push('(created,seq)<(?,?)');
      params.push(cursor.created, cursor.seq);
    }
    const rows = db.prepare('SELECT turn, seq FROM turns ' +
      (conditions.length ? 'WHERE ' + conditions.join(' AND ') : '') +
      ' ORDER BY created DESC, seq DESC LIMIT ?').all(...params, limit + 1);
    const nextBefore = rows.length > limit ? String(rows[limit - 1].seq) : null;
    const live = new Set(state.tasks.map(t => t.id));
    const query = db.prepare('SELECT id, body, checksum FROM messages WHERE turn=? ORDER BY rowid');
    const tasks = [];
    for (const row of rows.slice(0, limit).reverse()) {
      for (const entry of query.all(row.turn)) {
        if (!live.has(entry.id)) tasks.push({ ...decode(entry), archived: true });
      }
    }
    return { tasks, nextBefore };
  }) || { tasks: [], nextBefore: null };
}

function archivedTask(root, state, id) {
  return access(root, state.chatArchive, false, db => {
    const task = decode(db.prepare('SELECT body, checksum FROM messages WHERE id=?').get(id));
    return task ? { ...task, archived: true } : null;
  });
}
function archivedReceipt(root, state, request) {
  const original = access(root, state.chatArchive, false, db => {
    const receipt = decode(db.prepare('SELECT body, checksum FROM receipts WHERE request=?').get(request));
    if (receipt || !request.startsWith('chat-round-')) return receipt;
    // Older builds retained only 500 receipts, so a real surviving round
    // may already lack its fingerprint. Never infer permission to submit again.
    const turn = request.slice('chat-round-'.length);
    return db.prepare('SELECT 1 FROM turns WHERE turn=?').get(turn) ? { missingReceipt:true } : null;
  });
  if (original?.missingReceipt) throw Error('该轮已有聊天归档，但缺少旧版请求回执。请核对原消息，不会重发。');
  return original;
}
function lastChatWithURL(root, state, id) {
  const active = state.tasks.findLast(t => isChat(t) && !t.chatRoomId && t.accountId === id &&
    t.status === 'completed' && t.execution?.conversationURL);
  const old = access(root, state.chatArchive, false, db =>
    decode(db.prepare(`SELECT body, checksum FROM turns JOIN messages USING(turn)
      WHERE owner=? AND direct=1 ORDER BY created DESC, seq DESC LIMIT 1`).get(id)));
  return old && (!active || old.createdAt > active.createdAt) ? old : active || null;
}

module.exports = { isChat, recoverRecipients, compactChats, archiveRemoved, chatHistory, archivedTask, archivedReceipt, lastChatWithURL };
