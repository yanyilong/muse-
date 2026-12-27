'use strict';
const $ = selector => document.querySelector(selector);
let model = { accounts: [], prompts: [], tasks: [], platforms: [], automation: { enabled: false, port: 17462, allowSubmit: false, autoApprove: true }, activeId: null, website: 'https://muse.ai/' }, page = {}, modalAction = null, toastTimer, busy = false, taskPanel = false, teamTab = 'tasks', taskFilter = '';
let dialogSaving = false, switchingDialog = false;
const icon = name => { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.classList.add('icon'); const use = document.createElementNS('http://www.w3.org/2000/svg', 'use'); use.setAttribute('href', '#i-' + name); svg.append(use); return svg; };
function el(tag, className, text) { const e = document.createElement(tag); if (className) e.className = className; if (text !== undefined) e.textContent = text; return e; }
function toast(message, error = false) { clearTimeout(toastTimer); $('#toast').textContent = message; $('#toast').className = 'toast' + (error ? ' error' : ''); $('#toast').hidden = false; toastTimer = setTimeout(() => $('#toast').hidden = true, error ? 8000 : 3500); }
async function call(action, data) { const r = await window.muse.call(action, data); if (!r.ok) throw new Error(r.error); return r.data; }
function active() { return model.accounts.find(a => a.id === model.activeId); }
function date(value) { return value ? new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : ''; }
let accountDragId = null;
function displayAccounts() {
  const remaining = new Map(model.accounts.map(account => [account.id, account]));
  const ordered = [];
  for (const id of model.accountDisplayOrder || []) {
    if (remaining.has(id)) { ordered.push(remaining.get(id)); remaining.delete(id); }
  }
  return [...ordered, ...remaining.values()];
}
function reorderEnabled() {
  return !busy && !$('#search').value.trim() && model.accounts.length > 1;
}
function clearAccountDrop() {
  $('#accounts').querySelectorAll('.drop-before, .drop-after').forEach(row => row.classList.remove('drop-before', 'drop-after'));
}
function accountDropTarget(event) {
  const row = event.target.closest('.account-row');
  if (!accountDragId || !reorderEnabled() || !row || row.dataset.id === accountDragId) return null;
  const rect = row.getBoundingClientRect();
  return { row, after: event.clientY >= rect.top + rect.height / 2 };
}
async function moveDisplayedAccount(source, target, after, keyboard = false) {
  const ids = displayAccounts().map(account => account.id);
  if (!reorderEnabled() || source === target || !ids.includes(source) || !ids.includes(target)) return;
  const order = ids.filter(id => id !== source);
  order.splice(order.indexOf(target) + Number(after), 0, source);
  if (order.every((id, i) => id === ids[i])) return;
  await perform(async () => {
    model = await call('account-display-reorder', order);
    toast(`已移动到第 ${order.indexOf(source) + 1} 位`);
  });
  if (keyboard) focusAccountOrder(source);
}
function focusAccountOrder(id) {
  Array.from($('#accounts').querySelectorAll('.account-order')).find(handle => handle.closest('.account-row').dataset.id === id)?.focus({ preventScroll: true });
}
$('#accounts').addEventListener('dragover', event => {
  clearAccountDrop();
  const target = accountDropTarget(event);
  if (!target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  target.row.classList.add(target.after ? 'drop-after' : 'drop-before');
});
$('#accounts').addEventListener('dragleave', event => {
  if (!$('#accounts').contains(event.relatedTarget)) clearAccountDrop();
});
$('#accounts').addEventListener('drop', event => {
  if (!accountDragId) return;
  event.preventDefault();
  const source = accountDragId, target = accountDropTarget(event);
  accountDragId = null;
  clearAccountDrop();
  if (target) void moveDisplayedAccount(source, target.row.dataset.id, target.after);
  render();
});
function render() {
  window.museHealth?.update(model);
  window.museNetwork?.update(model);
  window.teamChat.update(model);
  window.workbench?.update(model);
  $('#account-count').textContent = model.accounts.length;
  const query = $('#search').value.trim().toLowerCase();
  const list = displayAccounts().filter(a => [a.name, a.note, a.email, a.profile?.role, ...(a.profile?.skills || [])].join(' ').toLowerCase().includes(query));
  if (!accountDragId) {
    const focused = document.activeElement?.classList.contains('account-order') ? document.activeElement.closest('.account-row').dataset.id : null;
    $('#accounts').replaceChildren();
    if (!list.length) $('#accounts').append(el('div', 'list-empty', query ? '没有匹配的账号，试试其他名称。' : '还没有账号。添加一个独立空间，再到右侧网页登录。'));
    for (const a of list) {
      const row = el('div', 'account-row' + (a.id === model.activeId ? ' active' : '')); row.setAttribute('role', 'listitem'); row.dataset.id = a.id;
      const select = el('button', 'account-select'); select.setAttribute('aria-pressed', String(a.id === model.activeId)); select.title = a.note ? `${a.name}\n${a.note}` : a.name;
      const avatar=el('span','avatar');
      const tint=Array.from(a.name).reduce((sum,ch)=>sum+ch.codePointAt(0),0)%5;
      avatar.dataset.tint=String(tint);
      avatar.append(icon('orbit'));
      if (a.loginMonitor) {
        const status = el('span', 'ch-light');
        status.dataset.login = a.loginMonitor.state;
        status.setAttribute('aria-label', a.loginMonitor.label);
        avatar.append(status);
        select.title += ' · ' + a.loginMonitor.label + ' ' + date(a.loginMonitor.checkedAt);
      }
      select.append(avatar);
      const info = el('span', 'account-info');
      const left = Number.isFinite(a.quota?.weekly_used_pct) ? Math.min(100,Math.max(0,Math.round((100-a.quota.weekly_used_pct)*10)/10)) : null;
      const quotaLeft = left===null ? '' : (a.quotaEval?.stale?'上次 ':'周余 ')+left+'%';
      const healthHint = a.healthStatus === 'restricted' ? ' · 受限跳过' : a.cooldown?.cooling ? ` · 冷却 ${Math.ceil(a.cooldown.remainingSeconds / 60)}m` : a.quotaEval?.depleted ? ' · 周额度耗尽' : '';
      const subline=['expired','expiring'].includes(a.loginMonitor?.state)?a.loginMonitor.label:a.profile?.enabled===false?'已暂停接单':healthHint?healthHint.slice(3):
        !a.confirmed?'请核对登录':a.profile?.role || a.note || '已标记登录';
      const balance=fixedBalance(a.quota);
      info.append(el('span','account-name',a.name),el('span','account-note',subline));
      select.append(info);
      if(quotaLeft||balance){
        const reading=el('span','account-quota');
        const weekly=el('span',a.quotaEval?.stale?'old':a.quota.weekly_used_pct>=80?'low':'',quotaLeft);
        if (left !== null) {
          reading.append(weekly);
          const meter = el('progress', 'week-meter');
          meter.setAttribute('aria-label', a.quotaEval?.stale ? '上次周额度剩余' : '周额度剩余');
          meter.max = 100;
          meter.value = left;
          reading.append(meter);
        }
        if (balance) reading.append(el('small','', '固定 '+balance.replace(/\s*词元$/,'')));
        select.title+=' · '+quotaLeft+(balance?' · 固定 '+balance:'')+' · '+date(a.quota?.checked_at);
        select.append(reading);
      }
      select.onclick = () => perform(async () => { taskPanel = false; await syncOverlay(); model = await call('select', a.id); render(); });
      const edit = el('button', 'icon-button account-edit'); edit.append(icon('edit')); edit.setAttribute('aria-label', `编辑 ${a.name}`); edit.title = '编辑账号'; edit.onclick = () => openAccount(a);
      if (!query && list.length > 1) {
        const orderHandle = el('button', 'icon-button account-order');
        orderHandle.append(icon('grip'));
        orderHandle.type = 'button'; orderHandle.draggable = !busy; orderHandle.disabled = busy;
        orderHandle.title = '拖动排序，或按方向键上移 / 下移';
        orderHandle.setAttribute('aria-label', `排序 ${a.name}：按上键或下键移动`);
        orderHandle.addEventListener('dragstart', event => {
          if (!reorderEnabled()) { event.preventDefault(); return; }
          accountDragId = a.id;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', a.id);
        });
        orderHandle.addEventListener('dragend', () => {
          if (!accountDragId) return;
          accountDragId = null; clearAccountDrop(); render();
        });
        orderHandle.addEventListener('keydown', event => {
          if (!['ArrowUp', 'ArrowDown'].includes(event.key) || !reorderEnabled() || event.repeat) return;
          event.preventDefault();
          const after = event.key === 'ArrowDown', next = list[list.findIndex(other => other.id === a.id) + (after ? 1 : -1)];
          if (next) void moveDisplayedAccount(a.id, next.id, after, true);
        });
        row.append(orderHandle);
      }
      row.append(select, edit); $('#accounts').append(row);
    }
    if (focused) focusAccountOrder(focused);
  }
  $('#prompt-list').replaceChildren();
  if (!model.prompts.length) $('#prompt-list').append(el('p', 'prompt-empty', '保存常用提示词，点击即可复制。'));
  for (const p of model.prompts) {
    const row = el('div', 'prompt-row'), copy = el('button', 'prompt-copy'); copy.title = p.body; copy.append(icon('copy'), el('span', '', p.title));
    copy.onclick = () => perform(async () => { await call('copy-prompt', p.id); toast('已复制指令，在 Muse 输入框粘贴即可'); });
    const remove = el('button', 'icon-button'); remove.append(icon('trash')); remove.setAttribute('aria-label', `删除指令 ${p.title}`); remove.title = '删除指令';
    remove.onclick = () => openDeletePrompt(p); row.append(copy, remove); $('#prompt-list').append(row);
  }
  const a = active();
  $('#active-name').textContent = a?.name || 'Muse 工作区';
  $('#quick-chat').hidden = a?.platformId !== 'muse' || taskPanel;
  $('#verification').hidden = !a?.verificationConfigured; $('#verification').disabled = busy;
  $('.version').textContent = 'v' + (model.version || '1.0.1');
  const website = model.platforms?.find(p => p.id === a?.platformId)?.url || model.website;
  try { $('#page-url').textContent = new URL(page.id === a?.id && page.url ? page.url : website).hostname; } catch { $('#page-url').textContent = website; }
  $('#welcome').hidden = Boolean(a) || taskPanel; $('#page-error').hidden = !a || !page.error || taskPanel;
  $('#task-panel').hidden = !taskPanel; $('#tasks-button').setAttribute('aria-expanded', String(taskPanel));
  const unresolved = (model.tasks || []).filter(t => queueGroup(t) === 'review').length;
  $('#task-count').textContent = unresolved ? unresolved + ' 待处理' : '';
  if (taskPanel) renderTasks();
  $('#error-detail').textContent = page.error || '';
  for (const id of ['reload', 'home', 'save', 'zoom-in', 'zoom-out', 'zoom-reset']) $('#' + id).disabled = !a || busy;
  $('#back').disabled = !a || !page.canBack || busy; $('#forward').disabled = !a || !page.canForward || busy;
  $('#zoom-reset').textContent = Math.round((page.zoom || 1) * 100) + '%';
  $('#status-dot').className = 'status-dot' + (page.error ? ' error' : a?.savedAt ? ' saved' : '');
  $('#status-text').textContent = page.error ? '网络连接失败 · 可以刷新重试' : page.loading ? '正在加载网页…' : a ? (a.savedAt ? `登录数据已保存 · ${date(a.savedAt)}` : '完成网页登录后，登录数据会自动保存') : '准备好添加第一个账号';
}
async function perform(fn) {
  if (busy) return;
  busy = true; $('#add-account').disabled = true; $('#first-account').disabled = true; render();
  try { await fn(); } catch (err) { toast(err.message, true); }
  finally { busy = false; $('#add-account').disabled = false; $('#first-account').disabled = false; render(); }
}
function field(label, { id, value = '', placeholder = '', textarea = false, maxLength, help = '' }) {
  const wrapper = el('label', 'field', label), input = el(textarea ? 'textarea' : 'input'); input.id = id; input.value = value; input.placeholder = placeholder;
  if (maxLength) input.maxLength = maxLength;
  wrapper.append(input); if (help) wrapper.append(el('small', '', help)); return wrapper;
}
async function showDialog(title, contents, action, confirm = '保存', danger = false) {
  switchingDialog = true;
  try {
    await call('overlay', true);
    $('#dialog-title').textContent = title; $('#dialog-body').replaceChildren(...contents); $('#dialog-error').hidden = true;
    $('#dialog').classList.remove('batch-dialog');
    $('#confirm').textContent = confirm; $('#confirm').className = 'primary' + (danger ? ' danger' : ''); $('#confirm').disabled = false;
    $('#cancel').disabled = false; $('#dialog-close').disabled = false;
    dialogSaving = false;
    modalAction = action;
    if (!$('#dialog').open) $('#dialog').showModal();
    await call('overlay', true);
    const firstInput = $('#dialog-body input, #dialog-body textarea'); if (firstInput) firstInput.focus(); else $('#cancel').focus();
  } finally {
    switchingDialog = false;
  }
}
function closeDialog() { if (dialogSaving) return; $('#dialog').close(); }
function syncOverlay() { return call('overlay', !$('#team-board').hidden || taskPanel || switchingDialog || $('#dialog').open || $('#network-hub').open || $('#chat-space').open || $('#workbench').open); }
$('#network-button').onclick=()=>window.museNetwork.open();
$('#workbench-button').onclick=()=>Promise.resolve(window.workbench.open()).catch(err=>toast(err.message,true));
$('#chat-button').onclick=()=>window.teamChat.open();
window.muse.onChatPreview?.(entry => window.teamChat.preview(entry));
$('#quick-chat').onclick=()=>window.teamChat.open(model.activeId);
$('#health-button').onclick=()=>window.museHealth.open().catch(err=>toast(err.message,true));
$('#board-from-tasks').onclick = () => $('#board-button').click();
let boardEntry = '#board-button';
const teamBoardUI=createBoardView($('#team-board'),{
  call, getAccounts:()=>model.accounts,
  applyQuota(id, state) {
    const next = state?.accounts.find(a => a.id === id);
    const current = model.accounts.find(a => a.id === id);
    if (!current || !next?.quota || Date.parse(current.quota?.checked_at) > Date.parse(next.quota.checked_at)) return;
    current.quota = next.quota;
    current.quotaEval = next.quotaEval;
    current.availability = next.availability;
    render();
  },
  exit:()=>{
    $('.app').inert=false;
    $(taskPanel ? '#board-from-tasks' : boardEntry).focus();
    syncOverlay().catch(err=>toast(err.message,true));
  }
});
$('#board-button').onclick=()=>openTeamBoard(false);
$('#messages-button').onclick=()=>openTeamBoard(true);
async function openTeamBoard(messages){
  try {
    await call('overlay',true);
    $('.app').inert=true;
    boardEntry = messages ? '#messages-button' : '#board-button';
    teamBoardUI.open(messages);
  } catch(err) {
    teamBoardUI.close();
    toast(err.message,true);
  }
}
$('#dialog').addEventListener('close', () => { syncOverlay().catch(err => toast(err.message, true)); });
$('#dialog').addEventListener('cancel', event => { if (dialogSaving) event.preventDefault(); });
$('#dialog-close').onclick = closeDialog; $('#cancel').onclick = closeDialog;
$('#confirm').onclick = async () => {
  if (dialogSaving || $('#confirm').disabled) return;
  dialogSaving = true;
  $('#confirm').disabled = true; $('#cancel').disabled = true; $('#dialog-close').disabled = true; $('#dialog-error').hidden = true;
  try { await modalAction(); $('#dialog').close(); }
  catch (err) { $('#dialog-error').textContent = err.message; $('#dialog-error').hidden = false; }
  finally { dialogSaving = false; $('#confirm').disabled = false; $('#cancel').disabled = false; $('#dialog-close').disabled = false; }
};
function openAccount(a) {
  const fields = [field('账号名称', { id: 'account-name-input', value: a?.name || '', placeholder: '例如：主账号 / 创作账号', maxLength: 100 }),
    field('备注（可选）', { id: 'account-note-input', value: a?.note || '', placeholder: '邮箱、用途等，方便辨认', maxLength: 500 }),
    field('收验证码链接（可选，加密保存）', { id: 'verification-url-input', placeholder: a?.verificationConfigured ? '已保存，留空保留；输入新链接替换' : 'https://...', maxLength: 4096 }),
    el('p', 'dialog-info', '只需要填写一个名称。密码和验证码直接在 Muse 网页中输入。')];
  const profile = a?.profile || { role: '', skills: [], instructions: '', enabled: true, maxOpenTasks: 3 };
  const roleFields = el('details', 'settings-details'); roleFields.append(el('summary', '', '高级设置 · 工作要求与自动分配'),
    field('职责 / 用途', { id: 'account-role', value: profile.role, maxLength: 100, placeholder: '例如：资料调研、文案写作、编程开发' }),
    field('能力标签（用逗号分隔）', { id: 'account-skills', value: profile.skills.join('，'), maxLength: 1000, placeholder: '例如：调研，检索，research', help: '这是你设定的分工，AI 根据这些标签挑选账号。' }),
    field('工作要求（每次任务自动附加）', { id: 'account-instructions', value: profile.instructions, maxLength: 4000, textarea: true, placeholder: '例如：给出可核对的来源，区分事实和推测。' }),
    field('自动分配的待办上限', { id: 'account-capacity', value: String(profile.maxOpenTasks), help: '达到上限后，AI 自动分配会选择其他账号。明确指定账号的单条任务仍可排队。' }),
    checkField('接收并执行任务', 'account-enabled', profile.enabled));
  roleFields.querySelector('#account-capacity').type = 'number'; roleFields.querySelector('#account-capacity').min = '1'; roleFields.querySelector('#account-capacity').max = '50'; fields.push(roleFields);
  if (!a) fields.unshift(selectField('网站', 'account-platform', model.platforms.map(p => ({ value: p.id, name: p.name })), 'muse'));
  if (a) {
    const check = el('label', 'checkbox-field'), input = el('input'); input.type = 'checkbox'; input.id = 'account-confirmed'; input.checked = a.confirmed;
    check.append(input, el('span', '', '已登录可用（自动随 Muse 会话更新，也可手动调整）')); fields.push(check);
    if (a.verificationConfigured) fields.push(checkField('清除已保存的验证码链接', 'clear-verification', false));
    const remove = el('button', 'danger-link'); remove.type = 'button'; remove.append(icon('trash'), document.createTextNode('删除这个账号…')); remove.onclick = () => openDeleteAccount(a); fields.push(remove);
  }
  showDialog(a ? '编辑账号' : '添加 Muse 账号', fields, async () => {
    const data = { name: $('#account-name-input').value, note: $('#account-note-input').value, verificationURL: $('#verification-url-input').value, clearVerificationLink: $('#clear-verification')?.checked === true, profile: { role: $('#account-role').value, skills: $('#account-skills').value.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean), instructions: $('#account-instructions').value, enabled: $('#account-enabled').checked, maxOpenTasks: Number($('#account-capacity').value) }, ...(!a ? { platformId: $('#account-platform').value } : {}) };
    model = await call(a ? 'update' : 'add', a ? { ...data, id: a.id, confirmed: $('#account-confirmed').checked } : data);
    if (!a) { taskPanel = false; } render(); toast(a ? '账号信息已保存' : '账号空间已创建，请在右侧网页登录');
  }, a ? '保存修改' : '创建并打开').catch(err => toast(err.message, true));
}
function openDeleteAccount(a) {
  showDialog('删除账号', [el('p', 'dialog-info', `删除“${a.name}”及其本地 Cookie、网站存储和会话备份。此操作不会删除 Muse 网站上的账号。需要使用时必须重新登录。`)],
    async () => { model = await call('remove', a.id); render(); toast('账号及其登录数据已删除'); }, '删除账号', true).catch(err => toast(err.message, true));
}
function openDeletePrompt(p) {
  showDialog('删除常用指令', [el('p', 'dialog-info', `删除“${p.title}”？`)], async () => { model = await call('prompt-delete', p.id); render(); }, '删除指令', true).catch(err => toast(err.message, true));
}
$('#add-account').onclick = () => openAccount(); $('#first-account').onclick = () => openAccount(); $('#search').oninput = render;
$('#import-accounts').onclick = () => showDialog('批量导入账号', [field('一行一个账号', { id: 'account-import-text', textarea: true, maxLength: 1000000, placeholder: '邮箱----收验证码链接', help: '保留邮箱中的 + 别名。重复导入会更新同一账号的收码链接，保留其登录态。链接加密保存，不会放入备注或账号列表接口。' })], async () => { const result = await call('import-accounts', $('#account-import-text').value); $('#account-import-text').value = ''; render(); toast(`导入完成：新增 ${result.added}，更新 ${result.updated}`); }, '导入账号').catch(err => toast(err.message, true));
$('#verification').onclick = () => perform(() => call('open-verification', model.activeId));
$('#open-studio').onclick = () => perform(async () => {
  const res = await call('open-studio');
  toast(res.online ? `已在浏览器打开视频创作台：${res.url}` : `已尝试打开 ${res.url}（若尚未启动创作台，请先运行 museAPI-video/start-with-manager.ps1）`);
});
$('#settings').onclick = () => {
  const platformId = active()?.platformId || 'muse', platform = model.platforms.find(p => p.id === platformId);
  const contents = [selectField('网站配置', 'settings-platform', model.platforms.map(p => ({ value: p.id, name: p.name })), platformId), field('网页入口', { id: 'website-input', value: platform?.url || model.website, maxLength: 2048, help: '修改后点击首页按钮应用；该网站的账号登录数据继续保留。' })];
  const addWebsite = el('button', 'text-button', '新增网站配置…'); addWebsite.onclick = openPlatform; contents.push(addWebsite);
  const apiDetails = el('details', 'settings-details'), apiSummary = el('summary', '', '外部 AI 接入（API / MCP）'); apiDetails.append(apiSummary);
  const enabled = checkField('启用本地 API，仅监听 127.0.0.1', 'api-enabled', model.automation.enabled);
  const allow = checkField('允许自动点击网页发送按钮', 'allow-submit', model.automation.allowSubmit);
  const autoApprove = checkField('自动单次审批 Muse 工具权限请求（拦截高危操作）', 'api-auto-approve', model.automation.autoApprove !== false);
  const maxConc = field('最大并发执行账号数（1–10）', { id: 'api-max-concurrency', value: String(model.automation.maxConcurrency || 5), maxLength: 2, help: '多账号并行等待回答的数量上限，默认 5。' });
  maxConc.querySelector('input').type = 'number'; maxConc.querySelector('input').min = '1'; maxConc.querySelector('input').max = '10';
  const promptModeField = selectField('自动交付提示词策略', 'api-prompt-mode', [
    { value: 'auto', name: '智能模式（Muse 用自然提示词，其他网站用标记边界）' },
    { value: 'natural', name: '纯自然提示词（避免触发 Muse 安全拒答）' },
    { value: 'marked', name: '强制边界标记（兼容旧版自定义网站）' }
  ], model.automation.promptMode || 'auto');
  const studioUrlField = field('视频创作台地址（museAPI-video）', { id: 'api-studio-url', value: model.automation.studioUrl || 'http://127.0.0.1:8787', maxLength: 2048, help: `兼容接口地址：${model.api?.compatBaseUrl || 'http://127.0.0.1:17462/compat/muse2api'}（使用同一 API 令牌，无需导出 Cookie）` });
  apiDetails.append(enabled, field('API 端口', { id: 'api-port', value: String(model.automation.port), maxLength: 5 }), allow, autoApprove, maxConc, promptModeField, studioUrlField, el('p', 'dialog-info', '默认准备模式只填入提示词。网页输入和发送规则在下方配置；任务与账号管理通过带令牌的本地接口调用。'));
  const copy = el('button', 'secondary', '复制 API 令牌'); copy.onclick = () => call('copy-api-key').then(() => toast('API 令牌已复制，请保存到 AI 客户端配置')).catch(err => toast(err.message, true)); apiDetails.append(copy);
  const mcp = el('button', 'secondary', '复制 MCP 接入配置'); mcp.onclick = () => call('copy-mcp-config').then(() => toast('已复制配置，含本机路径和 API 令牌。粘贴到可信的 AI 客户端。')).catch(err => toast(err.message, true)); apiDetails.append(mcp, el('p', 'dialog-info', '先启用 API 并保存，再复制 MCP 配置。AI 可识别账号职责、预览批量分配、读取最近对话和查询任务状态。'));
  contents.push(apiDetails);
  const rules = el('details', 'settings-details'); rules.append(el('summary', '', '网页操作规则（自动化适配）'), field('输入框 CSS 选择器', { id: 'composer-selector', value: platform?.adapter?.composerSelector || '', placeholder: '例如 textarea[data-testid="prompt"]', maxLength: 1000 }), field('发送按钮 CSS 选择器', { id: 'submit-selector', value: platform?.adapter?.submitSelector || '', placeholder: '例如 button[data-testid="send"]', maxLength: 1000 }), el('p', 'dialog-info', '应在真实登录后的网页确认选择器。留空时，任务会提示需要配置，不会猜测并提交。')); contents.push(rules);
  const checkRules = el('button', 'secondary', '检测当前网页（不发送）'), ruleStatus = el('p', 'dialog-info'); ruleStatus.setAttribute('aria-live', 'polite'); checkRules.onclick = async () => { checkRules.disabled = true; try { const r = await call('adapter-check', { platformId: $('#settings-platform').value, composerSelector: $('#composer-selector').value, submitSelector: $('#submit-selector').value }); ruleStatus.textContent = r.composerAvailable ? `已找到输入框。${r.sendAvailable ? '发送按钮可用。' : '空草稿时发送按钮可能尚未显示。'}` : '没有找到输入框，请先登录并检查网页规则。'; } catch(e) { ruleStatus.textContent = e.message; } finally { checkRules.disabled = false; } }; rules.append(checkRules, ruleStatus);
  contents.push(el('p', 'dialog-info', '本地数据目录'), el('span', 'data-path', model.dataPath));
  contents.push(el('p', 'dialog-info', '升级自动备份目录'), el('span', 'data-path', model.backupPath || ''), el('p', 'dialog-info', '程序与账号数据分开保存。升级会先备份全部账号数据，继续沿用同一账号 UUID 与浏览器目录。不要删除数据目录；网站使登录令牌失效时仍需重新验证。'));
  const checkComposer=el('button','secondary','检测 Muse 派单输入框（不发送）');
  const composeStatus=el('p','dialog-info');composeStatus.setAttribute('aria-live','polite');
  checkComposer.onclick=async()=>{
    checkComposer.disabled=true;
    try{
      const r=await call('claim-composer-check',{platformId:$('#settings-platform').value,composerSelector:$('#composer-selector').value});
      composeStatus.textContent=r.reason+(Number.isInteger(r.matches)?'（匹配 '+r.matches+' 个）':'');
    }catch(e){composeStatus.textContent=e.message;}
    finally{checkComposer.disabled=false;}
  };
  rules.append(el('p','dialog-info','上面的发送按钮规则仅用于普通任务。Muse GitHub 派单在执行窗口核对输入框后按一次回车。'),checkComposer,composeStatus);
  const open = el('button', 'secondary'); open.append(icon('folder'), document.createTextNode('打开数据目录')); open.onclick = () => call('open-data').catch(err => toast(err.message, true)); contents.push(open);
  contents.push(el('p', 'dialog-info', '登录态会随 Cookie 变化、账号切换和正常退出自动保存。网站登录过期或主动退出登录后，需要再次验证。'));
  showDialog('设置', contents, async () => { model = await call('settings', { platformId: $('#settings-platform').value, website: $('#website-input').value, adapter: { composerSelector: $('#composer-selector').value, submitSelector: $('#submit-selector').value }, automation: { enabled: $('#api-enabled').checked, port: Number($('#api-port').value), allowSubmit: $('#allow-submit').checked, autoApprove: $('#api-auto-approve').checked, maxConcurrency: Number($('#api-max-concurrency').value) || 5, promptMode: $('#api-prompt-mode').value, studioUrl: $('#api-studio-url').value } }); render(); toast('网站与 AI 接入设置已保存'); }).then(() => {
    if ($('#settings').dataset.focusSend) {
      delete $('#settings').dataset.focusSend;
      apiDetails.open=true;
      $('#allow-submit').focus();
      $('#allow-submit').scrollIntoView({block:'center'});
    }
    $('#settings-platform').onchange = () => { const p = model.platforms.find(p => p.id === $('#settings-platform').value); $('#website-input').value = p.url; $('#composer-selector').value = p.adapter?.composerSelector || ''; $('#submit-selector').value = p.adapter?.submitSelector || ''; };
  }).catch(err => toast(err.message, true));
};
function checkField(label, id, value) { const check = el('label', 'checkbox-field'), input = el('input'); input.type = 'checkbox'; input.id = id; input.checked = value; check.append(input, el('span', '', label)); return check; }
function selectField(label, id, options, value) { const field = el('label', 'field', label), select = el('select'); select.id = id; for (const item of options) { const option = el('option', '', item.name); option.value = item.value; select.append(option); } select.value = value || options[0]?.value || ''; field.append(select); return field; }
function openPlatform() {
  showDialog('新增网站配置', [field('网站名称', { id: 'platform-name', maxLength: 100, placeholder: '例如：其他 AI 网站' }), field('HTTPS 网页入口', { id: 'platform-url', maxLength: 2048, placeholder: 'https://...' })], async () => { model = await call('platform-add', { name: $('#platform-name').value, url: $('#platform-url').value }); render(); toast('网站配置已添加，创建账号时可选择'); }).catch(err => toast(err.message, true));
}
const taskNames = { pending: '等待执行', running: '执行中', waiting_response:'正在收集结果', ready: '已填入 · 待发送', needs_attention: '需要处理', submitted: '已提交 · 待确认', completed: '已完成', cancelled: '已取消', failed: '执行失败' };
// Link only the exact dispatch. A subsequent attempt may reuse the same path.
function claimPairs(tasks) {
  const notices = tasks.filter(t=>t.source==='github-claim-notice');
  const byId = new Map(notices.map(t=>[t.id,t]));
  const byTitle = new Map(notices.map(t=>[t.title,t]));
  const pairs = new Map();
  for (const controller of tasks) {
    if (controller.source!=='github-claim-controller') continue;
    const d = controller.claimDispatch;
    const job = d?.managerTaskId ? byId.get(d.managerTaskId) : d?.noticeId && byTitle.get(d.noticeId);
    if (job && (!d.noticeId || job.title===d.noticeId)) {
      pairs.set(controller.id,job);
      pairs.set(job.id,controller);
    }
  }
  return pairs;
}
const claimTime = new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
function hasClaimReceipt(job) {
  return job?.claimReceipt?.state==='claimed' && job.claimReceipt.noticeId===job.title;
}
function noticeWaitLabel(t) {
  return t?.status==='pending' && t.noticeWait
    ? ({busy:'等待会话空闲',loading:'正在唤醒 Muse',github:'等待 GitHub 核对'}[t.noticeWait.kind] || '等待自动复查') : '';
}
function claimProgress(t, linked, open) {
  const controller = t.source==='github-claim-controller' ? t : linked;
  const job = t===controller ? linked : t;
  const dispatch = controller?.claimDispatch;
  const assignment = job?.claimAssignment;
  const run = job?.execution || {};
  const receipt = hasClaimReceipt(job)
    ? job.claimReceipt : !job && dispatch?.state==='claimed' ? dispatch : null;
  const failed = task=>['failed','needs_attention'].includes(task?.status);
  const transferError = dispatch?.error || (['submission-uncertain','already-queued-or-uncertain','manager-record-unavailable'].includes(dispatch?.state) && !job && (controller.message || '未能核对原通知记录'));
  const error = failed(controller) ? '主控撰写' : transferError ? '提交核对与转发' : !failed(job) ? null
    : run.verifiedNotice ? '收集回复' : run.enterAttemptedAt || job.errorCode==='SUBMISSION_UNCONFIRMED' ? '网页确认'
    : run.draftVerifiedAt ? '回车发送' : '草稿核对';
  const problem = failed(controller) || transferError ? controller : job;
  const cancelled = (job || controller).status==='cancelled';
  const networkRouted=dispatch?.state==='network-routed';
  const skipped = !!job?.noticeSkipped || (!job && (receipt || dispatch?.state==='not-pending'||networkRouted));
  const archived = !job && dispatch?.managerTaskId && !receipt;
  const inactive = cancelled || skipped || error || archived;
  const status = noticeWaitLabel(job) || (job?.noticeSkipped ? '已跳过提醒 · '+job.noticeSkipped.taskStatus : '') || (error ? error+'需处理' : cancelled ? '已取消' : receipt?.resultConfirmedAt ? '结果已回写'
    : receipt?.completedAt ? '任务已完成，待核对回写' : receipt ? '已领单'+(receipt.taskStatus?' · '+receipt.taskStatus:'')
    : networkRouted ? '指定互联 · 未发网页通知' : skipped ? '任务非待领' : archived ? '原通知记录不可用'
    : !job ? controller.status==='completed' ? '核对提交中' : '主控撰写中'
    : job.status==='completed' && !run.verifiedNotice ? '送达未核实'
    : run.verifiedNotice ? '等待领单回执' : run.enterAttemptedAt ? '等待网页确认'
    : run.draftVerifiedAt ? '等待发送' : job.status==='pending' ? '通知已排队' : '准备草稿');
  const details = el('details','task-requirements claim-progress');
  details.open = open;
  details.append(el('summary',error?'claim-error':'','派单进度 · '+status));
  // Archived queues can contain hundreds of tasks. Only build visible steps.
  if (open) appendStages();
  else details.addEventListener('toggle',appendStages,{once:true});
  return details;
  function appendStages() {
    const taskPath = assignment?.task || controller?.claimController?.task;
    if (taskPath) details.append(el('p','',taskPath));
    const stages = el('ol');
    function step(label, done, at, confirmed, pending='等待中') {
      const blocked = label===error;
      const row = el('li',blocked?'claim-error':done?'claim-done':'');
      const state = blocked ? '需要处理' : done ? confirmed : pending==='等待中' && inactive ? '跳过' : pending;
      row.append(el('span','',label),el('span','',state));
      const stamp = blocked ? problem.updatedAt : at;
      if (stamp && Number.isFinite(Date.parse(stamp))) {
        const time = el('time','',claimTime.format(new Date(stamp)));
        time.dateTime=stamp; row.append(time);
      }
      if (blocked) row.append(el('span','claim-reason',transferError || problem.message || '请检查任务详情'));
      stages.append(row);
    }
    const unverified = '未核实';
    const attempted = !job?.noticeSkipped && (run.enterAttemptedAt || run.verifiedNotice || receipt);
    step('主控撰写',controller?.completedAt,controller?.completedAt,'本地已完成',controller?'等待中':'跳过 · 无关联记录');
    step('提交核对与转发',assignment?.checkedAt,assignment?.checkedAt,'提交已核对',job || receipt ? unverified : '等待中');
    step('接收派单',job,job?.createdAt,'已入队',archived ? unverified : '等待中');
    step('草稿核对',run.draftVerifiedAt,run.draftVerifiedAt,'已核对',job && attempted ? unverified : '等待中');
    step('回车发送',run.enterAttemptedAt,run.enterAttemptedAt,'已按回车',job && !skipped && (run.verifiedNotice || receipt) ? unverified : '等待中');
    step('会话消息',run.messageSeenAt,run.messageSeenAt,'已出现',job && !skipped && (run.verifiedNotice || receipt || error==='网页确认') ? unverified : '等待中');
    step('网页确认',run.verifiedNotice,run.verifiedNotice && job.submittedAt,'已送达',job && !skipped && receipt ? unverified : '等待中');
    if (error==='收集回复') step('收集回复');
    step('GitHub 回执',receipt,receipt?.checkedAt,'已领单',attempted && !cancelled ? '待回执' : '等待中');
    step('子 Muse 执行',receipt?.completedAt,receipt?.completedAt,'已完成',receipt?.taskStatus || '等待中');
    step('结果回写',receipt?.resultConfirmedAt,receipt?.resultConfirmedAt,'已回写',receipt?.completedAt ? unverified : '等待中');
    details.append(stages);
  }
}
let queueScope='all';
function queueGroup(task){
  if (['completed','cancelled'].includes(task.status))return 'ended';
  if (['running','waiting_response'].includes(task.status))return 'working';
  return task.status==='pending'?'waiting':'review';
}
$('#queue-states').onclick=e=>{
  const target=e.target.closest('[data-scope]');
  if(target){queueScope=target.dataset.scope;renderTasks();}
};
function renderTasks() {
  const team = teamTab === 'accounts';
  $('#queue-controls').hidden=team;
  $('#tasks-tab').setAttribute('aria-selected', String(!team)); $('#team-tab').setAttribute('aria-selected', String(team));
  $('#tasks-tab').tabIndex = team ? -1 : 0; $('#team-tab').tabIndex = team ? 0 : -1;
  $('#task-list').hidden = team; $('#team-list').hidden = !team; $('#task-filter-label').hidden = team; $('#apply-roles').hidden = !team; $('#archive-tasks').hidden = team;
  $('#api-status').textContent = model.api?.running ? `AI 接口已启用 · ${model.api.baseUrl}${model.automation?.autoApprove !== false ? ' · 权限自动单次审批已开' : ''}` : 'AI 接口未启用 · 可在设置中开启';
  $('#new-task').disabled = !model.accounts.length;
  $('#batch-tasks').disabled = !model.accounts.length;
  if (team) { renderTeam(); return; }
  const filter = $('#task-filter'); filter.replaceChildren(); for (const item of [{ id: '', name: '全部账号' }, ...model.accounts]) { const option = el('option', '', item.name); option.value = item.id; filter.append(option); } filter.value = taskFilter;
  const expanded = new Set(Array.from(document.querySelectorAll('#task-list .claim-progress[open]'),panel=>panel.closest('.task-row').dataset.id));
  const pairs = claimPairs(model.tasks || []);
  $('#task-list').replaceChildren();
  const matching = (model.tasks || []).filter(t => !taskFilter || t.accountId === taskFilter);
  for(const b of $('#queue-states').children){
    const scope=b.dataset.scope;
    b.setAttribute('aria-pressed',String(queueScope===scope));
    b.querySelector('b').textContent=scope==='all'?matching.length:matching.filter(t=>queueGroup(t)===scope).length;
  }
  const filtered = matching.filter(t=>queueScope==='all'||queueGroup(t)===queueScope);
  if (!filtered.length) $('#task-list').append(el('div', 'task-empty', queueScope==='all'?'暂无本机执行记录。':'当前筛选下没有任务。'));
  for (const t of [...filtered].reverse()) {
    const row = el('article', 'task-row'); row.dataset.id = t.id;
    row.dataset.group=queueGroup(t);
    const heading = el('div', 'task-heading');
    const titleWrap = el('div', '');
    const titleEl = el('h3', '', t.title);
    titleWrap.append(titleEl);
    const badges = el('span', 'task-badges');
    if (t.kind === 'video') badges.append(el('span', 'task-badge kind-video', '视频'));
    else if (t.kind === 'image') badges.append(el('span', 'task-badge kind-image', '图片'));
    if (t.source === 'studio') badges.append(el('span', 'task-badge src-studio', '视频创作台'));
    else if (t.source === 'deepseek') badges.append(el('span', 'task-badge src-deepseek', 'DeepSeek'));
    else if (t.source === 'manager-chat') badges.append(el('span', 'task-badge', t.chatRoomId ? '群聊 · '+t.chatRoomName : '单聊'));
    if (badges.childNodes.length) titleEl.append(badges);
    const checkingNotice = t.source==='github-claim-notice' && !t.execution?.verifiedNotice &&
      ['sending','verifying_notice'].includes(t.execution?.stage);
    const stateLabel = hasClaimReceipt(t) ? 'GitHub 已领单'
      : t.noticeSkipped ? '已跳过提醒' : noticeWaitLabel(t) ? noticeWaitLabel(t)
      : checkingNotice && t.status==='waiting_response' ? '正在核对送达'
      : checkingNotice && t.errorCode==='SUBMISSION_UNCONFIRMED' && t.status==='needs_attention' ? '未确认送达'
      : (t.kind === 'video' || t.kind === 'image') && t.status === 'waiting_response' && t.progress
      ? `${taskNames[t.status]} ${t.progress}%`
      : (taskNames[t.status] || t.status);
    heading.append(titleEl, el('span', 'task-state state-' + t.status, stateLabel));
    const account = model.accounts.find(a => a.id === t.accountId);
    const blocked = t.status === 'pending' && new Date(t.scheduledAt).getTime() <= Date.now() && model.tasks.some(o=>o.accountId===t.accountId && ['running','waiting_response','ready','submitted','needs_attention'].includes(o.status));
    row.append(heading, el('p', 'task-meta', `${account?.name || '账号已删除'} · ${account?.profile?.role || '未设定职责'} · ${date(t.scheduledAt)} · ${t.mode === 'execute' ? '自动执行并收集结果' : t.mode === 'submit' ? '自动提交' : '准备提示词'}`), el('p', 'task-prompt', t.prompt), el('p', 'task-message', blocked ? '等待该账号现有草稿或任务确认后执行' : t.message));
    if (['github-claim-controller','github-claim-notice'].includes(t.source)) row.append(claimProgress(t,pairs.get(t.id),expanded.has(t.id)));
    if (t.assignmentReason) row.append(el('p', 'assignment-reason', '分配理由：' + t.assignmentReason));
    if (t.instructions) { const requirements = el('details', 'task-requirements'); requirements.append(el('summary', '', '本次附加的工作要求'), el('p', 'task-prompt', t.instructions)); row.append(requirements); }
    if (t.result) row.append(el('p', 'task-result', '任务结果：' + t.result));
    else if(t.partialResult) { const progress=el('details','task-requirements'); progress.append(el('summary','','查看当前进度'),el('p','task-prompt',t.partialResult));row.append(progress); }
    const actions = el('div', 'task-actions');
    if (t.mediaResult?.path) {
      const playBtn = el('button', 'secondary', t.mediaResult.kind === 'video' ? '播放视频' : '查看图片');
      playBtn.onclick = () => perform(async () => { await call('open-media', t.mediaResult.path); });
      const revealBtn = el('button', 'secondary', '定位文件');
      revealBtn.onclick = () => perform(async () => { await call('reveal-media', t.mediaResult.path); });
      actions.append(playBtn, revealBtn);
    }
    if (account) { const open = el('button', 'secondary', '打开账号'); open.onclick = () => perform(async () => { taskPanel = false; await syncOverlay(); model = await call('select', t.accountId); render(); }); actions.append(open); }
    if (account && t.mode === 'execute' && ['waiting_response', 'needs_attention', 'failed'].includes(t.status)) { const workerBtn = el('button', 'secondary', '打开执行窗口'); workerBtn.onclick = () => perform(async () => { await call('open-worker', t.accountId); }); actions.append(workerBtn); }
    if (account && t.execution?.conversationURL && (t.source!=='github-claim-notice'||t.execution?.verifiedNotice?.url===t.execution.conversationURL)) { const chatBtn = el('button', 'secondary', '查看原对话'); chatBtn.onclick = () => perform(async () => { taskPanel = false; await syncOverlay(); model = await call('open-task-chat', t.id); render(); }); actions.append(chatBtn); }
    if (['needs_attention', 'failed', 'ready'].includes(t.status)) { const retry = el('button', 'secondary', checkingNotice?'重新核对（不重发）':'重试'); retry.onclick = () => perform(async () => { model = await call('task-action', { id: t.id, action: 'retry' }); render(); }); actions.append(retry); }
    if (['ready', 'submitted', 'needs_attention'].includes(t.status)) { const complete = el('button', 'secondary', '确认完成'); complete.onclick = () => perform(async () => { model = await call('task-action', { id: t.id, action: 'complete' }); render(); }); actions.append(complete); }
    if (['pending', 'running', 'waiting_response', 'needs_attention', 'ready', 'failed'].includes(t.status)) { const cancel = el('button', 'text-button', ['running', 'waiting_response'].includes(t.status) ? '停止' : '取消'); cancel.onclick = () => perform(async () => { model = await call('task-action', { id: t.id, action: 'cancel' }); render(); }); actions.append(cancel); }
    row.append(actions); $('#task-list').append(row);
  }
}
function renderTeam() {
  const list = $('#team-list'); list.replaceChildren();
  list.append(el('p', 'team-intro', '职责和标签是可修改的工作分工。AI 可以结合它们、当前队列和网页最近对话，选择合适账号。'));
  if (!model.accounts.length) { list.append(el('p', 'task-empty', '先添加并登录账号，再设置各自职责。')); return; }
  for (const a of model.accounts) {
    const row = el('article', 'team-row'); row.dataset.id = a.id;
    const identity = el('div', 'team-identity');
    identity.append(el('h3', '', a.profile?.role || '尚未设定职责'), el('p', 'team-email', a.name));
    if (typeof a.quota?.weekly_used_pct === 'number') {
      const left = Math.max(0, 100 - a.quota.weekly_used_pct);
      identity.append(el('span', 'quota-pill', `周额度剩余 ${left}%${a.quota.weekly_reset ? ' · 重置 ' + a.quota.weekly_reset : ''}`));
    }
    const balance = fixedBalance(a.quota);
    if (balance) identity.append(el('span', 'fixed-balance', ['固定额度 ' + balance, fixedExpiry(a.quota)].filter(Boolean).join(' · ')));
    if (a.quota?.checked_at) identity.append(el('small', 'team-email', '上次读取 ' + date(a.quota.checked_at)));
    if (a.healthStatus === 'restricted') {
      identity.append(el('span', 'status-pill restricted', '受限 / 异常已跳过'));
    } else if (a.cooldown?.cooling) {
      identity.append(el('span', 'status-pill cooling', `冷却中 · 剩 ${Math.ceil(a.cooldown.remainingSeconds / 60)} 分钟`));
    } else if (a.quotaEval?.depleted) {
      identity.append(el('span', 'status-pill depleted', '周额度已耗尽'));
    }
    const skills = el('div', 'team-skills'); skills.append(el('p', '', (a.profile?.skills || []).join(' · ') || '编辑职责后，AI 可按标签选择这个账号。'), el('p', 'team-availability' + (a.availability?.canAssign === false ? ' warn' : ''), a.availability?.reason || '等待配置'));
    const current = (model.tasks || []).filter(t=>t.accountId===a.id && !['completed','cancelled'].includes(t.status));
    const work = el('div', 'team-work'); work.append(el('strong', '', `${a.workload?.open || 0} 条待办`), el('p', '', current.length ? current.slice(0,2).map(t=>`${taskNames[t.status]}：${t.title}`).join('\n') : '暂无已分配任务'));
    const actions = el('div', 'team-actions');
    const edit = el('button', 'secondary', '编辑职责'); edit.setAttribute('aria-label', `编辑职责 ${a.name}`); edit.onclick=()=>openAccount(a);
    const quotaBtn = el('button', 'secondary', '刷新额度');
    quotaBtn.onclick = () => perform(async () => {
      const res = await call('check-quota', { accountId: a.id, force: true });
      model = res.state;
      render();
      const q = res.quota;
      if (q.busy || q.cached) return toast(a.name + ' · ' + (q.busyReason || '未取得新读数') + '，显示上次记录', true);
      toast(a.name + (Number.isFinite(q?.weekly_used_pct) ? ' 周额度剩余 ' + Math.max(0, 100 - q.weekly_used_pct) + '%' : ' 周额度未获取') + (fixedBalance(q) ? ' · 固定 ' + fixedBalance(q) : ''));
    });
    actions.append(edit, quotaBtn);
    if (a.healthStatus === 'restricted' || a.cooldown?.cooling || a.healthStatus === 'auth_expired') {
      const resetBtn = el('button', 'secondary', '解除冷却');
      resetBtn.onclick = () => perform(async () => { model = await call('reset-account-health', a.id); render(); toast(`已重置「${a.name}」的冷却与异常状态`); });
      actions.append(resetBtn);
    }
    const inspect = el('button', 'text-button', '查看任务'); inspect.onclick=()=>{taskFilter=a.id;queueScope='all';teamTab='tasks';renderTasks();};
    actions.append(inspect);
    row.append(identity,skills,work,actions);list.append(row);
  }
}
function roleOptions() { return [{ value: '', name: '按提示词与负载选择' }, ...[...new Set(model.accounts.map(a=>a.profile?.role).filter(Boolean))].map(role=>({value:role,name:role}))]; }
async function openBatch() {
  let nextIndex = 0, preview = null, revision = 0;
  const rows = el('div', 'batch-rows'), schedule = field('统一执行时间（可选，留空立即执行）', { id:'batch-scheduled' }); schedule.querySelector('input').type='datetime-local';
  const mode = selectField('执行方式', 'batch-mode', [{value:'execute',name:'自动完成并收集结果'},{value:'prepare',name:'只准备草稿'},{value:'submit',name:'只发送，不收集结果'}], model.automation.allowSubmit?'execute':'prepare');
  const previewBox = el('div','batch-preview');previewBox.setAttribute('aria-live','polite');
  const previewButton = el('button','secondary','预览分配'), addRow = el('button','text-button','添加一条不同任务');
  const requestId = crypto.randomUUID();
  const invalidate = () => { revision++; preview = null; previewBox.replaceChildren(); $('#confirm').disabled = true; };
  const renumber = () => [...rows.children].forEach((row, i) => row.querySelector('h3').textContent = `任务 ${i+1}`);
  function add() {
    const index=nextIndex++, row=el('section','batch-row');row.dataset.index=index;
    const heading=el('div','batch-row-heading');heading.append(el('h3','',`任务 ${index+1}`));const remove=el('button','text-button','移除');remove.onclick=()=>{row.remove();renumber();invalidate();};heading.append(remove);
    const choices=el('div','batch-choices');choices.append(selectField('账号','batch-account-'+index,[{value:'',name:'自动选择合适账号'},...model.accounts.map(a=>({value:a.id,name:`${a.profile?.role || '未分工'} · ${a.name}`}))],''),selectField('用途','batch-type-'+index,roleOptions(),''));
    row.append(heading,choices,field('任务内容',{id:'batch-prompt-'+index,textarea:true,maxLength:20000,placeholder:'给这个账号的具体任务；每一行可以不同。'}));row.addEventListener('input',invalidate);row.addEventListener('change',invalidate);rows.append(row);renumber();invalidate();
  }
  const read = () => { const scheduledAt=$('#batch-scheduled').value?new Date($('#batch-scheduled').value).toISOString():undefined;return [...rows.children].map(row=>{const i=row.dataset.index;return{prompt:$('#batch-prompt-'+i).value,accountId:$('#batch-account-'+i).value || undefined,taskType:$('#batch-type-'+i).value,mode:$('#batch-mode').value,...(scheduledAt?{scheduledAt}:{})};}); };
  addRow.onclick=add;schedule.addEventListener('input',invalidate);mode.addEventListener('change',invalidate);
  previewButton.onclick=async()=>{const requestedRevision=revision;const current=()=>requestedRevision===revision&&$('#dialog').open&&rows.isConnected;previewButton.disabled=true;try { const jobs=read(), plan=await call('task-plan',{tasks:jobs});if(!current())return;previewBox.replaceChildren(el('h3','',plan.canDispatch?'分配预览':'有任务尚未找到可用账号'));for(const a of plan.assignments){const p=el('div','batch-preview-row');p.append(el('strong','',`任务 ${a.index+1} → ${a.accountName || '未分配'}`),el('p','',a.reason));previewBox.append(p);}preview=plan.canDispatch?{tasks:jobs.map((j,i)=>({...j,accountId:plan.assignments[i].accountId}))}:null;$('#confirm').disabled=!preview;} catch(e){if(current()){preview=null;previewBox.replaceChildren(el('p','form-error',e.message));$('#confirm').disabled=true;}}finally{previewButton.disabled=false;}};
  await showDialog('批量分配不同任务',[el('p','dialog-info','每条任务分别匹配职责与负载。先预览分配；所有任务都有可用账号才加入队列。'),rows,addRow,schedule,mode,previewButton,previewBox],async()=>{if(!preview)throw new Error('请先预览分配');const result=await call('task-batch',{requestId,tasks:preview.tasks});toast(`已分配 ${result.tasks.length} 条不同任务`);teamTab='tasks';taskFilter='';render();},'加入任务队列');
  $('#dialog').classList.add('batch-dialog');add();add();
}
$('#tasks-tab').onclick=()=>{teamTab='tasks';renderTasks();};$('#team-tab').onclick=()=>{teamTab='accounts';renderTasks();};
for(const id of ['tasks-tab','team-tab'])$('#'+id).onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const target=$('#'+(id==='tasks-tab'?'team-tab':'tasks-tab'));target.click();target.focus();}};
$('#task-filter').onchange=()=>{taskFilter=$('#task-filter').value;renderTasks();};
$('#ai-settings').onclick=()=>$('#settings').click();
async function openClaim() {
  const opts = await call('claim-options');
  const roles = [{value:'',name:'请选择'},...opts.roles.filter(o=>o.account).map(o=>({value:o.role,name:o.role+' · '+o.account}))];
  const config = el('button','secondary','设置角色与账号');
  config.onclick=()=>openClaimConfig(opts).catch(e=>toast(e.message,true));
  const tokenSettings=el('button','secondary','设置 GitHub 只读令牌');
  tokenSettings.onclick=()=>openClaimToken().catch(e=>toast(e.message,true));
  const mode = selectField('操作','claim-mode',[{value:'start',name:'从主控撰写任务并通知负责人'},{value:'send',name:'通知已写入 GitHub 的任务'},{value:'status',name:'查询该任务领单状态'}],'start');
  const brief = field('任务简述',{id:'claim-brief',textarea:true,maxLength:6500});
  const ref = field('提交 SHA',{id:'claim-ref',maxLength:40});
  const output = el('p','dialog-info','领单状态以 GitHub 任务卡上的回执为准。');
  output.setAttribute('aria-live','polite');
  const gw=opts.gitWatch || {};
  const gitText={disabled:'私有 Git 派单仓未启用',idle:'私有 Git 派单仓正在初始化',ready:gw.repository+'：已就绪，待重试 '+gw.pending+' 项',error:'私有 Git 派单仓暂停：'+gw.error}[gw.state];
  const iw=opts.issueWatch || {};
  const issueText={paused:'旧 Issue 自动派单已暂停',disabled:'Issue 自动派单未启用',idle:'Issue 自动派单正在初始化',baseline:'Issue #'+iw.issue+' 基线已建立，请现在发送新评论',watching:'Issue #'+iw.issue+' 正在监听，待重试 '+iw.pending+' 项',error:'Issue 监听失败：'+iw.error}[iw.state];
  const labels={
    'network-routed':'已指定 Muse 互联，跳过网页通知',
    'waiting-ready':'等待自动复查',pending:'待重试',queued:'通知已排队',claimed:'已领单',blocked:'无法通知',rejected:'身份已撤销',
    'confirming-delivery':'正在核对送达','sent-awaiting-claim':'网页已确认通知，待领单',
    'replied-awaiting-claim':'已回复，待 GitHub 领单回执','not-pending':'任务非待领',
    'submission-uncertain':'未确认送达','delivery-blocked':'发送受阻','not-queued':'未发送',
    'already-queued-or-uncertain':'已存在投递记录','manager-record-unavailable':'找不到原通知记录'
  };
  const records=el('details','task-requirements');
  const summary=el('summary','','连接与派单记录');
  records.append(summary,el('p','dialog-info','任务仓库：'+opts.repository));
  for(const line of [gitText,issueText])if(line)records.append(el('p','dialog-info',line));
  const tests=el('details','task-requirements');
  const alerts=[];
  if(gw.state==='error')alerts.push('派单仓连接异常');
  if(iw.state==='error')alerts.push('Issue 监听异常');
  for(const e of gw.recent || iw.recent || []){
    const status=labels[e.state] || '状态待核对';
    const row=el('p','dialog-info',e.task+' → '+e.member+'：'+status+(e.error?'（'+e.error+'）':''));
    if(/^tasks\/muse-dispatch-smoke-(?:\d+-)?\d{8}(?:-\d{4})?\.md$/.test(e.task)){
      tests.append(row);
    }else{
      records.append(row);
      if(e.error || ['blocked','rejected','submission-uncertain','delivery-blocked','manager-record-unavailable','not-queued'].includes(e.state))alerts.push(e.member+'：'+status);
    }
  }
  if(tests.childElementCount){
    tests.prepend(el('summary','','测试记录（'+tests.childElementCount+'）'));
    records.append(tests);
  }
  if(alerts.length)summary.append(el('span','form-error',' · '+(alerts.length===1?alerts[0]:alerts.length+' 项需处理')));

  const toggle = () => {
    const isStart = $('#claim-mode').value==='start';
    brief.hidden = !isStart; ref.hidden = isStart;
    $('#confirm').textContent = isStart?'启动主控':$('#claim-mode').value==='send'?'发送领单通知':'查询';
  };
  await showDialog('GitHub 派单',[config,tokenSettings,records,mode,
    selectField('本次主控','claim-controller',roles,''), selectField('本次负责人','claim-member',roles,''),
    field('任务路径',{id:'claim-task',placeholder:'tasks/任务卡.md',maxLength:170}),brief,ref,output],async()=>{
      const data = {task:$('#claim-task').value.trim(), controller:$('#claim-controller').value, member:$('#claim-member').value};
      if ($('#claim-mode').value==='start') {
        await call('claim-start',{...data,brief:$('#claim-brief').value});
        toast('已启动主控；完成提交后自动通知指定负责人');teamTab='tasks';taskFilter='';render();
      } else {
        const reply = await call('claim-submit',{...data,operation:$('#claim-mode').value,ref:$('#claim-ref').value.trim()});
        toast(reply.label);
      }
  },'启动主控');
  $('#claim-mode').onchange=toggle;toggle();
}
async function openClaimToken(){
  const current=await call('claim-token-status');
  const labels={saved:'已加密保存，可直接启动程序。',launch:'正在用启动时提供的令牌，尚未保存。',none:'尚未配置令牌。','invalid-launch':'启动令牌格式不正确。',unavailable:'当前无法读取 Windows 安全存储。',unreadable:'本机旧令牌无法读取，可替换或清除。'};
  const description=el('p','dialog-info',labels[current.state]||'当前状态未知。');
  const secret=field('GitHub 只读令牌',{id:'claim-token-input',placeholder:'粘贴 GitHub PAT',maxLength:432});
  const input=secret.querySelector('input');
  input.type='password';input.autocomplete='off';input.spellcheck=false;
  if(!current.canSave)input.disabled=true;
  const reset=el('button','secondary','清除本机令牌');
  reset.disabled=!current.hasSaved&&current.state!=='launch'&&current.state!=='invalid-launch';
  reset.onclick=async()=>{
    if(!window.confirm('清除本机保存的令牌，并停止在本次运行使用启动令牌？'))return;
    reset.disabled=true;$('#confirm').disabled=true;
    try{
      await call('claim-token-clear');input.value='';
      toast('本机令牌已清除，本次不再使用启动令牌');
      $('#dialog').close();
    }catch(e){reset.disabled=false;$('#confirm').disabled=!current.canSave;toast(e.message,true);}
  };
  await showDialog('设置 GitHub 只读令牌',[description,secret,el('p','dialog-info','使用仅限任务仓和派单仓读取权限的 GitHub PAT。Manager 用 Windows 安全存储保存在本机，不会显示已保存令牌。'),reset],async()=>{
    const token=input.value.trim();
    input.value='';
    await call('claim-token-save',{token});
    toast('令牌已加密保存，Manager 将立即重新读取 GitHub');
  },'加密保存');
  if(!current.canSave)$('#confirm').disabled=true;
}
async function openClaimConfig(opts, fromClaim = true) {
  const rows = opts.mappings.map((a,i)=>field(a.name,{id:'claim-role-'+i,value:a.role,maxLength:48,placeholder:'GitHub 任务卡角色名，例如诸葛或皮匠1'}));
  const back=el('button','secondary','返回 GitHub 派单');
  back.onclick=()=>openClaim().catch(e=>toast(e.message,true));
  await showDialog('绑定任务角色',[el('p','dialog-info','填写任务卡上的角色名，每个角色只绑定一个 Muse 账号。保存后自动加入团队看板并关联额度。留空不参与派单，已有任务仍按原负责人统计。'),...rows,...(fromClaim ? [back] : [])],async()=>{
    await call('claim-configure',opts.mappings.map((a,i)=>({id:a.id,role:$('#claim-role-'+i).value.trim()})));
    toast('已保存绑定，重新打开团队看板即可查看');
  });
}
$('#github-claim').onclick=()=>openClaim().catch(e=>toast(e.message,true));
$('#batch-tasks').onclick=()=>openBatch().catch(e=>toast(e.message,true));
$('#apply-roles').onclick=()=>perform(async()=>{const result=await call('profile-presets');toast(`已设置 ${result.assigned} 个账号的推荐职责，保留 ${result.preserved} 个已有分工`);});
const toolsMenu = $('#tools-menu');
toolsMenu.addEventListener('click', event => {
  if (event.target.closest('button')) toolsMenu.hidePopover();
}, true);
$('#bind-accounts').onclick = () => call('claim-options').then(opts => openClaimConfig(opts, false)).catch(err => toast(err.message, true));
$('#board-token').onclick = () => openClaimToken().catch(err => toast(err.message, true));

