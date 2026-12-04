'use strict';

// Single-use permission approval buttons only. Explicitly excludes "始终允许 / 总是允许 / Allow always".
const SINGLE_APPROVE_RE = /^(?:允许(?!.*(?:始终|总是))[^，。！？]{0,10}|本次允许|仅允许一次|批准(?!.*(?:始终|总是))[^，。！？]{0,10}|同意(?:并继续)?|确认授权|确认允许|继续执行|allow(?!\s+always)(?:\s+(?:once|this\s+time|this\s+\w+|access|upload|download|run|execute|use))?|approve(?:\s+(?:once|this\s+\w+))?|authorize|grant)$/i;

// High-risk operations that MUST NEVER be auto-approved.
const HIGH_RISK_RE = /(?:删除|移除|清空|注销|退出登录|登出|解绑|修改密码|重置密码|支付|付款|购买|扣费|订阅|转账|结账|提现|永久|不可恢复|始终允许|总是允许|delete|remove\s+account|deactivate|log\s*out|sign\s*out|change\s+password|reset\s+password|\bpay\b|payment|purchase|checkout|subscribe|billing|transfer|withdraw|permanently|irreversible|always\s+allow|always\s+approve)/i;

function evaluateApprovalCandidate({ buttonText = '', contextText = '' } = {}) {
  const label = String(buttonText || '').replace(/\s+/g, ' ').trim();
  const ctx = String(contextText || '').replace(/\s+/g, ' ').trim();
  if (!label || !SINGLE_APPROVE_RE.test(label)) {
    return { allow: false, blocked: false, reason: '' };
  }
  if (HIGH_RISK_RE.test(label) || HIGH_RISK_RE.test(ctx)) {
    return { allow: false, blocked: true, reason: '检测到高危操作关键词，已拦截自动审批' };
  }
  return { allow: true, blocked: false, reason: '单次权限确认安全放行' };
}

/**
 * Inspect visible Muse permission dialogs/cards and click at most ONE safe single-use
 * approval button. Never clicks composer send/stop/toolbar buttons or high-risk prompts.
 */
async function tryAutoApprove(contents) {
  if (!contents || contents.isDestroyed()) return { clicked: false, blocked: false };
  const singleSrc = SINGLE_APPROVE_RE.source;
  const highRiskSrc = HIGH_RISK_RE.source;
  try {
    return await contents.executeJavaScript(`(() => {
      const singleRe = new RegExp(${JSON.stringify(singleSrc)}, 'i');
      const highRiskRe = new RegExp(${JSON.stringify(highRiskSrc)}, 'i');
      const visible = el => Boolean(el && !el.disabled && el.getAttribute('aria-disabled') !== 'true' && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
      const scopeSelectors = '[role="dialog"],[aria-modal="true"],[role="alertdialog"],[data-testid*="permission" i],[data-testid*="approval" i],[data-testid*="consent" i],[data-testid*="confirm" i],div[class*="hatch-agent-bubble-bg"],[data-message-role="assistant"]';
      const containers = [...document.querySelectorAll(scopeSelectors)].filter(el => el.getClientRects().length > 0);
      const seen = new Set();
      let blockedInfo = null;
      for (const box of containers) {
        const buttons = [...box.querySelectorAll('button,[role="button"]')];
        for (const btn of buttons) {
          if (seen.has(btn) || !visible(btn)) continue;
          seen.add(btn);
          if (btn.dataset.museAutoApproved === '1') continue;
          if (btn.closest('form,[role="toolbar"],nav,header')) continue;
          const aria = (btn.getAttribute('aria-label') || '').trim();
          const txt = (btn.innerText || btn.textContent || '').replace(/\\s+/g, ' ').trim();
          const label = txt || aria;
          if (!label || label.length > 36) continue;
          if (/^(?:发送|send|停止|stop|复制|copy|下载|download|刷新|reload|关闭|close|取消|cancel|拒绝|deny|reject)$/i.test(label)) continue;
          if (!singleRe.test(label)) continue;
          const card = btn.closest('[role="dialog"],[aria-modal="true"],[role="alertdialog"],[data-testid*="permission" i],[data-testid*="approval" i],section,article') || box;
          const ctxText = (card.innerText || card.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 800);
          if (highRiskRe.test(label) || highRiskRe.test(ctxText)) {
            blockedInfo = { clicked: false, blocked: true, buttonText: label, reason: '检测到高危操作关键词，已拦截自动审批' };
            continue;
          }
          btn.dataset.museAutoApproved = '1';
          btn.click();
          return { clicked: true, blocked: false, buttonText: label };
        }
      }
      return blockedInfo || { clicked: false, blocked: false };
    })()`);
  } catch {
    return { clicked: false, blocked: false };
  }
}

module.exports = {
  SINGLE_APPROVE_RE,
  HIGH_RISK_RE,
  evaluateApprovalCandidate,
  tryAutoApprove
};
