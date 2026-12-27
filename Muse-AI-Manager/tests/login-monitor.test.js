'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLoginMonitor } = require('../src/login-monitor');

const origin = Date.parse('2026-12-28T05:00:00Z');
const iso = offset => new Date(origin + offset).toISOString();
const muse = (id, confirmed = true) => Object.freeze({ id, platformId: 'muse', confirmed });
const valid = Object.freeze({ loggedIn: true, expired: false, expiresAt: iso(86_400_000 * 3) });

function setup(t, overrides = {}) {
  let time = origin;
  const batches = [];
  const monitor = createLoginMonitor({
    getAccounts: () => [muse('a')], readLocal: async () => valid, onChange: items => batches.push(items),
    now: () => time, paceMs: 0, ...overrides,
  });
  t.after(() => monitor.stop());
  return { monitor, batches, tick: ms => { time += ms; } };
}

test('automatic check inspects only local Muse accounts and emits only non-secret status data', async t => {
  const calls = [];
  const { monitor, batches, tick } = setup(t, {
    getAccounts: () => [muse('a'), muse('b', false), muse('c'), muse('d'), muse('e'), { id: 'other', platformId: 'site' }],
    readLocal: id => {
      calls.push(id);
      return {
        a: { ...valid, cookie: 'not-public' },
        b: { loggedIn: false, expired: false },
        c: { loggedIn: false, expired: false },
        d: { ...valid, expiresAt: iso(60000) },
        e: { loggedIn: false, expired: true, expiresAt: iso(-1) },
      }[id];
    },
  });
  assert.equal(monitor.snapshot('a'), null);
  await monitor.start();
  assert.deepEqual(calls, ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(batches[0].map(c => c.state), ['local', 'unmarked', 'unknown', 'expiring', 'expired']);
  assert.ok(batches[0].every(c => c.previous === null));
  assert.deepEqual(monitor.snapshot('a'), {
    state: 'local', label: '本机会话存在', checkedAt: iso(0), verifiedAt: null, expiresAt: valid.expiresAt,
  });
  assert.equal(JSON.stringify(batches).includes('not-public'), false);
  monitor.snapshot('a').state = 'expired';
  assert.equal(monitor.snapshot('a').state, 'local');
  monitor.observe('other', 'verified');
  monitor.observe('unknown-id', 'verified');
  assert.equal(batches.length, 1);
  tick(61000);
  await monitor.refresh();
  assert.deepEqual(batches[1].filter(c => c.state !== c.previous).map(c => [c.id, c.previous, c.state]), [['d', 'expiring', 'expired']]);
  assert.equal(monitor.snapshot('a').checkedAt, iso(61000));
});

test('verified and expired evidence outrank saved login, but never give a permanent verified status', async t => {
  const { monitor, batches, tick } = setup(t);
  await monitor.refresh();
  monitor.observe('a', 'verified');
  tick(9 * 60_000);
  await monitor.refresh();
  assert.equal(monitor.snapshot('a').state, 'verified');
  assert.equal(monitor.snapshot('a').verifiedAt, iso(0));
  tick(60_000);
  await monitor.refresh();
  assert.equal(monitor.snapshot('a').state, 'local');
  monitor.observe('a', 'expired');
  monitor.local('a', valid);
  monitor.observe('a', 'unknown');
  assert.equal(monitor.snapshot('a').state, 'expired');
  monitor.observe('a', 'verified');
  assert.equal(monitor.snapshot('a').state, 'verified');
  assert.equal(batches.at(-1)[0].previous, 'expired');
  monitor.observe('a', 'unknown');
  await monitor.refresh();
  assert.equal(monitor.snapshot('a').state, 'unknown');
  assert.equal(monitor.snapshot('a').verifiedAt, iso(600000));
  tick(600000);
  await monitor.refresh();
  assert.equal(monitor.snapshot('a').state, 'local');
  monitor.local('a', { loggedIn: false, expired: false });
  assert.equal(monitor.snapshot('a').state, 'unknown');
});

test('timeouts, missing information and read failures do not report expiry or leak errors', async t => {
  const { monitor, batches } = setup(t, {
    timeoutMs: 10,
    getAccounts: () => [muse('a'), muse('b'), muse('c'), muse('d')],
    readLocal: id => {
      if (id === 'a') return new Promise(() => {});
      if (id === 'b') throw Error('private diagnostic text');
      if (id === 'c') return null;
      return valid;
    },
  });
  await monitor.refresh();
  assert.deepEqual(batches[0].map(c => c.state), ['unknown', 'unknown', 'unknown', 'local']);
  assert.equal(JSON.stringify(batches).includes('private diagnostic text'), false);
});

test('overlapping refreshes are joined, deleted accounts and stale reads have no effect', async t => {
  const accounts = [muse('a'), muse('b')];
  let release;
  const { monitor, batches } = setup(t, {
    getAccounts: () => accounts,
    readLocal: id => id === 'a' ? new Promise(resolve => { release = resolve; }) : valid,
  });
  monitor.local('b', valid);
  const pending = monitor.refresh();
  assert.equal(pending, monitor.refresh());
  monitor.observe('a', 'verified');
  accounts.pop();
  release({ loggedIn: false, expired: true });
  await pending;
  assert.equal(monitor.snapshot('b'), null);
  assert.equal(monitor.snapshot('a').state, 'verified');
  assert.equal(batches.length, 2);
});

test('stop cancels a pending read, clears timer and suppresses late callbacks', async t => {
  let reads = 0;
  const { monitor, batches } = setup(t, {
    intervalMs: 10, readLocal: () => ++reads === 1 ? new Promise(() => {}) : valid,
  });
  const pending = monitor.start();
  monitor.stop();
  assert.deepEqual(await pending, []);
  monitor.observe('a', 'verified');
  monitor.local('a', valid);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(batches.length, 0);
  assert.equal(reads, 1);
  await monitor.start();
  assert.equal(monitor.snapshot('a').state, 'local');
});
