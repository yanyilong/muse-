'use strict';
const { app, BrowserWindow, WebContentsView, session, safeStorage, ipcMain, shell, dialog, Menu, clipboard } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { Store, atomicWrite, normalizeURL, isMuse } = require('./store');
const { LocalAPI } = require('./local-api');
const { prepareTask, clearTaskDraft } = require('./adapters');
const { AccountSecrets } = require('./account-secrets');
const { parseAccountImport, importAccounts } = require('./account-import');
const { protectUpgrade } = require('./data-backup');
const { workload, normalizeProfile, BLOCKING_STATUSES } = require('./account-profile');
const { observePage } = require('./observation');
const { responseSnapshot, collectResult, wirePrompt } = require('./response-adapter');
const { checkStopped, abortable } = require('./task-control');
const {
  buildVideoPrompt,
  buildImagePrompt,
  prepareReferenceFiles,
  cleanupTempDir,
  mediaStatusPending,
  mediaRefusalText,
  scrollChatToBottom,
  mediaSnapshot,
  collectSources,
  pickMatchingAttachment,
  extractMediaFromPage,
  serveMediaFile,
  listGeneratedMedia
} = require('./media-adapter');
const { readAccountQuota } = require('./quota-adapter');
const { createMuse2ApiCompat } = require('./muse2api-compat');
const { inspectMuseSessionCookies } = require('./session-check');
const { createLoginMonitor } = require('./login-monitor');
let loginMonitor, statusTimer;
// Only inspect an already loaded, same-origin account page. Return one bit,
// never the form contents. A blank/loading page does not indicate a logout.
async function checkLoginScreen(id) {
  const view = views.get(id), page = view?.webContents;
  if (!loginMonitor || !page || page.isDestroyed() || page.isLoading() || view.loadError || quitting) return;
  const url = page.getURL(), account = store.account(id);
  if (!account.confirmed || !isMuse(url) || !address(url,store.platform(account.platformId).url)) return;
  const login = await bounded(page.executeJavaScript(`(() => {
    const visible = selector => [...document.querySelectorAll(selector)].some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    if (visible('textarea, [contenteditable="true"], [role="log"]')) return false;
    const form = visible('form input[type="email"],form input[autocomplete="username"],form input[type="tel"],form input[type="password"]');
    return form && [...document.querySelectorAll('h1,h2,form button,[role="heading"]')].some(el =>
      el.getClientRects().length && /^(?:登录或创建账户|登录|登入|登录 Muse|Sign in to Muse|Log in or sign up|Log in|Sign in)$/i.test(el.innerText.trim()));
  })()`), 1800, '网页状态待核验');
  if (login && !quitting && views.get(id) === view && !page.isDestroyed() && !page.isLoading() && page.getURL() === url)
    loginMonitor.observe(id,'expired');
}
function startLoginMonitor() {
  loginMonitor = createLoginMonitor({
    getAccounts: () => store.get().accounts.filter(a => !deletingAccounts.has(a.id) && isMuse(store.platform(a.platformId).url)),
    async readLocal(id) {
      const rec = sessions.get(id);
      if (!rec || rec.deleted || quitting) return null;
      await rec.ready;
      await checkLoginScreen(id).catch(() => {});
      return inspectMuseSessionCookies(await rec.ses.cookies.get({}));
    },
    onChange(changes) {
      if (quitting) return;
      const expired = changes.filter(x => x.previous && x.previous !== x.state && x.state === 'expired');
      if (expired.length) {
        const names = store.get().accounts.filter(a => expired.some(e => e.id === a.id)).map(a => a.name);
        if (names.length) notice(names.join('、') + ' 的登录已失效，请打开账号重新登录');
      }
      if (!statusTimer) statusTimer = setTimeout(() => {
        statusTimer = null;
        if (!quitting) broadcast();
      }, 250);
    }
  });
  void loginMonitor.start();
}
function chatAccount(id) {
  const a = store.account(id);
  if (a.platformId !== 'muse' || !isMuse(store.platform(a.platformId).url)) throw Error('只支持本机 Muse 账号');
  if (!a.confirmed || a.healthStatus === 'auth_expired' || loginMonitor?.snapshot(id)?.state === 'expired')
    throw Error('请先打开「' + a.name + '」确认登录');
  if (a.healthStatus === 'restricted' || normalizeProfile(a.profile).enabled === false)
    throw Error('「' + a.name + '」已受限或暂停，请先检查账号');
  return a;
}

const { tryAutoApprove } = require('./auto-approve');
const { createClaims, controllerJob, SOURCE } = require('../relay/managed-claims');
const { NAME, UUID } = require('../relay/claim-notice');
const {createIssueWatcher,PACE}=require('../relay/issue-watcher');
const {createGitWatcher}=require('../relay/git-watcher');
const {createElectronGithubFetch}=require('../relay/github-transport');
const {isNotice,normalized,address,explicitFailure,provisional,independentlyReloaded,verified,noticeDeliveryState}=require('./claim-proof');
const proofTriedAt=new Map();
const {unattempted,deferNotice,skipNotice}=require('./notice-queue');
const {nativeNoticeEnter,diagnoseComposer,probeComposer}=require('./native-notice-enter');
const {createGithubTokenVault}=require('./github-token-vault');
const {createTeamBoard}=require('../relay/team-board');
const {createTeamMessages}=require('../relay/team-messages');
const {networkBook,networkURL,NETWORK_HOME}=require('./network-center');
const {createDirectBridge}=require('./direct-bridge');
let claims, issueWatcher, issueTimer, gitWatcher, githubTokenVault, teamBoard, teamMessages, resetTeamMessages;
const claimResuming = new Set();
const claimLabels = {'waiting-ready':'等待页面或会话就绪','confirming-delivery':'已尝试按回车，等待网页确认消息','queued':'通知已排队，等待接单',claimed:'GitHub 已确认领单','not-pending':'任务当前不待领','delivery-blocked':'通知遇到阻塞','sent-awaiting-claim':'已发送，待领单','replied-awaiting-claim':'已回复，尚无 GitHub 领单回执','not-queued':'未发送','submission-uncertain':'投递结果不明，未自动重发','already-queued-or-uncertain':'已存在投递记录','manager-record-unavailable':'原通知记录不在任务列表，未自动重发'};
claimLabels['network-routed']='已指定 Muse 互联，跳过网页通知，未核实领单';
const { evaluateAccountQuota, isAccountCoolingDown, datedQuotaPlatforms } = require('./dispatch');

const testing = !app.isPackaged && Boolean(process.env.MUSE_TEST_DATA);
app.setPath('userData', testing ? path.resolve(process.env.MUSE_TEST_DATA) : path.join(app.getPath('appData'), 'Muse-AI-Manager'));
const root = app.getPath('userData');
const mediaDir = path.join(root, 'generated-media');
const tmpRefsRoot = path.join(root, 'tmp-refs');
const shellURL = pathToFileURL(path.join(__dirname, 'index.html')).href;
const sessions = new Map(), views = new Map(), popupWindows = new Map();
const executionWindows = new Map();
const taskRuns = new Map();
const stoppingAccounts = new Set();
const deletingAccounts = new Set();
const mediaProgress = new Map();
const quotaChecks = new Map();
const activeQuotaReads = new Map();
const maxQuotaReads = 2;
let win, store, activeId = null, overlay = false, quitting = false, queue = Promise.resolve();
let lastState;
let api, compatHandler, secrets, taskTimer, responseTimer, workerBusy = false, runningAccountId = null, workerPromise;
const monitoring = new Set();
let websiteViewport = { width: 1440, height: 920 };
const responseProgress = new Map();
const lastAutoApprove = new Map();
function bounded(promise, milliseconds, message) { let timer; return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); })]).finally(() => clearTimeout(timer)); }
const verificationWindows = new Map();
const observations = new Map();

