'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/store');

test('sidebar order persists independently of roles, task assignments and routing tie-break', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-account-order-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const store = new Store(root);
  const a = store.add({ name:'诸葛', profile:{ role:'诸葛' } });
  const b = store.add({ name:'皮匠', profile:{ role:'皮匠' } });
  for (const { id } of [a,b]) store.update(id, { confirmed:true });
  store.select(a.id);
  const task = { prompt:'fixture' };
  const before = store.get();
  assert.equal(store.planTasks({ tasks:[task] }).assignments[0].accountId, a.id);
  store.reorderAccountDisplay([b.id, a.id]);
  const reopened = new Store(root);
  assert.deepEqual(reopened.get(), { ...before, accountDisplayOrder:[b.id, a.id] });
  assert.equal(reopened.planTasks({ tasks:[task] }).assignments[0].accountId, a.id);
  for (const invalid of [[b.id], [b.id,b.id], [b.id,'bogus'], {}]) {
    assert.throws(() => reopened.reorderAccountDisplay(invalid), /账号列表已更新/);
  }
  assert.deepEqual(new Store(root).get().accountDisplayOrder, [b.id, a.id]);
  const c = reopened.add({ name:'新增账号' });
  assert.deepEqual(reopened.get().accountDisplayOrder, [b.id, a.id]);
  assert.throws(() => reopened.reorderAccountDisplay([b.id,a.id]), /账号列表已更新/);
  reopened.reorderAccountDisplay([c.id,b.id,a.id]);
  reopened.remove(b.id);
  assert.deepEqual(new Store(root).get().accountDisplayOrder, [c.id,a.id]);
});
