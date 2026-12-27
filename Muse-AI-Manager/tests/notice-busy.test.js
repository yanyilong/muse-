'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { responseSnapshot } = require('../src/response-adapter');

// Minimal chat with an older reply, a subsequent user turn and a current reply.
function fixture({ marker, owner = 2, hidden = false, stop, scoped = false, custom, alert } = {}) {
  const element = (attrs = {}) => ({
    getAttribute: k => attrs[k] ?? null,
    getClientRects: () => [{}],
    querySelectorAll: () => [],
    querySelector: () => null,
    cloneNode: () => element(),
  });
  const rows = ['assistant', 'user', 'assistant'].map(role => element({ 'data-message-role': role }));
  const busy = marker && {
    ...element({ [marker]: 'true' }),
    getClientRects: () => hidden ? [] : [{}],
    closest: () => rows[owner] || null,
  };
  const log = {
    ...element(),
    querySelectorAll: s => s.includes('data-message-item') ? rows : busy ? [busy] : [],
    querySelector: () => busy,
    contains: () => false,
  };
  const button = stop && { ...element({ 'aria-label': stop }), closest: () => scoped ? element() : null };
  const document = {
    querySelector: s => s.startsWith('[role="log"]') ? log : s.includes('composer-root') ? element() : null,
    querySelectorAll(s) {
      if (s.includes('停止') && button) return [button];
      if (s === '.custom' && custom) return [element()];
      if (s === '[role="alert"]' && alert) return [{...element(), innerText: alert}];
      return [];
    },
  };
  return { executeJavaScript: source => vm.runInNewContext(source, {
    document, location: new URL('https://muse.ai/'), getComputedStyle: () => ({ visibility: 'visible' }),
  }) };
}
const check = opts => responseSnapshot(fixture(opts), { busySelector: '.custom' }, { notice: true });

test('历史轮次的通用加载提示、隐藏节点和其他工具的停止键不会阻断派单', async () => {
  for (const opts of [{ marker: 'aria-busy', owner: 0 }, { marker: 'aria-busy', hidden: true }, { stop: '停止' }]) {
    assert.equal((await responseSnapshot(fixture(opts))).busy, true, '普通任务仍按原规则检查');
    assert.equal((await check(opts)).busy, false);
  }
});
test('当前生成、停止生成按钮、编辑器停止按钮和自定义规则仍会阻断派单', async () => {
  for (const opts of [{ marker: 'aria-busy' }, { marker: 'data-streaming' }, { marker: 'data-streaming', owner: 0 },
    { stop: '停止生成' }, { stop: 'Stop', scoped: true }, { custom: true }]) {
    const snapshot = await check(opts);
    assert.equal(snapshot.busy, true);
    assert.ok(snapshot.busyReason);
  }
  assert.equal((await check({ marker: 'aria-busy', owner: 0, alert: '触发频率限制' })).blocker.code, 'RATE_LIMIT');
});