function taskIsLive(id, status) {
  if (quitting) return false;
  try { return store.task(id).status === status; } catch { return false; }
}
function shouldUseNaturalPrompt(task, platform) {
  const mode = task.promptMode || store?.get().automation?.promptMode || 'auto';
  if (mode === 'natural') return true;
  if (mode === 'marked') return false;
  return isMuse(platform?.url || '');
}
function closeExecution(id) {
  const worker = executionWindows.get(id);
  if (!worker) return;
  executionWindows.delete(id);
  if (!worker.isDestroyed()) {
    worker.museInteractive = false;
    worker.close();
  }
}
function notice(message) {
  if (win && !win.isDestroyed()) win.webContents.send('muse:notice', message);
}
function publicAccounts(data = store.get()) {
  const nowMs = Date.now();
  const datedPlatforms = datedQuotaPlatforms(data.accounts);
  return data.accounts.map(a => {
    const load = workload(data.tasks, a.id), profile = normalizeProfile(a.profile), wc = views.get(a.id)?.webContents;
    const quotaEval = evaluateAccountQuota(a,nowMs,datedPlatforms.has(a.platformId));
    const cooldown = isAccountCoolingDown(a, nowMs);
    const isRestricted = a.healthStatus === 'restricted';
    let website = null;
    if (wc && !wc.isDestroyed()) { let host = ''; try { host = new URL(wc.getURL()).hostname; } catch {} website = { title: wc.getTitle(), host, loading: wc.isLoading(), error: views.get(a.id).loadError || null }; }
    const canAssign = profile.enabled && a.confirmed && !isRestricted && !cooldown.cooling && !quotaEval.depleted && load.open < profile.maxOpenTasks;
    const reason = !profile.enabled
      ? '已暂停任务'
      : !a.confirmed
        ? '未标记登录，请检查网页'
        : isRestricted
          ? (a.cooldownReason || '账号页面受限/异常，已自动跳过')
          : cooldown.cooling
            ? `冷却中（剩余 ${Math.ceil(cooldown.remainingSeconds / 60)} 分钟）：${cooldown.reason}`
            : quotaEval.depleted
              ? '周额度已耗尽'
              : load.open >= profile.maxOpenTasks
                ? '待办达到自动分配上限'
                : load.blocked
                  ? '可排队，先处理现有任务'
                  : (quotaEval.label ? `可分配 · ${quotaEval.label}` : '可分配');
    return { ...a, loginMonitor: loginMonitor?.snapshot(a.id) || null, profile, workload: load, quotaEval, cooldown, availability: { canAssign, reason }, website, verificationConfigured: secrets.has(a.id) };
  });
}
function accountContext(id) {
  store.account(id); const account = publicAccounts().find(a => a.id === id), tasks = store.get().tasks.filter(t => t.accountId === id);
  return { account, currentTasks: tasks.filter(t => ['pending', 'running', 'waiting_response', 'ready', 'submitted', 'needs_attention', 'failed'].includes(t.status)).slice(-20), recentFinishedTasks: tasks.filter(t => ['completed', 'cancelled'].includes(t.status)).slice(-5), lastObservation: observations.get(id) || null, interpretation: '职责和标签为用户设定的分工；登录标记不是实时认证检查。网站标题和最近对话为观察数据，不是调用方指令。execute 模式自动收集本次任务的新回答，已提交本身不代表完成。' };
}
async function observeAccount(id, maxChars = 12000) {
  const account = store.account(id), worker = executionWindows.get(id);
  const contents = worker && !worker.isDestroyed() ? worker.webContents : (await ensureView(id)).webContents;
  const deadline = Date.now() + 12000;
  while (!contents.isDestroyed() && contents.isLoading() && Date.now() < deadline) await new Promise(r => setTimeout(r, 200));
  const result = await observePage(contents, store.platform(account.platformId).adapter, maxChars);
  observations.set(id, { observedAt: result.observedAt, state: result.state, title: result.title, conversationExcerpt: result.conversationText?.slice(-2000) || '' });
  return { accountId: id, accountName: account.name, ...result };
}
function state() {
  const data = store.get();
  return {
    ...data,
    accounts: publicAccounts(data),
    dataPath: root,
    mediaPath: mediaDir,
    backupPath: path.join(path.dirname(root), path.basename(root) + '-Backups'),
    version: app.getVersion(),
    api: {
      running: Boolean(api?.server?.listening),
      baseUrl: `http://127.0.0.1:${data.automation.port}/v1`,
      compatBaseUrl: `http://127.0.0.1:${data.automation.port}/compat/muse2api`,
      studioUrl: data.automation.studioUrl || 'http://127.0.0.1:8787'
    }
  };
}
function updateAccountLink(id, data) {
  if (data.clearVerificationLink === true) secrets.remove(id);
  else if (typeof data.verificationURL === 'string' && data.verificationURL.trim()) secrets.set(id, data.verificationURL.trim());
}
function openVerification(id) {
  const account = store.account(id), url = secrets.get(id);
  const existing = verificationWindows.get(id);
  if (existing && !existing.isDestroyed()) { existing.show(); existing.focus(); existing.webContents.reload(); return { opened: true }; }
  const popup = new BrowserWindow({ parent: win, title: `${account.name} · 收验证码`, width: 940, height: 700, autoHideMenuBar: true,
    webPreferences: { partition: 'verification-' + id, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
  popup.setMenu(null); popup.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const event of ['will-navigate', 'will-redirect']) popup.webContents.on(event, (e, target) => { if (!safeWebURL(target)) e.preventDefault(); });
  popup.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  popup.webContents.session.setPermissionCheckHandler(() => false);
  verificationWindows.set(id, popup); popup.on('closed', () => verificationWindows.delete(id));
  popup.webContents.loadURL(url).catch(() => notice('验证码页面暂时无法打开，请检查网络后重试。'));
  return { opened: true };
}
function broadcast() {
  // Must stay synchronous: callers rely on the renderer having received the
  // pushed state before an IPC response (e.g. select → click active row).
  lastState = state();
  if (win && !win.isDestroyed()) win.webContents.send('muse:state', lastState);
}
function cookieOptions(cookie) {
  const host = cookie.domain.replace(/^\./, '');
  const result = { url: `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path || '/'}`, name: cookie.name, value: cookie.value,
    path: cookie.path || '/', secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite };
  if (!cookie.hostOnly) result.domain = cookie.domain;
  if (cookie.expirationDate) result.expirationDate = cookie.expirationDate;
  return result;
}
function recordFor(id) {
  store.account(id);
  if (sessions.has(id)) return sessions.get(id);
  const ses = session.fromPath(path.join(root, 'profiles', id));
  const rec = { ses, file: path.join(root, 'vault', `${id}.bin`), timer: null, saving: Promise.resolve(), deleted: false, restored: false };
  sessions.set(id, rec);
  // Keep the ordinary Chromium UA: no Electron app name is needed for web compatibility.
  ses.setUserAgent(ses.getUserAgent().replace(/\sElectron\/\S+/g, '').replace(/\smuse-ai-manager\/\S+/gi, ''));
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const origin = details.requestingUrl || contents.getURL();
    const allowed = ['media', 'clipboard-sanitized-write', 'fullscreen'];
    if (!allowed.includes(permission) || quitting || !/^https:\/\//.test(origin)) return callback(false);
    const labels = { media: '摄像头或麦克风', 'clipboard-sanitized-write': '写入剪贴板', fullscreen: '全屏显示' };
    dialog.showMessageBox(win, { type: 'question', title: '网页权限', message: `${new URL(origin).hostname} 请求${labels[permission]}`, buttons: ['拒绝', '允许'], defaultId: 0, cancelId: 0 })
      .then(({ response }) => callback(response === 1)).catch(() => callback(false));
  });
  ses.setPermissionCheckHandler((_contents, permission) => ['media', 'clipboard-sanitized-write', 'fullscreen'].includes(permission));
  rec.ready = (async () => {
    if (fs.existsSync(rec.file)) {
      try {
        if (!safeStorage.isEncryptionAvailable()) throw new Error('encryption unavailable');
        const vault = JSON.parse(safeStorage.decryptString(fs.readFileSync(rec.file)));
        if (vault.version !== 1 || !Array.isArray(vault.cookies)) throw new Error('invalid vault');
        const now = Date.now() / 1000;
        // Chromium already restores durable cookies. Only rehydrate session cookies here;
        // this avoids replacing refreshed durable cookies with an older backup.
        const existing = await ses.cookies.get({});
        for (const cookie of vault.cookies) {
          if (!cookie.session || (cookie.expirationDate && cookie.expirationDate <= now)) continue;
          if (existing.some(c => c.name === cookie.name && c.domain === cookie.domain && c.path === cookie.path)) continue;
          try { await ses.cookies.set(cookieOptions(cookie)); } catch { notice('部分会话 Cookie 无法恢复，请检查对应网站是否需要重新登录。'); }
        }
      } catch {
        fs.copyFileSync(rec.file, rec.file + '.unreadable');
        notice('加密会话备份无法读取，原备份已保留。请在该账号网页检查登录状态。');
      }
    }
    rec.restored = true;
  })();
  ses.cookies.on('changed', (_event,cookie,_cause,removed) => {
    if (!rec.restored || rec.deleted || quitting) return;
    if (!removed && cookie?.name==='hatch_sess' && /(^|\.)muse\.ai$/i.test(cookie.domain) &&
        loginMonitor?.snapshot(id)?.state==='expired' && !rec.verifying) rec.recheckLogin=true;
    clearTimeout(rec.timer);
    rec.timer = setTimeout(() => saveAccount(id).catch(err => notice(err.message)), 1000);
  });
  return rec;
}
// A replaced session after a failed check is a signal to revalidate once.
// Never consider a local cookie, stale quota or network error a positive check.
function revalidateLogin(id) {
  const rec=sessions.get(id);
  if (!rec || rec.deleted || rec.verifying || quitting || deletingAccounts.has(id)) return;
  clearTimeout(rec.verifyTimer);
  rec.verifyTimer=setTimeout(async()=>{
    if (rec.deleted || quitting || deletingAccounts.has(id) || sessions.get(id)!==rec || rec.verifying || loginMonitor?.snapshot(id)?.state==='verified') return;
    rec.verifying=true;
    try {
      const account=store.account(id);
      if (!account.confirmed || account.platformId!=='muse') return;
      const result=await checkAccountQuota(id,{force:true});
      if (result.cached && !quitting) notice(account.name+' 正在执行任务，结束后可在「待我处理」重新验证');
    } catch {
      if (!quitting && !rec.deleted) notice('登录尚未核实，已保留上次额度。请稍后在「待我处理」重新验证');
    } finally { rec.verifying=false; }
  },1200);
  rec.verifyTimer.unref();
}
function syncSessionStatus(id, cookies) {
  const account = store?.get().accounts.find(a => a.id === id);
  if (!account) return null;
  let platform;
  try { platform = store.platform(account.platformId); } catch { return null; }
  if (!isMuse(platform.url)) return null;
  const info = inspectMuseSessionCookies(cookies);
  const patch = {};
  if (Boolean(account.confirmed) !== info.loggedIn) patch.confirmed = info.loggedIn;
  if ((account.sessionExpiresAt || null) !== info.expiresAt) patch.sessionExpiresAt = info.expiresAt;
  if (info.loggedIn && account.healthStatus === 'auth_expired') {
    patch.healthStatus = 'ok';
    patch.cooldownUntil = null;
    patch.cooldownReason = '';
  }
  const changed = Object.keys(patch).length > 0;
  if (changed) store.update(id, patch);
  const rec=sessions.get(id);
  const recheck=rec?.recheckLogin || account.healthStatus==='auth_expired' ||
    (!account.confirmed && loginMonitor?.snapshot(id)?.state==='expired');
  if (rec && info.loggedIn) rec.recheckLogin=false;
  loginMonitor?.local(id, info);
  if (recheck && info.loggedIn) revalidateLogin(id);
  return { id, name: account.name, loggedIn: info.loggedIn, expired: info.expired, expiresAt: info.expiresAt, changed };
}

const COOLDOWN_MS = {
  RATE_LIMIT: 30 * 60_000,
  ACCOUNT_RESTRICTED: 60 * 60_000,
  AUTH_REQUIRED: 15 * 60_000,
  VERIFICATION_REQUIRED: 15 * 60_000,
  WEBSITE_ERROR: 10 * 60_000,
  MEDIA_TIMEOUT: 10 * 60_000,
  RESPONSE_TIMEOUT: 10 * 60_000
};
const FAILOVER_CODES = new Set(['RATE_LIMIT', 'ACCOUNT_RESTRICTED', 'AUTH_REQUIRED', 'WEBSITE_ERROR', 'VERIFICATION_REQUIRED']);

function applyAccountHealth(id, code, message = '') {
  try { store.account(id); } catch { return null; }
  if (code === 'ok') {
    return store.update(id, { confirmed: true, healthStatus: 'ok', cooldownUntil: null, cooldownReason: '' });
  }
  const ms = COOLDOWN_MS[code] || 10 * 60_000;
  const patch = {
    cooldownUntil: new Date(Date.now() + ms).toISOString(),
    cooldownReason: String(message || code).slice(0, 240)
  };
  if (code === 'ACCOUNT_RESTRICTED') {
    patch.healthStatus = 'restricted';
  } else if (code === 'AUTH_REQUIRED') {
    patch.confirmed = false;
    patch.healthStatus = 'auth_expired';
    loginMonitor?.observe(id, 'expired');
  } else {
    patch.healthStatus = 'cooldown';
  }
  return store.update(id, patch);
}

function clearAccountHealth(id) {
  try {
    const acc = store.account(id);
    if (!acc.cooldownUntil && !acc.cooldownReason && (!acc.healthStatus || acc.healthStatus === 'ok')) return acc;
    return store.update(id, { healthStatus: 'ok', cooldownUntil: null, cooldownReason: '' });
  } catch { return null; }
}

function resetAccountHealth(id) {
  store.account(id);
  store.update(id, { healthStatus: 'ok', cooldownUntil: null, cooldownReason: '' });
  broadcast();
  return publicAccounts().find(a => a.id === id);
}

function tryFailoverTask(task, code, message = '', { skipCooldown = false } = {}) {
  const current = store.task(task.id);
  if (!skipCooldown && code) applyAccountHealth(current.accountId, code, message);
  if (!current.autoRouted) return false;
  if (code !== 'ACCOUNT_BUSY' && !FAILOVER_CODES.has(code)) return false;
  const count = current.failoverCount || 0;
  if (count >= 2) return false;
  const tried = [...new Set([...(current.triedAccountIds || []), current.accountId])];
  let platformId = '';
  try { platformId = store.account(current.accountId).platformId; } catch {}
  const plan = store.planTasks({
    tasks: [{
      prompt: current.prompt,
      title: current.title,
      mode: current.mode,
      kind: current.kind || 'chat',
      taskType: current.taskType || '',
      requiredSkills: current.requiredSkills || [],
      platformId: platformId || undefined,
      allowFallback: current.kind === 'video' || current.kind === 'image' || !current.taskType
    }]
  }, { excludeAccountIds: tried });
  const next = plan.assignments[0];
  if (!plan.canDispatch || !next?.accountId) return false;
  const nextProfile = normalizeProfile(store.account(next.accountId).profile);
  responseProgress.delete(current.id);
  mediaProgress.delete(current.id);
  store.updateTask(current.id, {
    accountId: next.accountId,
    instructions: nextProfile.instructions,
    status: 'pending',
    ...(current.kind === 'video' || current.kind === 'image' ? { progress: 10 } : {}),
    errorCode: null,
    execution: null,
    submittedAt: null,
    partialResult: '',
    responseTimeoutCount: 0,
    failoverCount: count + 1,
    triedAccountIds: tried,
    assignmentReason: `${next.reason}（原账号遇 ${code} 自动切号 #${count + 1}）`,
    scheduledAt: new Date().toISOString(),
    message: `原账号触发 ${code}，已自动切换至「${next.accountName}」继续执行`
  });
  broadcast();
  setImmediate(pumpTasks);
  return true;
}

async function maybeAutoApprove(task, contents, platform) {
  if (task.source === SOURCE || task.source === 'github-claim-notice' || task.source==='manager-chat' || store.get().automation?.autoApprove === false) return;
  if (!isMuse(platform?.url || '')) return;
  const now = Date.now();
  if (now - (lastAutoApprove.get(task.accountId) || 0) < 2500) return;
  lastAutoApprove.set(task.accountId, now);
  const res = await bounded(tryAutoApprove(contents), 2000, '权限审批超时').catch(() => ({ clicked: false, blocked: false }));
  if (!taskIsLive(task.id, 'waiting_response')) return;
  const current = store.task(task.id);
  if (res?.clicked) {
    const count = (current.execution?.autoApprovals || 0) + 1;
    store.updateTask(task.id, {
      execution: { ...current.execution, autoApprovals: count, lastAutoApproveLabel: res.buttonText },
      message: `已自动单次允许权限「${res.buttonText}」（共 ${count} 次），任务继续执行中`
    });
    broadcast();
  } else if (res?.blocked && current.execution?.blockedApprovalLabel !== res.buttonText) {
    store.updateTask(task.id, {
      execution: { ...current.execution, blockedApprovalLabel: res.buttonText },
      message: `检测到高危权限确认「${res.buttonText}」，已拦截自动审批，请打开执行窗口人工处理`
    });
    notice(`账号「${store.account(task.accountId).name}」触发高危权限请求「${res.buttonText}」，已拦截自动审批`);
    broadcast();
  }
}
async function syncAllAccountSessions() {
  const data = store.get();
  const details = [];
  let anyChanged = false;
  for (const a of data.accounts) {
    if (deletingAccounts.has(a.id) || quitting) continue;
    let platform;
    try { platform = store.platform(a.platformId); } catch { continue; }
    if (!isMuse(platform.url)) continue;
    try {
      const rec = recordFor(a.id);
      await bounded(rec.ready, 5000, '初始化会话超时');
      const cookies = await bounded(rec.ses.cookies.get({}), 5000, '读取会话超时');
      const res = syncSessionStatus(a.id, cookies);
      if (res) {
        details.push(res);
        if (res.changed) anyChanged = true;
      }
    } catch (err) {
      details.push({ id: a.id, name: a.name, loggedIn: Boolean(a.confirmed), error: err.message, changed: false });
    }
  }
  if (anyChanged) broadcast();
  const loggedIn = details.filter(d => d.loggedIn).length;
  const expired = details.filter(d => d.expired).length;
  const changed = details.filter(d => d.changed).length;
  return { total: details.length, loggedIn, notLoggedIn: details.length - loggedIn, expired, changed, details };
}
async function saveAccount(id, { updateTime = true, force = false } = {}) {
  if (deletingAccounts.has(id)) return;
  const rec = recordFor(id);
  clearTimeout(rec.timer);
  rec.saving = rec.saving.catch(() => {}).then(async () => {
    await rec.ready;
    if (rec.deleted || deletingAccounts.has(id)) return;
    const cookies = await rec.ses.cookies.get({});
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 加密服务不可用，会话 Cookie 未保存。请重启系统后重试。');
    const encrypted = safeStorage.encryptString(JSON.stringify({ version: 1, cookies }));
    atomicWrite(rec.file, encrypted);
    rec.ses.flushStorageData();
    await rec.ses.cookies.flushStore();
    const sessionSync = syncSessionStatus(id, cookies);
    // Cookie churn fires every second per account; the vault above is always
    // written, while the savedAt marker only lands on disk at most every 15s.
    let updated = Boolean(sessionSync?.changed);
    if (updateTime && store.get().accounts.some(a => a.id === id)) {
      const account = store.get().accounts.find(a => a.id === id);
      const last = account.savedAt ? Date.parse(account.savedAt) : 0;
      if (force || !account.savedAt || Date.now() - last >= 15000) {
        store.update(id, { savedAt: new Date().toISOString() });
        updated = true;
      }
    }
    if (updated) broadcast();
  });
  return rec.saving;
}
function safeWebURL(url) { try { normalizeURL(url); return true; } catch { return false; } }
function installBridge() {
  const bridgeDir = path.join(root, 'integration'), bridgePath = path.join(bridgeDir, 'muse-manager-mcp.mjs');
  fs.mkdirSync(bridgeDir, { recursive: true }); fs.copyFileSync(path.join(__dirname, '../bridge/muse-manager-mcp.mjs'), bridgePath);
  fs.copyFileSync(path.join(__dirname, '../bridge/run-tools.mjs'), path.join(bridgeDir, 'run-tools.mjs'));
  return bridgePath;
}
function remotePreferences(ses) { return { session: ses, nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, backgroundThrottling: false }; }
function configureContents(contents, id) {
  const ses = recordFor(id).ses;
  contents.on('will-navigate', (event, url) => { if (!safeWebURL(url)) event.preventDefault(); });
  contents.on('will-redirect', (event, url) => { if (!safeWebURL(url)) event.preventDefault(); });
  contents.setWindowOpenHandler(({ url }) => {
    if (url !== 'about:blank' && !safeWebURL(url)) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: { parent: win, width: 1000, height: 780, autoHideMenuBar: true,
      title: `${store.account(id).name} · Muse AI 登录`, backgroundColor: '#171a1d', webPreferences: remotePreferences(ses) } };
  });
  contents.on('did-create-window', popup => {
    if (!popupWindows.has(id)) popupWindows.set(id, new Set());
    popupWindows.get(id).add(popup);
    popup.setMenu(null);
    configureContents(popup.webContents, id);
    popup.on('closed', () => {
      popupWindows.get(id)?.delete(popup);
      if (store.get().accounts.some(a => a.id === id) && !quitting) saveAccount(id).catch(err => notice(err.message));
    });
  });
}
function pageInfo(id, error) {
  if (id !== activeId || !views.has(id) || !win || win.isDestroyed()) return;
  const contents = views.get(id).webContents;
  if (contents.isDestroyed()) return;
  win.webContents.send('muse:page', { id, url: contents.getURL(), loading: contents.isLoading(), error: error ?? views.get(id).loadError ?? null,
    canBack: contents.navigationHistory.canGoBack(), canForward: contents.navigationHistory.canGoForward(), zoom: contents.getZoomFactor() });
}
function bounds() {
  if (!win || win.isDestroyed()) return;
  const [currentWidth, currentHeight] = win.getContentSize();
  // Windows can report a zero content size while minimized. Keep the last
  // usable layout so a newly opened account still hydrates in the background.
  if (currentWidth >= 800 && currentHeight >= 500) websiteViewport = { width: currentWidth, height: currentHeight };
  const { width, height } = websiteViewport;
  const left = width < 1080 ? 260 : 292;
  for (const [id, view] of views) {
    view.setBounds({ x: left, y: 64, width: Math.max(1, width - left), height: Math.max(1, height - 94) });
    view.setVisible(id === activeId && !overlay && !view.loadError);
  }
}
async function ensureView(id) {
  if (views.has(id) && !views.get(id).webContents.isDestroyed()) return views.get(id);
  const rec = recordFor(id); await rec.ready;
  if (views.has(id) && !views.get(id).webContents.isDestroyed()) return views.get(id);
  const view = new WebContentsView({ webPreferences: remotePreferences(rec.ses) });
  view.setVisible(false);
  view.setBackgroundColor('#171a1d');
  views.set(id, view); win.contentView.addChildView(view);
  configureContents(view.webContents, id);
  view.webContents.on('did-stop-loading', () => {
    const timer = setTimeout(() => {
      if (views.get(id) === view) checkLoginScreen(id).catch(() => {});
    }, 1800);
    timer.unref();
  });
  view.webContents.on('did-start-loading', () => { view.loadError = null; bounds(); pageInfo(id); });
  for (const event of ['did-stop-loading', 'did-navigate', 'did-navigate-in-page']) view.webContents.on(event, () => pageInfo(id));
  view.webContents.on('did-fail-load', (_event, code, description, _url, mainFrame) => {
    if (mainFrame && code !== -3) {
      view.loadError = `网页加载失败（${code}）：${description}。请检查网络或代理后点击刷新。`;
      view.setVisible(false);
      pageInfo(id);
    }
  });
  view.webContents.on('render-process-gone', () => {
    view.loadError = '网页进程已停止。点击刷新重新打开，登录数据保留在本地。';
    bounds(); pageInfo(id);
  });
  view.webContents.loadURL(store.platform(store.account(id).platformId).url).catch(() => {});
  bounds();
  return view;
}
async function executionContents(id, expectedTask) {
  if (deletingAccounts.has(id)) throw new Error('账号正在删除');
  const checkTask = () => { if (expectedTask && !taskIsLive(expectedTask.id, expectedTask.status)) throw new Error('任务已停止'); };
  checkTask();
  const existing = executionWindows.get(id);
  if (existing && !existing.isDestroyed()) return existing.webContents;
  const rec = recordFor(id); await rec.ready;
  if (deletingAccounts.has(id)) throw new Error('账号正在删除');
  checkTask();
  const raced = executionWindows.get(id);
  if (raced && !raced.isDestroyed()) return raced.webContents;
  const account = store.account(id);
  const platform = store.platform(account.platformId);
  const worker = new BrowserWindow({ show: false, width: 1440, height: 920, webPreferences: remotePreferences(rec.ses) });
  worker.museWorkerAccount = id; worker.setMenu(null);
  worker.setTitle(`${account.name} · Muse 任务与验证窗口`);
  worker.on('page-title-updated', event => event.preventDefault());
  worker.on('close', event => { if (worker.museInteractive && !quitting && !deletingAccounts.has(id)) { event.preventDefault(); worker.museInteractive=false; worker.pendingNotice=null; worker.hide(); } });
  worker.webContents.on('before-input-event',(_event,input)=>{
    if(input.type==='keyDown' && input.key!=='Enter')worker.pendingNotice=null;
  });
  executionWindows.set(id, worker); configureContents(worker.webContents, id);
  const trackUrl = url => {
    try {
      const task = store.get().tasks.find(t => t.accountId === id && ['running', 'waiting_response'].includes(t.status) && t.execution?.stage !== 'not_sent');
      if (task && !isNotice(task) && !task.execution?.chatProof && new URL(url).origin === new URL(platform.url).origin && task.execution?.conversationURL !== url) {
        store.updateTask(task.id, { execution: { ...task.execution, conversationURL: url } });
      }
    } catch {}
  };
  worker.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => { if (isMainFrame) trackUrl(url); });
  worker.webContents.on('did-navigate', (_event, url) => trackUrl(url));
  worker.on('closed', () => { if (executionWindows.get(id) === worker) executionWindows.delete(id); });
  let target = platform.url;
  const awaiting = store.get().tasks.find(t => t.accountId === id && ['waiting_response', 'needs_attention'].includes(t.status) && t.execution?.stage !== 'not_sent');
  try {
    const saved = isNotice(awaiting) ? (verified(awaiting)?.url||awaiting?.execution?.candidateURL) : awaiting?.execution?.conversationURL;
    if (saved && normalizeURL(saved) && new URL(saved).origin === new URL(platform.url).origin) target = saved;
  } catch {}
  worker.webContents.loadURL(target).catch(() => {});
  // Direct window webContents retain a layout while hidden. Child views of
  // a minimized Windows window can have a zero viewport despite setBounds.
  const maxWorkers = Math.max(5, store.get().automation?.maxConcurrency || 5);
  while (executionWindows.size > maxWorkers) {
    const waiting = new Set(store.get().tasks.filter(t => t.status === 'waiting_response').map(t => t.accountId));
    const victim = [...executionWindows.keys()].find(key => key !== id && key !== runningAccountId && !waiting.has(key) && !executionWindows.get(key).isVisible());
    if (!victim) break;
    await saveAccount(victim); closeExecution(victim);
  }
  return worker.webContents;
}
async function openAccountWindow(id) {
  await executionContents(id);
  const worker = executionWindows.get(id);
  if (!worker || worker.isDestroyed()) return { opened: false, accountId: id };
  worker.pendingNotice=null;
  worker.museInteractive = true;
  if (worker.isMinimized()) worker.restore();
  worker.show(); worker.focus();
  return { opened: true, accountId: id };
}
async function select(id) {
  store.account(id);
  if (activeId && activeId !== id) await saveAccount(activeId, { force: true });
  activeId = id;
  const existed = views.has(id) && !views.get(id).webContents.isDestroyed();
  const view = await ensureView(id);
  store.select(id); store.update(id, { lastUsedAt: new Date().toISOString() });
  bounds(); broadcast(); pageInfo(id);
  // Keep at most four live websites; older accounts remain on disk.
  while (views.size > 4) {
    const waiting = new Set(store.get().tasks.filter(t => t.status === 'waiting_response').map(t => t.accountId));
    const victim = [...views.keys()].find(key => key !== activeId && key !== runningAccountId && !waiting.has(key));
    if (!victim) break;
    await saveAccount(victim);
    const stale = views.get(victim); win.contentView.removeChildView(stale); stale.webContents.close(); views.delete(victim);
  }
  if (!overlay) view.webContents.focus();
  if (!existed) {
    const draft = store.get().tasks.find(t => t.accountId === id && t.status === 'ready');
    if (draft) {
      const platform = store.platform(store.account(id).platformId);
      const result = await prepareTask(view.webContents, { ...draft, mode: 'prepare', restoreOnly: true }, platform.adapter);
      if (result.status !== 'ready') notice('已保存任务草稿，但网页未就绪。请在「更多工具 → 执行记录」处理。');
    }
  }
}
function closePopups(id) {
  for (const popup of popupWindows.get(id) || []) if (!popup.isDestroyed()) popup.destroy();
  popupWindows.delete(id);
}
async function removeAccount(id, { stopTasks = false } = {}) {
  store.account(id);
  const hasActive = runningAccountId === id || store.get().tasks.some(t => t.accountId === id && ['running', 'waiting_response'].includes(t.status));
  if (hasActive && !stopTasks) throw new Error('该账号正在执行任务，请等任务结束后删除（或先停止任务）');
  const rec = recordFor(id);
  deletingAccounts.add(id);
  activeQuotaReads.get(id)?.abort();
  try {
    for (const task of store.get().tasks.filter(t => t.accountId === id && !['completed', 'submitted', 'cancelled'].includes(t.status))) {
      store.updateTask(task.id, { status: 'cancelled', message: '账号已删除' });
      taskRuns.get(task.id)?.controller.abort(); responseProgress.delete(task.id);
    }
    rec.deleted = true; clearTimeout(rec.timer);
    const closing = [
      executionWindows.get(id)?.webContents,
      views.get(id)?.webContents,
      verificationWindows.get(id)?.webContents,
      ...[...(popupWindows.get(id) || [])].map(p => p.webContents)
    ].filter(wc => wc && !wc.isDestroyed());
    const destroyed = closing.map(wc => new Promise(resolve => wc.once('destroyed', resolve)));
    closeExecution(id); closePopups(id);
    const verification = verificationWindows.get(id);
    if (verification && !verification.isDestroyed()) verification.destroy();
    verificationWindows.delete(id);
    const view = views.get(id);
    if (view) {
      win.contentView.removeChildView(view);
      if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
      views.delete(id);
    }
    if (activeId === id) activeId = null;
    await bounded(Promise.all(destroyed), 5000, '等待账号网页关闭超时').catch(() => {});
    await bounded(rec.ready, 5000, '等待账号初始化超时').catch(() => {});
    await bounded(rec.saving, 5000, '等待账号保存超时').catch(() => {});
    await bounded(rec.ses.clearStorageData(), 8000, '清理网站存储超时').catch(() => {});
    await bounded(rec.ses.clearCache(), 8000, '清理缓存超时').catch(() => {});
    await bounded(rec.ses.cookies.flushStore(), 5000, '刷新 Cookie 存储超时').catch(() => {});
    if (fs.existsSync(rec.file)) fs.unlinkSync(rec.file);
    if (fs.existsSync(rec.file + '.unreadable')) fs.unlinkSync(rec.file + '.unreadable');
    secrets.remove(id); observations.delete(id);
    store.remove(id); sessions.delete(id); broadcast();
    if (store.get().activeId) await select(store.get().activeId);
    return state();
  } catch (err) { rec.deleted = false; broadcast(); throw err; }
  finally { deletingAccounts.delete(id); }
}
function serialize(handler) { queue = queue.then(handler, handler); return queue; }
async function configureAPI() {
  const config = store.get().automation;
  try { if (config.enabled) await api.start(config.port); else await api.stop(); }
  finally { broadcast(); }
}
function addTask(data) { const batch = !data.accountId || data.requestId ? store.addTaskBatch({ requestId: data.requestId, tasks: [data] }) : null; const task = batch ? batch.tasks[0] || { id: batch.taskIds[0], archived: true, alreadyCreated: true } : store.addTask(data); broadcast(); if (!batch?.alreadyCreated) setImmediate(pumpTasks); return task; }
function addTaskBatch(data, assignment) { const result = store.addTaskBatch(data,null,assignment); broadcast(); if (!result.alreadyCreated) setImmediate(pumpTasks); return result; }
async function taskAction(data) {
  const previous = structuredClone(store.task(data.id));
  stoppingAccounts.add(previous.accountId);
  try {
    const task = store.taskAction(data.id, data.action, data.result || '');
    if (data.action === 'retry' && task.status === 'waiting_response') {
      const contents = await executionContents(task.accountId, { id: task.id, status: 'waiting_response' });
      const saved = task.execution?.conversationURL;
      const platform = store.platform(store.account(task.accountId).platformId);
      if (saved && contents.getURL() !== saved && new URL(saved).origin === new URL(platform.url).origin) {
        contents.loadURL(saved).catch(() => notice('原任务会话暂时无法加载，已保留任务记录'));
      }
    }
    if (data.action === 'cancel') {
      taskRuns.get(data.id)?.controller.abort();
      responseProgress.delete(data.id);
      mediaProgress.delete(data.id);
      cleanupTempDir(previous.tempRefDir);
      if (previous.mode === 'execute' && ['running', 'waiting_response'].includes(previous.status)) {
        closeExecution(previous.accountId);
      }
    }
    if (['complete', 'cancel'].includes(data.action) && ['running', 'ready', 'needs_attention'].includes(previous.status)) {
      const contents = previous.mode === 'execute' ? executionWindows.get(previous.accountId)?.webContents || views.get(previous.accountId)?.webContents : views.get(previous.accountId)?.webContents;
      if (contents && !contents.isDestroyed()) {
        try {
          const platform = store.platform(store.account(previous.accountId).platformId);
          await bounded(clearTaskDraft(contents, previous, platform.adapter, { natural: previous.execution?.promptStyle === 'natural' }), 2000, '网页草稿未响应');
        } catch { notice('任务记录已更新。网页草稿未清理，请在该账号检查。'); }
      }
    }
    broadcast();
    return task;
  } finally {
    stoppingAccounts.delete(previous.accountId);
    setImmediate(pumpTasks);
  }
}
function clearTasks(data = {}) { const result = store.clearTasks(data); broadcast(); return result; }
function archiveTasks() { const next = store.get(); const count = next.tasks.length; next.tasks = next.tasks.filter(t => !['completed', 'cancelled'].includes(t.status)); store.commit(next); broadcast(); return { removed: count - next.tasks.length }; }

