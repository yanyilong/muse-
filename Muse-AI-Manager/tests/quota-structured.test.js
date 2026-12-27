'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { parseQuotaText, readAccountQuota } = require('../src/quota-adapter');
const { subscriptionQuota, readSubscription } = require('../src/quota-structured');
const parse = body => readSubscription(body, sub => subscriptionQuota(sub, parseQuotaText));
const weekly = { usage: { percentUsed: 23.5 } };
const fixed = { ...weekly, topupBalance: 300, topupTotal: 400, topupRowValueLabel: '已使用 25%（剩余 3 亿个词元）' };

test('JSON and flight meters distinguish used and remaining, snake_case, and true zero', () => {
  const q = parse('0:{"other":2}\na:' + JSON.stringify({ subscription: fixed }));
  assert.deepEqual(q, { weekly_used_pct: 23.5, extra_left: '剩余 3 亿个词元', extra_used_pct: 25 });
  const flat = { subscription_type:'PAID', usage:{percent_remaining:0, resets_at:1799000000}, topup_balance:0, topup_total:10 };
  const zero = parse(JSON.stringify({ data: flat }));
  assert.equal(zero.weekly_used_pct, 100);
  assert.equal(zero.extra_used_pct, 100);
  assert.equal(zero.extra_left, '剩余 0');
  assert.ok(zero.weekly_reset);
  assert.equal(subscriptionQuota({ usage: { quotaStatus:'DEPLETED' } }, parseQuotaText).weekly_used_pct, 100);
  assert.equal(subscriptionQuota({ usage: { percentUsed:0 } }, parseQuotaText).weekly_used_pct, 0);
});

test('no estimated usage for missing meters, malformed data, invalid ranges, messages or unrelated responses', () => {
  for (const usage of [{}, { percentUsed:null }, { percentUsed:101 }, { percentUsed:-3 },
    { percentUsed:'30' }, { state:'UNLIMITED', percentUsed:0 }]) {
    assert.equal(parse(JSON.stringify({ subscription: { ...fixed, usage } })), null);
  }
  for (const body of ['bad', '1:{invalid subscription', JSON.stringify({ messages:[{subscription:fixed}] }),
    JSON.stringify({ usage:{ percentUsed:90 }, email:'subscription@example.org' }), ' '.repeat(524289)]) {
    assert.equal(parse(body), null);
  }
});

// Execute the exact injected reader against a disposable page fixture. No
// network or user profile is accessed, even in tests of the fetch observer.
function fixture({ scripts = [], dialog, origin = 'https://muse.ai', fetch } = {}) {
  const page = vm.createContext({
    location:{ origin }, URL, TextDecoder, window:{ fetch },
    document:{ querySelectorAll: selector => selector.includes('script') ? scripts :
      selector.includes('role=dialog') && dialog ? [{ getClientRects:()=>[{}], closest:()=>null, innerText:dialog }] : [] },
    getComputedStyle:()=>({ visibility:'visible' })
  });
  const contents = {
    isDestroyed:()=>false, isLoading:()=>false, getURL:()=>origin + '/',
    sendInputEvent:()=>assert.fail('unexpected click'),
    executeJavaScript:async expr => structuredClone(vm.runInContext(expr, page))
  };
  return { page, contents };
}

test('inline subscription is sufficient without any click, only whitelisted fields leave the page', async () => {
  const sub = { ...fixed, email:'sensitive', token:'sensitive', topupRowFooter:'sensitive' };
  const payload = JSON.stringify({ props: { pageProps: { subscription:sub } } });
  const row = '1:' + JSON.stringify({ subscription:sub }) + '\n';
  for (const script of [{ type:'application/json', textContent:payload },
    { textContent:'self.__next_f.push(' + JSON.stringify([1,row]) + ')' }]) {
    const { contents } = fixture({ scripts:[script] });
    const q = await readAccountQuota(contents, { expectExtra:true, timeoutMs:1000 });
    assert.equal(q.source,'subscription');
    assert.equal(q.extra_left,'剩余 3 亿个词元');
    assert.ok(q.found);
    assert.ok(Number.isFinite(Date.parse(q.checked_at)));
    assert.doesNotMatch(JSON.stringify(q),/sensitive/);
  }
});

test('same-origin settings fetch is passively read, leaves original response intact and ignores unrelated origins', async () => {
  let count = 0;
  const payload = JSON.stringify({subscription:fixed});
  const { contents, page } = fixture({ fetch:async url => {
    count++;
    const res = new Response(payload, { headers:{ 'content-type':'text/x-component; charset=utf-8' } });
    return Object.defineProperty(res, 'url', { value:url });
  }});
  const reading = readAccountQuota(contents,{ expectExtra:true, timeoutMs:1500 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(count,0);
  await page.window.fetch('https://example.org/');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.window.__museQuotaSnapshot,undefined);
  const original = await page.window.fetch('https://muse.ai/');
  assert.equal(await original.text(),payload);
  assert.equal((await reading).source,'subscription');
  assert.equal(count,2);
});

test('a partial subscription can use settings for fixed balance, and mismatched or unavailable data falls back', async () => {
  const scripts = [{ type:'application/json', textContent:JSON.stringify({subscription:weekly}) }];
  const dialog = '用量\n已使用 23.5%\n额外的使用额度\n剩余 30 亿个词元';
  for (const [options, source] of [
    [{ scripts, dialog }, 'combined'],
    [{ scripts, dialog:dialog.replace('23.5','80') }, 'settings'],
    [{ scripts, dialog, origin:'https://muse.ai.example.org' }, 'settings']
  ]) {
    const q = await readAccountQuota(fixture(options).contents, { expectExtra:true, timeoutMs:1000 });
    assert.equal(q.extra_left, '剩余 30 亿个词元');
    assert.equal(q.source,source);
  }
});
