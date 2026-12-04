'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store, normalizeURL } = require('../src/store');
function fresh(t) { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-store-test-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return { root, store: new Store(root) }; }
test('账号标识固定，名称修改、重启和当前账号选择均不丢失', t => {
  const { root, store } = fresh(t); const a = store.add({ name: '主账号', note: '创作' }), b = store.add({ name: '第二个' });
  assert.notEqual(a.id, b.id); store.update(a.id, { name: '新名字', confirmed: true }); store.select(a.id);
  const reopened = new Store(root); assert.equal(reopened.account(a.id).name, '新名字'); assert.equal(reopened.get().activeId, a.id);
  assert.equal(reopened.account(a.id).confirmed, true); assert.ok(fs.existsSync(path.join(root, 'accounts.json.bak')));
  reopened.remove(a.id); assert.equal(reopened.get().activeId, b.id); assert.equal(reopened.get().accounts.length, 1);
});
test('拒绝危险网址与路径账号标识，原配置不会被覆盖', t => {
  const { root, store } = fresh(t); const a = store.add({ name: '真实账号' });
  for (const url of ['file:///C:/Windows', 'javascript:alert(1)', 'https://u:password@muse.ai', 'http://muse.ai/']) assert.throws(() => normalizeURL(url));
  assert.equal(normalizeURL('https://muse.ai/'), 'https://muse.ai/'); assert.ok(normalizeURL('http://127.0.0.1:8021'));
  const bad = store.get(); bad.accounts[0].id = '../other-profile'; const original = JSON.stringify(bad); fs.writeFileSync(store.file, original);
  assert.throws(() => new Store(root), /无法读取/); assert.equal(fs.readFileSync(store.file, 'utf8'), original);
  assert.throws(() => store.update(a.id, { name: '' }));
});
test('配置和常用指令持久化，读取结果无法修改内存状态', t => {
  const { root, store } = fresh(t); store.settings({ website: 'https://muse.ai/' }); store.savePrompt({ title: '创意', body: '请给出三个方案' });
  const copy = store.get(); copy.prompts[0].body = 'changed'; assert.equal(store.get().prompts[0].body, '请给出三个方案');
  const reopened = new Store(root); assert.equal(reopened.get().prompts.length, 1); reopened.deletePrompt(reopened.get().prompts[0].id);
  assert.equal(new Store(root).get().prompts.length, 0);
});
test('支持停止运行中/等待中任务、清理终态历史以及配置并发数与提示词模式', t => {
  const { root, store } = fresh(t);
  const a = store.add({ name: '执行账号' });
  store.update(a.id, { confirmed: true });
  const t1 = store.addTask({ accountId: a.id, prompt: '运行中任务', mode: 'execute' });
  store.updateTask(t1.id, { status: 'waiting_response' });
  const stopped = store.taskAction(t1.id, 'cancel');
  assert.equal(stopped.status, 'cancelled');
  assert.match(stopped.message, /已停止本地任务/);
  const t2 = store.addTask({ accountId: a.id, prompt: '失败任务', mode: 'execute' });
  store.updateTask(t2.id, { status: 'failed' });
  const t3 = store.addTask({ accountId: a.id, prompt: '排队任务', mode: 'execute' });
  const cleared = store.clearTasks({ statuses: ['cancelled', 'failed'] });
  assert.equal(cleared.removed, 2);
  assert.deepEqual(store.tasks().map(x => x.id), [t3.id]);
  store.settings({ automation: { enabled: true, port: 17462, allowSubmit: true, maxConcurrency: 8, promptMode: 'natural' } });
  const reopened = new Store(root);
  assert.equal(reopened.get().automation.maxConcurrency, 8);
  assert.equal(reopened.get().automation.promptMode, 'natural');
});
