'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Store } = require('../src/store');
const { protectUpgrade } = require('../src/data-backup');

function fixture(t, n = 3) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-history-'));
  t.after(() => fs.rmSync(temp, { recursive:true, force:true, maxRetries:5 }));
  const root = path.join(temp, 'manager');
  const store = new Store(root);
  store.settings({automation:{allowSubmit:true, port:17462}});
  const memberIds = Array.from({length:n}, (_, i) => {
    const a = store.add({name:'成员' + i});
    store.update(a.id, {confirmed:true});
    return a.id;
  });
  const roomId = store.saveChatRoom({name:'历史测试', memberIds}).id;
  const round = {roomId, memberIds, requestId:randomUUID(), prompt:'测试消息'};
  return { root, file:path.join(root, 'chat-history.sqlite'), store, round, memberIds, roomId };
}

function finishRound(store, round) {
  const { taskIds } = store.sendChatRound(round);
  const next = store.get();
  for (const task of next.tasks) if (taskIds.includes(task.id)) {
    task.status = 'completed';
    task.result = '回答 ' + task.accountId + '答'.repeat(1200);
    task.completionEvidence = {kind:'task_bound_reply', messageIds:[task.id]};
  }
  store.commit(next);
  return taskIds;
}

test('12 人 × 100 轮，清队列、重启和升级备份后仍按整轮分页且保留收件证据', t => {
  const { root, store, memberIds, roomId, round } = fixture(t, 12);
  const ids = [];
  for (let i=0; i<100; i++) {
    const input = {...round, requestId:randomUUID(), prompt:'第' + i + '轮'};
    ids.push(...finishRound(store, input));
    assert.ok(store.tasks().length <= 120);
    assert.equal(store.tasks().length % 12, 0);
  }
  assert.ok(store.tasks().length > 0);
  const read = s => {
    let all = [], before;
    do {
      const page = s.chatHistory({id:roomId, before, limit:7});
      assert.equal(page.tasks.length % 12, 0);
      assert.ok(page.tasks.length <= 84);
      assert.ok(page.tasks.every(x => x.archived && x.completionEvidence.messageIds[0] === x.id));
      all = page.tasks.concat(all);
      before = page.nextBefore;
    } while (before);
    assert.deepEqual(all.concat(s.tasks()).map(x => x.id), ids);
    assert.deepEqual(all[0].chatRecipients, memberIds);
    assert.equal(all[0].result.length, 1239);
  };
  read(new Store(root));
  store.clearTasks();
  assert.equal(store.tasks().length, 0);
  read(new Store(root));
  read(new Store(protectUpgrade(root, '2.3.1-test')));
  assert.equal(store.chatHistory({id:memberIds[0]}).tasks.length, 0);
  assert.throws(() => store.chatHistory({id:roomId, limit:5000}));
});

test('局部清理不扩大收件人，单聊记录可找回，旧请求超出 500 个批次后仍不重发', t => {
  const { root, store, memberIds, roomId, round } = fixture(t);
  const input = {...round, recipients:memberIds.slice(0, 2)};
  const ids = finishRound(store, input);
  store.clearTasks({accountId:memberIds[0]});
  assert.deepEqual(store.archivedTask(ids[0]).chatRecipients, input.recipients);
  assert.deepEqual(store.chatHistory({id:roomId}).tasks.map(t => t.id), ids.slice(0,1));
  assert.deepEqual(store.tasks().map(t => t.id), ids.slice(1));
  const accountId = memberIds[0];
  const request = {requestId:'chat-' + randomUUID(), tasks:[{accountId, prompt:'私聊', source:'manager-chat'}]};
  const dm = store.addTaskBatch(request).tasks[0];
  store.updateTask(dm.id,{status:'completed',execution:{conversationURL:'https://muse.ai/test'}});
  store.clearTasks();
  const next = store.get();
  next.batches = Array.from({length:500}, () => ({id:randomUUID(), requestId:randomUUID(), taskIds:[]}));
  store.commit(next);
  const reopened = new Store(root);
  assert.equal(reopened.lastChatWithURL(accountId).id, dm.id);
  assert.deepEqual(reopened.chatHistory({id:accountId}).tasks.map(t => t.id), [dm.id]);
  assert.equal(reopened.addTaskBatch(request).alreadyCreated, true);
  assert.equal(reopened.sendChatRound(input).alreadyCreated, true);
  assert.throws(() => reopened.sendChatRound({...input, prompt:'新内容'}), /其他内容/);
  assert.equal(reopened.tasks().length, 0);
  assert.deepEqual(reopened.chatHistory({id:roomId}).tasks.map(t => t.id), ids);
});