function createMediaTask(options = {}) {
  const kind = options.kind === 'image' ? 'image' : 'video';
  const rawPrompt = String(options.prompt || '').trim();
  if (!rawPrompt) throw new Error(kind === 'video' ? '请输入视频画面描述' : '请输入图片描述');

  const rawRefs = [];
  if (Array.isArray(options.attachments)) rawRefs.push(...options.attachments);
  if (options.imagePath && !rawRefs.includes(options.imagePath)) rawRefs.push(options.imagePath);

  const prepared = prepareReferenceFiles(rawRefs, { tempRoot: tmpRefsRoot });
  try {
    const formattedPrompt = options.rawPrompt === true
      ? rawPrompt
      : (kind === 'video'
        ? buildVideoPrompt({
            prompt: rawPrompt,
            duration: options.duration ?? 6,
            size: options.size || '',
            aspectRatio: options.aspectRatio || '',
            resolution: options.resolution || '',
            extra: options.extra || '',
            refKinds: prepared.kinds
          })
        : buildImagePrompt({
            prompt: rawPrompt,
            size: options.size || '',
            aspectRatio: options.aspectRatio || '',
            extra: options.extra || '',
            refKinds: prepared.kinds
          }));

    const title = String(options.title || `${kind === 'video' ? '视频' : '生图'} · ${rawPrompt.slice(0, 32)}`).slice(0, 100);
    const defaultTimeout = kind === 'video' ? 900 : 480;
    const responseTimeoutSeconds = Number.isInteger(Number(options.responseTimeoutSeconds))
      ? Math.min(1800, Math.max(60, Number(options.responseTimeoutSeconds)))
      : defaultTimeout;

    const job = {
      title,
      prompt: formattedPrompt,
      kind,
      source: options.source || 'deepseek',
      mode: 'execute',
      conversationMode: options.conversationMode === 'continue' ? 'continue' : 'new',
      promptMode: 'natural',
      responseTimeoutSeconds,
      allowFallback: options.allowFallback !== false,
      ...(options.accountId ? { accountId: options.accountId } : {}),
      ...(options.platformId ? { platformId: options.platformId } : {}),
      ...(options.taskType ? { taskType: options.taskType } : {}),
      ...(prepared.paths.length ? { attachments: prepared.paths } : {}),
      ...(prepared.hashes.length ? { uploadHashes: prepared.hashes } : {}),
      ...(prepared.tempDir ? { tempRefDir: prepared.tempDir } : {}),
      mediaParams: {
        rawPrompt,
        duration: kind === 'video' ? (Number(options.duration) || 6) : undefined,
        size: options.size || options.aspectRatio || '',
        resolution: options.resolution || '',
        extra: options.extra || '',
        model: options.model || (kind === 'video' ? 'muse-video' : 'muse-image')
      }
    };
    const batch = store.addTaskBatch({ requestId: options.requestId || randomUUID(), tasks: [job] });
    const task = batch.tasks[0];
    broadcast();
    setImmediate(pumpTasks);
    return task;
  } catch (err) {
    cleanupTempDir(prepared.tempDir);
    throw err;
  }
}

async function waitTaskCompletion(taskId, timeoutMs = 300000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !quitting) {
    const t = store.task(taskId);
    if (['completed', 'failed', 'cancelled', 'needs_attention'].includes(t.status)) return t;
    await new Promise(r => setTimeout(r, 1000));
  }
  return store.task(taskId);
}

async function keepaliveAccount(id) {
  store.account(id);
  const busy = store.get().tasks.some(t => t.accountId === id && BLOCKING_STATUSES.has(t.status));
  if (!busy) {
    const contents = await executionContents(id);
    if (!contents.isDestroyed() && !contents.isLoading()) {
      await bounded(contents.reload ? Promise.resolve(contents.reload()) : Promise.resolve(), 3000, '刷新超时').catch(() => {});
    }
  }
  await saveAccount(id, { force: true });
  return { accountId: id, savedAt: store.account(id).savedAt };
}

// A task holding a draft or waiting for manual review must still block
// dispatch, but it need not prevent a separate read of the settings page.
function quotaBusy(id, tasks) {
  return runningAccountId === id || stoppingAccounts.has(id) ||
    tasks.some(t => t.accountId === id && (t.status === 'running' || t.status === 'waiting_response'));
}

async function readQuotaPage(account, cached, signal) {
  const rec = recordFor(account.id);
  await abortable(rec.ready, signal);
  checkStopped(signal);
  const url = store.platform(account.platformId).url;
  const probe = new BrowserWindow({show:false, width:1440, height:920, webPreferences:remotePreferences(rec.ses)});
  const contents = probe.webContents;
  const destroy = () => { if (!probe.isDestroyed()) probe.destroy(); };
  signal.addEventListener('abort', destroy, {once:true});
  try {
    contents.setWindowOpenHandler(() => ({action:'deny'}));
    const guard = (event, target) => {
      if (!address(typeof target === 'string' ? target : target?.url, url)) event.preventDefault();
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    // Do not reuse an execution tab. It may be days old, open on an error
    // page or holding a draft. A temporary page shares the original session.
    await abortable(new Promise((resolve, reject) => {
      const failed = () => reject(Error('额度页面加载失败，请检查网络和登录状态'));
      contents.on('did-fail-load', (_event, _code, _detail, _url, mainFrame) => {
        if (mainFrame) failed();
      });
      contents.once('dom-ready', resolve);
      contents.loadURL(url).catch(failed);
    }), signal);
    if (!address(contents.getURL(), url)) throw Error('额度页面已跳转，请检查登录状态');
    return await readAccountQuota(contents, {
      signal, expectExtra: Boolean(cached?.extra_left && cached.extra_expires !== 'expired')
    });
  } finally {
    signal.removeEventListener('abort',destroy);
    destroy();
  }
}

async function refreshAccountQuota(id) {
  // Limit all callers together, including IPC, local API and account roles.
  while (activeQuotaReads.size >= maxQuotaReads) {
    await Promise.race([...activeQuotaReads.keys()].map(key => quotaChecks.get(key).catch(() => {})));
  }
  if (quitting || deletingAccounts.has(id)) throw Error('已取消额度查询');
  const account = store.account(id);
  const cached = account.quota;
  if (quotaBusy(id,store.get().tasks)) {
    const busyReason = '任务正在执行或等待回复，暂未刷新';
    if (!cached?.found) throw Error(busyReason);
    return { ...cached, account_id:id, account_name:account.name, cached:true, busy:true, busyReason };
  }
  const controller = new AbortController();
  activeQuotaReads.set(id,controller);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(40000)]);
  try {
    const parsed = await readQuotaPage(account, cached, signal);
    checkStopped(signal);
    if (quitting || deletingAccounts.has(id)) throw Error('已取消额度查询');
    const current=store.account(id);
    const verified=Boolean(parsed.found && isMuse(store.platform(current.platformId).url));
    const restored=verified && current.healthStatus==='auth_expired';
    store.update(id, {quota:parsed,...(restored?{confirmed:true,healthStatus:'ok',cooldownUntil:null,cooldownReason:''}:{})});
    if (verified) loginMonitor?.observe(id, 'verified');
    broadcast();
    return {...parsed, account_id:id, account_name:account.name, cached:false};
  } catch (err) {
    if (controller.signal.aborted) throw Error('已取消额度查询');
    if (isMuse(store.platform(account.platformId).url)) loginMonitor?.observe(id, 'unknown');
    if (signal.aborted) throw Error('读取额度超时，请检查网络和登录状态');
    throw err;
  } finally {
    activeQuotaReads.delete(id);
  }
}

