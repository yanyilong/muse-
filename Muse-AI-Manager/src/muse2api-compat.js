'use strict';
const { BLOCKING_STATUSES, normalizeProfile } = require('./account-profile');
const { serveMediaFile } = require('./media-adapter');
const { evaluateAccountQuota, isAccountCoolingDown } = require('./dispatch');

function collectCompatRefs(body = {}) {
  const out = [];
  const push = item => {
    if (!item) return;
    if (Array.isArray(item)) { for (const x of item) push(x); return; }
    if (typeof item === 'string') { if (item.trim()) out.push(item.trim()); return; }
    if (typeof item === 'object') {
      const url = item.url || item.path || item.image_url?.url || item.image_url;
      if (typeof url === 'string' && url.trim()) out.push({ url: url.trim(), mime: item.mime || '' });
    }
  };
  push(body.image);
  push(body.reference_image);
  push(body.image_url);
  push(body.images);
  push(body.videos);
  push(body.audios);
  push(body.files);
  return out;
}

function mapTaskToCompat(task) {
  const statusMap = {
    pending: 'queued',
    running: 'processing',
    waiting_response: 'processing',
    completed: 'completed',
    failed: 'failed',
    cancelled: 'failed',
    needs_attention: 'failed',
    ready: 'queued',
    submitted: 'processing'
  };
  const status = statusMap[task.status] || 'processing';
  const progress = status === 'completed'
    ? 100
    : status === 'queued'
      ? 10
      : Math.max(15, Number(task.progress) || 20);
  const media = task.mediaResult || null;
  const mediaUrl = media?.filename ? `/v1/media/${encodeURIComponent(media.filename)}` : null;
  const out = {
    id: task.id,
    task_id: task.id,
    object: task.kind === 'video' ? 'video.task' : 'image.task',
    status,
    progress,
    account: task.accountId || null,
    created_at: Math.floor(Date.parse(task.createdAt || Date.now()) / 1000),
    ...(status === 'failed' ? { error: task.message || '生成失败' } : {})
  };
  if (mediaUrl) {
    out.url = mediaUrl;
    out.result = {
      url: mediaUrl,
      filename: media.filename,
      bytes: media.bytes || 0,
      kind: media.kind || task.kind || 'video'
    };
    if (task.kind === 'video') out.video = { url: mediaUrl };
    else out.data = [{ url: mediaUrl }];
  }
  return out;
}