test('归档丢失或损坏时拒绝清队列，账号仍可使用，恢复原库后可继续', t => {
  const { root, file, store, memberIds, roomId, round } = fixture(t);
  finishRound(store, round);
  store.clearTasks();
  finishRound(store,{...round, requestId:randomUUID()});
  const data = fs.readFileSync(file);
  fs.unlinkSync(file);
  const reopened = new Store(root);
  assert.throws(() => reopened.chatHistory({id:roomId}), /聊天归档/);
  assert.throws(() => reopened.clearTasks(), /聊天归档/);
  assert.equal(fs.existsSync(file), false);
  fs.writeFileSync(file,'not a database');
  assert.throws(() => reopened.clearTasks(), /聊天归档/);
  assert.equal(fs.readFileSync(file,'utf8'),'not a database');
  reopened.update(memberIds[0], {name:'仍然可用'});
  assert.equal(new Store(root).tasks().length, 3);
  fs.writeFileSync(file, data);
  reopened.clearTasks();
  assert.equal(reopened.chatHistory({id:roomId}).tasks.length, 6);
});

test('模拟归档成功但写账号文件失败，重启按任务 ID 去重后可再次归档', t => {
  const { root, store, roomId, round } = fixture(t);
  const ids = finishRound(store, round);
  const block = store.file + '.tmp';
  fs.mkdirSync(block);
  assert.throws(() => store.clearTasks());
  fs.rmdirSync(block);
  const reopened = new Store(root);
  assert.deepEqual(reopened.tasks().map(t => t.id), ids);
  assert.equal(reopened.chatHistory({id:roomId}).tasks.length, 0);
  reopened.clearTasks();
  assert.deepEqual(reopened.chatHistory({id:roomId}).tasks.map(t => t.id), ids);
});

test('首次写入归档失败不留空库，原队列和重复请求记录仍能安全使用', t => {
  const { root, store, file, roomId, round } = fixture(t);
  const ids = finishRound(store, round);
  const move = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (source, dest) => {
    if (dest === file) throw Error('disk full');
    return move(source, dest);
  });
  assert.throws(() => store.clearTasks(), /聊天归档/);
  fail.mock.restore();
  assert.equal(fs.existsSync(file), false);
  assert.ok(!fs.readdirSync(root).some(name => name.endsWith('.tmp')));
  const reopened = new Store(root);
  assert.deepEqual(reopened.tasks().map(t => t.id), ids);
  assert.equal(reopened.sendChatRound(round).alreadyCreated, true);
  reopened.clearTasks();
  assert.deepEqual(reopened.chatHistory({id:roomId}).tasks.map(t => t.id), ids);
});

test('旧版不完整轮次按原批次标示缺口，不用新版群成员代填', t => {
  const {root, store, roomId, round} = fixture(t);
  finishRound(store, round);
  const old = store.get();
  old.tasks.pop();
  for (const job of old.tasks) delete job.chatRecipients;
  fs.writeFileSync(store.file, JSON.stringify(old));
  const reopened = new Store(root);
  reopened.clearTasks();
  const tasks = reopened.chatHistory({id:roomId}).tasks;
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].chatIncomplete, true);
  assert.equal(tasks[0].chatRecipientCount, 3);
  assert.deepEqual(tasks[0].chatRecipients, round.memberIds.slice(0,2));
});

test('升级前已无回执的群聊，归档后不能凭同一个请求再发一次', t => {
  const { root, store, round } = fixture(t);
  finishRound(store, round);
  const old = store.get();
  old.batches = [];
  for (const job of old.tasks) delete job.chatRecipients;
  fs.writeFileSync(store.file, JSON.stringify(old));
  const reopened = new Store(root);
  reopened.clearTasks();
  assert.throws(() => reopened.sendChatRound(round), /不会重发/);
  assert.equal(reopened.tasks().length, 0);
});
