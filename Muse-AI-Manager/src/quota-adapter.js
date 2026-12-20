'use strict';
const { checkStopped, abortable } = require('./task-control');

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

async function dismissQuotaUI(contents) {
  if (!contents || contents.isDestroyed()) return;
  for (let i = 0; i < 2; i++) {
    try {
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await new Promise(r => setTimeout(r, 120));
    } catch {}
  }
}

async function clickCenter(contents, pt) {
  if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return false;
  const x = Math.round(pt.x), y = Math.round(pt.y);
  contents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  contents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  return true;
}

const FIND_SETTINGS_TRIGGER_JS = `(() => {
  const visible = e => e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const labels = ['Settings', '設定', '设置'];
  const b = [...document.querySelectorAll('[data-testid="hatch-dock-more"]')].find(visible)
    || [...document.querySelectorAll('button,[role=button]')].find(e => visible(e) && labels.includes((e.getAttribute('aria-label') || '').trim()));
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
})()`;

const FIND_SETTINGS_MENU_JS = `(() => {
  const visible = e => e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const labels = ['Settings', '設定', '设置'];
  const exact = e => labels.includes((e.textContent || '').trim().split(/\\s*(?:Ctrl|⌘|Command)/i)[0]);
  const b = [...document.querySelectorAll('[role=menuitem]')].find(e => visible(e) && (exact(e) || [...e.querySelectorAll('span,div')].some(exact)))
    || [...document.querySelectorAll('[role=menu] button,[role=menu] span,[role=menu] div')].find(e => visible(e) && exact(e));
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
})()`;

const READ_DIALOG_TEXT_JS = `(() => {
  const d = [...document.querySelectorAll('[role=dialog],[aria-modal=true]')]
    .find(e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
  return d ? (d.innerText || '') : null;
})()`;

async function readAccountQuota(contents, { timeoutMs = 12000, signal } = {}) {
  checkStopped(signal);
  const loadDeadline = Date.now() + 15000;
  while (!contents.isDestroyed() && contents.isLoading() && Date.now() < loadDeadline) {
    checkStopped(signal);
    await abortable(new Promise(r => setTimeout(r, 200)), signal);
  }
  if (contents.isDestroyed() || contents.isLoading()) throw new Error('网页尚未加载完成，无法读取额度');

  // A cold page may open the dialog directly or show a menu first. Observe
  // both on every pass, and never click through an existing dialog.
  let triggeredAt = 0, retried = false, selected = false, firstWeekly = 0;
  const deadline = Date.now() + timeoutMs;
  const inspect = expr => abortable(contents.executeJavaScript(expr), signal);
  try {
    while (Date.now() < deadline) {
      checkStopped(signal);
      if (contents.isDestroyed()) throw new Error('网页窗口已关闭');
      const txt = await inspect(READ_DIALOG_TEXT_JS);
      if (txt != null) {
        const parsed = parseQuotaText(txt);
        if (parsed.found) {
          firstWeekly ||= Date.now();
          if (parsed.extra_left || parsed.extra_expires === 'expired') return parsed;
          // Some subscriptions only show weekly usage. Give the second
          // meter a chance to render before accepting a weekly-only result.
          if (Date.now() - firstWeekly >= 1500 && !parsed.extra_pending) return parsed;
        }
      } else if (!selected && !firstWeekly) {
        const item = await inspect(FIND_SETTINGS_MENU_JS);
        if (item) {
          selected = await clickCenter(contents, item);
        } else if (!triggeredAt || (!retried && Date.now() - triggeredAt >= 3000)) {
          const trigger = await inspect(FIND_SETTINGS_TRIGGER_JS);
          if (trigger && await clickCenter(contents, trigger)) {
            retried = !!triggeredAt;
            triggeredAt = Date.now();
          }
        }
      }
      await abortable(new Promise(r => setTimeout(r, 180)), signal);
    }
    if (firstWeekly) throw new Error('固定额度尚未加载完成，请稍后刷新');
    if (!triggeredAt && !selected) throw new Error('找不到设置入口，请确认该账号已登录 Muse');
    throw new Error('额度面板未读到有效周用量，请检查账号是否已登录');
  } finally {
    if (triggeredAt || selected) await dismissQuotaUI(contents);
  }
}

module.exports = { parseQuotaText, readAccountQuota };
