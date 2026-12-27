'use strict';
const { parseQuotaText } = require('./quota-adapter');
const fs = require('node:fs');
const path = require('node:path');
const {isNotice,verified}=require('./claim-proof');
const { randomUUID } = require('node:crypto');
const { normalizeProfile, ROLE_PRESETS } = require('./account-profile');
const { normalizedJobs, requestFingerprint, planTasks } = require('./dispatch');
const { readChatRooms, findRoom, saveRoom, prepareRound, checkDelivery } = require('./chat-rooms');
const history = require('./chat-history');
const MUSE_ADAPTER = { composerSelector: 'textarea[data-hatch-composer-prehydration-input="true"], textarea[aria-label="消息"], textarea[aria-label="Message"]', submitSelector: 'button[aria-label="发送"], button[aria-label="Send"]' };
function isMuse(url) { try { const h = new URL(url).hostname; return h === 'muse.ai' || h.endsWith('.muse.ai'); } catch { return false; } }

function normalizeURL(value) {
  const url = new URL(String(value).trim());
  if (url.username || url.password || url.protocol !== 'https:') {
    if (!(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !url.username && !url.password)) {
      throw new Error('请输入 HTTPS 网址，例如 https://muse.ai/');
    }
  }
  return url.href;
}
function text(value, max, field) {
  if (typeof value !== 'string' || value.length > max) throw new Error(`${field}格式不正确或过长`);
  return value.trim();
}
function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, data, { mode: 0o600 });
  fs.renameSync(temp, file);
}
class Store {
  constructor(root) {
    this.root = root;
    this.file = path.join(root, 'accounts.json');
    this.state = {
      version: 1,
      aiSchemaVersion: 2,
      website: 'https://muse.ai/',
      activeId: null,
      accounts: [],
      accountDisplayOrder: [],
      prompts: [],
      tasks: [],
      batches: [],
      chatRooms: [],
      automation: { enabled: false, port: 17462, allowSubmit: false, maxConcurrency: 5, maxResponseTimeouts: 2, promptMode: 'auto', studioUrl: 'http://127.0.0.1:8787', autoApprove: true },
      platforms: [{ id: 'muse', name: 'Muse AI', url: 'https://muse.ai/', adapter: { ...MUSE_ADAPTER } }]
    };
    if (fs.existsSync(this.file)) {
      let loaded;
      try {
        loaded = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (loaded.version !== 1 || !Array.isArray(loaded.accounts) || !Array.isArray(loaded.prompts)) throw new Error('invalid data');
        normalizeURL(loaded.website);
        loaded.chatRooms = readChatRooms(loaded.chatRooms);
        const ids = new Set();
        for (const a of loaded.accounts) {
          if (!/^[a-f0-9-]{36}$/.test(a.id) || ids.has(a.id)) throw new Error('invalid account id');
          ids.add(a.id); text(a.name, 100, '账号名称'); text(a.note, 500, '备注');
        }
      } catch {
        throw new Error('账号配置无法读取。原文件已保留，请在数据目录检查 accounts.json，或恢复 accounts.json.bak。');
      }
      loaded.tasks ||= [];
      loaded.automation = {
        enabled: false,
        port: 17462,
        allowSubmit: false,
        maxConcurrency: 5,
        maxResponseTimeouts: 2,
        promptMode: 'auto',
        studioUrl: 'http://127.0.0.1:8787',
        autoApprove: true,
        ...(loaded.automation || {})
      };
      loaded.platforms ||= [{ ...this.state.platforms[0], url: loaded.website }];
      if (!loaded.aiSchemaVersion) {
        for (const p of loaded.platforms) if (isMuse(p.url) && !p.adapter?.composerSelector && !p.adapter?.submitSelector) p.adapter = { ...MUSE_ADAPTER };
        loaded.aiSchemaVersion = 2;
      }
      loaded.batches ||= [];
      history.recoverRecipients(loaded.tasks, loaded.batches);
      for (const a of loaded.accounts) {
        a.platformId ||= 'muse';
        a.profile = normalizeProfile(a.profile);
        // Upgrade the same cached observation without changing its age.
        const q = a.quota;
        if (a.platformId === 'muse' && q?.raw && (!q.extra_left || !q.weekly_reset)) {
          const parsed = parseQuotaText(q.raw);
          if (parsed.found && parsed.weekly_used_pct === q.weekly_used_pct) {
            for (const field of ['weekly_reset', 'extra_left', 'extra_used_pct', 'extra_expires']) {
              if (parsed[field] != null) q[field] ??= parsed[field];
            }
          }
        }
      }
      const accountIds = new Set(loaded.accounts.map(a => a.id));
      loaded.accountDisplayOrder = Array.isArray(loaded.accountDisplayOrder)
        ? [...new Set(loaded.accountDisplayOrder.filter(id => accountIds.has(id)))] : [];
      for (const task of loaded.tasks) {
        if (!accountIds.has(task.accountId) && ['pending', 'running', 'waiting_response'].includes(task.status)) {
          task.status = 'cancelled';
          task.message = '账号已删除';
        }
        if(isNotice(task)&&!verified(task)&&task.execution?.baselineIds&&task.execution.baselineHadExactNotice!==false&&
           (task.submittedAt||task.execution?.stage==='sending'||task.execution?.stage==='awaiting_response')){
          task.legacySubmittedAt=task.submittedAt||task.legacySubmittedAt||null;
          task.submittedAt=null;
          task.execution={...task.execution,stage:'legacy_unverified',candidateURL:task.execution.conversationURL||task.execution.candidateURL,conversationURL:null};
          if(['waiting_response','running'].includes(task.status))task.status='needs_attention';
          task.errorCode='SUBMISSION_UNCONFIRMED';
          task.message='旧版只记录了点击，无法确认通知送达；不会自动重发，请检查执行窗口和 GitHub 回执。';
        }
        if (task.status === 'running') {
          if (task.mode === 'execute' && task.execution?.baselineIds) {
            task.status = 'waiting_response';
            task.message = '正在恢复结果检查，不重复发送';
          } else {
            task.status = 'needs_attention';
            task.message = '上次退出时任务正在执行，请检查网页后手动重试，避免重复发送。';
          }
        }
      }
      this.state = loaded;
    }
  }
  commit(next) {
    history.archiveRemoved(this.root, this.state, next);
    if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file + '.bak');
    atomicWrite(this.file, JSON.stringify(next));
    this.state = next;
  }
  get() { return structuredClone(this.state); }
  account(id) {
    const a = this.state.accounts.find(a => a.id === id);
    if (!a) { const err = new Error('账号不存在，请刷新账号列表'); err.status = 404; throw err; }
    return a;
  }
  add(data) {
    const name = text(data.name, 100, '账号名称');
    if (!name) throw new Error('请输入账号名称');
    const platformId = data.platformId || 'muse'; this.platform(platformId);
    const a = { id: randomUUID(), platformId, name, note: text(data.note || '', 500, '备注'), profile: normalizeProfile(data.profile), confirmed: false, createdAt: new Date().toISOString(), lastUsedAt: null, savedAt: null };
    const next = this.get(); next.accounts.push(a); next.activeId = a.id; this.commit(next); return a;
  }
  update(id, data) {
    const next = this.get(); const a = next.accounts.find(a => a.id === id); this.account(id);
    if ('name' in data) { a.name = text(data.name, 100, '账号名称'); if (!a.name) throw new Error('请输入账号名称'); }
    if ('note' in data) a.note = text(data.note, 500, '备注');
    if ('confirmed' in data) a.confirmed = data.confirmed === true;
    if ('profile' in data) a.profile = normalizeProfile(data.profile, a.profile);
    for (const key of ['lastUsedAt', 'savedAt', 'quota', 'sessionExpiresAt', 'cooldownUntil', 'cooldownReason', 'healthStatus', 'lastDispatchedAt']) if (key in data) a[key] = data[key];
    this.commit(next); return a;
  }
  select(id) { this.account(id); const next = this.get(); next.activeId = id; this.commit(next); }
  reorderAccountDisplay(order) {
    const next = this.get();
    const ids = new Set(next.accounts.map(a => a.id));
    if (!Array.isArray(order) || order.length !== ids.size || new Set(order).size !== ids.size || order.some(id => !ids.has(id))) {
      throw new Error('账号列表已更新，无法保存顺序，请重试');
    }
    next.accountDisplayOrder = [...order];
    this.commit(next);
  }
  remove(id) {
    this.account(id); const next = this.get(); next.accounts = next.accounts.filter(a => a.id !== id);
    next.accountDisplayOrder = next.accountDisplayOrder.filter(accountId => accountId !== id);
    if (next.activeId === id) next.activeId = next.accounts[0]?.id || null;
    this.commit(next);
  }
  settings(data) {
    const next = this.get();
    if ('website' in data) {
      const url = normalizeURL(data.website);
      const platform = next.platforms.find(p => p.id === (data.platformId || 'muse'));
      if (!platform) throw new Error('网站配置不存在');
      if (!isMuse(url) && platform.adapter?.composerSelector === MUSE_ADAPTER.composerSelector && platform.adapter?.submitSelector === MUSE_ADAPTER.submitSelector) {
        platform.adapter = { composerSelector: '', submitSelector: '' };
      }
      platform.url = url;
      if (platform.id === 'muse') next.website = url;
    }
    if (data.adapter) {
      const p = next.platforms.find(p => p.id === (data.platformId || 'muse'));
      if (!p) throw new Error('网站配置不存在');
      p.adapter = {
        composerSelector: text(data.adapter.composerSelector || '', 1000, '输入框规则'),
        submitSelector: text(data.adapter.submitSelector || '', 1000, '发送按钮规则'),
        responseSelector: text(data.adapter.responseSelector ?? p.adapter?.responseSelector ?? '', 1000, '回答区域规则'),
        busySelector: text(data.adapter.busySelector ?? p.adapter?.busySelector ?? '', 1000, '生成状态规则')
      };
    }
    if (data.automation) {
      const port = Number(data.automation.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('API 端口必须为 1024 到 65535 的整数');
      const maxConcurrency = Number(data.automation.maxConcurrency ?? next.automation.maxConcurrency ?? 5);
      if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 10) throw new Error('并发账号数须为 1 到 10 的整数');
      const maxResponseTimeouts = Number(data.automation.maxResponseTimeouts ?? next.automation.maxResponseTimeouts ?? 2);
      if (!Number.isInteger(maxResponseTimeouts) || maxResponseTimeouts < 1 || maxResponseTimeouts > 5) throw new Error('结果超时次数须为 1 到 5');
      const promptMode = data.automation.promptMode ?? next.automation.promptMode ?? 'auto';
      if (!['auto', 'natural', 'marked'].includes(promptMode)) throw new Error('提示词模式须为 auto、natural 或 marked');
      const studioUrl = data.automation.studioUrl !== undefined
        ? (String(data.automation.studioUrl || '').trim() ? normalizeURL(data.automation.studioUrl) : '')
        : (next.automation.studioUrl ?? 'http://127.0.0.1:8787');
      next.automation = {
        enabled: data.automation.enabled === true,
        port,
        allowSubmit: data.automation.allowSubmit === true,
        maxConcurrency,
        maxResponseTimeouts,
        promptMode,
        studioUrl,
        autoApprove: data.automation.autoApprove !== undefined ? data.automation.autoApprove === true : (next.automation.autoApprove !== false)
      };
    }
    this.commit(next);
  }
  platform(id) { const p = this.state.platforms.find(p => p.id === id); if (!p) throw new Error('网站配置不存在'); return p; }
  addPlatform(data) {
    const name = text(data.name, 100, '网站名称'); if (!name) throw new Error('请输入网站名称');
    const next = this.get(); const url = normalizeURL(data.url), platform = { id: randomUUID(), name, url, adapter: isMuse(url) ? { ...MUSE_ADAPTER } : { composerSelector: '', submitSelector: '' } };
    next.platforms.push(platform); this.commit(next); return platform;
  }
  pruneFinished(next, maxKeep = 700) {
    history.compactChats(next);
    if (next.tasks.length < 900) return;
    // Only the round-aware compactor can automatically remove a chat.
    const disposable = t => !history.isChat(t) && ['completed', 'cancelled', 'failed'].includes(t.status);
    const active = next.tasks.filter(t => !disposable(t));
    const finished = next.tasks.filter(disposable);
    const keepFinished = Math.max(100, maxKeep - active.length);
    if (finished.length > keepFinished) {
      const kept = finished.slice(-keepFinished);
      const keptIds = new Set([...active, ...kept].map(t => t.id));
      next.tasks = next.tasks.filter(t => keptIds.has(t.id));
    }
  }
  addTask(data) {
    const account = this.account(data.accountId); if (!normalizeProfile(account.profile).enabled) throw new Error('该账号已暂停接收新任务');
    const prompt = text(data.prompt, 20000, '任务内容'); if (!prompt) throw new Error('请输入任务内容');
    const next = this.get();
    this.pruneFinished(next);
    if (next.tasks.length >= 1000) throw new Error('任务记录已达 1000 条，请先归档历史任务');
    const mode = data.mode || 'prepare'; if (!['prepare', 'submit', 'execute'].includes(mode)) throw new Error('任务模式必须为 prepare、submit 或 execute');
    const conversationMode = data.conversationMode || 'continue';
    if (!['new', 'continue'].includes(conversationMode)) throw new Error('对话方式必须为 new 或 continue');
    const promptMode = data.promptMode || '';
    if (promptMode && !['auto', 'natural', 'marked'].includes(promptMode)) throw new Error('提示词模式必须为 auto、natural 或 marked');
    const responseTimeoutSeconds = data.responseTimeoutSeconds ?? 600;
    if (!Number.isInteger(responseTimeoutSeconds) || responseTimeoutSeconds < 10 || responseTimeoutSeconds > 1800) throw new Error('回答等待时间须为 10 到 1800 秒');
    const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : new Date(); if (!Number.isFinite(scheduledAt.getTime())) throw new Error('执行时间格式不正确');
    const kind = data.kind || 'chat';
    if (!['chat', 'video', 'image'].includes(kind)) throw new Error('任务类型必须为 chat、video 或 image');
    const source = data.source ? text(data.source, 40, '任务来源') : 'local';
    const attachments = Array.isArray(data.attachments)
      ? data.attachments.map(p => text(p, 1000, '附件路径')).filter(Boolean).slice(0, 10)
      : [];
    const task = {
      id: randomUUID(),
      accountId: data.accountId,
      title: text(data.title || prompt.slice(0, 40), 100, '任务标题'),
      prompt,
      instructions: normalizeProfile(account.profile).instructions,
      taskType: text(data.taskType || '', 100, '任务用途'),
      ...(kind !== 'chat' ? { kind } : {}),
      ...(source !== 'local' ? { source } : {}),
      ...(data.imagePath ? { imagePath: text(data.imagePath, 500, '图片路径') } : {}),
      ...(attachments.length ? { attachments } : {}),
      ...(data.mediaParams && typeof data.mediaParams === 'object' ? { mediaParams: data.mediaParams } : {}),
      ...(Array.isArray(data.uploadHashes) && data.uploadHashes.length ? { uploadHashes: data.uploadHashes } : {}),
      ...(data.tempRefDir ? { tempRefDir: text(data.tempRefDir, 500, '临时素材目录') } : {}),
      mode,
      ...(data.conversationMode ? { conversationMode } : {}),
      ...(promptMode ? { promptMode } : {}),
      ...(mode === 'execute' ? { responseTimeoutSeconds } : {}),
      status: 'pending',
      scheduledAt: scheduledAt.toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      message: '等待执行',
      result: ''
    };
    next.tasks.push(task); this.commit(next); return task;
  }
  task(id) {
    const task = this.state.tasks.find(t => t.id === id);
    if (!task) { const err = new Error('任务不存在或已清理'); err.status = 404; throw err; }
    return task;
  }
  // Read-only snapshot for API list routes; avoids cloning every stored task
  // on each polling request.
  tasks() { return this.state.tasks; }
  chatHistory(options) { return history.chatHistory(this.root, this.state, options); }
  archivedTask(id) { return history.archivedTask(this.root, this.state, id); }
  lastChatWithURL(accountId) { return history.lastChatWithURL(this.root, this.state, accountId); }
  assignRoles() {
    const next = this.get(); let assigned = 0;
    for (const [index, account] of next.accounts.entries()) {
      const old = normalizeProfile(account.profile);
      if (old.role || old.skills.length || old.instructions) continue;
      account.profile = normalizeProfile({ ...ROLE_PRESETS[index % ROLE_PRESETS.length], enabled: old.enabled, maxOpenTasks: old.maxOpenTasks }); assigned++;
    }
    this.commit(next); return { assigned, preserved: next.accounts.length - assigned };
  }
  planTasks(data, options) { return planTasks(this.get(), normalizedJobs(data), options); }
  saveChatRoom(input) {
    const next = this.get();
    const room = saveRoom(next, input);
    this.commit(next);
    return structuredClone(room);
  }
  deleteChatRoom(id) {
    const next = this.get();
    const room = findRoom(next, id);
    next.chatRooms = next.chatRooms.filter(r => r.id !== id);
    this.commit(next);
    return room;
  }
  sendChatRound(input) {
    const { batch, metadata } = prepareRound(this.state, input);
    metadata.chatRecipients = batch.tasks.map(t => t.accountId);
    return this.addTaskBatch(batch, null, null, metadata);
  }
  addTaskBatch(data, trustedClaimController = null, trustedAssignment = null, trustedChat = null) {
    const jobs = normalizedJobs(data);
    // Renaming a room must not turn a retry into a second delivery. Bind the
    // receipt to the room UUID, recipient UUIDs and exact normalized message.
    const fingerprint = requestFingerprint(trustedChat
      ? { roomId: trustedChat.chatRoomId, recipients: jobs.map(j => j.accountId), prompt: jobs[0].prompt }
      : jobs);
    const requestId = text(data.requestId || randomUUID(), 100, '批次请求 ID'); if (!requestId) throw new Error('请提供批次请求 ID');
    const existing = (this.state.batches || []).find(b => b.requestId === requestId) ||
      ((trustedChat || requestId.startsWith('chat-') || jobs.some(history.isChat)) &&
       history.archivedReceipt(this.root, this.state, requestId));
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new Error('该请求 ID 已用于其他内容，请为新任务使用新请求 ID');
      return { batchId: existing.id, requestId, alreadyCreated: true, taskIds: existing.taskIds, tasks: this.get().tasks.filter(t => existing.taskIds.includes(t.id)) };
    }
    if (trustedChat) checkDelivery(this.state, trustedChat, jobs);
    const next = this.get();
    this.pruneFinished(next);
    if (next.tasks.length + jobs.length > 1000) throw new Error('任务记录已达上限，请先归档历史任务');
    const plan = planTasks(next, jobs);
    if (!plan.canDispatch) throw new Error(`未创建任何任务：第 ${plan.assignments.filter(a => !a.accountId).map(a => a.index + 1).join('、')} 条任务没有可用账号。请先预览分配或修改职责。`);
    const batchId = randomUUID(), now = new Date().toISOString();
    const tasks = plan.assignments.map(a => ({
      id: randomUUID(),
      batchId,
      ...(trustedClaimController ? { claimController: trustedClaimController } : {}),
      ...(trustedAssignment ? { claimAssignment: trustedAssignment } : {}),
      ...(trustedChat ? { ...trustedChat, chatMemberName: this.account(a.accountId).name } : {}),
      accountId: a.accountId,
      title: a.job.title,
      prompt: a.job.prompt,
      instructions: normalizeProfile(this.account(a.accountId).profile).instructions,
      taskType: a.job.taskType,
      ...(a.job.kind ? { kind: a.job.kind } : {}),
      ...(a.job.source ? { source: a.job.source } : {}),
      ...(a.job.imagePath ? { imagePath: a.job.imagePath } : {}),
      ...(a.job.attachments?.length ? { attachments: a.job.attachments } : {}),
      ...(a.job.mediaParams ? { mediaParams: a.job.mediaParams } : {}),
      ...(a.job.uploadHashes?.length ? { uploadHashes: a.job.uploadHashes } : {}),
      ...(a.job.tempRefDir ? { tempRefDir: a.job.tempRefDir } : {}),
      requiredSkills: a.job.requiredSkills,
      assignmentReason: a.reason,
      ...(a.job.accountId ? {} : { autoRouted: true }),
      mode: a.job.mode,
      ...(a.job.conversationMode ? { conversationMode: a.job.conversationMode } : {}),
      ...(a.job.promptMode ? { promptMode: a.job.promptMode } : {}),
      ...(a.job.mode === 'execute' ? { responseTimeoutSeconds: a.job.responseTimeoutSeconds } : {}),
      status: 'pending',
      scheduledAt: a.job.scheduledAt || now,
      createdAt: now,
      updatedAt: now,
      message: '等待执行',
      result: ''
    }));
    next.tasks.push(...tasks); next.batches ||= [];
    next.batches.push({ id: batchId, requestId, fingerprint, taskIds: tasks.map(t => t.id), createdAt: now });
    if (next.batches.length > 500) {
      // A long-running chat must not lose its receipt before archival.
      const active = new Set(next.tasks.filter(history.isChat).map(t => t.batchId));
      next.batches = next.batches.filter((b, i) => i >= next.batches.length - 500 || active.has(b.id));
    }
    this.commit(next);
    return { batchId, requestId, alreadyCreated: false, taskIds: tasks.map(t => t.id), tasks };
  }
  updateTask(id, changes) {
    // The scheduler updates one job at a time; avoid deep-cloning unrelated
    // replies and account metadata on every progress tick.
    const old = this.task(id);
    const task = { ...old, ...changes, updatedAt: new Date().toISOString() };
    this.commit({ ...this.state, tasks: this.state.tasks.map(t => t === old ? task : t) });
    return task;
  }
  clearTasks(data = {}) {
    const allowed = ['completed', 'cancelled', 'failed'];
    const statuses = data.statuses || allowed;
    if (!Array.isArray(statuses) || !statuses.length || statuses.some(s => !allowed.includes(s))) {
      throw new Error('只能清理 completed、cancelled 或 failed 任务');
    }
    if (data.accountId) this.account(data.accountId);
    const next = this.get();
    const before = next.tasks.length;
    next.tasks = next.tasks.filter(t => !(statuses.includes(t.status) && (!data.accountId || data.accountId === t.accountId)));
    this.commit(next);
    return { removed: before - next.tasks.length };
  }
  taskAction(id, action, result = '') {
    const task = this.task(id);
    if (action === 'cancel') {
      if (task.status === 'completed') throw new Error('已完成任务不能取消');
      return this.updateTask(id, {
        status: 'cancelled',
        message: ['running', 'waiting_response', 'submitted'].includes(task.status)
          ? '已停止本地任务；已发送的网页请求不会撤回'
          : '已取消'
      });
    }
    if (['running', 'waiting_response'].includes(task.status)) throw new Error('任务正在执行或收集回答，请等执行结束后操作');
    if (action === 'retry' && this.state.tasks.some(t => t.id !== id && t.accountId === task.accountId && ['running', 'waiting_response', 'ready', 'submitted', 'needs_attention'].includes(t.status))) {
      throw new Error('该账号已有其他在途任务，请先处理该任务再重试');
    }
    if (action === 'retry' && ['needs_attention', 'failed'].includes(task.status) && task.mode === 'execute' && task.execution?.baselineIds && task.execution?.stage !== 'not_sent') {
      if(isNotice(task)&&!verified(task)){
        if(task.execution.stage==='legacy_unverified')throw Error('旧记录没有可核对的发送证据，不会重发；请查看现有会话和 GitHub 回执');
        return this.updateTask(id,{status:'waiting_response',responseTimeoutCount:0,errorCode:null,responseDeadline:new Date(Date.now()+75000).toISOString(),message:'仅继续检查原通知，不会重发'});
      }
      return this.updateTask(id, { status: 'waiting_response', responseTimeoutCount: 0, errorCode: null, responseDeadline: new Date(Date.now() + (task.responseTimeoutSeconds || 600) * 1000).toISOString(), message: '继续收集已发送任务的结果，不重复发送' });
    }
    if (action === 'retry') {
      if (!['needs_attention', 'failed', 'ready'].includes(task.status)) throw new Error('该状态不能重试，已提交任务请新建');
      return this.updateTask(id, { status: 'pending', ...(isNotice(task) ? {noticeWait:null} : {}), errorCode: null, retryCount: (task.retryCount || 0) + 1, scheduledAt: new Date().toISOString(), message: '等待重试' });
    }
    if (action === 'complete') {
      if (!['submitted', 'ready', 'needs_attention'].includes(task.status)) throw new Error('请先执行或处理任务再标记完成');
      return this.updateTask(id, { status: 'completed', result: text(result, 20000, '任务结果'), completedAt: new Date().toISOString(), message: '已由用户或 API 调用方确认完成' });
    }
    throw new Error('任务操作不可用');
  }
  savePrompt(data) {
    const title = text(data.title, 100, '指令标题'), body = text(data.body, 10000, '指令内容');
    if (!title || !body) throw new Error('请填写指令标题和内容');
    const next = this.get(); next.prompts.push({ id: randomUUID(), title, body }); this.commit(next);
  }
  deletePrompt(id) { const next = this.get(); next.prompts = next.prompts.filter(p => p.id !== id); this.commit(next); }
}
module.exports = { Store, atomicWrite, normalizeURL, isMuse };
