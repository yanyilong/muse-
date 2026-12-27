'use strict';
const { checkStopped, abortable } = require('./task-control');
const { observerScript } = require('./quota-structured');

function parseQuotaText(txt) {
  const normalized = String(txt || '').normalize('NFKC');
  let lines = normalized.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const startIdx = lines.findIndex(ln => ['usage', '用量', '使用量'].includes(ln.toLowerCase()));
  if (startIdx >= 0) lines = lines.slice(startIdx + 1);
  const endIdx = lines.findIndex(ln => ['language', '语言', '語言'].includes(ln.toLowerCase()));
  if (endIdx >= 0) lines = lines.slice(0, endIdx);

  const out = { raw: lines.slice(0, 40).join('\n') };
  for (const ln of lines) {
    if (/^.{1,60}?(?:\s+plan|計劃|计划|方案)$/i.test(ln)) {
      out.plan = ln;
      break;
    }
  }
  // The two meters may load separately. Never use the extra meter as a
  // fallback for a weekly percentage that has not appeared yet.
  const text = lines.join('\n');
  const extraAt = text.search(/(?:Additional|Extra|Fixed)\s+(?:tokens?|credits?|usage|quota|allowance)\b|(?:額外|额外|固定)的?\s*(?:使用量|(?:使用)?(?:额度|額度|限额|限額)|用量|词元|詞元|符元|符記|代幣|代币|令牌|憑證|凭证|tokens)/i);
  const weekly = extraAt < 0 ? text : text.slice(0, extraAt);
  const extra = extraAt < 0 ? '' : text.slice(extraAt);
  const reset = /Weekly limit resets?\s+(?:on\s+)?([^\n]+)/i.exec(weekly)
    || /(?:每[週周]|每星期|[週周])(?:上限|限額|限额|額度|额度)重[設设置](?:时间|時間)?\s*:\s*([^\n]+)/.exec(weekly)
    || /(?:每[週周]|每星期|[週周])(?:上限|限額|限额|額度|额度)(?:會|会|將|将)?(?:於|于|在)\s*([^\n]+?)\s*重[設设置]/.exec(weekly);
  if (reset) out.weekly_reset = reset[1].trim();

  const pct = section => {
    const m = /(?:已(?:使)?用|used)\s*:?\s*(\d+(?:\.\d+)?)\s*%/i.exec(section)
      || /(\d+(?:\.\d+)?)\s*%\s*(?:used\b|已(?:使)?用)/i.exec(section);
    if (!m) return null;
    const val = Number(m[1]);
    if (!Number.isFinite(val) || val < 0 || val > 100) return null;
    return val;
  };
  const weeklyPct = pct(weekly), extraPct = pct(extra);
  if (weeklyPct !== null) out.weekly_used_pct = weeklyPct;
  if (extraPct !== null) out.extra_used_pct = extraPct;
  if (extra) {
    // Read only the quantity and its unit, including when displayed on a
    // separate line. Do not copy unrelated parenthesized settings text.
    const amount = /\d[\d,]{0,24}(?:\.\d+)?(?:\s*(?:[亿億万萬千百]|million|billion|thousand|[kmb]))?(?:\s*[个個])?(?:\s*(?:词元|詞元|符元|符記|代幣|代币|令牌|憑證|凭证|tokens?|credits?|%))?/;
    const left = new RegExp('(?:剩余|剩餘|余额|餘額|remaining|left)\\s*:?\\s*' + amount.source, 'i').exec(extra)
      || new RegExp(amount.source + '\\s*(?:left|remaining)\\b', 'i').exec(extra);
    if (left) out.extra_left = left[0].replace(/\s+/g, ' ').trim();
    if (/Never expires|(?:永不|从不|從不)(?:過期|过期|到期)/i.test(extra)) out.extra_expires = 'never';
    else if (/\bexpired\b|已(?:過期|过期|到期)/i.test(extra)) out.extra_expires = 'expired';
    else {
      const expiry = /(?:expires? on|(?:到期|过期|過期)(?:时间|時間)|有效期至)\s*:?\s*([^\n]+)/i.exec(extra);
      if (expiry) out.extra_expires = expiry[1].trim();
    }
  }
  if (extra && extraPct === null && !out.extra_left && out.extra_expires !== 'expired') out.extra_pending = true;
  out.found = typeof out.weekly_used_pct === 'number';
  out.checked_at = new Date().toISOString();
  return out;
}

function clickCenter(contents, pt) {
  if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return false;
  const x = Math.round(pt.x), y = Math.round(pt.y);
  contents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  contents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  return true;
}

const VISIBLE_JS = `
  const visible = e => e && e.getClientRects().length > 0 &&
    !e.closest('[aria-hidden=true],[inert]') && getComputedStyle(e).visibility !== 'hidden';
  const dialogs = [...document.querySelectorAll('[role=dialog],[aria-modal=true],dialog[open]')].filter(visible);
`;

const CLICK_TARGET_JS = `
  ${VISIBLE_JS}
  if (dialogs.length) return null;
  const target = e => {
    if (!visible(e) || e.matches(':disabled, [aria-disabled=true]')) return null;
    const r = e.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
    return e.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
  };
`;

const FIND_SETTINGS_TRIGGER_JS = `(() => {
  ${CLICK_TARGET_JS}
  const labels = ['Settings', '設定', '设置'];
  const b = [...document.querySelectorAll('[data-testid="hatch-dock-more"]')].find(visible)
    || [...document.querySelectorAll('button,[role=button]')].find(e => visible(e) && labels.includes((e.getAttribute('aria-label') || '').trim()));
  return target(b);
})()`;