function createMuse2ApiCompat({
  getState,
  getVersion,
  mediaDir,
  createMediaTask,
  getTask,
  observeAccount,
  updateAccountConfirmed,
  onAccountHealth,
  resetAccountHealth,
  keepaliveAccount,
  checkQuota,
  waitTaskCompletion
}) {
  function writeJson(res, status, payload) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(JSON.stringify(payload));
  }

  function serializeAccounts() {
    const data = getState();
    const nowMs = Date.now();
    const busySet = new Set(data.tasks.filter(t => BLOCKING_STATUSES.has(t.status)).map(t => t.accountId));
    const accounts = data.accounts.map(a => {
      const profile = normalizeProfile(a.profile);
      const quotaEval = evaluateAccountQuota(a);
      const cd = isAccountCoolingDown(a, nowMs);
      let ok;
      let note = a.note || profile.role || '';
      if (!profile.enabled) {
        ok = false;
        note = '已在管理器暂停接单';
      } else if (a.healthStatus === 'restricted') {
        ok = false;
        note = a.cooldownReason || '账号受限/异常，已自动跳过';
      } else if (a.confirmed && cd.cooling) {
        ok = false;
        note = `冷却中（剩余 ${Math.ceil(cd.remainingSeconds / 60)} 分钟）：${cd.reason}`;
      } else if (a.confirmed && quotaEval.depleted) {
        ok = false;
        note = '周额度已耗尽';
      } else if (a.confirmed) {
        ok = true;
        if (quotaEval.label) note = note ? `${note} · ${quotaEval.label}` : quotaEval.label;
      } else if (a.savedAt) {
        ok = false;
        note = note ? `${note} · 未检测到有效登录态` : '未检测到有效登录态，请在管理器打开登录';
      } else {
        ok = null;
        note = note || '待登录 / 待检测';
      }
      return {
        id: a.id,
        label: a.name,
        ok,
        busy: busySet.has(a.id),
        note,
        expires_at: a.sessionExpiresAt || null,
        quota: a.quota || null,
        quota_left_pct: quotaEval.leftPct,
        health_status: a.healthStatus || 'ok',
        cooldown: cd.cooling ? cd : null,
        managed_by: 'muse-ai-manager'
      };
    });
    return {
      accounts,
      stats: {
        total: accounts.length,
        ok: accounts.filter(a => a.ok === true).length,
        busy: accounts.filter(a => a.busy).length,
        cooling: accounts.filter(a => Boolean(a.cooldown)).length,
        restricted: accounts.filter(a => a.health_status === 'restricted').length
      }
    };
  }

  return async function handleCompat(req, res, pathname, body) {
    // Normalize accidental duplicate prefix if an upstream client resolves a full compat URL.
    let sub = pathname.replace(/^\/compat\/muse2api/i, '') || '/';
    while (sub.startsWith('/compat/muse2api')) sub = sub.slice('/compat/muse2api'.length) || '/';

    try {
      if (req.method === 'GET' && sub === '/healthz') {
        return writeJson(res, 200, { ok: true, status: 'ok', engine: 'muse-ai-manager', version: getVersion() });
      }
      if (req.method === 'GET' && sub === '/readyz') {
        const { stats } = serializeAccounts();
        return writeJson(res, 200, { ok: true, ready: stats.ok > 0, accounts: stats.total, usable: stats.ok });
      }
      if (req.method === 'GET' && sub === '/admin/status') {
        const data = getState();
        const { stats } = serializeAccounts();
        const activeTasks = data.tasks.filter(t => ['pending', 'running', 'waiting_response'].includes(t.status)).length;
        return writeJson(res, 200, {
          ok: true,
          engine: 'muse-ai-manager',
          version: getVersion(),
          accounts: stats,
          active_tasks: activeTasks,
          allow_submit: Boolean(data.automation?.allowSubmit)
        });
      }
      if (req.method === 'GET' && sub === '/admin/accounts') {
        return writeJson(res, 200, serializeAccounts());
      }
      if (req.method === 'POST' && sub === '/admin/accounts') {
        return writeJson(res, 403, {
          detail: '账号由 Muse AI 账号管理器桌面端统一托管，请直接在桌面端添加并登录账号（无需导出 Cookie）。'
        });
      }

      const accMatch = sub.match(/^\/admin\/accounts\/([a-f0-9-]{36})(?:\/(test|keepalive|quota|relogin|reset-health))?$/i);
      if (accMatch) {
        const id = accMatch[1], op = accMatch[2] || '';
        if (req.method === 'DELETE' && !op) {
          return writeJson(res, 403, {
            detail: '为保护本地登录态与老账号数据，禁止从创作台删除管理器中的账号；如需删除请在 Muse 桌面端操作。'
          });
        }
        if (req.method === 'POST' && op === 'test') {
          const obs = await observeAccount(id);
          const ok = (obs.state === 'ready' || Boolean(obs.composerAvailable)) && !obs.blocker;
          if (typeof onAccountHealth === 'function') {
            if (ok) await onAccountHealth(id, 'ok').catch(() => {});
            else if (obs.blocker) await onAccountHealth(id, obs.blocker.code, obs.blocker.message).catch(() => {});
          } else if (typeof updateAccountConfirmed === 'function') {
            if (ok) await updateAccountConfirmed(id, true).catch(() => {});
            else if (obs.blocker?.code === 'AUTH_REQUIRED') await updateAccountConfirmed(id, false).catch(() => {});
          }
          return writeJson(res, 200, {
            ok,
            session_ok: ok,
            valid: ok,
            blocker: obs.blocker || null,
            note: obs.blocker?.message || (ok ? '会话可用' : `页面状态：${obs.state}`),
            title: obs.title || ''
          });
        }
        if (req.method === 'POST' && op === 'reset-health' && typeof resetAccountHealth === 'function') {
          const acc = await resetAccountHealth(id);
          return writeJson(res, 200, { ok: true, account: acc });
        }
        if (req.method === 'POST' && op === 'keepalive') {
          const out = await keepaliveAccount(id);
          return writeJson(res, 200, { ok: true, kept_alive: true, ...out });
        }
        if (req.method === 'POST' && op === 'quota') {
          const q = await checkQuota(id, { force: body?.force === true });
          return writeJson(res, 200, q);
        }
        if (req.method === 'POST' && op === 'relogin') {
          return writeJson(res, 403, { detail: '请在 Muse AI 账号管理器桌面端打开该账号窗口完成重新登录。' });
        }
      }

      if (req.method === 'POST' && sub === '/admin/quota') {
        const q = await checkQuota(body?.accountId || body?.account_id || null, { force: body?.force === true });
        return writeJson(res, 200, q);
      }

      if (req.method === 'POST' && (sub === '/v1/videos' || sub === '/v1/videos/generations')) {
        const refs = collectCompatRefs(body);
        const task = await createMediaTask({
          kind: 'video',
          source: 'studio',
          prompt: body?.prompt || '',
          duration: body?.duration ?? 6,
          size: body?.size || '',
          aspectRatio: body?.aspect_ratio || body?.aspectRatio || '',
          resolution: body?.resolution || '',
          extra: body?.extra || '',
          model: body?.model || 'muse-video',
          accountId: body?.account_id || body?.accountId || undefined,
          allowFallback: true,
          responseTimeoutSeconds: body?.timeout ? Math.min(1800, Math.max(60, Math.round(Number(body.timeout)))) : 900,
          attachments: refs
        });
        return writeJson(res, 200, mapTaskToCompat(task));
      }

      const vidGet = sub.match(/^\/v1\/videos(?:\/generations)?\/([a-f0-9-]{36})$/i);
      if (req.method === 'GET' && vidGet) {
        const task = getTask(vidGet[1]);
        return writeJson(res, 200, mapTaskToCompat(task));
      }

      if (req.method === 'POST' && sub === '/v1/images/tasks') {
        const refs = collectCompatRefs(body);
        const task = await createMediaTask({
          kind: 'image',
          source: 'studio',
          prompt: body?.prompt || '',
          size: body?.size || '',
          aspectRatio: body?.aspect_ratio || body?.aspectRatio || '',
          extra: body?.extra || '',
          model: body?.model || 'muse-image',
          accountId: body?.account_id || body?.accountId || undefined,
          allowFallback: true,
          responseTimeoutSeconds: body?.timeout ? Math.min(1800, Math.max(60, Math.round(Number(body.timeout)))) : 480,
          attachments: refs
        });
        return writeJson(res, 200, mapTaskToCompat(task));
      }

      const imgGet = sub.match(/^\/v1\/images\/tasks\/([a-f0-9-]{36})$/i);
      if (req.method === 'GET' && imgGet) {
        const task = getTask(imgGet[1]);
        return writeJson(res, 200, mapTaskToCompat(task));
      }

      if (req.method === 'POST' && sub === '/v1/images/generations') {
        const refs = collectCompatRefs(body);
        const task = await createMediaTask({
          kind: 'image',
          source: 'studio',
          prompt: body?.prompt || '',
          size: body?.size || '',
          aspectRatio: body?.aspect_ratio || body?.aspectRatio || '',
          extra: body?.extra || '',
          model: body?.model || 'muse-image',
          accountId: body?.account_id || body?.accountId || undefined,
          allowFallback: true,
          responseTimeoutSeconds: 480,
          attachments: refs
        });
        const done = await waitTaskCompletion(task.id, 300_000);
        if (done.status !== 'completed' || !done.mediaResult?.filename) {
          return writeJson(res, 502, { detail: done.message || '图片生成失败' });
        }
        return writeJson(res, 200, {
          created: Math.floor(Date.now() / 1000),
          data: [{ url: `/v1/media/${encodeURIComponent(done.mediaResult.filename)}` }]
        });
      }

      const mediaMatch = sub.match(/^\/v1\/media\/([^/?#]+)$/i);
      if (req.method === 'GET' && mediaMatch) {
        const filename = decodeURIComponent(mediaMatch[1]);
        return serveMediaFile(req, res, mediaDir, filename);
      }

      return writeJson(res, 404, { detail: `兼容路由不存在: ${sub}` });
    } catch (err) {
      return writeJson(res, err.status || 400, { detail: err.message || '请求失败' });
    }
  };
}

module.exports = { createMuse2ApiCompat, mapTaskToCompat, collectCompatRefs };
