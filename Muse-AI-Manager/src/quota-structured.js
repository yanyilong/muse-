'use strict';

// These helpers also run inside the disposable quota window. Only pass the
// measurements out of that page, never a response, request or account object.
function subscriptionQuota(sub, parseText) {
  const usage = sub?.usage;
  if (!usage || usage.state === 'UNLIMITED') return null;
  const valid = x => Number.isFinite(x) && x >= 0;
  const used = usage.percentUsed ?? usage.percent_used;
  const left = usage.percentRemaining ?? usage.percent_remaining;
  const depleted = (usage.quotaStatus ?? usage.quota_status) === 'DEPLETED';
  const pct = used ?? (valid(left) ? 100 - left : depleted ? 100 : null);
  if (!valid(pct) || pct > 100 || (depleted && pct !== 100)) return null;
  const result = { weekly_used_pct: pct };
  const epoch = usage.resetsAt ?? usage.resets_at;
  if (valid(epoch) && epoch > 0) {
    const dt = new Date(epoch < 1e11 ? epoch * 1000 : epoch);
    if (Number.isFinite(dt.getTime())) result.weekly_reset = dt.toLocaleString('zh-CN', { hour12: false });
  }
  const balance = sub.topupBalance ?? sub.topup_balance;
  const total = sub.topupTotal ?? sub.topup_total;
  const label = sub.topupRowValueLabel ?? sub.topup_row_value_label;
  const footer = sub.topupRowFooter ?? sub.topup_row_footer;
  const short = s => typeof s === 'string' ? s.slice(0, 180) : '';
  const display = parseText('固定额度\n' + short(label) + '\n' + short(footer));
  if (display.extra_expires === 'never' || display.extra_expires === 'expired') result.extra_expires = display.extra_expires;
  if (valid(balance) && valid(total) && total > 0 && balance <= total) {
    result.extra_used_pct = Math.round(10000 * (1 - balance / total)) / 100;
  } else if (display.extra_used_pct != null) result.extra_used_pct = display.extra_used_pct;
  // Only the localized row carries the unit. A raw balance has no implied
  // multiplier and a genuine zero must never be mistaken for a pending row.
  if (display.extra_left) result.extra_left = display.extra_left;
  else if (valid(balance) && balance <= Number.MAX_SAFE_INTEGER) result.extra_left = '剩余 ' + balance;
  else if (result.extra_used_pct == null && (short(label) || total > 0)) result.extra_pending = true;
  return result;
}

// Parse only subscription envelopes. Do not search chat bodies or evaluate
// embedded scripts. React flight rows have a hex index before their JSON.
function readSubscription(text, project) {
  if (typeof text !== 'string' || text.length > 524288 || !/subscription|topup/i.test(text)) return null;
  function visit(obj, depth) {
    if (!obj || typeof obj !== 'object' || depth > 5) return null;
    if (obj.subscription?.usage) return project(obj.subscription);
    if (obj.usage && (obj.subscriptionType || obj.subscription_type)) return project(obj);
    if (Array.isArray(obj)) return obj[0] === '$' ? visit(obj[3], depth + 1) : null;
    for (const key of ['data', 'props', 'pageProps', 'viewer', 'result']) {
      const quota = visit(obj[key], depth + 1);
      if (quota) return quota;
    }
    return null;
  }
  if (text.trimStart().startsWith('{')) {
    try { return visit(JSON.parse(text), 0); } catch { return null; }
  }
  for (const line of text.split('\n')) {
    if (!/^[0-9a-f]+:[{\[]/i.test(line)) continue;
    try {
      const quota = visit(JSON.parse(line.slice(line.indexOf(':') + 1)), 0);
      if (quota) return quota;
    } catch { /* Unrelated or incomplete flight row. */ }
  }
  return null;
}

function observeSubscription(parse) {
  if (!['https://muse.ai', 'https://www.muse.ai'].includes(location.origin)) return;
  let latest;
  const accept = text => {
    const quota = parse(text);
    if (quota) latest = Object.freeze(quota);
  };
  Object.defineProperty(window, '__museQuotaSnapshot', { get: () => latest });
  for (const script of document.querySelectorAll('script[type="application/json"],script:not([src]):not([type])')) {
    const text = script.textContent || '';
    if (text.length > 524288 || !/subscription/i.test(text)) continue;
    if (script.type === 'application/json') accept(text);
    else {
      const packet = /^self\.__next_f\.push\((\[1,.*\])\);?$/.exec(text.trim());
      if (packet) {
        try { accept(JSON.parse(packet[1])[1]); } catch { /* Incomplete script. */ }
      }
    }
  }
  // Observe normal settings fetches only in this hidden window. Do not
  // initiate requests, read request headers, or consume the page's stream.
  const original = window.fetch;
  async function inspect(response) {
    if (!response.ok || new URL(response.url).origin !== location.origin) return;
    if (!/^(text\/x-component|application\/json)\b/i.test(response.headers.get('content-type'))) return;
    if (Number(response.headers.get('content-length')) > 524288) return;
    const reader = response.clone().body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let size = 0, text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return accept(text + decoder.decode());
      size += value.length;
      if (size > 524288) return reader.cancel();
      text += decoder.decode(value, { stream: true });
    }
  }
  window.fetch = function (...args) {
    const pending = original.apply(this, args);
    pending.then(inspect).catch(() => {});
    return pending;
  };
}

function observerScript(parseText) {
  return '(' + observeSubscription + ')(text => (' + readSubscription +
    ')(text, sub => (' + subscriptionQuota + ')(sub, ' + parseText + ')))';
}

module.exports = { observerScript, readSubscription, subscriptionQuota };
