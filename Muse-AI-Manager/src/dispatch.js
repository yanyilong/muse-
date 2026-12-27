'use strict';
const { createHash } = require('node:crypto');
const { normalizeProfile, skills, workload } = require('./account-profile');
function str(value, max, label) { if (typeof value !== 'string' || value.length > max) throw new Error(`${label}格式不正确或过长`); return value.trim(); }
function normalizeJob(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('任务必须为对象');
  const prompt = str(data.prompt, 20000, '任务内容'); if (!prompt) throw new Error('请输入任务内容');
  const mode = data.mode || 'prepare'; if (!['prepare', 'submit', 'execute'].includes(mode)) throw new Error('任务模式必须为 prepare、submit 或 execute');
  const conversationMode = data.conversationMode || 'continue';
  if (!['new', 'continue'].includes(conversationMode)) throw new Error('对话方式必须为 new 或 continue');
  const promptMode = data.promptMode || 'auto';
  if (!['auto', 'natural', 'marked'].includes(promptMode)) throw new Error('提示词模式必须为 auto、natural 或 marked');
  const responseTimeoutSeconds = data.responseTimeoutSeconds ?? 600;
  if (!Number.isInteger(responseTimeoutSeconds) || responseTimeoutSeconds < 10 || responseTimeoutSeconds > 1800) throw new Error('回答等待时间须为 10 到 1800 秒');
  const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null; if (scheduledAt && !Number.isFinite(scheduledAt.getTime())) throw new Error('执行时间格式不正确');
  const kind = data.kind || 'chat';
  if (!['chat', 'video', 'image'].includes(kind)) throw new Error('任务类型必须为 chat、video 或 image');
  const source = data.source ? str(data.source, 40, '任务来源') : '';
  const attachments = Array.isArray(data.attachments)
    ? data.attachments.map(p => str(p, 1000, '附件路径')).filter(Boolean).slice(0, 10)
    : [];
  return {
    prompt,
    title: str(data.title || prompt.slice(0, 40), 100, '任务标题'),
    mode,
    ...(kind !== 'chat' ? { kind } : {}),
    ...(source ? { source } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(data.mediaParams && typeof data.mediaParams === 'object' ? { mediaParams: data.mediaParams } : {}),
    ...(Array.isArray(data.uploadHashes) && data.uploadHashes.length ? { uploadHashes: data.uploadHashes } : {}),
    ...(data.tempRefDir ? { tempRefDir: str(data.tempRefDir, 500, '临时素材目录') } : {}),
    ...(data.conversationMode ? { conversationMode } : {}),
    ...(data.promptMode ? { promptMode } : {}),
    ...(mode === 'execute' ? { responseTimeoutSeconds } : {}),
    scheduledAt: scheduledAt?.toISOString() || '',
    accountId: data.accountId ? str(data.accountId, 36, '账号 ID') : '',
    platformId: data.platformId ? str(data.platformId, 80, '网站 ID') : '',
    taskType: str(data.taskType || '', 100, '任务用途'),
    ...(data.imagePath ? { imagePath: str(data.imagePath, 500, '图片路径') } : {}),
    ...(data.allowFallback === true ? { allowFallback: true } : {}),
    requiredSkills: skills(data.requiredSkills || [])
  };
}
function normalizedJobs(data) { if (!Array.isArray(data.tasks) || !data.tasks.length || data.tasks.length > 50) throw new Error('一次须提供 1 到 50 条不同任务'); return data.tasks.map(normalizeJob); }
function requestFingerprint(jobs) { return createHash('sha256').update(JSON.stringify(jobs)).digest('hex'); }
const norm = s => s.toLocaleLowerCase().trim();

// Use the same validity window as the board. A cached value is useful for
// display after a failed refresh, but cannot prove either capacity or exhaustion.
const QUOTA_MAX_AGE_MS = 10 * 60_000;
function datedQuotaPlatforms(accounts) {
  return new Set(accounts.filter(a => a.quota?.checked_at !== undefined &&
    Number.isFinite(a.quota.weekly_used_pct)).map(a => a.platformId));
}

function evaluateAccountQuota(account, nowMs = Date.now(), requireTimestamp = false) {
  const q = account?.quota;
  if (!Number.isFinite(q?.weekly_used_pct)) {
    return { tier: 3, depleted: false, low: false, effectiveUsedPct: null, leftPct: null, scoreBonus: 0, label: '' };
  }
  // Older versions persisted snapshots without a timestamp. Preserve their
  // relative order for legacy profiles until the first successful refresh.
  if (requireTimestamp || q.checked_at !== undefined) {
    const age = nowMs - Date.parse(q.checked_at);
    if (!Number.isFinite(age) || age < 0 || age >= QUOTA_MAX_AGE_MS) {
      return { tier: 3, stale: true, depleted: false, low: false, effectiveUsedPct: null, leftPct: null, scoreBonus: 0, label: '上次额度待刷新' };
    }
  }
  const raw = String(q.raw || '');
  const planUsed = typeof q.weekly_used_pct === 'number' ? Math.max(0, Math.min(100, q.weekly_used_pct)) : 0;
  const planDepleted = planUsed >= 100 || /(?:周.*(?:用尽|耗尽)|weekly.*depleted)/i.test(raw);

  const hasExtra = typeof q.extra_used_pct === 'number' || Boolean(q.extra_left);
  const extraUsed = typeof q.extra_used_pct === 'number' ? Math.max(0, Math.min(100, q.extra_used_pct)) : null;
  const balance = String(q.extra_left || '');
  const amount = balance.match(/[\d,]+(?:\.\d+)?/);
  const extraDepleted = q.extra_expires === 'expired' || /用尽|耗尽|depleted/i.test(balance)
    || (amount ? Number(amount[0].replace(/,/g, '')) === 0 : extraUsed === 100);


  if (planDepleted) {
    if (!hasExtra || extraDepleted) {
      return { tier: 4, depleted: true, low: true, effectiveUsedPct: 100, leftPct: 0, scoreBonus: -1000, label: '周额度已耗尽' };
    }
    const leftExtra = extraUsed !== null ? Math.max(0, 100 - extraUsed) : 20;
    return { tier: 2, depleted: false, low: true, effectiveUsedPct: extraUsed ?? 95, leftPct: 0, scoreBonus: -40 + Math.round(leftExtra * 0.2), label: '周额度已满（使用额外词元）' };
  }
  const leftPct = Math.round(Math.max(0, 100 - planUsed));
  if (planUsed >= 80) {
    return { tier: 1, depleted: false, low: true, effectiveUsedPct: planUsed, leftPct, scoreBonus: Math.round(leftPct * 2), label: `周余 ${leftPct}%（偏低）` };
  }
  return { tier: 0, depleted: false, low: false, effectiveUsedPct: planUsed, leftPct, scoreBonus: 100 + Math.round(leftPct * 2), label: `周余 ${leftPct}%` };
}

function isAccountCoolingDown(account, nowMs = Date.now()) {
  const until = account?.cooldownUntil ? Date.parse(account.cooldownUntil) : 0;
  if (!until || !Number.isFinite(until) || until <= nowMs) {
    return { cooling: false, remainingSeconds: 0, reason: '' };
  }
  return {
    cooling: true,
    remainingSeconds: Math.max(1, Math.ceil((until - nowMs) / 1000)),
    reason: account.cooldownReason || '失败冷却中'
  };
}

function planTasks(state, jobs, { excludeAccountIds = [], nowMs = Date.now() } = {}) {
  const excludedSet = new Set(excludeAccountIds);
  const datedPlatforms = datedQuotaPlatforms(state.accounts);
  const virtual = [...state.tasks];
  const assignments = jobs.map((job, index) => {
    const candidates = state.accounts.map(a => {
      const profile = normalizeProfile(a.profile), load = workload(virtual, a.id);
      const quotaEval = evaluateAccountQuota(a, nowMs, datedPlatforms.has(a.platformId));
      const cd = isAccountCoolingDown(a, nowMs);
      let excluded = !profile.enabled ? '已暂停接收任务' : !a.confirmed ? '尚未标记登录' : load.open >= profile.maxOpenTasks ? '待办任务已达自动分配上限' : '';
      if (excludedSet.has(a.id)) excluded = '该账号已尝试过';
      if (job.accountId && a.id !== job.accountId) excluded = '不是指定账号';
      if (!job.accountId && !excluded) {
        if (a.healthStatus === 'restricted') excluded = '账号页面受限/异常，已自动跳过';
        else if (cd.cooling) excluded = `冷却中（剩余 ${Math.ceil(cd.remainingSeconds / 60)} 分钟）：${cd.reason}`;
        else if (quotaEval.depleted) excluded = '周额度已耗尽';
      }
      if (job.platformId && a.platformId !== job.platformId) excluded = '网站不匹配';
      const tokens = [profile.role, ...profile.skills].map(norm).filter(Boolean);
      if (job.requiredSkills.some(s => !profile.skills.some(t => norm(t) === norm(s)))) excluded = '不满足必需能力标签';
      const typeMatch = job.taskType && tokens.some(s => s.includes(norm(job.taskType)) || norm(job.taskType).includes(s));
      const general = tokens.includes('通用') || tokens.includes('general');
      if (!job.accountId && job.taskType && !typeMatch && !general && !job.allowFallback) excluded = '用途不匹配';
      const matches = profile.skills.filter(s => s.length >= 2 && norm(job.prompt).includes(norm(s)));
      const score = (typeMatch ? 1000 : 0) + matches.length * 60 + (general ? 10 : 0) + quotaEval.scoreBonus - load.open * 20 - (load.blocked ? 10 : 0);
      const lastTs = Date.parse(a.lastDispatchedAt || a.lastUsedAt || '') || 0;
      return { account: a, profile, load, quotaEval, matches, typeMatch, general, excluded, score, lastTs };
    }).filter(c => !c.excluded).sort((a, b) =>
      b.score - a.score ||
      a.load.open - b.load.open ||
      a.lastTs - b.lastTs ||
      state.accounts.indexOf(a.account) - state.accounts.indexOf(b.account)
    );
    const chosen = candidates[0];
    if (!chosen) return { index, job, accountId: null, reason: job.accountId ? '指定账号不存在、暂停、未标记登录、标签不符或已达上限' : '没有满足用途、标签、额度、健康冷却状态与待办上限的可用账号' };
    const reasonParts = [
      job.accountId ? '指定账号' : chosen.typeMatch ? `用途匹配：${job.taskType}` : chosen.matches.length ? `任务内容匹配：${chosen.matches.join('、')}` : chosen.general ? '通用账号' : job.allowFallback ? '按剩余额度与负载自动分配/兜底' : '按当前负载与剩余额度选择',
      `职责：${chosen.profile.role || '未设定'}`,
      ...(chosen.quotaEval.label ? [chosen.quotaEval.label] : []),
      `已有待办 ${chosen.load.open}/${chosen.profile.maxOpenTasks}`
    ];
    const reason = reasonParts.join('；');
    virtual.push({ accountId: chosen.account.id, status: 'pending' });
    return { index, job, accountId: chosen.account.id, accountName: chosen.account.name, role: chosen.profile.role, reason };
  });
  return { canDispatch: assignments.every(a => a.accountId), assignments, unassignedCount: assignments.filter(a => !a.accountId).length };
}
module.exports = { normalizeJob, normalizedJobs, requestFingerprint, planTasks, datedQuotaPlatforms, evaluateAccountQuota, isAccountCoolingDown };
