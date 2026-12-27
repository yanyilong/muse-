'use strict';
const { NAME } = require('./claim-notice');
const { createTeamGithub } = require('./team-github');
const { parseMessages } = require('./message-parser');

const SHA = /^[a-f0-9]{40}$/;
const MAX_BYTES = 512 * 1024;
const PRIVATE_NAME = /github_pat_|gh[pousr]_|sk-[a-z0-9_-]{16,}|[a-z0-9_-]{32,}/i;
const isMember = (name) => typeof name === 'string' && NAME.test(name) && name !== '_广播' && !PRIVATE_NAME.test(name);

// Retain parsed, redacted messages only for this app session. Never store
// private correspondence with the team's on-disk task summaries.
function createTeamMessages({ fetcher, env, now = Date.now }) {
  const { get, tree } = createTeamGithub({ fetcher, env, now });
  let snapshot = { ref: '', checkedAt: '', members: [], files: new Map(), skipped: 0 };
  let inFlight, nextCheck = 0, retryAt = 0, error = '';

  function result() {
    const { ref, checkedAt, members, files, skipped } = snapshot;
    return {
      ref, checkedAt, members,
      entries: Array.from(files.values()).flatMap(item => item.entries),
      stale: !!error || !ref || now() - Date.parse(checkedAt) > 120000,
      error: error || (skipped ? '部分留言文件过大或格式异常，已跳过 ' + skipped + ' 份。' : ''),
    };
  }

  async function readFile({ path, sha, size }) {
    const cached = snapshot.files.get(path);
    if (cached?.sha === sha) return cached;
    const blob = await get('/git/blobs/' + sha);
    if (blob?.sha !== sha || blob.encoding !== 'base64' ||
        typeof blob.content !== 'string' || blob.content.length > MAX_BYTES * 2)
      throw Error('留言文件与仓库快照不一致。');
    const bytes = Buffer.from(blob.content, 'base64');
    if (bytes.length !== size) throw Error('留言文件未完整下载。');
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { sha, entries: parseMessages(path, text) };
    } catch {
      // Decoder/parser errors may include snippets of the private message.
      return null;
    }
  }

  async function update() {
    const commits = await get('/commits?per_page=1');
    const ref = commits?.[0]?.sha;
    if (!SHA.test(ref)) throw Error('无法确认任务仓默认分支。');
    if (snapshot.ref === ref) return snapshot;
    const rootTree = await tree(commits[0].commit?.tree?.sha);
    const folder = rootTree.find(e => e.type === 'tree' && e.path === 'messages');
    if (!folder || !SHA.test(folder.sha)) throw Error('任务仓中未找到 messages 留言目录。');
    if (folder.sha === snapshot.folder) return { ...snapshot, ref };
    const directory = await tree(folder.sha, true);
    const members = new Set();
    const files = new Map();
    const pending = [];
    let skipped = 0, total = 0;
    for (const item of directory) {
      const { path, sha, type, mode, size } = item;
      if (type === 'tree' && isMember(path)) members.add(path);
      if (typeof path !== 'string') continue;
      const box = path.match(/^([^/]+)\/\d{4}-\d{2}-\d{2}\.md$/)?.[1];
      if (box) {
        if (box !== '_广播' && !isMember(box)) continue;
      } else if (path !== '_索引.md' && path !== '留言板.md') continue;
      if (type !== 'blob' || !['100644', '100755'].includes(mode) ||
          !SHA.test(sha) || !Number.isInteger(size) || size < 0 || size > MAX_BYTES) {
        skipped++;
        continue;
      }
      if (box && box !== '_广播') members.add(box);
      total += size;
      if (total > 16 * 1024 * 1024 || pending.length >= 3000)
        throw Error('留言目录过大，本次未同步。');
      pending.push(item);
    }

    // Stage the whole snapshot before replacing the previous one. A network
    // failure in any worker must not mix replies from two different commits.
    let i = 0, failure;
    const parsed = [];
    async function worker() {
      while (!failure && i < pending.length) {
        const n = i++;
        try {
          parsed[n] = await readFile(pending[n]);
        } catch (err) {
          if (!failure || err.delay > (failure.delay || 0)) failure = err;
        }
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    if (failure) throw failure;
    pending.forEach(({ path }, n) => {
      if (parsed[n]) files.set(path, parsed[n]);
      else skipped++;
    });
    return { ref, folder: folder.sha, members: [...members], files, skipped };
  }

  function read({ force = false, cachedOnly = false } = {}) {
    if (cachedOnly) return Promise.resolve(result());
    if (inFlight) return inFlight;
    if (now() < retryAt || (!force && now() < nextCheck)) return Promise.resolve(result());
    inFlight = update()
      .then(next => {
        snapshot = { ...next, checkedAt: new Date(now()).toISOString() };
        error = '';
      }, err => {
        error = err.message;
        if (err.delay) retryAt = now() + err.delay;
      })
      .then(() => {
        nextCheck = now() + 30000;
        return result();
      })
      .finally(() => { inFlight = null; });
    return inFlight;
  }
  return { read };
}
module.exports = { createTeamMessages };