const FIND_SETTINGS_MENU_JS = `(() => {
  ${CLICK_TARGET_JS}
  const labels = ['Settings', '設定', '设置'];
  const exact = e => labels.includes((e.textContent || '').trim().split(/\\s*(?:Ctrl|⌘|Command)/i)[0]);
  const b = [...document.querySelectorAll('[role=menuitem]')].find(e => visible(e) && (exact(e) || [...e.querySelectorAll('span,div')].some(exact)))
    || [...document.querySelectorAll('[role=menu] button,[role=menu] span,[role=menu] div')].find(e => visible(e) && exact(e));
  return target(b);
})()`;

// Filter in the renderer as well. An unrelated modal may contain private
// text or its own percentage. Never return its contents to the main process.
const USAGE = /(?:^|\n)\s*(?:(?:usage|用量|使用量)\s*(?:\n|$)|weekly limit|(?:每[週周]|每星期|[週周])(?:上限|限額|限额|額度|额度))/i;
const READ_DIALOG_TEXT_JS = `(() => {
  ${VISIBLE_JS}
  if (!dialogs.length) return null;
  return dialogs.map(d => d.innerText || '').find(text => ${USAGE}.test(text)) || '';
})()`;

function mergeReading(subscription, dialog) {
  // Do not combine mismatched snapshots of different weekly usage.
  if (!subscription || (dialog?.found && Math.abs(subscription.weekly_used_pct - dialog.weekly_used_pct) > 0.5)) {
    return dialog && { ...dialog, source: 'settings' };
  }
  const result = { ...subscription, found: true, source: 'subscription', checked_at: new Date().toISOString() };
  for (const key of ['weekly_reset', 'extra_left', 'extra_used_pct', 'extra_expires']) {
    if (result[key] == null && dialog?.[key] != null) {
      result[key] = dialog[key];
      result.source = 'combined';
    }
  }
  if (result.extra_left || result.extra_expires === 'expired') delete result.extra_pending;
  else if (dialog?.extra_pending) result.extra_pending = true;
  return result;
}

async function readAccountQuota(contents, { timeoutMs = 18000, signal, expectExtra = false } = {}) {
  checkStopped(signal);
  // An ancillary iframe may remain loading after the settings UI is usable.
  const loading = () => contents.isLoadingMainFrame?.() ?? contents.isLoading();
  const pause = () => abortable(new Promise(r => setTimeout(r, 180)), signal);
  const loadDeadline = Date.now() + 18000;
  while (!contents.isDestroyed() && loading() && Date.now() < loadDeadline) await pause();
  if (contents.isDestroyed() || loading()) throw new Error('网页尚未加载完成，无法读取额度');

  // The caller owns a dedicated hidden window, so no Escape keys are
  // needed on exit. Never click through a dialog or toggle a visible menu.
  let triggers = 0, selections = 0, lastClick = -Infinity, weeklySince, blocked = false;
  const deadline = Date.now() + timeoutMs;
  const inspect = expr => abortable(contents.executeJavaScript(expr), signal);
  let read = READ_DIALOG_TEXT_JS;
  if (/^https:\/\/(?:www\.)?muse\.ai\//i.test(contents.getURL?.() || '')) {
    try {
      await inspect(observerScript(parseQuotaText));
      read = `({ subscription: window.__museQuotaSnapshot, dialog: ${READ_DIALOG_TEXT_JS} })`;
    } catch { checkStopped(signal); } // Optional observer, settings still work without it.
  }
  while (Date.now() < deadline) {
    checkStopped(signal);
    if (contents.isDestroyed()) throw new Error('网页窗口已关闭');
    const snapshot = await inspect(read);
    const txt = read === READ_DIALOG_TEXT_JS ? snapshot : snapshot.dialog;
    blocked = txt != null && !USAGE.test(txt);
    const parsed = mergeReading(snapshot?.subscription, txt && !blocked ? parseQuotaText(txt) : null);
    if (parsed?.found) {
      weeklySince ??= Date.now();
      if (parsed.extra_left || parsed.extra_expires === 'expired') return parsed;
      // Missing fixed balances must not overwrite a previously complete
      // reading. New or weekly-only plans may have no second meter.
      if (!expectExtra && !parsed.extra_pending && Date.now() - weeklySince >= 3000) return parsed;
    } else {
      weeklySince = undefined;
    }
    if (txt == null) {
      const item = await inspect(FIND_SETTINGS_MENU_JS);
      if (item) {
        if (selections < 3 && (!selections || Date.now() - lastClick >= 1500) && clickCenter(contents, item)) {
          selections++;
          lastClick = Date.now();
        }
      } else if (triggers < 3 && Date.now() - lastClick >= 3000) {
        const trigger = await inspect(FIND_SETTINGS_TRIGGER_JS);
        if (clickCenter(contents, trigger)) {
          triggers++;
          lastClick = Date.now();
        }
      }
    }
    await pause();
  }
  if (weeklySince != null) throw new Error('固定额度尚未加载完成，请稍后刷新');
  if (blocked) throw new Error('其他弹窗遮挡了额度面板，请检查该账号的 Muse 页面');
  if (!triggers && !selections) throw new Error('找不到设置入口，请确认该账号已登录 Muse');
  throw new Error('额度面板未读到有效周用量，请检查账号是否已登录');
}

module.exports = { parseQuotaText, readAccountQuota };
