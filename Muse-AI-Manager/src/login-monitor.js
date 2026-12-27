'use strict';

const { setTimeout: pause } = require('node:timers/promises');

const VERIFY_TTL = 10 * 60_000;
const DAY = 24 * 60 * 60_000;
const labels = {
  verified: '近期已验证', local: '本机会话存在', expiring: '会话即将到期',
  expired: '需要重新登录', unknown: '待核验', unmarked: '未标记登录',
};
const iso = ms => new Date(ms).toISOString();

// Only a successful authenticated operation can supply verified evidence.
// Missing local metadata and network errors never constitute a sign-out.
function classify(account, entry, time) {
  const { local, remote } = entry;
  const recent = remote && time >= remote.at && time - remote.at < VERIFY_TTL ? remote.kind : null;
  const expires = Date.parse(local?.expiresAt);
  if (recent === 'expired') return 'expired';
  if (recent === 'verified' && (entry.latest === 'remote' || !local)) {
    return expires > time && expires - time < DAY ? 'expiring' : 'verified';
  }
  if (local?.expired || expires <= time || (account.healthStatus === 'auth_expired' && recent !== 'verified')) return 'expired';
  if (recent === 'unknown') return 'unknown';
  if (!local?.loggedIn) return account.confirmed ? 'unknown' : 'unmarked';
  if (expires - time < DAY) return 'expiring';
  return recent === 'verified' ? 'verified' : 'local';
}

function localSummary(info) {
  if (typeof info?.loggedIn !== 'boolean') return null;
  const expires = typeof info.expiresAt === 'string' ? Date.parse(info.expiresAt) : NaN;
  return {
    loggedIn: info.loggedIn, expired: info.expired === true,
    expiresAt: Number.isFinite(expires) ? iso(expires) : null,
  };
}

function createLoginMonitor({ getAccounts, readLocal, onChange = () => {}, now = Date.now,
  intervalMs = 120_000, paceMs = 50, timeoutMs = 5000 }) {
  const records = new Map();
  let timer, pending, lifetime = new AbortController();
  const accounts = () => new Map(getAccounts().filter(a => a.platformId === 'muse').map(a => [a.id, a]));
  const snapshot = id => records.has(id) ? { ...records.get(id).view } : null;

  function publish(account, patch, time) {
    const { id } = account, old = records.get(id);
    const entry = { ...old, ...patch };
    const state = classify(account, entry, time);
    const view = {
      state, label: labels[state], checkedAt: iso(time),
      verifiedAt: patch.remote?.kind === 'verified' ? iso(time) : old?.view.verifiedAt ?? null,
      expiresAt: entry.local?.expiresAt ?? null,
    };
    records.set(id, { ...entry, view });
    return { id, previous: old?.view.state ?? null, ...view };
  }

  function local(id, info) {
    if (lifetime.signal.aborted) return;
    const account = accounts().get(id);
    if (account) onChange([publish(account, { latest: 'local', local: localSummary(info) }, now())]);
  }

  function observe(id, kind) {
    if (lifetime.signal.aborted || !['verified', 'expired', 'unknown'].includes(kind)) return;
    const account = accounts().get(id);
    if (!account) return;
    const at = now(), prior = records.get(id)?.remote;
    // A timeout cannot clear (or prolong) a recent authentication failure.
    if (kind === 'unknown' && prior?.kind === 'expired' && at - prior.at < VERIFY_TTL) return;
    onChange([publish(account, { latest: 'remote', remote: { kind, at } }, at)]);
  }

  async function sample(id, signal) {
    const timeout = new AbortController();
    try {
      const cancel = AbortSignal.any([signal, timeout.signal]);
      const info = await Promise.race([readLocal(id), pause(timeoutMs, null, { signal: cancel })]);
      return localSummary(info);
    } catch {
      return null;
    } finally {
      timeout.abort();
    }
  }

  async function scan(signal) {
    const readings = [];
    for (const id of accounts().keys()) {
      if (paceMs && readings.length) await pause(paceMs, null, { signal }).catch(() => {});
      if (signal.aborted) return [];
      const previous = records.get(id);
      const info = await sample(id, signal);
      if (signal.aborted) return [];
      readings.push({ id, previous, info, at: now() });
    }
    const current = accounts(), changes = [];
    for (const id of records.keys()) if (!current.has(id)) records.delete(id);
    for (const { id, previous, info, at } of readings) {
      // A login, logout or page verification may have arrived during the scan.
      if (!current.has(id) || records.get(id) !== previous) continue;
      changes.push(publish(current.get(id), { latest: 'local', local: info }, at));
    }
    if (changes.length) onChange(changes);
    return changes;
  }

  function refresh() {
    if (lifetime.signal.aborted) return Promise.resolve([]);
    if (pending) return pending;
    const signal = lifetime.signal;
    pending = scan(signal).finally(() => { if (!signal.aborted) pending = undefined; });
    return pending;
  }

  function start() {
    if (lifetime.signal.aborted) lifetime = new AbortController();
    if (!timer) {
      timer = setInterval(() => refresh().catch(() => {}), intervalMs);
      timer.unref();
    }
    return refresh();
  }

  function stop() {
    lifetime.abort();
    clearInterval(timer);
    timer = pending = undefined;
    records.clear();
  }
  return { start, stop, refresh, snapshot, observe, local };
}

module.exports = { createLoginMonitor };
