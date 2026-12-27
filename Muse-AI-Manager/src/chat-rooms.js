'use strict';

const { randomUUID } = require('node:crypto');
const { UUID } = require('../relay/claim-notice');
const { isAccountCoolingDown } = require('./dispatch');

function checkedIds(ids, min) {
  if (!Array.isArray(ids) || ids.length < min || ids.length > 12) {
    throw Error(min === 2 ? '每个群请选择 2 到 12 个 Muse 账号' : '请至少选择一位接收成员');
  }
  const unique = new Set();
  for (const id of ids) {
    if (typeof id !== 'string' || !UUID.test(id)) throw Error('成员账号格式无效');
    if (unique.has(id)) throw Error('同一账号不能重复选择');
    unique.add(id);
  }
  return [...unique];
}

function checkedName(name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 48 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw Error('请输入 1 到 48 个字的群名称');
  }
  return name.trim();
}

// Deleted members stay in the saved roster until the user edits it. Never
// substitute a newly added account just because its display name matches.
function readChatRooms(rooms = []) {
  if (!Array.isArray(rooms)) throw Error('群聊资料格式无效');
  const seen = new Set();
  for (const room of rooms) {
    if (typeof room?.id !== 'string' || !UUID.test(room.id) || seen.has(room.id)) throw Error('群聊编号无效');
    checkedName(room.name);
    checkedIds(room.memberIds, 2);
    seen.add(room.id);
  }
  return rooms;
}

function findRoom(state, id) {
  const room = state.chatRooms.find(r => r.id === id);
  if (!room) throw Error('群聊不存在或已移除，请刷新');
  return room;
}

function museAccounts(state, ids) {
  const byId = new Map(state.accounts.map(a => [a.id, a]));
  return ids.map(id => {
    const account = byId.get(id);
    if (account?.platformId !== 'muse') throw Error('群内有账号已移除或不属于 Muse，请先编辑成员');
    return account;
  });
}

function saveRoom(state, input) {
  const name = checkedName(input?.name);
  const memberIds = checkedIds(input.memberIds, 2);
  museAccounts(state, memberIds);
  const { id } = input;
  const current = id == null || id === '' ? null : findRoom(state, id);
  if (state.chatRooms.some(r => r !== current && r.name === name)) throw Error('同名群聊已存在');
  const now = new Date().toISOString();
  const room = current || { id: randomUUID(), createdAt: now };
  Object.assign(room, { name, memberIds, updatedAt: now });
  if (!current) state.chatRooms.push(room);
  return room;
}

function prepareRound(state, input) {
  const room = findRoom(state, input?.roomId);
  const { requestId, prompt } = input;
  if (typeof requestId !== 'string' || !UUID.test(requestId)) throw Error('群聊轮次编号无效');
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 10000) throw Error('请输入 1 到 10000 个字的消息');
  const memberIds = checkedIds(input.memberIds, 2);
  if (memberIds.length !== room.memberIds.length || memberIds.some((id, i) => id !== room.memberIds[i])) {
    throw Error('群成员已变化，请重新核对接收人');
  }
  const selected = input.recipients === undefined ? memberIds : checkedIds(input.recipients, 1);
  if (selected.some(id => !memberIds.includes(id))) throw Error('接收人必须是当前群成员');
  const chatRoundId = requestId.toLowerCase();
  const recipients = memberIds.filter(id => selected.includes(id));
  const tasks = recipients.map(accountId => ({
    accountId, platformId: 'muse', title: '群聊 · ' + room.name, prompt: prompt.trim(),
    mode: 'execute', source: 'manager-chat', promptMode: 'natural', conversationMode: 'new'
  }));
  return {
    batch: { requestId: 'chat-round-' + chatRoundId, tasks },
    metadata: { chatRoomId: room.id, chatRoomName: room.name, chatRoundId }
  };
}

// Run only for new rounds, after checking the persisted idempotency receipt.
function checkDelivery(state, metadata, jobs) {
  if (state.tasks.some(t => t.chatRoundId === metadata.chatRoundId)) throw Error('该轮已有执行记录，请核对原消息');
  if (!state.automation.allowSubmit) throw Error('请先在设置中开启网页发送');
  const room = findRoom(state, metadata.chatRoomId);
  const members = museAccounts(state, room.memberIds);
  for (const account of members) {
    if (!jobs.some(j => j.accountId === account.id)) continue;
    if (!account.confirmed || account.healthStatus === 'auth_expired' || Date.parse(account.sessionExpiresAt) <= Date.now()) {
      throw Error(account.name + ' 需要先核对登录状态，本轮未发送');
    }
    if (!account.profile.enabled) throw Error(account.name + ' 已暂停接收任务，本轮未发送');
    if (account.healthStatus === 'restricted' || isAccountCoolingDown(account).cooling) {
      throw Error(account.name + ' 已受限或正在冷却，本轮未发送');
    }
  }
}

module.exports = { readChatRooms, findRoom, saveRoom, prepareRound, checkDelivery };
