'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readAccountQuota } = require('../src/quota-adapter');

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
