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
  const text = lines.join('\n');
  let reset = /Weekly limit resets? on ([^\n]+)/i.exec(text);
  if (!reset) {
    reset = /(?:每(?:週|周|星期)|週|周)(?:上限|限額|限额|額度|额度)(?:會|会|將|将)?(?:於|于|在)\s*([^\n]+?)\s*(?:重設|重置)/.exec(text);
  }
  if (reset) out.weekly_reset = reset[1].trim();

  const extraAt = lines.findIndex(ln => /^(?:(?:Additional|Extra)\s+tokens|(?:額外|额外)(?:的)?(?:词元|詞元|符元|符記|代幣|代币|令牌|憑證|凭证|tokens))/i.test(ln));
  const splitAt = extraAt >= 0 ? extraAt : lines.length;

  const pct = line => {
    let m = /(\d+(?:\.\d+)?)\s*%\s*(?:used\b|已(?:使)?用)/i.exec(line);
    if (!m) m = /已(?:使)?用\s*(\d+(?:\.\d+)?)\s*%/.exec(line);
    if (!m) return null;
    const val = Number(m[1]);
    if (!Number.isFinite(val) || val < 0 || val > 100) return null;
    return Number.isInteger(val) ? val : val;
  };

  for (const ln of lines.slice(0, splitAt)) {
    const v = pct(ln);
    if (v !== null) { out.weekly_used_pct = v; break; }
  }
  for (const ln of lines.slice(splitAt)) {
    const v = pct(ln);
    if (v !== null) {
      out.extra_used_pct = v;
      const left = /\(([^)]+)\)/.exec(ln);
      if (left) out.extra_left = left[1].trim();
      break;
    }
  }
  if (/Never expires|永不過期|永不过期/i.test(text)) out.extra_expires = 'never';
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
  const exact = e => labels.includes((e.textContent || '').trim());
  const b = [...document.querySelectorAll('[role=menuitem]')].find(e => visible(e) && (exact(e) || [...e.querySelectorAll('span,div')].some(exact)))
    || [...document.querySelectorAll('[role=menu] button,[role=menu] span,[role=menu] div')].find(e => visible(e) && exact(e));
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
})()`;

const READ_DIALOG_TEXT_JS = `(() => {
  const d = [...document.querySelectorAll('[role=dialog],[aria-modal=true]')]
    .find(e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden');
  return d ? (d.innerText || '') : '';
})()`;

async function waitAndClick(contents, expr, errorMsg, { timeoutMs = 8000, signal } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    checkStopped(signal);
    if (contents.isDestroyed()) throw new Error('网页窗口已关闭');
    const pt = await abortable(contents.executeJavaScript(expr), signal);
    if (pt) {
      await clickCenter(contents, pt);
      return true;
    }
    await abortable(new Promise(r => setTimeout(r, 180)), signal);
  }
  throw new Error(errorMsg);
}

async function readAccountQuota(contents, { timeoutMs = 12000, signal } = {}) {
  checkStopped(signal);
  const loadDeadline = Date.now() + 15000;
  while (!contents.isDestroyed() && contents.isLoading() && Date.now() < loadDeadline) {
    checkStopped(signal);
    await abortable(new Promise(r => setTimeout(r, 200)), signal);
  }
  if (contents.isDestroyed() || contents.isLoading()) throw new Error('网页尚未加载完成，无法读取额度');

  try {
    // Check if settings dialog is already open with usage info.
    const existingText = await abortable(contents.executeJavaScript(READ_DIALOG_TEXT_JS), signal);
    const existingParsed = parseQuotaText(existingText);
    if (existingParsed.found) return existingParsed;

    await waitAndClick(contents, FIND_SETTINGS_TRIGGER_JS, '找不到设置入口（Settings / 设置），请确认该账号已登录 Muse', { timeoutMs: 8000, signal });
    await abortable(new Promise(r => setTimeout(r, 220)), signal);

    // Some UI variants open Settings dialog directly without intermediate menu.
    const directText = await abortable(contents.executeJavaScript(READ_DIALOG_TEXT_JS), signal);
    const directParsed = parseQuotaText(directText);
    if (directParsed.found) return directParsed;

    await waitAndClick(contents, FIND_SETTINGS_MENU_JS, '设置菜单未出现「设置 / Settings」选项', { timeoutMs: 6000, signal });

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      checkStopped(signal);
      if (contents.isDestroyed()) throw new Error('网页窗口已关闭');
      const txt = await abortable(contents.executeJavaScript(READ_DIALOG_TEXT_JS), signal);
      const parsed = parseQuotaText(txt);
      if (parsed.found) return parsed;
      await abortable(new Promise(r => setTimeout(r, 220)), signal);
    }
    throw new Error('额度面板未读到有效周用量，请检查账号是否已登录');
  } finally {
    await dismissQuotaUI(contents);
  }
}

module.exports = { parseQuotaText, readAccountQuota };