function showLegacyTools(expanded) {
  $('#legacy-tools').hidden = !expanded;
  $('#legacy-toggle').setAttribute('aria-expanded', String(expanded));
  if (!expanded) teamTab = 'tasks';
}
$('#legacy-toggle').onclick = () => {
  showLegacyTools($('#legacy-tools').hidden);
  renderTasks();
};
window.openExecutionLog = async (accountId = '') => {
  // Keep the embedded browser hidden when switching from the chat dialog.
  taskPanel = true;
  if ($('#network-hub').open) $('#network-hub').close();
  if ($('#chat-space').open) $('#chat-space').close();
  taskFilter = model.accounts.some(a => a.id === accountId) ? accountId : '';
  queueScope = 'all';
  showLegacyTools(false);
  try {
    await syncOverlay();
    render();
    $('#task-panel').scrollTop = 0;
    $('#task-back').focus();
  } catch (err) {
    taskPanel = false;
    render();
    syncOverlay().catch(() => {});
    toast(err.message, true);
  }
};
$('#tasks-button').onclick = () => window.openExecutionLog();
$('#task-back').onclick = () => {
  taskPanel = false;
  render();
  $('#tools-button').focus();
  syncOverlay().catch(err => toast(err.message, true));
};
$('#archive-tasks').onclick = () => perform(async () => {
  if (model.tasks.some(t => t.source === 'manager-chat' && ['completed','cancelled','failed'].includes(t.status)) &&
      !window.confirm('将清理执行队列中的已完成、取消和失败记录。聊天会保留在本机历史中。确认继续？')) return;
  model = await call('task-clear', { statuses: ['completed', 'cancelled', 'failed'] }); render(); toast('已清理已完成、取消和失败的历史任务'); });