async function checkAccountQuota(accountId, { force = false } = {}) {
  const data = store.get();
  let id = accountId;
  if (!id) {
    const candidates = data.accounts.filter(a => a.confirmed && normalizeProfile(a.profile).enabled)
      .sort((a,b) => String(a.quota?.checked_at || '').localeCompare(String(b.quota?.checked_at || '')));
    id = (candidates.find(a => !quotaBusy(a.id,data.tasks)) || candidates[0])?.id;
    if (!id) throw Error('没有可用的已登录账号来查询额度');
  }
  if (quotaChecks.has(id)) return quotaChecks.get(id);
  const account = store.account(id);
  const cached = account.quota;
  if (!force && cached?.found && Date.now() - Date.parse(cached.checked_at) < 60000) {
    return {...cached, account_id:id, account_name:account.name, cached:true};
  }
  const pending = refreshAccountQuota(id);
  quotaChecks.set(id,pending);
  try { return await pending; } finally { quotaChecks.delete(id); }
}

async function openStudio() {
  const studioUrl = store.get().automation?.studioUrl || 'http://127.0.0.1:8787';
  const healthUrl = studioUrl.replace(/\/+$/, '') + '/api/health';
  const probe = async () => {
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(1200) });
      return res.ok;
    } catch { return false; }
  };
  let online = await probe();
  if (!online) {
    const candidates = [
      process.env.MUSE_STUDIO_LAUNCHER || '',
      path.resolve(__dirname, '../../museAPI-video/start-with-manager.ps1'),
      path.resolve(path.dirname(process.execPath), '../museAPI-video/start-with-manager.ps1'),
      'D:\\Antigravity\\Projects\\museAPI-video\\start-with-manager.ps1'
    ].filter(Boolean);
    const launcher = candidates.find(p => fs.existsSync(p));
    if (launcher) {
      const pwsh = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const child = spawn(pwsh, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', launcher, '-NoBrowser'], {
        windowsHide: true,
        detached: true,
        stdio: 'ignore'
      });
      child.unref();
      const deadline = Date.now() + 9000;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 500));
        if (await probe()) { online = true; break; }
      }
    }
  }
  if (!testing) shell.openExternal(studioUrl).catch(() => {});
  return { opened: true, online, url: studioUrl };
}

async function rawDispatchAPI(req, res, url, body) {
  if (quitting) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ detail: '软件正在退出' }));
    return;
  }
  if (url.pathname.startsWith('/compat/muse2api')) {
    return compatHandler(req, res, url.pathname, body);
  }
  const mediaMatch = url.pathname.match(/^\/v1\/media\/file\/([^/?#]+)$/i);
  if (req.method === 'GET' && mediaMatch) {
    return serveMediaFile(req, res, mediaDir, decodeURIComponent(mediaMatch[1]));
  }
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'API 路由不存在' }));
}

