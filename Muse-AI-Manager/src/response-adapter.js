'use strict';
const REGION_RESTRICTED_RE = /(?:unavailable in your (?:region|country)|not available in your (?:region|country)|当前地区不可用|暂不支持您所在的地区|该地区暂不可用|此服务在您所在的地区不可用)/i;
const ACCOUNT_RESTRICTED_RE = /(?:account[^.\n]{0,40}(?:suspended|disabled|restricted|locked|banned)|access\s+(?:denied|restricted)|账号[^。\n]{0,20}(?:受限|停用|封禁|禁用|锁定|异常)|账户[^。\n]{0,20}(?:受限|停用|封禁|禁用))/i;
const FORBIDDEN_TITLE_RE = /^403\s+forbidden/i;
const ERROR_TITLE_RE = /^(?:500\s+internal\s+server|502\s+bad\s+gateway|503\s+service\s+unavailable|application error)/i;
const ERROR_BODY_RE = /(?:page isn't working|出现错误[^。\n]{0,20}(?:刷新|重试)|网页出现异常)/i;

// Read only message rows in the chat. Navigation, old replies and user text
// never count as the result of a new execution.
async function responseSnapshot(contents, adapter = {}, { notice = false } = {}) {
  const config = JSON.stringify({
    notice,
    responseSelector: adapter.responseSelector || '',
    busySelector: adapter.busySelector || '',
    restricted: {
      region: REGION_RESTRICTED_RE.source,
      account: ACCOUNT_RESTRICTED_RE.source,
      forbiddenTitle: FORBIDDEN_TITLE_RE.source,
      errorTitle: ERROR_TITLE_RE.source,
      errorBody: ERROR_BODY_RE.source
    }
  });
  return contents.executeJavaScript(`(() => {
    const config = ${config}, chat = document.querySelector('[role="log"][data-hatch-chat-column]'),
      log = chat || document.querySelector('[role="log"]');
    const visible = e => Boolean(e && e.getClientRects().length);
    const extractText = el => {
      const clone = el.cloneNode(true);
      clone.querySelectorAll('button,[role="toolbar"],script,style').forEach(n => n.remove());
      if (chat && el.getAttribute('data-message-role') === 'user') {
        // Exclude just the screen reader's speaker label, never the body.
        clone.querySelectorAll('.sr-only').forEach(n => {
          if (/^(?:你|您|You)\\s*[:：]$/i.test(n.textContent.trim())) n.remove();
        });
      }
      // A detached clone has no layout. Preserve block/BR boundaries so
      // multiline chat drafts can be compared without guessing by prefix.
      clone.querySelectorAll('br').forEach(n => n.replaceWith('\\n'));
      clone.querySelectorAll('p,div,li,pre,blockquote').forEach(n => n.append('\\n'));
      return (clone.textContent || clone.innerText || '').trim();
    };
    const copyBtnSel = 'button[aria-label="复制回复"],button[aria-label="复制"],button[aria-label="Copy response"],button[aria-label="Copy"],button[aria-label="Copy message"],button[data-testid*="copy"]';
    const stopBtnSel = 'button[aria-label="停止生成"],button[aria-label="停止"],button[aria-label="Stop generating"],button[aria-label="Stop"],button[data-testid="stop-button"]';
    const rendered = e => visible(e) && getComputedStyle(e).visibility === 'visible';
    const composerRoot = config.notice && document.querySelector('[data-hatch-composer-root]');
    const stopVisible = config.notice
      ? [...document.querySelectorAll(stopBtnSel + ',[data-testid="hatch-composer-stop-button"]')].some(e => {
          if (!rendered(e)) return false;
          // A generic Stop can belong to a player outside the chat. Only
          // narrow its scope when the actual Muse composer is identifiable.
          const generic = ['停止', 'Stop'].includes(e.getAttribute('aria-label')) && !e.getAttribute('data-testid')?.includes('stop-button');
          return !generic || !composerRoot || !chat || chat.contains(e) || e.closest('[data-hatch-composer-root]');
        })
      : [...document.querySelectorAll(stopBtnSel)].some(visible);
    const rowSelector = '[data-message-item="true"],[data-message-role]';
    const rows = log ? [...log.querySelectorAll(rowSelector)] : [];
    let messages = rows.map((e, i) => {
      const pos = e.getAttribute('data-message-group-position');
      const role = e.getAttribute('data-message-role') || '';
      const streaming = Boolean(e.querySelector('[aria-busy="true"],[data-streaming="true"],.result-streaming'));
      const hasCopy = Boolean(e.querySelector(copyBtnSel));
      const hasNotBusy = Boolean(e.querySelector('[aria-busy="false"]'));
      const posOk = !pos || ['single', 'last'].includes(pos);
      // Muse sometimes puts Copy in a menu. The finished assistant toolbar
      // still exposes both reaction and reply actions on the same row.
      const replyActions = chat && role==='assistant' &&
        e.querySelector('button[aria-label="留下心情"],button[aria-label="React"],button[aria-label="Add reaction"]') &&
        e.querySelector('button[aria-label="回复"],button[aria-label="Reply"]');
      const finalState = role === 'assistant' && posOk && !streaming && !stopVisible && Boolean(hasCopy || replyActions) && (hasNotBusy || !e.querySelector('[aria-busy]'));
      let delivery = null, text = extractText(e);
      if (role === 'user') {
        const uncertain = /^(?:未确认送达|未送达|发送失败|发送未确认|Not delivered|Delivery unconfirmed|Failed to send|Message not sent|Sending failed)[.。!！]?$/i;
        const success = /^(?:已送达|发送成功|Delivered|Sent|Message sent)[.。!！]?$/i;
        const labels = [...e.querySelectorAll('[role="alert"],[role="status"],[data-testid*="delivery"],[data-message-status],button[aria-label],span')];
        const nodeValues = n => [n?.innerText,n?.getAttribute('aria-label'),n?.getAttribute('data-message-status')].filter(Boolean).map(s=>s.trim());
        const next = e.nextElementSibling;
        if(next && !next.hasAttribute('data-message-role') && !next.hasAttribute('data-message-item') &&
           nodeValues(next).some(v=>uncertain.test(v)||success.test(v)))labels.push(next);
        const statuses=labels.flatMap(nodeValues);
        const marker=text.match(/(?:^|\\s)(未确认送达|未送达|发送失败|发送未确认|Not delivered|Delivery unconfirmed|Failed to send|Message not sent|Sending failed)[.。!！]?$/i);
        if(marker || statuses.some(v=>uncertain.test(v)))delivery='unconfirmed';
        else if(statuses.some(v=>success.test(v)))delivery='delivered';
        if(marker)text=text.slice(0,marker.index).trim();
        else if(delivery==='delivered')text=text.replace(/(?:^|\\s)(?:已送达|发送成功|Delivered|Sent|Message sent)[.。!！]?$/i,'').trim();
      }
      return { id: e.getAttribute('data-message-id') || 'row-' + i, role, text: text.slice(0, 220000), finalState, delivery };
    });
    if (!messages.length && config.responseSelector) {
      try {
        messages = [...document.querySelectorAll(config.responseSelector)].map((e, i) => ({
          id: e.getAttribute('data-message-id') || 'reply-' + i,
          role: 'assistant',
          text: extractText(e).slice(0, 220000)
        }));
      } catch { throw new Error('回答区域规则无效'); }
    }
    const busySelector = '[aria-busy="true"],[data-streaming="true"],.result-streaming';
    let busyReason = '';
    if (config.notice) {
      if (stopVisible) busyReason = '会话显示停止生成按钮';
      else if (log) {
        // A previous turn may still contain loading previews. A newer user
        // message separates turns; an explicit stream always takes priority.
        const lastUser = rows.findLastIndex(row => row.getAttribute('data-message-role') === 'user');
        for (const marker of log.querySelectorAll(busySelector)) {
          if (marker.getAttribute('data-streaming') === 'true' || marker.classList?.contains('result-streaming')) {
            busyReason = '会话仍在输出内容';
            break;
          }
          if (!rendered(marker)) continue;
          const row = rows.indexOf(marker.closest(rowSelector));
          if (row >= 0 && row < lastUser) continue;
          busyReason = '当前会话正在加载';
        }
      }
    }
    let busy = config.notice ? Boolean(busyReason) : Boolean(log?.querySelector(busySelector)) || stopVisible;
    if (!busy && config.busySelector) {
      try { busy = [...document.querySelectorAll(config.busySelector)].some(visible); }
      catch { throw new Error('生成状态规则无效'); }
      if (config.notice && busy) busyReason = '命中自定义生成状态规则';
    }
    const composer = document.querySelector('textarea[data-hatch-composer-prehydration-input="true"],textarea[aria-label="消息"],textarea[aria-label="Message"]');
    const lock = document.querySelector('[data-hatch-composer-lock-status="true"]');
    const error = [...document.querySelectorAll('[role="alert"]')].filter(visible).map(e => e.innerText || '').filter(Boolean).join('\\n').slice(0, 1000);
    let blocker = null;
    if (/(?:usage limit|rate limit|too many requests|reached.*limit|达到.*上限|使用.*上限|请求过多|频率.*限制|稍后再试)/i.test(error)) {
      blocker = { code: 'RATE_LIMIT', message: 'Muse 提示触发频率或用量限制：' + error.slice(0, 300) };
    } else if (/(?:network error|something went wrong|error generating|网络错误|生成.*错误|出了.*问题|服务异常|无法连接)/i.test(error)) {
      blocker = { code: 'WEBSITE_ERROR', message: 'Muse 网页提示错误：' + error.slice(0, 300) };
    }
    const host = location.hostname;
    const composerVisible = visible(composer);
    const bodyText = (document.body?.innerText || '').slice(0, 2500);
    if (!blocker && (host === 'muse.ai' || host.endsWith('.muse.ai'))) {
      const loginForm = !composerVisible && (/登录或创建账户|手机号或邮箱|Sign in to Muse|Log in or sign up/i.test(bodyText) || [...document.querySelectorAll('button,a')].some(e => visible(e) && /^(?:登录|登入|Log in|Sign in)$/i.test((e.innerText || '').trim())));
      if (loginForm) blocker = { code: 'AUTH_REQUIRED', message: '该 Muse 账号尚未登录或登录态已过期，请打开此账号完成登录。' };
    } else if (!blocker && /(?:auth\.meta\.com|login\.)/i.test(host)) {
      blocker = { code: 'AUTH_REQUIRED', message: '该 Muse 账号需要重新登录认证，请打开此账号完成登录。' };
    }
    if (!blocker && !composerVisible) {
      const r = config.restricted;
      const docTitle = (document.title || '').trim();
      if (new RegExp(r.region, 'i').test(bodyText)) {
        blocker = { code: 'ACCOUNT_RESTRICTED', message: 'Muse 提示当前地区不可用，已自动跳过并冷却该账号。' };
      } else if (new RegExp(r.account, 'i').test(bodyText) || new RegExp(r.forbiddenTitle, 'i').test(docTitle)) {
        blocker = { code: 'ACCOUNT_RESTRICTED', message: '检测到该 Muse 账号处于受限或异常状态，已自动跳过并进入冷却。' };
      } else if (new RegExp(r.errorTitle, 'i').test(docTitle) || new RegExp(r.errorBody, 'i').test(bodyText)) {
        blocker = { code: 'WEBSITE_ERROR', message: '检测到临时错误页，已自动跳过并短时冷却。' };
      }
    }
    const challenge = document.querySelector('#challenge-running,#challenge-error-text,input[id^="cf-chl-widget-"],iframe[src*="challenges.cloudflare.com"]');
    if (/just a moment|checking your browser/i.test(document.title) || visible(document.querySelector('#challenge-running,iframe[src*="challenges.cloudflare.com"]')) || (challenge && /请稍候|请稍等|稍待片刻/.test(document.title))) {
      blocker = { code: 'VERIFICATION_REQUIRED', message: '网页需要人工安全验证。请点击“打开执行窗口”在真实页面完成验证后再重试。' };
    }
    return { messages, busy, ...(busyReason ? { busyReason } : {}), error, blocker, museChat: Boolean(chat), draftPresent: Boolean(composer?.value?.trim()), locked: Boolean(composer?.disabled || composer?.readOnly), lockMessage: lock?.innerText || '', host, url: location.href };
  })()`);
}
function detectRestrictedPage({ title = '', bodyText = '', composerVisible = false } = {}) {
  if (composerVisible) return null;
  const text = String(bodyText || '');
  const docTitle = String(title || '').trim();
  if (REGION_RESTRICTED_RE.test(text)) {
    return { code: 'ACCOUNT_RESTRICTED', message: 'Muse 提示当前地区不可用，已自动跳过并冷却该账号。' };
  }
  if (ACCOUNT_RESTRICTED_RE.test(text) || FORBIDDEN_TITLE_RE.test(docTitle)) {
    return { code: 'ACCOUNT_RESTRICTED', message: '检测到该 Muse 账号处于受限或异常状态，已自动跳过并进入冷却。' };
  }
  if (ERROR_TITLE_RE.test(docTitle) || ERROR_BODY_RE.test(text)) {
    return { code: 'WEBSITE_ERROR', message: '检测到临时错误页，已自动跳过并短时冷却。' };
  }
  return null;
}
function resultMarkers(id) { return { begin: `[[MUSE_RESULT ${id} BEGIN]]`, end: `[[MUSE_RESULT ${id} END]]`, receipt: `MUSE_TASK:${id}` }; }
function wirePrompt(task, options = {}) {
  if (task.kind === 'video' || task.kind === 'image') return task.prompt;
  const base = task.instructions ? `${task.instructions}\n\n任务：\n${task.prompt}` : task.prompt;
  if (task.mode !== 'execute' || task.source === 'manager-chat') return base;
  if (task.source === 'github-claim-controller') {
    const m = resultMarkers(task.id);
    const receipt = { task: task.claimController?.task || '上文指定的任务路径', ref: '本次提交的完整40位SHA' };
    return [base, '', `[本次派单回执 ${m.receipt}]`,
      '仅在成功推送后按以下三行回复。保留首尾标记，中间只放一个 JSON 对象，将 ref 替换为真实提交 SHA。不要附带正文、代码块或说明。',
      m.begin, JSON.stringify(receipt), m.end].join('\n');
  }
  const natural = task.promptMode === 'natural' || (task.promptMode !== 'marked' && options.natural === true);
  if (natural) {
    return `${base}\n\n请直接在当前回复中给出完整结果和正文（若生成代码或文档，请直接附上完整内容并保留关键来源），不要只回复进度提示或让我稍等。`;
  }
  const m = resultMarkers(task.id);
  return `${base}\n\n[本次交付要求 ${m.receipt}]\n请自主完成上面的任务，在当前聊天直接给出完整结果，不要只说明已经创建任务或保存文件。若生成文件，请同时给出完整正文或代码，保留必要来源。不要向我重复询问已提供的信息；有缺失时说明合理假设。只有任务实际完成后，才用下面的边界包住最终交付物；进度消息不要使用结束边界：\n${m.begin}\n完整任务结果\n${m.end}`;
}
function normalizeForMatch(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}
const TRANSIENT_STATUS_RE = /^(?:正在预热|预热中|空闲中|已连接|连接中|正在连接|仍在发送中|发送中|努力工作中|工作中|努力思考中|思考中|检索中|正在检索|正在回复|回复中|正在分析|分析中|正在查询|查询中|生成中|正在生成|渲染中|正在渲染|处理中|正在处理|执行中|正在执行|搜索中|正在搜索|正在搜索网页|Still sending|Connecting|Warming up|Thinking|Working|Searching|Analyzing|Generating|Processing|Loading|Idle|Connected)(?:[.。…!！\s]*)$/i;

function isProgressOnlyText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  if (trimmed.length < 120 && TRANSIENT_STATUS_RE.test(trimmed)) return true;
  const lines = trimmed.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length > 0 && lines.length <= 4 && lines.every(l => l.length < 80 && TRANSIENT_STATUS_RE.test(l))) return true;
  return trimmed.length < 500 && /^(?:我(?:来|会|正在)|正在|好的[，,。!！\s]*(?:我)?(?:来|会|正在)|已(?:开始|创建|安排)|任务已|请(?:稍等|稍候|确认)|稍后|稍等|Working on|I'll |Let me |Starting )/i.test(trimmed);
}
function collectResult(task, snapshot) {
  const markers = resultMarkers(task.id), baseline = new Set(task.execution?.baselineIds || []);
  const messages = snapshot.messages || [];
  const notice = task.source === 'github-claim-notice';
  const chat = task.source === 'manager-chat';
  const proof = task.execution?.verifiedNotice;
  let userIndex = notice ? messages.findIndex(m => proof?.messageId && proof.url && task.execution.sentPrompt &&
      m.role === 'user' && m.id === proof.messageId && snapshot.url === proof.url &&
      normalizeForMatch(m.text) === normalizeForMatch(task.execution.sentPrompt))
    : messages.findIndex(m => m.role === 'user' && m.text.includes(markers.receipt));
  if (chat) {
    const expected = normalizeForMatch(task.execution?.sentPrompt || wirePrompt(task));
    const pin = task.execution?.chatProof;
    const index = messages.findIndex(m => m.role === 'user' && !baseline.has(m.id) &&
      (!pin || m.id === pin.id) && normalizeForMatch(m.text) === expected);
    const moved = pin && snapshot.url !== pin.url;
    if (moved || messages[index]?.delivery === 'unconfirmed') {
      return { complete:false, userSeen:false, text:'', chatIssue:moved?'会话已切换':'网页提示消息未送达' };
    }
    userIndex = index;
  }
  if (userIndex < 0 && task.prompt && !notice && !chat) {
    const sentPromptNorm = normalizeForMatch(task.execution?.sentPrompt || '');
    const corePromptNorm = normalizeForMatch(task.prompt);
    const probe = corePromptNorm.slice(0, 120);
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== 'user' || baseline.has(m.id)) continue;
      const msgNorm = normalizeForMatch(m.text);
      if (!msgNorm) continue;
      if ((sentPromptNorm && (msgNorm === sentPromptNorm || msgNorm.includes(sentPromptNorm.slice(0, 160)))) ||
          (probe.length >= 4 && msgNorm.includes(probe)) ||
          (probe.length > 0 && msgNorm === probe)) {
        userIndex = i;
        break;
      }
    }
  }
  // For custom adapters with only an answer selector, changed rows still
  // require the task's unique completion boundary, not an arbitrary new reply.
  const nextUserIndex = userIndex < 0 ? -1 : messages.findIndex((m, i) => i > userIndex && m.role === 'user');
  const candidates = messages.filter((m, i) => m.role === 'assistant' && (userIndex >= 0 ? i > userIndex && (nextUserIndex < 0 || i < nextUserIndex) : !notice && !chat && !baseline.has(m.id)));
  const text = candidates.map(m => m.text).join('\n\n');
  const start = text.indexOf(markers.begin), end = text.lastIndexOf(markers.end);
  let partial = start >= 0 ? text.slice(start + markers.begin.length, end > start ? end : undefined).trim() : text.trim();
  const marked = start >= 0 && end > start && partial.length > 0;
  const last = candidates.at(-1);
  const nativeFinal = userIndex >= 0 && nextUserIndex < 0 && last?.finalState && !snapshot.locked && !snapshot.busy;
  const lastText = last?.text?.trim() || '';
  // In a chat, “我会下象棋” can be a complete answer. Ignore only UI status labels.
  const progressOnly = chat ? TRANSIENT_STATUS_RE.test(lastText) : isProgressOnlyText(lastText);
  const fallback = Boolean(start < 0 && partial.length && nativeFinal && !progressOnly);
  if (!chat && fallback && candidates.length > 1) {
    const substantial = candidates.map(m => m.text.trim()).filter(t => t && !isProgressOnlyText(t));
    if (substantial.length) partial = substantial.join('\n\n');
  }
  const rejected = Boolean((marked || fallback) && /^(?:这个做不了|我(?:不能|无法|不会)|抱歉[，,：: ]*(?:我)?(?:不能|无法|不会)|无法(?:完成|执行|处理)|I (?:cannot|can't|am unable)|I'm (?:sorry|unable)|Sorry,? I (?:cannot|can't))/i.test((marked ? partial : lastText).trim().replace(/^[#*\s]+/, '')));
  const complete = Boolean((marked || fallback) && !snapshot.busy && !rejected);
  const binding = chat && userIndex >= 0 ? { chatProof: { id:messages[userIndex].id, url:snapshot.url } } : {};
  return { ...binding, complete, rejected, fallback, userSeen: userIndex >= 0, text: partial.slice(0, 200000), truncated: partial.length > 200000, messageIds: candidates.map(m => m.id), signature: text.length + ':' + text.slice(-4000), busy: snapshot.busy };
}
module.exports = { responseSnapshot, collectResult, wirePrompt, resultMarkers, isProgressOnlyText, detectRestrictedPage };
