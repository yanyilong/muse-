'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Store } = require('../src/store');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-room-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new Store(root);
  store.settings({ automation: { port: 17462, allowSubmit: true } });
  const ids = ['诸葛', '皮匠1', '皮匠2'].map(name => {
    const account = store.add({ name, profile: { instructions: name + ' 的工作要求' } });
    store.update(account.id, { confirmed: true });
    return account.id;
  });
  const room = store.saveChatRoom({ name: '剧本评审', memberIds: ids });
  const round = { roomId: room.id, memberIds: ids, requestId: randomUUID(), prompt: '点评剧本\n再建议一个标题' };
  return { root, store, ids, room, round };
}

test('旧版资料可读，建群和改名不改账号，群资料损坏保留原文件', t => {
  const { store, root, ids } = fixture(t);
  const legacy = store.get();
  delete legacy.chatRooms;
  store.commit(legacy);
  const migrated = new Store(root);
  assert.deepEqual(migrated.get().chatRooms, []);
  const group = migrated.saveChatRoom({ name: '  工作群 ', memberIds: ids });
  group.memberIds.pop();
  assert.deepEqual(migrated.get().chatRooms[0].memberIds, ids);
  const edited = migrated.saveChatRoom({ ...group, name: '工作室' });
  assert.equal(edited.id, group.id);
  assert.equal(edited.createdAt, group.createdAt);
  const restored = new Store(root).get();
  assert.deepEqual(restored.chatRooms, [edited]);
  assert.deepEqual(restored.accounts, legacy.accounts);
  assert.equal(restored.activeId, legacy.activeId);
  const invalid = JSON.stringify({ ...restored, chatRooms: [edited, edited] });
  fs.writeFileSync(store.file, invalid);
  assert.throws(() => new Store(root), /原文件已保留/);
  assert.equal(fs.readFileSync(store.file, 'utf8'), invalid);
});

test('群聊仅允许 2–12 个不同的本机 Muse 账号，不能用同名账号替代已删除成员', t => {
  const { store, room, round, ids } = fixture(t);
  const other = store.addPlatform({ name: '其他站点', url: 'https://other.example/' });
  const foreign = store.add({ name: '外部', platformId: other.id });
  for (const memberIds of [[], [ids[0]], [ids[1], ids[1]], [ids[1], foreign.id],
    [ids[0], randomUUID()], Array.from({ length: 13 }, () => randomUUID())]) {
    assert.throws(() => store.saveChatRoom({ ...room, memberIds }));
  }
  assert.throws(() => store.saveChatRoom({ name: '  ', memberIds: ids }));
  assert.throws(() => store.saveChatRoom({ name: room.name, memberIds: ids }), /同名/);
  assert.throws(() => store.saveChatRoom({ ...room, id: randomUUID() }), /不存在/);
  store.remove(ids[2]);
  store.add({ name: '皮匠2' });
  assert.throws(() => store.sendChatRound(round), /已移除/);
  assert.deepEqual(store.get().chatRooms, [room]);
  const fixed = store.saveChatRoom({ ...room, memberIds: ids.slice(0, 2) });
  assert.throws(() => store.sendChatRound(round), /已变化/);
  assert.equal(store.sendChatRound({ ...round, memberIds: fixed.memberIds }).tasks.length, 2);
});

test('整轮原子入队并独立执行，保留工作要求和发言人，删群不删回执', t => {
  const { store, root, ids, room, round } = fixture(t);
  const batch = store.sendChatRound({ ...round, source: 'other', title: '不可信', conversationMode: 'continue' });
  assert.equal(batch.alreadyCreated, false);
  assert.deepEqual(batch.tasks.map(task => task.accountId), ids);
  for (const task of batch.tasks) {
    assert.equal(task.chatRoomId, room.id);
    assert.equal(task.chatRoomName, room.name);
    assert.equal(task.chatRoundId, round.requestId);
    assert.equal(task.chatMemberName, store.account(task.accountId).name);
    assert.equal(task.source, 'manager-chat');
    assert.equal(task.mode, 'execute');
    assert.equal(task.promptMode, 'natural');
    assert.equal(task.conversationMode, 'new');
    assert.equal(task.autoRouted, undefined);
    assert.equal(task.prompt, round.prompt);
    assert.equal(task.instructions, task.chatMemberName + ' 的工作要求');
    assert.equal(task.status, 'pending');
  }
  store.updateTask(batch.taskIds[0], { status: 'completed', result: '保留这份回答' });
  store.updateTask(batch.taskIds[1], { status: 'running', execution: { baselineIds: [] } });
  store.update(ids[0], { name: '新名字', profile: { instructions: '新要求' } });
  const restored = new Store(root);
  assert.equal(restored.task(batch.taskIds[1]).status, 'waiting_response');
  assert.deepEqual(restored.deleteChatRoom(room.id), room);
  assert.throws(() => restored.sendChatRound(round), /不存在/);
  assert.equal(restored.task(batch.taskIds[0]).result, '保留这份回答');
  assert.equal(restored.task(batch.taskIds[0]).chatMemberName, '诸葛');
  assert.equal(restored.task(batch.taskIds[0]).instructions, '诸葛 的工作要求');
  assert.equal(restored.get().tasks.length, ids.length);
});

