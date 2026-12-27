'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateAccountQuota, planTasks, normalizeJob } = require('../src/dispatch');

const nowMs = Date.parse('2026-12-27T03:00:00Z');
function account(id, used, age) {
  return { id, confirmed: true, quota: {
    found: true, weekly_used_pct: used, checked_at: new Date(nowMs - age).toISOString()
  } };
}
function pick(accounts, accountId) {
  return planTasks({ accounts, tasks: [] }, [normalizeJob({ prompt: '分配测试', accountId })], { nowMs }).assignments[0];
}

test('a yesterday balance cannot outscore a fresh reading, manual selection remains explicit', () => {
  const accounts = [account('old', 4, 86_400_000), account('fresh', 10, 100)];
  assert.equal(pick(accounts).accountId, 'fresh');
  const manual = pick(accounts, 'old');
  assert.equal(manual.accountId, 'old');
  assert.match(manual.reason, /额度待刷新/);
  assert.doesNotMatch(manual.reason, /96%/);
});

test('depletion is not permanent after the ten-minute display window', () => {
  const acc = account('reset', 100, 599999);
  assert.equal(pick([acc]).accountId, null);
  const later = evaluateAccountQuota(acc, nowMs + 1);
  assert.equal(later.stale, true);
  assert.equal(later.depleted, false);
  assert.equal(later.leftPct, null);
  assert.equal(later.scoreBonus, 0);
  assert.equal(pick([account('reset', 100, 600000)]).accountId, 'reset');
  assert.equal(pick([{ ...account('restricted', 0, 600000), healthStatus: 'restricted' }]).accountId, null);
});

test('invalid timestamps are untrusted, untimed legacy readings retain their original ordering', () => {
  const a = account('a', 10, 0), b = account('b', 25, 0);
  for (const checked_at of [null, '', 'bad', new Date(nowMs + 60000).toISOString()]) {
    a.quota.checked_at = checked_at;
    assert.equal(pick([a, b]).accountId, 'b');
  }
  delete a.quota.checked_at;
  assert.equal(pick([a, b]).accountId, 'b');
  delete b.quota.checked_at;
  assert.equal(pick([b, a]).accountId, 'a');
});