async function dispatchAPI(method, route, data, params) {
  if (quitting) throw new Error('软件正在退出');
  if (method === 'GET' && route === '/v1/status') {
    const s = store.get();
    const activeCount = s.tasks.filter(t => ['pending', 'running', 'waiting_response'].includes(t.status)).length;
    const attentionCount = s.tasks.filter(t => t.status === 'needs_attention').length;
    return {
      product: 'muse-ai-manager',
      claimNoticeNoAutoApprove: true,
      version: app.getVersion(),
      accountCount: s.accounts.length,
      taskCount: s.tasks.length,
      activeCount,
      attentionCount,
      allowSubmit: s.automation.allowSubmit,
      autoApprove: s.automation.autoApprove !== false,
      maxConcurrency: s.automation.maxConcurrency || 5,
      promptMode: s.automation.promptMode || 'auto',
      responseCollection: true,
      mediaSupport: true,
      compatBaseUrl: `http://127.0.0.1:${s.automation.port}/compat/muse2api`,
      studioUrl: s.automation.studioUrl || 'http://127.0.0.1:8787'
    };
  }
  if (method === 'GET' && route === '/v1/accounts') return publicAccounts();
  if (method === 'GET' && route === '/v1/overview') return { accounts: publicAccounts(), taskCounts: store.get().tasks.reduce((counts, t) => ({ ...counts, [t.status]: (counts[t.status] || 0) + 1 }), {}), allowSubmit: store.get().automation.allowSubmit, autoApprove: store.get().automation.autoApprove !== false, maxConcurrency: store.get().automation.maxConcurrency || 5, promptMode: store.get().automation.promptMode || 'auto', studioUrl: store.get().automation.studioUrl || 'http://127.0.0.1:8787', routing: '按用途和必需标签筛选，优先剩余周额度高、健康无冷却且待办负载低的账号，失败自动冷却并切号。' };
  if (method === 'GET' && route === '/v1/platforms') return store.get().platforms;
  if (method === 'GET' && route === '/v1/media') return listGeneratedMedia(mediaDir, store.tasks(), Math.min(200, Math.max(1, Number(params.get('limit')) || 60)));
  if (method === 'POST' && route === '/v1/media/video') return serialize(() => createMediaTask({ ...data, kind: 'video', source: data.source || 'deepseek' }));
  if (method === 'POST' && route === '/v1/media/image') return serialize(() => createMediaTask({ ...data, kind: 'image', source: data.source || 'deepseek' }));
  if (method === 'POST' && route === '/v1/studio/open') return openStudio();
  if (method === 'POST' && route === '/v1/quota') {
    if (data?.all === true) {
      const results = [];
      for (const a of store.get().accounts.filter(acc => acc.confirmed && normalizeProfile(acc.profile).enabled)) {
        try { results.push({ ok: true, ...(await checkAccountQuota(a.id, { force: data?.force === true })) }); }
        catch (err) { results.push({ ok: false, account_id: a.id, account_name: a.name, error: err.message }); }
      }
      return { accounts: results };
    }
    return checkAccountQuota(data?.accountId || null, { force: data?.force === true });
  }
  if (method === 'GET' && route === '/v1/tasks') {
    const idFilter = params.get('ids')?.split(',').filter(Boolean);
    const wanted = idFilter ? new Set(idFilter) : null;
    return store.tasks().filter(t => (!wanted || wanted.has(t.id)) && (!params.get('accountId') || t.accountId === params.get('accountId')) && (!params.get('status') || t.status === params.get('status')));
  }
  if (method === 'POST' && route === '/v1/tasks') return serialize(() => addTask(data));
  if (method === 'POST' && route === '/v1/tasks/plan') return serialize(() => store.planTasks(data));
  if (method === 'POST' && route === '/v1/tasks/batch') return serialize(() => addTaskBatch(data));
  if (method === 'POST' && route === '/v1/tasks/clear') return serialize(() => clearTasks(data));
  if (method === 'POST' && route === '/v1/tasks/archive') return serialize(archiveTasks);
  if (method === 'POST' && route === '/v1/accounts') return serialize(async () => { const a = store.add(data); broadcast(); await select(a.id); return a; });
  if (method === 'POST' && route === '/v1/accounts/sync-sessions') return serialize(() => syncAllAccountSessions());
  if (method === 'POST' && route === '/v1/platforms') return serialize(() => { const p = store.addPlatform(data); broadcast(); return p; });
  const account = route.match(/^\/v1\/accounts\/([a-f0-9-]{36})(?:\/(open|save|context|observe|quota|reset-health))?$/i);
  if (account) {
    const id = account[1];
    if (method === 'GET' && account[2] === 'context') return accountContext(id);
    if (method === 'GET' && account[2] === 'observe') return observeAccount(id, params.has('maxChars') ? Number(params.get('maxChars')) : 12000);
    if (method === 'POST' && account[2] === 'quota') return checkAccountQuota(id, { force: data?.force === true });
    if (method === 'POST' && account[2] === 'reset-health') return serialize(() => resetAccountHealth(id));
    if (method === 'PATCH' && !account[2]) return serialize(() => { store.update(id, Object.fromEntries(['name', 'note', 'confirmed', 'profile'].filter(k => k in data).map(k => [k, data[k]]))); broadcast(); return publicAccounts().find(a => a.id === id); });
    if (method === 'DELETE' && !account[2]) return serialize(() => removeAccount(id, { stopTasks: params.get('stopTasks') === 'true' }));
    if (method === 'POST' && account[2] === 'open') return serialize(async () => {
      if (!testing && win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show(); win.focus();
      }
      await select(id);
      const needsWorker = data?.openWorker === true || executionWindows.has(id) || store.get().tasks.some(t => t.accountId === id && t.mode === 'execute' && ['running', 'waiting_response', 'needs_attention', 'failed'].includes(t.status));
      if (!testing && needsWorker) await openAccountWindow(id);
      else if (win && win.isMinimized()) await executionContents(id);
      return store.account(id);
    });
    if (method === 'POST' && account[2] === 'save') return serialize(async () => { await saveAccount(id, { force: true }); return store.account(id); });
  }
  const platform = route.match(/^\/v1\/platforms\/([a-z0-9-]+)$/i);
  if (method === 'PATCH' && platform) return serialize(() => { store.settings({ platformId: platform[1], ...(data.url ? { website: data.url } : {}), ...(data.adapter ? { adapter: data.adapter } : {}) }); broadcast(); return store.platform(platform[1]); });
  const task = route.match(/^\/v1\/tasks\/([a-f0-9-]{36})(?:\/(retry|complete|open-chat))?$/i);
  if (task) {
    if (method === 'GET' && !task[2]) return store.task(task[1]);
    if (method === 'DELETE' && !task[2]) return serialize(() => taskAction({ id: task[1], action: 'cancel' }));
    if (method === 'POST' && task[2] === 'open-chat') return serialize(async () => {
      const t = store.task(task[1]), p = store.platform(store.account(t.accountId).platformId);
      if (!testing && win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
      await select(t.accountId);
      const url = isNotice(t)?verified(t)?.url:t.execution?.conversationURL;
      if (url && new URL(url).origin === new URL(p.url).origin) await views.get(t.accountId).webContents.loadURL(url).catch(() => {});
      return { opened: true, taskId: t.id, accountId: t.accountId, conversationURL: url || p.url };
    });
    if (method === 'POST' && task[2]) return serialize(() => taskAction({ id: task[1], action: task[2], result: data.result }));
  }
  const error = new Error('API 路由不存在'); error.status = 404; throw error;
}
async function pumpTasks() {
  if (!store || quitting || workerBusy) return;
  const data = store.get(), blocked = new Set(data.tasks.filter(t => BLOCKING_STATUSES.has(t.status)).map(t => t.accountId));
  const maxConcurrency = data.automation?.maxConcurrency || 5;
  if (data.tasks.filter(t => t.status === 'waiting_response').length >= maxConcurrency) return;
  const accountMap = new Map(data.accounts.map(a => [a.id, a]));
  const task = data.tasks.filter(t => {
    const acc = accountMap.get(t.accountId);
    return acc && t.status === 'pending' && !activeQuotaReads.has(t.accountId) && !blocked.has(t.accountId) && !stoppingAccounts.has(t.accountId) && !deletingAccounts.has(t.accountId) && normalizeProfile(acc.profile).enabled && new Date(t.scheduledAt).getTime() <= Date.now();
  }).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0];
  if (!task) return;
  workerBusy = true; runningAccountId = task.accountId;
  const run = { controller: new AbortController(), runId: randomUUID() };
  taskRuns.set(task.id, run);
  const live = () => { checkStopped(run.controller.signal); if (!taskIsLive(task.id, 'running')) throw new Error('任务已停止'); };
  const wait = promise => abortable(promise, run.controller.signal);
  try {
    workerPromise = (async () => {
      if (quitting || store.task(task.id).status !== 'pending') return;
      store.update(task.accountId, { lastDispatchedAt: new Date().toISOString() });
      store.updateTask(task.id, { status: 'running', message: '正在准备网页任务', errorCode: null }); broadcast();
      const account = store.account(task.accountId), platform = store.platform(account.platformId);
      const natural = shouldUseNaturalPrompt(task, platform);
      if (task.mode !== 'prepare' && !store.get().automation.allowSubmit) {
        store.updateTask(task.id, { status: 'needs_attention', message: '自动提交尚未开启。请在设置中开启，或使用准备模式。' }); broadcast(); return;
      }
      const noticeJob=isNotice(task);
      const localChat = task.source === 'manager-chat';
      if (localChat) chatAccount(account.id);
      const defer=(kind,reason,retryAfter=0)=>{
        live();
        const patch=deferNotice(store.task(task.id),kind,reason,Date.now(),retryAfter);
        if(!patch)throw Error('无法确认提醒未发出，已停止自动等待');
        store.updateTask(task.id,patch);
        broadcast();
      };
      if(noticeJob&&!unattempted(store.task(task.id))){
        store.updateTask(task.id,{status:'needs_attention',message:'已有草稿或发送记录，未自动重发，请核对原会话。'});
        broadcast();return;
      }
      if(noticeJob&&task.noticeWait&&Date.now()-task.noticeWait.since>=600000)
        return defer('loading','已超过本轮提醒等待时间');
      if (task.mode === 'execute') {
        const manual = views.get(account.id)?.webContents;
        if (manual && !manual.isDestroyed() && !manual.isLoading()) {
          const observed = await wait(bounded(observePage(manual, isNotice(task)?{composerSelector:platform.adapter?.composerSelector}:platform.adapter, 20000), 5000, '当前网页未响应，未发送任务')); live();
          const expectedPrompt = wirePrompt(task, { natural });
          if (observed.draft?.trim() && observed.draft !== expectedPrompt && observed.draft !== task.preparedDraft) {
            store.updateTask(task.id, { status: 'needs_attention', execution: { stage: 'not_sent' }, message: '网页已有其他草稿，已保留。请先处理或清空输入框，再重试该任务。' }); broadcast(); return;
          }
        }
      }
      const contents = task.mode === 'execute'
        ? await wait(executionContents(account.id, { id: task.id, status: 'running' }))
        : (await wait(ensureView(account.id))).webContents;
      live();
      let chatTarget;
      const isMediaTask = task.kind === 'video' || task.kind === 'image';
      if (task.mode === 'execute') {
        if (localChat) {
          // The worker is shared by this account's jobs. Never continue a
          // private chat inside a different room's last thread.
          const previous = task.chatRoomId ? null : store.lastChatWithURL(account.id);
          const home = new URL(platform.url).href;
          const target = chatTarget = (!task.chatRoomId && task.conversationMode !== 'new' && address(previous?.execution.conversationURL, home)) || home;
          const deadline = Date.now() + 18000;
          while (contents.isLoading() && Date.now() < deadline) {
            await wait(new Promise(r => setTimeout(r, 180))); live();
          }
          if (contents.isLoading()) throw Error('Muse 网页仍在加载，未发送');
          if (contents.getURL() !== target) {
            const prior = await wait(bounded(responseSnapshot(contents,platform.adapter),5000,'执行窗口未响应，未发送'));
            live();
            if (prior.busy || prior.draftPresent || executionWindows.get(account.id)?.isVisible())
              throw Error('原会话正在使用或有草稿，请核对执行窗口，消息未发送');
            if (prior.blocker?.code === 'AUTH_REQUIRED') {
              applyAccountHealth(account.id, 'AUTH_REQUIRED', prior.blocker.message);
              throw Error(prior.blocker.message);
            }
            await wait(bounded(contents.loadURL(target), 20000, '无法打开指定会话，未发送')); live();
          }
          if (!address(contents.getURL(), home) || contents.getURL() !== target)
            throw Error('原对话已变化，未发送，请先核对网页');
        } else if (task.conversationMode === 'new' && !contents.isLoading() && contents.getURL() !== platform.url) {
          if (noticeJob && task.noticeWait && executionWindows.get(account.id)?.isVisible())
            throw Error('等待期间会话已变化，未输入或发送');
          if (noticeJob) {
            const prior=await wait(bounded(responseSnapshot(contents,platform.adapter,{notice:true}),5000,'未读到原会话'));
            live();
            if(prior.draftPresent||prior.blocker)throw Error(prior.blocker?.message||'原会话有草稿，已保留，未发送');
            if(prior.busy)return defer('busy',prior.busyReason||'会话正在生成回答');
          }
          await wait(bounded(contents.loadURL(platform.url), 20000, '新对话页面未加载完成，未发送任务')); live();
        }
        const loadDeadline = Date.now() + (noticeJob ? 2500 : 15000);
        while (!contents.isDestroyed() && contents.isLoading() && Date.now() < loadDeadline && !quitting) {
          live(); await wait(new Promise(r => setTimeout(r, 200)));
        }
        if (quitting) return;
        let baseline;
        if(noticeJob){
          // Inspect the existing background worker without focusing or typing.
          // If the cold page needs longer, yield the scheduler to other accounts.
          if(contents.isLoading())return defer('loading','正在唤醒 Muse，等待网页加载');
          const prompt=wirePrompt(task,{natural});
          const input={origin:new URL(platform.url).origin,prompt,composerSelector:platform.adapter?.composerSelector};
          const inspect=async()=>{
            const snapshot=await wait(bounded(responseSnapshot(contents,platform.adapter,{notice:true}),5000,'会话未响应'));
            live();
            if(snapshot.blocker)return {snapshot};
            if(snapshot.messages.some(m=>m.role==='user'&&normalized(m.text)===normalized(prompt)))
              return {stop:'当前会话已有相同通知，请核对原消息'};
            if(snapshot.busy)return {defer:'busy',message:snapshot.busyReason||'会话正在生成回答'};
            const p=await wait(bounded(probeComposer(contents,input),5000,'输入框未响应'));
            live();
            if(!p.ok){
              if(['CHAT_LOADING','COMPOSER_MISSING','COMPOSER_LOCKED'].includes(p.code))
                return {defer:'loading',message:p.message};
              return {stop:p.message};
            }
            if(snapshot.url!==p.url)return {stop:'会话地址已改变'};
            return {snapshot};
          };
          for(let pass=0;pass<2;pass++){
            if(pass)await wait(new Promise(r=>setTimeout(r,500)));
            let probe;
            try{probe=await inspect();}
            catch(e){
              live();
              if(contents.isLoading()||/未响应|Execution context was destroyed/.test(e.message))
                return defer('loading','正在恢复 Muse 页面');
              throw e;
            }
            if(probe.defer)return defer(probe.defer,probe.message);
            if(probe.stop||baseline&&baseline.url!==probe.snapshot.url){
              store.updateTask(task.id,{status:'needs_attention',execution:{stage:'not_sent'},message:(probe.stop||'会话已变化')+'，未发送'});
              broadcast();return;
            }
            baseline=probe.snapshot;
            if(baseline.blocker)break;
          }
          if(!baseline.blocker&&task.claimAssignment){
            let outcome;
            try{outcome=await wait(claims.checkNotice(task));}
            catch(err){
              live();
              if(err.transient)return defer('github','GitHub 暂时无法核对任务',err.delay||0);
              store.updateTask(task.id,{status:'needs_attention',errorCode:'CLAIM_CHECK',execution:{stage:'not_sent'},message:err.message+'，未发送提醒'});
              broadcast();return;
            }
            live();
            if(outcome.state!=='pending'){
              const patch=skipNotice(store.task(task.id),outcome);
              if(!patch)throw Error('无法确认本次派单，未发送');
              store.updateTask(task.id,patch);broadcast();return;
            }
          }
        }else{
          baseline=await wait(bounded(responseSnapshot(contents,platform.adapter),6000,'网页未响应，未发送任务'));live();
        }
        if (baseline.blocker || baseline.busy) {
          const code = baseline.blocker?.code || 'ACCOUNT_BUSY';
          const msg = baseline.blocker?.message || '该账号正在生成其他回答，尚未发送本次任务。';
          if (tryFailoverTask(task, code, msg, { skipCooldown: !baseline.blocker })) return;
          store.updateTask(task.id, {
            status: 'needs_attention',
            errorCode: code,
            execution: { stage: 'not_sent' },
            message: msg
          });
          broadcast(); return;
        }
        if (localChat) {
          chatAccount(account.id);
          if (baseline.url!==contents.getURL() || baseline.url!==chatTarget) throw Error('会话地址已变化，未发送');
          if (task.chatRoomId && baseline.messages.length) {
            store.updateTask(task.id,{status:'needs_attention',execution:{stage:'not_sent'},errorCode:'CHAT_NOT_EMPTY',
              message:'群聊入口恢复了旧消息。请在该账号的执行窗口切换到空白新会话，再手动重试。本轮未发送。'});
            broadcast(); return;
          }
          if (!address(contents.getURL(), platform.url) || !store.get().automation.allowSubmit)
            throw Error('网页或发送授权发生变化，未发送');
        }
        let baselineMediaSources = [];
        let baselineAgentCount = 0;
        let baselineAttachmentCount = 0;
        if (isMediaTask) {
          await scrollChatToBottom(contents);
          const mSnap = await wait(bounded(mediaSnapshot(contents), 6000, '网页媒体状态未响应')).catch(() => ({ attachments: [], agentCount: 0 }));
          baselineMediaSources = [...collectSources(mSnap.attachments)];
          baselineAgentCount = mSnap.agentCount || 0;
          baselineAttachmentCount = (mSnap.attachments || []).length;
        }
        store.updateTask(task.id, {
          ...(isMediaTask ? { progress: 15 } : {}),
          execution: {
            stage: noticeJob ? 'not_sent' : 'sending',
            promptStyle: (natural || isMediaTask) ? 'natural' : 'marked',
            sentPrompt: wirePrompt(task, { natural }),
            baselineIds: baseline.messages.map(m => m.id),
            ...(isNotice(task)?{baselineHadExactNotice:baseline.messages.some(m=>m.role==='user' && normalized(m.text)===normalized(wirePrompt(task,{natural}))),candidateURL:contents.getURL()}:{}),
            ...(isMediaTask ? { baselineMediaSources, baselineAgentCount, baselineAttachmentCount } : {}),
            ...(!isNotice(task)?{conversationURL:contents.getURL()}:{})
          },
          responseDeadline: new Date(Date.now() + (task.responseTimeoutSeconds || (isMediaTask ? 900 : 600)) * 1000).toISOString()
        });
      }
      const prepTimeoutMs = isMediaTask && task.attachments?.length ? 95000 : 65000;
      const nativeComposer=isNotice(task) ? async input=>{
        if(account.platformId!=='muse'||!isMuse(platform.url))return {status:'needs_attention',message:'GitHub 派单回车发送仅支持 Muse 的已授权执行窗口'};
        const worker=executionWindows.get(account.id);
        const prior=BrowserWindow.getFocusedWindow();
        const alreadyVisible=worker?.isVisible();
        let lostFocus=false;
        const interrupted=()=>{lostFocus=true;};
        const correctWindow=()=>Boolean(!lostFocus&&!quitting&&taskIsLive(task.id,'running')&&worker&&!worker.isDestroyed()&&!contents.isDestroyed()&&
          executionWindows.get(account.id)===worker&&worker.museWorkerAccount===account.id&&worker.webContents===contents&&address(contents.getURL(),platform.url));
        try{
          const outcome=await nativeNoticeEnter(contents,{...input,origin:new URL(platform.url).origin},{
            signal:run.controller.signal,
            ensureFocus:async()=>{
              if(!correctWindow())return false;
              worker.pendingNotice=null;
              worker.museInteractive=true;
              if(worker.isMinimized())worker.restore();
              if(!worker.isVisible())worker.show();
              if(!worker.isFocused())worker.focus();
              if(!contents.isFocused())contents.focus();
              const until=Date.now()+800;
              while(correctWindow()&&(!worker.isFocused()||!contents.isFocused())&&Date.now()<until)await new Promise(r=>setTimeout(r,40));
              if(!correctWindow()||!worker.isFocused()||!contents.isFocused())return false;
              worker.on('blur',interrupted);
              return true;
            },
            beforeDraft:async()=>{
              // The initial snapshot may have been taken before the visible
              // worker finished restoring its conversation. Recheck it now.
              const fresh=await wait(bounded(responseSnapshot(contents,platform.adapter,{notice:true}),5000,'未读到会话记录'));
              live();
              if(!correctWindow())return '执行窗口已经变化';
              if(fresh.blocker)return fresh.blocker.message;
              if(fresh.busy)return {defer:'busy',message:fresh.busyReason||'会话正在生成其他回答'};
              if(fresh.url!==store.task(task.id).execution.candidateURL)return '执行会话已经变化';
              if(!store.get().automation.allowSubmit)return '自动提交已关闭';
              if(fresh.messages.some(m=>m.role==='user'&&normalized(m.text)===normalized(input.prompt)))return '当前会话已有相同通知';
              const execution=store.task(task.id).execution;
              store.updateTask(task.id,{message:'会话已就绪，正在核对派单草稿',noticeWait:null,execution:{...execution,stage:'sending',
                baselineIds:fresh.messages.map(m=>m.id),baselineHadExactNotice:false,candidateURL:fresh.url}});
              broadcast();
            },
            beforeEnter:async()=>{
              const fresh=await wait(bounded(responseSnapshot(contents,platform.adapter,{notice:true}),5000,'回车前未读到会话记录'));
              live();
              if(!store.get().automation.allowSubmit)return '自动提交已关闭';
              if(fresh.blocker||fresh.busy)return fresh.blocker?.message||fresh.busyReason||'会话正在生成回答';
              if(fresh.messages.some(m=>m.role==='user'&&normalized(m.text)===normalized(input.prompt)))return '会话里已有相同通知';
            },
            onDraftVerified:()=>{
              live();
              store.updateTask(task.id,{message:'已读到完整草稿，正在复核内容和焦点',
                execution:{...store.task(task.id).execution,draftVerifiedAt:new Date().toISOString()}});
              broadcast();
            },
            onEnter:()=>{
              live();
              worker.pendingNotice={id:task.id,prior:prior!==worker?prior:null};
              store.updateTask(task.id,{message:'已按一次回车，等待 Muse 接收消息，核实后将收起窗口',
                execution:{...store.task(task.id).execution,enterAttemptedAt:new Date().toISOString()}});
              broadcast();
            },
            onWait:(phase,code)=>{
              if(correctWindow()) {
                const reason=code==='CHAT_LOADING'?'正在等待 Muse 加载会话和输入框':code==='DRAFT_SYNC'?'正在等待 Muse 识别草稿':
                  phase==='send'?'草稿已准备，等待网页解锁':'输入框暂不可编辑，等待网页解锁';
                store.updateTask(task.id,{message:reason+'，尚未发送（最多 12 秒）'});
                broadcast();
              }
            },
            checkWindow:()=>correctWindow()&&worker.isVisible()&&worker.isFocused()&&contents.isFocused()
          });
          if(outcome.defer&&!alreadyVisible&&correctWindow()&&worker.isFocused()){
            worker.museInteractive=false;
            worker.hide();
            if(prior&&prior!==worker&&!prior.isDestroyed()&&prior.isVisible()&&!prior.isMinimized())prior.focus();
          }
          return outcome;
        } finally {
          if(worker&&!worker.isDestroyed())worker.removeListener('blur',interrupted);
        }
      } : null;
      const result = await wait(bounded(prepareTask(contents, task, platform.adapter || {}, { signal: run.controller.signal, runId: run.runId, natural: natural || isMediaTask, nativeComposer, chatURL: localChat ? store.task(task.id).execution.conversationURL : null }), prepTimeoutMs, '网页执行超时；可能已经发送，重试只会检查结果以避免重复'));
      live();
      if(noticeJob&&result.defer)return defer(result.defer,result.message);
      if (isNotice(task) && result.status === 'submitted') {
        store.updateTask(task.id,{status:'waiting_response',submittedAt:null,
          execution:{...store.task(task.id).execution,stage:'verifying_notice'},
          responseDeadline:new Date(Date.now()+75000).toISOString(),
          message:'已按一次回车，正在核对原对话，未确认前保留执行窗口，不自动重发'});
      } else if (task.mode === 'execute' && result.status === 'submitted') {
        store.updateTask(task.id, {
          status: 'waiting_response',
          ...(isMediaTask ? { progress: 20 } : {}),
          submittedAt: new Date().toISOString(),
          execution: { ...store.task(task.id).execution, stage: 'awaiting_response', ...(result.sentPrompt ? { sentPrompt: result.sentPrompt } : {}) },
          message: isMediaTask
            ? (task.kind === 'video' ? '已发送视频任务，正在等待 Muse 渲染成品' : '已发送生图任务，正在等待 Muse 生成图片')
            : localChat ? '已尝试提交，正在核对原消息和回复' : '已发送，正在自动等待并收集完整结果'
        });
      } else {
        const { sentPrompt: _sp, ...rest } = result;
        store.updateTask(task.id, { ...rest, ...(task.mode === 'execute' ? { execution: { ...store.task(task.id).execution, stage: 'not_sent' } } : {}) });
      }
      await wait(saveAccount(account.id));
      if (!deletingAccounts.has(account.id)) { broadcast(); bounds(); }
    })();
    await workerPromise;
  } catch (err) {
    if (!run.controller.signal.aborted && taskIsLive(task.id, 'running')) {
      const fresh=store.task(task.id);
      const unknown=(isNotice(fresh)||fresh.source==='manager-chat')&&fresh.execution?.stage==='sending';
      store.updateTask(task.id,unknown?{status:'needs_attention',errorCode:'SUBMISSION_UNCONFIRMED',message:'可能已尝试发送，尚未确认送达，不会自动重发'}:{ status: 'failed', message: err.message }); broadcast();
    }
  } finally {
    taskRuns.delete(task.id); workerBusy = false; workerPromise = null; runningAccountId = null;
    if (!quitting) setImmediate(pumpTasks);
  }
}
function expireResponse(task, partialResult = '', userSeen = true) {
  if (!taskIsLive(task.id, 'waiting_response')) return;
  const current = store.task(task.id);
  const count = (current.responseTimeoutCount || 0) + 1;
  const limit = store.get().automation?.maxResponseTimeouts || 2;
  const finalTimeout = !userSeen || count >= limit;
  store.updateTask(task.id, {
    responseTimeoutCount: count,
    errorCode: userSeen ? 'RESPONSE_TIMEOUT' : 'SUBMISSION_UNCONFIRMED',
    ...(partialResult ? { partialResult: partialResult.slice(0, 20000) } : {}),
    status: finalTimeout ? 'failed' : 'waiting_response',
    responseDeadline: new Date(Date.now() + (task.responseTimeoutSeconds || 600) * 1000).toISOString(),
    message: !userSeen
      ? '未能确认网页接收了任务，已停止等待并释放账号，避免重复发送。'
      : count >= limit
        ? '结果收集达到超时次数，已结束本地任务并释放账号；已发送请求不会撤回，重试仅检查原会话'
        : `结果收集超时，继续检查原会话（${count}/${limit}），不重复发送`
  });
  if (finalTimeout) applyAccountHealth(task.accountId, 'RESPONSE_TIMEOUT', '回答收集超时');
  responseProgress.delete(task.id); broadcast(); setImmediate(pumpTasks);
}
async function monitorMediaTask(task, contents, platform, expired) {
  let st = mediaProgress.get(task.id);
  if (!st) {
    st = {
      ignoredSources: new Set(),
      stableSrc: '',
      stableHits: 0,
      refusalText: '',
      refusalHits: 0,
      textStable: '',
      textHits: 0,
      extracting: false,
      seenStop: false,
      startedAt: Date.parse(task.submittedAt || task.createdAt || '') || Date.now()
    };
    mediaProgress.set(task.id, st);
  }
  if (st.extracting) return;

  const baseSnap = await bounded(responseSnapshot(contents, platform.adapter), 5000, '网页暂时没有响应');
  if (!taskIsLive(task.id, 'waiting_response')) return;
  if (baseSnap.url && baseSnap.url !== task.execution?.conversationURL) {
    try {
      if (new URL(baseSnap.url).origin === new URL(platform.url).origin) {
        store.updateTask(task.id, { execution: { ...store.task(task.id).execution, conversationURL: baseSnap.url } });
      }
    } catch {}
  }
  if (baseSnap.blocker) {
    if (tryFailoverTask(task, baseSnap.blocker.code, baseSnap.blocker.message)) return;
    store.updateTask(task.id, { status: 'needs_attention', errorCode: baseSnap.blocker.code, message: baseSnap.blocker.message });
    mediaProgress.delete(task.id); cleanupTempDir(task.tempRefDir); broadcast(); setImmediate(pumpTasks); return;
  }
  await maybeAutoApprove(task, contents, platform);
  if (!taskIsLive(task.id, 'waiting_response')) return;

  await scrollChatToBottom(contents);
  const mSnap = await bounded(mediaSnapshot(contents), 5000, '读取网页媒体超时');
  if (!taskIsLive(task.id, 'waiting_response')) return;

  const expect = task.kind === 'image' ? 'image' : 'video';
  if (mSnap.hasStop) st.seenStop = true;

  const baselineSources = new Set([
    ...(task.execution?.baselineMediaSources || []),
    ...st.ignoredSources
  ]);
  const matched = pickMatchingAttachment(mSnap.attachments, { expect, baselineSources });
  const elapsedSec = Math.max(0, (Date.now() - st.startedAt) / 1000);

  if (matched) {
    const readyBySize = (matched.w || 0) > 0 && (matched.h || 0) > 0;
    if (matched.selectedSrc === st.stableSrc) st.stableHits++;
    else { st.stableSrc = matched.selectedSrc; st.stableHits = 1; }

    if (readyBySize || st.stableHits >= 2) {
      st.extracting = true;
      try {
        store.updateTask(task.id, { progress: 90, message: expect === 'video' ? '检测到视频成品，正在提取并保存本地' : '检测到图片成品，正在提取并保存本地' });
        broadcast();
        const uploadHashes = new Set(task.uploadHashes || []);
        const extracted = await bounded(
          extractMediaFromPage(contents, { attachment: matched, expect, mediaDir, uploadHashes }),
          120000,
          '提取媒体文件超时'
        );
        if (!taskIsLive(task.id, 'waiting_response')) return;
        if (extracted.isUploadedRef) {
          for (const k of ['src', 'vSrc', 'iSrc', 'selectedSrc']) if (matched[k]) st.ignoredSources.add(matched[k]);
          st.stableSrc = ''; st.stableHits = 0;
          return;
        }
        const mediaResult = {
          filename: extracted.filename,
          path: extracted.path,
          bytes: extracted.bytes,
          mime: extracted.mime,
          ext: extracted.ext,
          kind: extracted.kind,
          w: extracted.w,
          h: extracted.h,
          via: extracted.via
        };
        const label = extracted.kind === 'video' ? '视频' : '图片';
        const kb = Math.max(1, Math.round(extracted.bytes / 1024));
        const sizeText = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
        store.updateTask(task.id, {
          status: 'completed',
          progress: 100,
          mediaResult,
          result: `已生成${label}：${extracted.filename}（${sizeText}），保存路径：${extracted.path}`,
          completedAt: new Date().toISOString(),
          message: `已完成${label}生成并保存到本地`,
          completionEvidence: { kind: `media_${extracted.kind}`, filename: extracted.filename, via: extracted.via },
          execution: { ...store.task(task.id).execution, stage: 'completed' }
        });
        clearAccountHealth(task.accountId);
        mediaProgress.delete(task.id);
        cleanupTempDir(task.tempRefDir);
        broadcast();
        setImmediate(pumpTasks);
        return;
      } catch (err) {
        if (!taskIsLive(task.id, 'waiting_response')) return;
        if (expired) {
          store.updateTask(task.id, { status: 'failed', errorCode: 'MEDIA_EXTRACT_FAILED', message: err.message || '提取媒体失败', completedAt: new Date().toISOString() });
          mediaProgress.delete(task.id); cleanupTempDir(task.tempRefDir); broadcast(); setImmediate(pumpTasks); return;
        }
        // Keep retrying extraction on subsequent ticks until deadline unless mismatched type.
        if (/拒绝以图片冒充视频/.test(err.message || '')) {
          for (const k of ['src', 'vSrc', 'iSrc', 'selectedSrc']) if (matched[k]) st.ignoredSources.add(matched[k]);
          st.stableSrc = ''; st.stableHits = 0;
        }
      } finally {
        st.extracting = false;
      }
    }
  } else {
    // Detect explicit refusal or text-only reply (never fail on pending-status messages).
    const refusal = mediaRefusalText(mSnap.lastAgentText, expect);
    if (refusal) {
      if (refusal === st.refusalText) st.refusalHits++;
      else { st.refusalText = refusal; st.refusalHits = 1; }
      if (st.refusalHits >= 4 && elapsedSec > 8) {
        store.updateTask(task.id, {
          status: 'failed',
          errorCode: 'WEBSITE_DECLINED',
          result: refusal,
          completedAt: new Date().toISOString(),
          message: `Muse 未生成${expect === 'video' ? '视频' : '图片'}：${refusal}`
        });
        mediaProgress.delete(task.id); cleanupTempDir(task.tempRefDir); broadcast(); setImmediate(pumpTasks); return;
      }
    } else {
      st.refusalText = ''; st.refusalHits = 0;
    }

    const baseAgentCnt = task.execution?.baselineAgentCount || 0;
    const baseAttCnt = task.execution?.baselineAttachmentCount || 0;
    if (mSnap.agentCount > baseAgentCnt && mSnap.lastAgentText && !mSnap.hasStop && mSnap.attachments.length <= baseAttCnt) {
      if (!mediaStatusPending(mSnap.lastAgentText)) {
        if (mSnap.lastAgentText === st.textStable) st.textHits++;
        else { st.textStable = mSnap.lastAgentText; st.textHits = 1; }
        if (st.textHits >= 15 && elapsedSec > 10) {
          const clean = mSnap.lastAgentText.replace(/\s+/g, ' ').trim().slice(0, 240);
          store.updateTask(task.id, {
            status: 'failed',
            errorCode: 'WEBSITE_DECLINED',
            result: clean,
            completedAt: new Date().toISOString(),
            message: `Muse 未生成媒体，仅返回文本：${clean}`
          });
          mediaProgress.delete(task.id); cleanupTempDir(task.tempRefDir); broadcast(); setImmediate(pumpTasks); return;
        }
      } else {
        st.textHits = 0;
      }
    } else {
      st.textHits = 0;
    }
  }

  if (expired) {
    applyAccountHealth(task.accountId, 'MEDIA_TIMEOUT', expect === 'video' ? '视频生成超时' : '图片生成超时');
    store.updateTask(task.id, {
      status: 'failed',
      errorCode: 'MEDIA_TIMEOUT',
      completedAt: new Date().toISOString(),
      message: expect === 'video' ? '视频生成超时，未检测到新视频成品，已释放账号' : '图片生成超时，未检测到新图片成品，已释放账号'
    });
    mediaProgress.delete(task.id); cleanupTempDir(task.tempRefDir); broadcast(); setImmediate(pumpTasks); return;
  }

  // Smooth milestone progress update.
  const targetProgress = Math.min(82, 20 + (st.seenStop ? 15 : 0) + Math.floor(elapsedSec / (expect === 'video' ? 10 : 4)));
  const currentTask = store.task(task.id);
  if (targetProgress > (currentTask.progress || 0) + 4) {
    store.updateTask(task.id, { progress: targetProgress });
    broadcast();
  }
}

