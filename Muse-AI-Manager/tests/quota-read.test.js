'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readAccountQuota } = require('../src/quota-adapter');

// Simulate the browser's cold-start timeline without sleeping for each poll.
function fixture(t, dialog, { menu = false, frameMs = 0, loadMs = frameMs } = {}) {
  let now = 0;
  t.mock.method(Date, 'now', () => 1000 + now);
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => { now += delay; queueMicrotask(fn); });
  const clicks = [];
  const contents = {
    isDestroyed: () => false,
    isLoading: () => now < loadMs,
    isLoadingMainFrame: () => now < frameMs,
    sendInputEvent(e) { if (e.type === 'mouseUp') clicks.push(e.x); },
    async executeJavaScript(js) {
      assert.ok(now >= frameMs);
      if (js.includes('hatch-dock-more')) return { x: 10, y: 10 };
      if (js.includes('role=menuitem')) return menu && clicks.length ? { x: 25, y: 20 } : null;
      return dialog(now, clicks);
    },
  };
  return { contents, clicks };
}
const weekly = '用量\n已使用 65%';
const full = weekly + '\n额外的使用额度\n已使用 1%（剩余 19 亿个词元）';

test('a slow subframe does not block an interactive main frame, and a lost settings click is retried', async t => {
  const { contents, clicks } = fixture(t, (_, clicks) => clicks.length >= 3 ? full : null,
    { menu: true, frameMs: 16000, loadMs: 90000 });
  assert.equal((await readAccountQuota(contents)).extra_left, '剩余 19 亿个词元');
  assert.deepEqual(clicks, [10, 25, 25]);
});

test('a visible menu which ignores its first click is retried without toggling the dock', async t => {
  const { contents, clicks } = fixture(t, (_, clicks) => clicks.length >= 3 ? full : null, { menu: true });
  assert.equal((await readAccountQuota(contents)).weekly_used_pct, 65);
  assert.deepEqual(clicks, [10, 25, 25]);
});

test('a previous fixed balance warrants waiting for the amount even after both percentages render', async t => {
  const { contents } = fixture(t, now => now < 3400 ? weekly :
    now < 6500 ? weekly + '\n固定额度\n已使用 1%' : full);
  const q = await readAccountQuota(contents, { expectExtra: true });
  assert.equal(q.extra_left, '剩余 19 亿个词元');
});

test('a missing known fixed balance cannot replace a complete cache entry', async t => {
  const { contents } = fixture(t, () => weekly);
  await assert.rejects(readAccountQuota(contents, { expectExtra: true, timeoutMs: 5000 }), /固定额度/);
});

test('a weekly-only subscription remains readable and explicit expiration is conclusive', async t => {
  const { contents } = fixture(t, now => now < 6000 ? weekly : weekly + '\n固定额度\n已过期');
  assert.equal((await readAccountQuota(contents, { timeoutMs: 5000 })).weekly_used_pct, 65);
  assert.equal((await readAccountQuota(contents, { expectExtra: true })).extra_expires, 'expired');
});

test('unrelated dialogs are never clicked through and their percentages cannot become quota', async t => {
  const { contents, clicks } = fixture(t, () => '文件传输\n已使用 85%');
  await assert.rejects(readAccountQuota(contents, { timeoutMs: 5000 }), /弹窗|设置|额度/);
  assert.deepEqual(clicks, []);
});

for (const menu of [false, true]) {
  test('wait for delayed ' + (menu ? 'settings menu' : 'direct dialog') + ' and separately loaded extra balance', async () => {
    let clicks = 0, reads = 0;
    const point = { x: 40, y: 50 };
    const contents = {
      isDestroyed: () => false,
      isLoading: () => false,
      sendInputEvent(event) { if (event.type === 'mouseUp') clicks++; },
      async executeJavaScript(js) {
        if (js.includes('hatch-dock-more')) return point;
        if (js.includes('role=menuitem')) return menu && clicks === 1 ? point : null;
        if (clicks < (menu ? 2 : 1) || ++reads < 3) return null;
        return '用量\n已使用 100%' + (reads >= 5 ? '\n额外的使用额度\n从不过期\n已使用 1%（剩余 39 亿个词元）' : '');
      }
    };
    const q = await readAccountQuota(contents, { timeoutMs: 3000 });
    assert.equal(clicks, menu ? 2 : 1);
    assert.equal(q.weekly_used_pct, 100);
    assert.equal(q.extra_left, '剩余 39 亿个词元');
  });
}