$('#new-task').onclick = () => {
  const scheduled = field('执行时间（可选，留空立即执行）', { id: 'task-scheduled' }); scheduled.querySelector('input').type = 'datetime-local';
  showDialog('安排账号任务', [selectField('执行账号', 'task-account', [{value:'',name:'按用途和负载自动分配'},...model.accounts.map(a => ({ value: a.id, name: `${a.profile?.role || '未分工'} · ${a.name}` }))], ''), selectField('任务用途','task-type',roleOptions(),''), field('任务标题（可选）', { id: 'task-title', maxLength: 100 }), field('发送给 Muse 的提示词', { id: 'task-prompt', textarea: true, maxLength: 20000 }), scheduled, selectField('执行方式', 'task-mode', [{value:'execute',name:'自动完成并收集结果'},{ value: 'prepare', name: '只准备草稿' }, { value: 'submit', name: '只发送，不收集结果' }], model.automation.allowSubmit?'execute':'prepare')], async () => { model = await call('task-add', { accountId: $('#task-account').value || undefined, taskType:$('#task-type').value, title: $('#task-title').value || undefined, prompt: $('#task-prompt').value, scheduledAt: $('#task-scheduled').value ? new Date($('#task-scheduled').value).toISOString() : undefined, mode: $('#task-mode').value }); render(); toast('任务已加入队列'); }, '加入队列').catch(err => toast(err.message, true));
};
$('#add-prompt').onclick = () => showDialog('添加常用指令', [field('指令标题', { id: 'prompt-title', placeholder: '例如：整理创意方案', maxLength: 100 }), field('指令内容', { id: 'prompt-body', placeholder: '输入常用提示词…', textarea: true, maxLength: 10000 })],
  async () => { model = await call('prompt-save', { title: $('#prompt-title').value, body: $('#prompt-body').value }); render(); toast('常用指令已保存'); }).catch(err => toast(err.message, true));
for (const id of ['back', 'forward', 'reload', 'home']) $('#' + id).onclick = () => perform(() => call('navigate', id));
$('#retry').onclick = () => perform(() => call('navigate', 'reload'));
$('#save').onclick = () => perform(async () => { model = await call('save'); render(); toast('当前账号登录数据已保存'); });
for (const [id, delta] of [['zoom-out', -.1], ['zoom-in', .1], ['zoom-reset', 0]]) $('#' + id).onclick = () => perform(() => call('zoom', delta));
window.muse.onState(data => { if (data.activeId !== model.activeId) page = {}; model = data; render(); teamBoardUI.accountsChanged(); });
window.muse.onPage(data => { if (data.id === model.activeId) { page = data; render(); } });
window.muse.onNotice(message => toast(message, true));
call('state').then(data => { model = data; render(); }).catch(err => toast('无法读取账号列表：' + err.message, true));