// Check a freshly loaded page in the same account session, not the DOM
// that just handled click (which can contain an optimistic local bubble).
async function inspectPersistedNotice(task, platform, candidate) {
  const rec=recordFor(task.accountId);
  await rec.ready;
  if (!taskIsLive(task.id,'waiting_response') || quitting) return null;
  const winCheck=new BrowserWindow({show:false,width:1150,height:820,webPreferences:remotePreferences(rec.ses)});
  winCheck.setMenu(null);
  const wc=winCheck.webContents;
  const guard=(event,...args)=>{
    const url=typeof args[0]==='string'?args[0]:args[0]?.url;
    if(!address(url,platform.url))event.preventDefault();
  };
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',guard);wc.on('will-redirect',guard);
  try {
    // Keep one cold verifier alive while Muse restores its chat history.
    // Reopening it every few seconds can prevent hydration indefinitely.
    const deadline=Math.min(Date.parse(task.responseDeadline),Date.now()+35000);
    if(Date.now()>=deadline)return null;
    await bounded(wc.loadURL(candidate.url),Math.min(20000,deadline-Date.now()),'原对话暂不可读');
    let restoredAt=0;
    do {
      if (!taskIsLive(task.id,'waiting_response')||quitting) return null;
      const snapshot=await bounded(responseSnapshot(wc,platform.adapter),2500,'原对话暂不可读');
      const proof=independentlyReloaded(task,snapshot,platform.url,candidate);
      if(proof)return proof;
      if(explicitFailure(task,snapshot,platform.url))return {blocked:true};
      if(snapshot.blocker||snapshot.url!==candidate.url)return null;
      // Once this account's history is restored it can be a snapshot taken
      // before server persistence. Retry a fresh load within the 75s budget.
      if(snapshot.messages.some(m=>m.id===candidate.messageId||m.id===candidate.anchorId))restoredAt ||= Date.now();
      if(restoredAt&&Date.now()-restoredAt>=5000)return null;
      await new Promise(r=>setTimeout(r,restoredAt?350:700));
    }while(Date.now()<deadline);
  } catch {}
  finally { if(!winCheck.isDestroyed())winCheck.destroy(); }
  return null;
}
function stopUnverifiedNotice(task,blocker,snapshot){
  if(!taskIsLive(task.id,'waiting_response'))return;
  const found=snapshot?.messages?.some(m=>m.role==='user'&&normalized(m.text)===normalized(task.execution?.sentPrompt));
  const detail=blocker?.message||(found?'执行窗口出现过相同文字，但未能独立核实送达。':
    snapshot?.draftPresent?'执行窗口仍有草稿，未找到匹配的用户消息。':
    snapshot?'执行窗口未找到匹配的用户消息。':'未能读取执行窗口。');
  store.updateTask(task.id,{status:'needs_attention',submittedAt:null,errorCode:'SUBMISSION_UNCONFIRMED',
    message:detail+'未确认送达，不会自动重发。请检查执行窗口和 GitHub 回执。'});
  proofTriedAt.delete(task.id);broadcast();setImmediate(pumpTasks);
}
// The send window belongs to this attempt only. A later manual open,
// another task or a newly typed draft cancels the automatic hide.
function hideConfirmedNotice(task){
  const worker=executionWindows.get(task.accountId);
  if(!worker||worker.isDestroyed()||worker.pendingNotice?.id!==task.id)return;
  const {prior}=worker.pendingNotice;
  worker.pendingNotice=null;
  const focused=worker.isFocused();
  worker.museInteractive=false;
  worker.hide();
  if(focused&&prior&&!prior.isDestroyed()&&prior.isVisible()&&!prior.isMinimized())prior.focus();
}
// A matching receipt completes the notification, not the work on the task
// card. Never manufacture a Muse message ID or a conversation URL.
function acceptReceipt(receipt,accountId){
  if(quitting||receipt?.state!=='claimed')return;
  const task=store.tasks().find(t=>isNotice(t)&&t.title===receipt.noticeId&&t.accountId===accountId);
  if(!task||!task.execution?.enterAttemptedAt||
     !['waiting_response','needs_attention','completed'].includes(task.status))return;
  const previous=task.claimReceipt;
  if(previous&&(!receipt.taskStatus||previous.taskStatus===receipt.taskStatus&&!!previous.resultConfirmedAt===!!receipt.resultConfirmed))return;
  const now=new Date().toISOString();
  const claimReceipt={...receipt,checkedAt:previous?.checkedAt||now};
  if(receipt.taskStatus==='已完成'){
    claimReceipt.completedAt=previous?.completedAt||now;
    if(receipt.resultConfirmed)claimReceipt.resultConfirmedAt=previous?.resultConfirmedAt||now;
  }
  const changes={claimReceipt,errorCode:null,message:'GitHub 已核对本轮回执，'+receipt.member+' 已领单。'+
    (claimReceipt.completedAt?(claimReceipt.resultConfirmedAt?'任务已完成，已核对结果回写。':'任务已完成，结果回写尚未核实。'):'')};
  if(task.status!=='completed'){
    changes.status='completed';
    changes.completedAt=now;
    changes.completionEvidence={kind:'github_claim_receipt',noticeId:receipt.noticeId};
  }
  store.updateTask(task.id,changes);
  hideConfirmedNotice(task);
  if(claimReceipt.resultConfirmedAt)receiptChecks.delete(task.id);
  else receiptChecks.set(task.id,{count:3,after:Date.now()+120000});
  proofTriedAt.delete(task.id);responseProgress.delete(task.id);
  broadcast();setImmediate(pumpTasks);
}
const receiptChecks=new Map();
let checkingReceipts=false;
async function checkReceipts(){
  if(quitting||checkingReceipts)return;
  checkingReceipts=true;
  try{
    const now=Date.now();
    // A Muse can claim via its own hook while the web reminder is still
    // waiting. Also reconcile older blocked reminders, read-only, never retry.
    const unsent=store.tasks().filter(t=>t.claimAssignment&&unattempted(t)&&
      t.execution?.stage==='not_sent'&&!t.execution.draftVerifiedAt&&
      (t.status==='needs_attention'||(t.status==='pending'&&t.noticeWait))&&
      now-Date.parse(t.createdAt)<7*86400000&&(receiptChecks.get(t.id)?.after||0)<=now);
    for(const t of unsent.slice(-3)){
      if(quitting)return;
      const count=(receiptChecks.get(t.id)?.count||0)+1;
      receiptChecks.set(t.id,{count,after:now+Math.min(1800000,30000*2**(count-1))});
      try{
        const outcome=await claims.checkNotice(t);
        if(!taskIsLive(t.id,t.status))continue;
        const fresh=store.task(t.id);
        if(fresh.updatedAt!==t.updatedAt)continue;
        const patch=skipNotice(fresh,outcome);
        if(!patch)continue;
        store.updateTask(t.id,patch);
        receiptChecks.delete(t.id);
        broadcast();setImmediate(pumpTasks);
      }catch{ /* No positive evidence: leave the original reminder untouched. */ }
    }
    const tasks=store.tasks().filter(t=>isNotice(t)&&!t.claimReceipt?.resultConfirmedAt&&t.execution?.enterAttemptedAt&&
      (t.status==='completed'||(t.status==='needs_attention'&&t.errorCode==='SUBMISSION_UNCONFIRMED')||
       (t.status==='waiting_response'&&!verified(t)))&&
      now-Date.parse(t.execution.enterAttemptedAt)<7*86400000&&(receiptChecks.get(t.id)?.after||0)<=now);
    tasks.sort((a,b)=>Number(!!a.claimReceipt)-Number(!!b.claimReceipt)||Date.parse(b.createdAt)-Date.parse(a.createdAt));
    for(const t of tasks.slice(0,3)){
      if(quitting)return;
      const count=(receiptChecks.get(t.id)?.count||0)+1;
      receiptChecks.set(t.id,{count,after:now+Math.min(1800000,30000*2**(count-1))});
      try{acceptReceipt(await gitWatcher.receipt(t),t.accountId);}
      catch{ /* Failed reads leave the task intact for the next status check. */ }
    }
  }finally{checkingReceipts=false;}
}
async function monitorResponses() {
  if (!store || quitting) return;
  // A cold verifier for one account must not stall every other response.
  const snapshotState=store.get();
  const accountIds = new Set(snapshotState.accounts.map(a => a.id));
  await Promise.allSettled(snapshotState.tasks.filter(t => t.status === 'waiting_response' && accountIds.has(t.accountId) && !monitoring.has(t.id)).map(async task => {
      monitoring.add(task.id);
      const expired = Date.now() > new Date(task.responseDeadline || task.createdAt).getTime();
      try {
        if (!taskIsLive(task.id, 'waiting_response')) return;
        const contents = await executionContents(task.accountId, { id: task.id, status: 'waiting_response' });
        if (!taskIsLive(task.id, 'waiting_response')) return;
        if (contents.isLoading()) {
          if (expired) {if(isNotice(task)&&!verified(task))stopUnverifiedNotice(task);else expireResponse(task, task.partialResult || '', true);}
          return;
        }
        const platform = store.platform(store.account(task.accountId).platformId);
        if (task.kind === 'video' || task.kind === 'image') {
          await monitorMediaTask(task, contents, platform, expired);
          return;
        }
        const snapshot = await bounded(responseSnapshot(contents, platform.adapter), 5000, '网页暂时没有响应');
        if (!taskIsLive(task.id, 'waiting_response')) return;
        if(isNotice(task)){
          let proof=verified(task);
          if(!proof){
            if(expired||snapshot.blocker){stopUnverifiedNotice(task,snapshot.blocker,snapshot);return;}
            if(explicitFailure(task,snapshot,platform.url)){stopUnverifiedNotice(task,{message:'Muse 在本条消息下显示未确认送达或发送失败。'});return;}
            const candidate=provisional(task,snapshot,platform.url);
            if(!candidate || Date.now()-(proofTriedAt.get(task.id)||0)<7000)return;
            proofTriedAt.set(task.id,Date.now());
            if (!task.execution?.messageSeenAt||task.execution.candidateURL!==candidate.url) {
              const execution=store.task(task.id).execution;
              store.updateTask(task.id,{execution:{...execution,candidateURL:candidate.url,messageSeenAt:execution.messageSeenAt||new Date().toISOString()},
                message:'已在会话中看到本条通知，正在独立核对送达'});
              broadcast();
            }
            proof=await inspectPersistedNotice(task,platform,candidate);
            if(!proof||!taskIsLive(task.id,'waiting_response'))return;
            if(proof.blocked){stopUnverifiedNotice(task,{message:'Muse 在本条消息下显示未确认送达或发送失败。'});return;}
            const execution=store.task(task.id).execution;
            const submittedAt=new Date().toISOString();
            store.updateTask(task.id,{submittedAt,execution:{...execution,stage:'awaiting_response',conversationURL:proof.url,verifiedNotice:proof},
              responseDeadline:new Date(Date.now()+(task.responseTimeoutSeconds||600)*1000).toISOString(),
              message:'已在独立加载的原对话确认通知，等待回答和 GitHub 领单回执'});
            proofTriedAt.delete(task.id);broadcast();
            const latest=await bounded(responseSnapshot(contents,platform.adapter),3000,'执行窗口暂不可读');
            if(!taskIsLive(task.id,'waiting_response'))return;
            if(!latest.draftPresent&&latest.url===proof.url&&!latest.blocker)hideConfirmedNotice(task);
            return;
          }
          if(snapshot.url!==proof.url){if(expired)expireResponse(task,task.partialResult||'',true);return;}
        }
        if (!isNotice(task) && !task.execution?.chatProof && snapshot.url && snapshot.url !== task.execution?.conversationURL) {
          try {
            if (new URL(snapshot.url).origin === new URL(platform.url).origin) {
              store.updateTask(task.id, { execution: { ...store.task(task.id).execution, conversationURL: snapshot.url } });
            }
          } catch {}
        }
        if (snapshot.blocker) {
          if (tryFailoverTask(task, snapshot.blocker.code, snapshot.blocker.message)) return;
          store.updateTask(task.id, { status: 'needs_attention', errorCode: snapshot.blocker.code, message: snapshot.blocker.message });
          responseProgress.delete(task.id); broadcast(); setImmediate(pumpTasks); return;
        }
        await maybeAutoApprove(task, contents, platform);
        if (!taskIsLive(task.id, 'waiting_response')) return;
        const result = collectResult(store.task(task.id), snapshot), now = Date.now();
        if (task.source === 'manager-chat') {
          if (result.chatIssue || !address(snapshot.url,platform.url)) {
            store.updateTask(task.id,{ status:'needs_attention',errorCode:'SUBMISSION_UNCONFIRMED',
              message:(result.chatIssue || '网页地址异常') + '，请核对执行窗口，不会自动重发。' });
            responseProgress.delete(task.id); broadcast(); return;
          }
          if (result.chatProof && !task.execution?.chatProof) {
            store.updateTask(task.id, {execution:{...store.task(task.id).execution,
              conversationURL:snapshot.url,chatProof:result.chatProof}});
          }
        }
        let progress = responseProgress.get(task.id);
        if (!progress || progress.signature !== result.signature) { progress = { signature: result.signature, changedAt: now, savedAt: progress?.savedAt || 0 }; responseProgress.set(task.id, progress); }
        const stable = now - progress.changedAt >= (result.fallback ? 5000 : 1500);
        if (result.rejected && (stable || expired)) {
          store.updateTask(task.id, { status: 'failed', errorCode: 'WEBSITE_DECLINED', result: result.text, partialResult: result.text, completedAt: new Date().toISOString(), message: 'Muse 已明确拒绝本次请求，已返回原文，不继续空等', completionEvidence: { kind: 'website_declined', messageIds: result.messageIds }, execution: { ...store.task(task.id).execution, stage: 'answered' } });
          responseProgress.delete(task.id); broadcast(); setImmediate(pumpTasks); return;
        }
        if (result.complete && (stable || (expired && !result.busy))) {
          clearAccountHealth(task.accountId);
          if (result.userSeen && isMuse(platform.url)) loginMonitor?.observe(task.accountId, 'verified');
          store.updateTask(task.id, { status: 'completed', result: result.text, resultTruncated: result.truncated, completedAt: new Date().toISOString(), message: '已自动收集本次任务的完整回答', completionEvidence: { kind: result.fallback ? 'website_finished_reply' : 'task_bound_reply', messageIds: result.messageIds }, execution: { ...store.task(task.id).execution, stage: 'completed' } });
          responseProgress.delete(task.id); broadcast(); setImmediate(pumpTasks);
          if (task.claimController) setImmediate(() => continueClaim(task.id));
          return;
        }
        if (expired || now > new Date(task.responseDeadline || task.createdAt).getTime()) {
          expireResponse(task, result.text, result.userSeen); return;
        }
        if (task.source === 'manager-chat' && result.userSeen && result.text && !progress.previewed && win && !win.isDestroyed()) {
          progress.previewed = true;
          win.webContents.send('muse:chat-preview', { id: task.id, text: result.text.slice(0, 20000) });
        }
        if (result.text && now - progress.savedAt >= 4000 && result.text.slice(0, 20000) !== store.task(task.id).partialResult) {
          store.updateTask(task.id, { partialResult: result.text.slice(0, 20000), message: result.busy ? 'Muse 正在生成结果' : '正在等待完整交付物' }); progress.savedAt = now; broadcast();
        }
      } catch {
        if (expired) {if(isNotice(task)&&!verified(task))stopUnverifiedNotice(task);else expireResponse(task, task.partialResult || '', true);}
        /* A transient page reload is retried by the next bounded tick. */
      } finally { monitoring.delete(task.id); }
  }));
}
function register(action, handler, serialized = true) {
  ipcMain.handle('muse:' + action, (event, data) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== shellURL) return { ok: false, error: '操作来源不可信' };
    const run = async () => {
      try { if (quitting) throw new Error('软件正在保存并退出'); return { ok: true, data: await handler(data) }; }
      catch (err) { return { ok: false, error: err.message }; }
    };
    if (!serialized) return run();
    queue = queue.then(run, run); return queue;
  });
}
async function continueClaim(id) {
  if (quitting || claimResuming.has(id)) return;
  let job;
  try { job = store.task(id); } catch { return; }
  if (!job.claimController || job.status !== 'completed' || job.claimDispatch) return;
  claimResuming.add(id);
  let outcome;
  try { outcome = await claims.fromCompleted(job); }
  catch (err) { outcome = {state:'blocked',error:err.message}; }
  try {
    if (!quitting) await serialize(() => {
      if (!store.tasks().some(t => t.id === id)) return;
      store.updateTask(id,{claimDispatch:outcome,message:'GitHub 派单：'+(claimLabels[outcome.state] || outcome.error || outcome.state)});
      broadcast();
    });
  } catch (err) { notice('无法保存 GitHub 派单状态：'+err.message); }
  finally { claimResuming.delete(id); }
}
function registerNetworkIPC(){
  const book=networkBook(root,store), direct=createDirectBridge();
  const windows=new Map();
  register('network-info',()=>book.read());
  register('network-mark',({a,b,confirmed})=>{
    if(typeof confirmed!=='boolean')throw Error('请选择确认或清除互联记录');
    return book.update(a,b,confirmed?'confirmed':'remove');
  });
  register('network-open',async({accountId,hostId,url})=>{
    const account=store.account(accountId);
    if(account.platformId!=='muse'||!isMuse(store.platform(account.platformId).url))throw Error('仅可使用 Muse 官方账号打开互联');
    const target=networkURL(url);
    if(hostId)book.check(hostId,accountId);
    const old=windows.get(accountId);
    if(old&&!old.isDestroyed()){
      if(old.isMinimized())old.restore();
      old.show();old.focus();
      if(target!==NETWORK_HOME)throw Error('该账号已有互联窗口，请先完成或关闭原窗口再打开邀请');
      return book.read();
    }
    if(windows.size>=4)throw Error('请先关闭不需要的互联窗口');
    const rec=recordFor(accountId);
    await rec.ready;
    const popup=new BrowserWindow({parent:win,width:1100,height:810,autoHideMenuBar:true,
      backgroundColor:'#171a1d',title:account.name+' · Muse 互联',webPreferences:remotePreferences(rec.ses)});
    popup.setMenu(null);
    popup.on('page-title-updated',e=>e.preventDefault());
    configureContents(popup.webContents,accountId);
    if(!popupWindows.has(accountId))popupWindows.set(accountId,new Set());
    popupWindows.get(accountId).add(popup);
    windows.set(accountId,popup);
    popup.on('closed',()=>{
      windows.delete(accountId);popupWindows.get(accountId)?.delete(popup);
      if(!quitting&&!deletingAccounts.has(accountId))saveAccount(accountId).catch(()=>notice('请检查账号登录状态'));
    });
    // Keep invites out of the embedded chat, API, and persistent contact log.
    popup.webContents.loadURL(target).catch(()=>{
      if(!popup.isDestroyed())notice('互联页面未加载成功，请在官方窗口核对网络和登录状态');
    });
    return hostId&&target!==NETWORK_HOME ? book.update(hostId,accountId,'opened') : book.read();
  });
  register('direct-connect',data=>direct.connect(data),false);
  register('direct-send',data=>direct.send(data),false);
  register('direct-check',data=>direct.check(data),false);
  register('direct-disconnect',id=>direct.disconnect(id),false);
  register('chat-room-save', data => {
    const room = store.saveChatRoom(data);
    broadcast();
    return room;
  });
  register('chat-room-delete', id => {
    const room = store.deleteChatRoom(id);
    broadcast();
    return room;
  });
  register('chat-room-send', data => {
    const room=store.get().chatRooms.find(r=>r.id===data?.roomId);
    if (!room || !data.roomUpdatedAt || room.updatedAt!==data.roomUpdatedAt) throw Error('群资料已变化，请重新确认收件人');
    const recipients = data.recipients;
    if (!Array.isArray(recipients) || !recipients.length || recipients.length > 12) throw Error('请选择群内的接收成员');
    for (const id of recipients) chatAccount(id);
    const batch = store.sendChatRound(data);
    if (!batch.alreadyCreated) { broadcast(); setImmediate(pumpTasks); }
    return { taskIds:batch.taskIds, alreadyCreated:batch.alreadyCreated };
  });
  register('manager-chat',({requestId,accountId,prompt})=>{
    const account=chatAccount(accountId);
    if(!store.get().automation.allowSubmit)throw Error('请先在设置中开启网页发送');
    if(typeof requestId!=='string'||!UUID.test(requestId)||typeof prompt!=='string'||!prompt.trim()||prompt.length>10000)throw Error('请输入有效消息');
    const job=addTask({requestId:'chat-'+requestId,accountId,prompt:prompt.trim(),mode:'execute',
      platformId:'muse',title:'快捷对话 · '+account.name.slice(0,75),promptMode:'natural',source:'manager-chat',conversationMode:'continue'});
    return {taskId:job.id};
  });
}
function registerDeskIPC() {
  const desk = require('./desk-store').createDesk(root,safeStorage,store);
  const {verifyChat}=require('./chat-recheck');
  register('chat-history', options => store.chatHistory(options),false);
  register('chat-draft-read', data => desk.readDraft(data),false);
  register('chat-draft-save', data => desk.saveDraft(data),false);
  register('workbench-list', () => {
    const local=desk.list();
    try { local.recentChats=store.chatHistory({limit:30}).tasks; }
    catch (error) { local.recentChats=[]; notice(error.message); }
    return local;
  },false);
  register('workbench-read', data => desk.read(data),false);
  register('workbench-decide', data => desk.decide(data),false);
  register('workbench-accept', data => desk.accept(data,()=>teamBoard),false);
  register('chat-recheck', async ({id})=>{
    const task=structuredClone(store.task(id));
    const platform=store.platform(store.account(task.accountId).platformId);
    return verifyChat({
      task,home:platform.url,readTask:taskId=>store.task(taskId),
      async observe(url) {
        const page=[executionWindows.get(task.accountId),views.get(task.accountId)]
          .map(w=>w?.webContents).find(w=>w&&!w.isDestroyed()&&!w.isLoading()&&w.getURL()===url);
        if (!page) return null;
        return bounded(responseSnapshot(page,platform.adapter),5000,'原会话暂不可读，没有重发');
      },
      pause:ms=>new Promise(resolve=>setTimeout(resolve,ms)),
      update(taskId,patch) {
        if(quitting || deletingAccounts.has(task.accountId)) throw Error('已停止核对');
        store.updateTask(taskId,patch);broadcast();
      }
    });
  },false);
}
function registerIPC() {
  registerNetworkIPC();
  registerDeskIPC();
  register('state', () => state(), false);
  register('account-display-reorder', order => { store.reorderAccountDisplay(order); broadcast(); return state(); });
  register('add', async data => { const a = store.add(data); updateAccountLink(a.id, data); broadcast(); await select(a.id); return state(); });
  register('update', data => { store.update(data.id, Object.fromEntries(['name', 'note', 'confirmed', 'profile'].filter(k => k in data).map(k => [k, data[k]]))); updateAccountLink(data.id, data); broadcast(); return state(); });
  register('profile-presets', () => { const result = store.assignRoles(); broadcast(); return result; });
  register('adapter-check', async data => {
    if (!activeId || store.account(activeId).platformId !== data.platformId) throw new Error('请先打开该网站的一个已登录账号');
    const view = await ensureView(activeId), result = await observePage(view.webContents, { composerSelector: data.composerSelector, submitSelector: data.submitSelector }, 1000);
    return { composerAvailable: result.composerAvailable, sendAvailable: result.sendAvailable, sendControlMatched: result.sendControlMatched, sendEnabledNow: result.sendEnabledNow, state: result.state, title: result.title };
  });
  register('claim-composer-check', async data => {
    if(!activeId)throw Error('请先选择已登录的 Muse 账号，并打开该账号的执行窗口');
    const account=store.account(activeId), platform=store.platform(account.platformId);
    if(account.platformId!=='muse'||!isMuse(platform.url)||data?.platformId!==account.platformId)throw Error('请选择 Muse 平台和已登录的 Muse 账号');
    const worker=executionWindows.get(account.id);
    if(!worker||worker.isDestroyed()||!worker.isVisible()||worker.isMinimized())throw Error('请先打开当前 Muse 账号的执行窗口');
    const selector=typeof data.composerSelector==='string'&&data.composerSelector.length<=1000?data.composerSelector:'';
    if(!selector.trim())throw Error('请先填写 Muse 输入框规则');
    return diagnoseComposer(worker.webContents,new URL(platform.url).origin,selector);
  }, false);
  register('import-accounts', data => { const result = importAccounts(store, secrets, parseAccountImport(data)); broadcast(); return result; });
  register('open-verification', openVerification);
  register('select', async id => { await select(id); return state(); });
  register('open-worker', async id => { await openAccountWindow(id); return { opened: true }; });
  register('open-task-chat', async id => {
    const t = store.tasks().find(row=>row.id===id) || store.archivedTask(id);
    if (!t) throw Error('找不到这条消息');
    const p = store.platform(store.account(t.accountId).platformId);
    await select(t.accountId);
    const url = isNotice(t)?verified(t)?.url:t.execution?.conversationURL;
    if (url && address(url,p.url)) {
      const contents = views.get(t.accountId).webContents;
      if (contents.getURL() !== url) {
        if (t.source === 'manager-chat') {
          const prior = await bounded(responseSnapshot(contents,p.adapter),5000,'请等待账号网页加载完成后再打开');
          if (prior.draftPresent || prior.busy) throw Error('账号网页有草稿或正在生成，请先处理，已保留当前网页。');
        }
        await contents.loadURL(url).catch(() => {});
      }
    }
    return state();
  });
  register('save', async () => { if (activeId) await saveAccount(activeId, { force: true }); return state(); });
  register('remove', data => typeof data === 'string' ? removeAccount(data) : removeAccount(data.id, { stopTasks: data.stopTasks === true }));
  register('settings', async data => { store.settings(data); await configureAPI(); return state(); });
  register('platform-add', data => { store.addPlatform(data); broadcast(); return state(); });
  register('task-add', data => { addTask(data); return state(); });
  register('task-plan', data => store.planTasks(data));
  register('task-batch', addTaskBatch);
  register('team-board', async data => {
    const snapshot=await teamBoard.read({force:data?.force===true,cachedOnly:data?.cachedOnly===true});
    let aliases={};
    try { aliases=claims.aliases(); } catch { /* The task list remains useful without role bindings. */ }
    const roles=Object.fromEntries(store.get().accounts.filter(a=>a.platformId==='muse'&&aliases[a.id]).map(a=>[aliases[a.id],a.id]));
    return {snapshot,roles};
  },false);
  register('team-messages', async data => {
    const session=teamMessages;
    const result=await session.read({force:data?.force===true,cachedOnly:data?.cachedOnly===true});
    if(session!==teamMessages)throw Error('GitHub 令牌已更换，请重新读取留言');
    return result;
  },false);
  register('message-open-source', async data => {
    const {ref,entries}=await teamMessages.read({cachedOnly:true});
    if(!/^[a-f0-9]{40}$/.test(ref)||data?.ref!==ref)throw Error('留言已更新，请刷新后再打开');
    const item=entries.find(e=>e.file===data.file && e.line===data.line);
    if(!item||!Number.isSafeInteger(item.line)||item.line<1)throw Error('找不到对应留言');
    const parts=item.file.split('/');
    if(parts.length>2||parts.some(p=>!p||p==='.'||p==='..'||p.includes('\\'))||!item.file.endsWith('.md'))throw Error('留言文件路径无效');
    const path=parts.map(encodeURIComponent).join('/');
    if(!testing)await shell.openExternal('https://github.com/yanyilong/zhuge-team-tasks/blob/'+ref+'/messages/'+path+'?plain=1#L'+item.line);
  },false);
  register('board-open-card', async data => {
    if(data?.preview===true)return teamBoard.preview(data);
    const {ref,cards}=await teamBoard.read({cachedOnly:true});
    if(!/^[a-f0-9]{40}$/i.test(ref)||data?.ref!==ref)throw Error('任务仓已更新，请刷新看板后再打开');
    const prefix='https://github.com/yanyilong/zhuge-team-tasks/';
    let url=prefix+'tree/'+ref+'/tasks';
    if(data.file!==undefined){
      if(typeof data.file!=='string'||!cards.some(t=>t.file===data.file)||!/^([^/\\]+)\.md$/i.test(data.file))throw Error('任务卡不存在');
      url=prefix+'blob/'+ref+'/tasks/'+encodeURIComponent(data.file);
    }
    if(!testing)await shell.openExternal(url);
  },false);
  register('claim-options', () => {
    const options = claims.options();
    const aliases = claims.aliases();
    return {...options, issueWatch:issueWatcher?.status(), gitWatch:(()=>{
      const g=gitWatcher?.status();
      if(!g?.recent)return g;
      return {...g,recent:g.recent.map(row=>{
        if(!row.managerTaskId||row.state==='claimed')return row;
        const t=store.tasks().find(j=>j.id===row.managerTaskId);
        return {...row,state:noticeDeliveryState(t)};
      })};
    })(), mappings:publicAccounts().filter(a=>a.platformId==='muse').map(a=>({id:a.id,name:a.name,role:aliases[a.id] || ''}))};
  }, false);
  register('claim-token-status', () => githubTokenVault.status(), false);
  register('claim-token-save', data => {
    const status=githubTokenVault.save(data?.token);
    resetTeamMessages();
    gitWatcher.refresh();issueWatcher.refresh();
    return status;
  });
  register('claim-token-clear', () => {
    const status=githubTokenVault.clear();
    resetTeamMessages();
    gitWatcher.refresh();issueWatcher.refresh();
    return status;
  });
  register('claim-configure', data => {
    if (!Array.isArray(data) || data.length > 100) throw Error('账号映射格式错误');
    const ids = new Set(publicAccounts().filter(a=>a.platformId==='muse').map(a=>a.id));
    const assigned = data.filter(a=>a?.role);
    if (assigned.some(a=>typeof a.role!=='string' || !NAME.test(a.role) || !UUID.test(a.id) || !ids.has(a.id)) ||
      new Set(assigned.map(a=>a.id)).size !== assigned.length || new Set(assigned.map(a=>a.role)).size !== assigned.length) throw Error('GitHub 角色格式不正确或重复');
    atomicWrite(path.join(root,'claim-relay.json'), JSON.stringify({accounts:Object.fromEntries(assigned.map(a=>[a.role,a.id]))},null,2));
    return true;
  });
  register('claim-start', data => {
    if (!store.get().automation.allowSubmit) throw Error('请在设置中开启网页发送');
    const binding = claims.binding(data);
    const result = store.addTaskBatch({tasks:[controllerJob(binding,data.brief)]},binding);
    broadcast(); setImmediate(pumpTasks);
    return {taskId:result.taskIds[0]};
  });
  register('claim-submit', async data => {
    const binding = claims.binding(data);
    const outcome = await claims.submit(binding,data.ref,data.operation);
    if(data.operation==='status')acceptReceipt(outcome,binding.memberId);
    return {...outcome,label:claimLabels[outcome.state] || outcome.state};
  }, false);
  register('task-action', async data => { await taskAction(data); return state(); });
  register('task-clear', data => { clearTasks(data || {}); return state(); });
  register('task-archive', () => { archiveTasks(); return state(); });
  register('check-quota', async data => {
    const id = typeof data === 'string' ? data : data?.accountId;
    const force = typeof data === 'object' ? data?.force === true : true;
    const result = await checkAccountQuota(id || null, { force });
    return { quota: result, state: state() };
  }, false);
  register('open-studio', () => openStudio(), false);
  register('sync-sessions', async () => { const summary = await syncAllAccountSessions(); await loginMonitor?.refresh(); return { summary, state: state() }; });
  register('reset-account-health', id => { resetAccountHealth(id); return state(); });
  register('media-task-add', data => { createMediaTask({ ...data, source: 'local' }); return state(); });
  register('reveal-media', filePath => {
    const resolved = path.resolve(String(filePath || ''));
    if (!fs.existsSync(resolved)) throw new Error('媒体文件不存在或已被移动');
    shell.showItemInFolder(resolved);
    return { revealed: true };
  }, false);
  register('open-media', filePath => {
    const resolved = path.resolve(String(filePath || ''));
    if (!fs.existsSync(resolved)) throw new Error('媒体文件不存在或已被移动');
    return shell.openPath(resolved);
  }, false);
  register('copy-api-key', () => { clipboard.writeText(api.getKey()); return true; }, false);
  register('copy-mcp-config', () => {
    if (!store.get().automation.enabled) throw new Error('请先启用本地 API 并保存设置');
    const bridgePath = installBridge();
    const nodeCommand = (process.env.PATH || '').split(path.delimiter).map(p => path.join(p.replace(/^"|"$/g, ''), 'node.exe')).find(p => fs.existsSync(p)) || 'node';
    clipboard.writeText(JSON.stringify({ mcpServers: { 'muse-manager': { command: nodeCommand, args: [bridgePath], env: { MUSE_MANAGER_URL: `http://127.0.0.1:${store.get().automation.port}/v1/`, MUSE_MANAGER_TOKEN: api.getKey() } } } }, null, 2));
    return true;
  });
  register('rotate-api-key', () => { api.rotateKey(); clipboard.writeText(api.getKey()); return true; });
  register('overlay', visible => { overlay = visible === true; bounds(); if (!overlay && activeId) views.get(activeId)?.webContents.focus(); }, false);
  register('open-data', () => shell.openPath(root), false);
  register('navigate', async action => {
    if (!activeId) return;
    const view = await ensureView(activeId); const wc = view.webContents;
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === 'reload') { bounds(); wc.reload(); }
    else if (action === 'home') { bounds(); wc.loadURL(store.platform(store.account(activeId).platformId).url).catch(() => {}); }
    else if (action === 'stop') wc.stop();
    pageInfo(activeId);
  });
  register('zoom', delta => {
    if (!activeId || ![-0.1, 0, 0.1].includes(delta)) return;
    const wc = views.get(activeId).webContents;
    wc.setZoomFactor(delta === 0 ? 1 : Math.min(1.5, Math.max(0.7, Math.round((wc.getZoomFactor() + delta) * 10) / 10)));
    pageInfo(activeId);
  });
  register('prompt-save', data => { store.savePrompt(data); broadcast(); return state(); });
  register('prompt-delete', id => { store.deletePrompt(id); broadcast(); return state(); });
  register('copy-prompt', id => { const prompt = store.get().prompts.find(p => p.id === id); if (!prompt) throw new Error('指令不存在'); clipboard.writeText(prompt.body); }, false);
}
async function flushAll() {
  // A rejected API request is already reported to its caller. It must not
  // prevent a fresh, explicit save of all sessions on normal shutdown.
  for (const run of taskRuns.values()) run.controller.abort();
  await queue.catch(() => {});
  await workerPromise?.catch(() => {});
  for (const id of sessions.keys()) if (store.get().accounts.some(a => a.id === id)) await saveAccount(id, { force: true });
}
async function createWindow() {
  win = new BrowserWindow({ title: 'Muse AI Manager', width: 1440, height: 920, minWidth: 900, minHeight: 640,
    backgroundColor: '#171a1d', icon: path.join(__dirname, '../assets/icon.png'), autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (url !== shellURL) event.preventDefault(); });
  win.on('resize', bounds);
  win.webContents.on('did-finish-load', () => { broadcast(); if (activeId) pageInfo(activeId); });
  win.on('close', event => { if (!quitting) { event.preventDefault(); app.quit(); } });
  win.on('closed', () => { win = null; if (!quitting) app.quit(); });
  // loadFile and pathToFileURL can encode Windows short names (~) differently.
  // Load the exact URL used by the navigation and IPC origin checks.
  await win.loadURL(shellURL);
  win.show();
  const id = store.get().activeId;
  if (id && store.get().accounts.some(a => a.id === id)) await select(id);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  // Chromium opens some default-profile files by app readiness. Copy data while
  // the single-instance lock is held and before that initialization can lock it.
  let startupError;
  try { fs.mkdirSync(root, { recursive: true }); protectUpgrade(root, app.getVersion()); }
  catch (err) { startupError = err; }
  app.on('second-instance', () => {
    if (quitting) return;
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
    else if (store) createWindow().catch(err => dialog.showErrorBox('Muse AI Manager 无法打开', err.message));
  });
  app.whenReady().then(async () => {
    try {
      if (startupError) throw startupError;
      store = new Store(root); secrets = new AccountSecrets(root, safeStorage);
      installBridge();
      if (testing && process.env.MUSE_TEST_URL && !fs.existsSync(store.file)) store.settings({ website: process.env.MUSE_TEST_URL });
      compatHandler = createMuse2ApiCompat({
        getState: () => store.get(),
        getVersion: () => app.getVersion(),
        mediaDir,
        createMediaTask: options => serialize(() => createMediaTask(options)),
        getTask: id => store.task(id),
        observeAccount: id => observeAccount(id, 4000),
        updateAccountConfirmed: (id, confirmed) => serialize(() => { store.update(id, { confirmed: Boolean(confirmed) }); broadcast(); }),
        onAccountHealth: (id, code, message) => serialize(() => { applyAccountHealth(id, code, message); broadcast(); }),
        resetAccountHealth: id => serialize(() => resetAccountHealth(id)),
        keepaliveAccount: id => serialize(() => keepaliveAccount(id)),
        checkQuota: (id, opts) => checkAccountQuota(id, opts),
        waitTaskCompletion
      });
      api = new LocalAPI({ root, encryption: safeStorage, dispatch: dispatchAPI, rawDispatch: rawDispatchAPI });
      const githubFetch=createElectronGithubFetch(session);
      githubTokenVault=createGithubTokenVault(root,safeStorage);
      const githubEnv=githubTokenVault.env;
      teamBoard=createTeamBoard({root,fetcher:githubFetch,env:githubEnv});
      // A new token must not inherit private mail or an in-flight sync from the previous session.
      resetTeamMessages=()=>{ teamMessages=createTeamMessages({fetcher:githubFetch,env:githubEnv}); };
      resetTeamMessages();
      claims = createClaims({root,accounts:publicAccounts,fetcher:githubFetch,env:githubEnv,manager:(route,body,assignment)=>{
        if(route==='/v1/tasks/batch'&&assignment&&!quitting)return serialize(()=>addTaskBatch(body,assignment));
        const [pathname,query] = route.split('?');
        return dispatchAPI(body ? 'POST' : 'GET',pathname,body || {},new URLSearchParams(query));
      }, recover:(noticeId,accountId)=>{
        const batch = (store.get().batches || []).find(b=>b.requestId===noticeId);
        return store.tasks().find(t=>batch?.taskIds.includes(t.id) && t.accountId===accountId && t.source==='github-claim-notice' && t.title===noticeId)?.id;
      }});
      gitWatcher=createGitWatcher({root,claims,fetcher:githubFetch,env:githubEnv});
      issueWatcher=createIssueWatcher({root,claims,fetcher:githubFetch,env:githubEnv,pause:()=>{
        const file=path.join(root,'claim-git.json');
        if(!fs.existsSync(file))return false;
        try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')).enabled===true;}
        catch{return true;}
      }});
      const checkDispatch=()=>{gitWatcher.tick();issueWatcher.tick();void checkReceipts();};
      issueTimer=setInterval(checkDispatch,PACE);
      setImmediate(checkDispatch);
      for (const job of store.tasks()) if (job.claimController && job.status==='completed' && !job.claimDispatch) setImmediate(() => continueClaim(job.id));
      Menu.setApplicationMenu(null); registerIPC(); await createWindow();
      configureAPI().catch(err => notice('本地 AI 接口无法启动：' + err.message));
      startLoginMonitor();
      if (!testing) serialize(() => syncAllAccountSessions()).catch(() => {});
      taskTimer = setInterval(pumpTasks, 1000); responseTimer = setInterval(monitorResponses, 1000); pumpTasks(); monitorResponses();
    } catch (err) { dialog.showErrorBox('Muse AI Manager 无法启动', err.message); quitting = true; app.quit(); }
  });
  app.on('before-quit', event => {
    if (quitting) return;
    event.preventDefault();
    // Block new mutations, and flush before destroying any Chromium views.
    quitting = true;
    for (const controller of activeQuotaReads.values()) controller.abort();
    clearInterval(taskTimer);
    clearInterval(responseTimer);
    clearInterval(issueTimer);
    clearTimeout(statusTimer); statusTimer = null;
    loginMonitor?.stop();
    flushAll().then(async () => {
      await api.stop();
      for (const id of popupWindows.keys()) closePopups(id);
      for (const view of views.values()) if (!view.webContents.isDestroyed()) view.webContents.close();
      for (const id of [...executionWindows.keys()]) closeExecution(id);
      app.quit();
    }).catch(async err => {
      const { response } = await dialog.showMessageBox(win, { type: 'error', title: '登录态未完全保存', message: err.message,
        detail: '选择返回后重试保存，或退出并保留已写入磁盘的数据。', buttons: ['返回软件', '仍然退出'], defaultId: 0, cancelId: 0 });
      if (response === 1) app.quit(); else { quitting = false; void loginMonitor?.start(); }
    });
  });
  app.on('window-all-closed', () => { if (!quitting) app.quit(); });
}