test('成员快照、点名名单、消息、轮次或授权错误都不写入半个批次', t => {
  const { store, ids, round } = fixture(t);
  const before = fs.readFileSync(store.file, 'utf8');
  for (const patch of [
    { memberIds: undefined }, { memberIds: [...ids].reverse() }, { memberIds: ids.slice(1) },
    { recipients: [] }, { recipients: null }, { recipients: [ids[0], ids[0]] }, { recipients: [randomUUID()] },
    { prompt: ' ' }, { prompt: 'x'.repeat(10001) }, { requestId: 'abc' }, { roomId: randomUUID() }
  ]) assert.throws(() => store.sendChatRound({ ...round, ...patch }));
  assert.equal(fs.readFileSync(store.file, 'utf8'), before);
  store.settings({ automation: { port: 17462, allowSubmit: false } });
  assert.throws(() => store.sendChatRound(round), /网页发送/);
  assert.equal(store.get().tasks.length, 0);
});

test('未登录、过期、停用、受限和冷却均阻止本轮，点名其他成员可正常使用', t => {
  const { store, ids, round } = fixture(t);
  const original = store.get();
  for (const patch of [
    { confirmed: false }, { healthStatus: 'auth_expired' }, { healthStatus: 'restricted' },
    { sessionExpiresAt: new Date(0).toISOString() }, { profile: { enabled: false } },
    { cooldownUntil: new Date(Date.now() + 60000).toISOString() }
  ]) {
    store.commit(original);
    store.update(ids[2], patch);
    assert.throws(() => store.sendChatRound(round), /皮匠2/);
    assert.deepEqual(store.get().tasks, []);
    assert.deepEqual(store.get().batches, []);
  }
  const pointed = store.sendChatRound({ ...round, recipients: [ids[0]] });
  assert.deepEqual(pointed.tasks.map(task => task.accountId), [ids[0]]);
});

test('重复请求跨重启和清理复用回执，不能改内容、群或收件人，外部批次不能冒充群聊', t => {
  const { store, root, ids, round, room } = fixture(t);
  const request = { ...round, recipients: [ids[2], ids[0]] };
  const first = store.sendChatRound(request);
  assert.deepEqual(first.tasks.map(task => task.accountId), [ids[0], ids[2]]);
  const other = store.saveChatRoom({ name: '另一个群', memberIds: ids });
  store.saveChatRoom({ ...room, name: '已改名' });
  assert.throws(() => store.sendChatRound({ ...request, roomId: other.id }), /其他内容/);
  assert.throws(() => store.sendChatRound({ ...request, prompt: '换了问题' }), /其他内容/);
  assert.throws(() => store.sendChatRound({ ...request, recipients: [ids[1]] }), /其他内容/);
  for (const task of first.tasks) store.updateTask(task.id, { status: 'completed' });
  store.clearTasks();
  store.update(ids[2], { confirmed: false });
  const reopened = new Store(root);
  const retry = reopened.sendChatRound({ ...request, recipients: [ids[0], ids[2]] });
  assert.equal(retry.alreadyCreated, true);
  assert.deepEqual(retry.taskIds, first.taskIds);
  assert.deepEqual(reopened.get().tasks, []);
  const forged = { accountId: ids[0], prompt: '普通任务', chatRoomId: room.id, chatRoundId: round.requestId };
  assert.equal(reopened.addTask(forged).chatRoomId, undefined);
  assert.equal(reopened.addTaskBatch({ tasks: [forged] }).tasks[0].chatRoundId, undefined);
});
