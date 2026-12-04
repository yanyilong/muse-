'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Store } = require('../src/store');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-dispatch-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new Store(root);
  const research = store.add({ name: '研究账号', profile: { role: '资料调研', skills: ['调研', 'research'], instructions: '给出来源', maxOpenTasks: 2 } });
  const writing = store.add({ name: '写作账号', profile: { role: '文案写作', skills: ['写作', 'writing'], instructions: '用简洁中文' } });
  for (const a of [research, writing]) store.update(a.id, { confirmed: true });
  return { root, store, research, writing };
}
test('不同任务匹配不同职责，预览不创建任务，账号 ID 不变', t => {
  const { store, research, writing } = fixture(t); const ids = store.get().accounts.map(a => a.id);
  const data = { tasks: [{ prompt: '检索资料', taskType: '调研' }, { prompt: '写一篇文章', taskType: '写作' }] };
  const plan = store.planTasks(data); assert.equal(plan.canDispatch, true); assert.deepEqual(plan.assignments.map(a=>a.accountId), [research.id, writing.id]); assert.equal(store.get().tasks.length, 0);
  const result = store.addTaskBatch({ ...data, requestId: 'different-work-1' }); assert.equal(result.tasks.length, 2); assert.deepEqual(store.get().accounts.map(a=>a.id), ids); assert.match(result.tasks[0].assignmentReason, /调研/);
});
test('批次内计入即将分配的负载，不超过能力、暂停与待办约束', t => {
  const { store, research, writing } = fixture(t);
  const plan = store.planTasks({ tasks: Array.from({length:3}, (_,i)=>({prompt:'资料 '+i,requiredSkills:['research']})) }); assert.equal(plan.canDispatch, false); assert.equal(plan.unassignedCount, 1);
  store.update(research.id, { profile: { enabled: false } }); assert.equal(store.planTasks({ tasks: [{prompt:'研究',taskType:'research'}] }).canDispatch, false);
  store.update(writing.id, { confirmed: false }); assert.equal(store.planTasks({ tasks: [{prompt:'写作',taskType:'写作'}] }).canDispatch, false);
});
test('批量校验失败不部分创建，也不覆盖现有配置', t => {
  const { store } = fixture(t); const before = fs.readFileSync(store.file,'utf8');
  assert.throws(()=>store.addTaskBatch({requestId:'atomic-1',tasks:[{prompt:'调研',taskType:'调研'},{prompt:'其他',requiredSkills:['不存在的标签']}]}), /未创建任何任务/);
  assert.equal(store.get().tasks.length,0); assert.equal(fs.readFileSync(store.file,'utf8'),before);
  assert.throws(()=>store.addTaskBatch({requestId:'atomic-2',tasks:[{prompt:'正常'},{prompt:''}]}),/请输入任务内容/); assert.equal(store.get().tasks.length,0);
});
test('重启和重试复用批次，拒绝相同请求 ID 的不同任务', t => {
  const { root, store, research } = fixture(t); const data={requestId:'retry-1',tasks:[{prompt:'查找资料',taskType:'调研'}]};
  const first=store.addTaskBatch(data);store.update(research.id,{profile:{enabled:false,instructions:'新要求'}});
  const reopened=new Store(root), retry=reopened.addTaskBatch(data); assert.equal(retry.alreadyCreated,true);assert.deepEqual(retry.taskIds,first.taskIds);assert.equal(reopened.get().tasks.length,1);assert.equal(retry.tasks[0].instructions,'给出来源');
  assert.throws(()=>reopened.addTaskBatch({...data,tasks:[{prompt:'不同内容'}]}),/已用于其他内容/);
});
test('职责局部修改保留能力和 UUID，推荐分工不覆盖自定义职责', t => {
  const { root, store, research } = fixture(t); store.update(research.id,{profile:{maxOpenTasks:4}}); const custom=store.account(research.id).profile;
  const extra=store.add({name:'未分工'});const presets=store.assignRoles();assert.equal(presets.assigned,1);assert.deepEqual(store.account(research.id).profile,custom);
  const reopened=new Store(root);assert.equal(reopened.account(research.id).id,research.id);assert.deepEqual(reopened.account(research.id).profile,custom);assert.ok(reopened.account(extra.id).profile.role);
});
test('兼容旧版空职责与空 Muse 规则，一次迁移后尊重用户清空规则', t => {
  const { root, store, research } = fixture(t); const old=store.get();delete old.aiSchemaVersion;delete old.batches;delete old.accounts[0].profile;old.platforms[0].adapter={composerSelector:'',submitSelector:''};fs.writeFileSync(store.file,JSON.stringify(old));
  const upgraded=new Store(root);assert.equal(upgraded.account(research.id).id,research.id);assert.equal(upgraded.account(research.id).profile.enabled,true);assert.match(upgraded.platform('muse').adapter.composerSelector,/textarea/);
  upgraded.settings({adapter:{composerSelector:'',submitSelector:''}});assert.equal(new Store(root).platform('muse').adapter.composerSelector,'');
  assert.throws(()=>upgraded.update(research.id,{profile:{maxOpenTasks:0}}),/1 到 50/);assert.throws(()=>upgraded.update(research.id,{profile:{enabled:'true'}}),/布尔值/);
});
test('allowFallback 允许专职账号不匹配时按负载兜底，默认保持严格匹配', t => {
  const { store, writing } = fixture(t);
  store.update(writing.id, { profile: { enabled: false } });
  assert.equal(store.planTasks({ tasks: [{ prompt: '写一段介绍', taskType: '写作' }] }).canDispatch, false);
  const fallback = store.planTasks({ tasks: [{ prompt: '写一段介绍', taskType: '写作', allowFallback: true }] });
  assert.equal(fallback.canDispatch, true);
  assert.match(fallback.assignments[0].reason, /兜底/);
});
