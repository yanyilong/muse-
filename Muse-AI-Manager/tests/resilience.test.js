'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { evaluateApprovalCandidate, tryAutoApprove } = require('../src/auto-approve');
const { isProgressOnlyText, detectRestrictedPage, responseSnapshot } = require('../src/response-adapter');
const { evaluateAccountQuota, isAccountCoolingDown, planTasks } = require('../src/dispatch');
const { Store } = require('../src/store');
const { createMuse2ApiCompat } = require('../src/muse2api-compat');

test('auto-approve allows safe single-use buttons and blocks permanent or high-risk actions', () => {
  for (const label of ['允许一次', '本次允许', '允许', '批准一次', '同意并继续', 'Allow once', 'Allow', 'Approve', 'Allow this time']) {
    const res = evaluateApprovalCandidate({ buttonText: label, contextText: 'Muse 请求联网搜索资料并运行只读分析脚本' });
    assert.equal(res.allow, true, `expected allow for "${label}"`);
    assert.equal(res.blocked, false);
  }

  // Must NEVER click "Always allow / 始终允许"
  for (const label of ['始终允许', '总是允许', 'Allow always', '发送', '取消', '关闭']) {
    const res = evaluateApprovalCandidate({ buttonText: label, contextText: '工具调用请求' });
    assert.equal(res.allow, false, `expected reject for "${label}"`);
  }

  // High-risk context words must trigger explicit block even on a benign "允许" button
  for (const ctx of [
    '确认要永久删除整个工作区数据吗？',
    '即将退出登录当前账号',
    '确认支付 ¥199 并订阅专业版',
    '是否修改密码并解绑手机号',
    'This action will permanently delete the account and is irreversible',
    'Always allow this integration to modify billing'
  ]) {
    const res = evaluateApprovalCandidate({ buttonText: '允许', contextText: ctx });
    assert.equal(res.allow, false, `expected high-risk block for "${ctx}"`);
    assert.equal(res.blocked, true);
  }
});

test('response-adapter detects Muse transient status phrases and restricted/error pages', () => {
  for (const phrase of [
    '正在预热',
    '预热中...',
    '空闲中',
    '仍在发送中',
    '努力工作中...',
    '努力思考中',
    '正在检索',
    '正在搜索网页…',
    'Still sending...',
    'Warming up',
    'Thinking...',
    '正在连接\n努力思考中'
  ]) {
    assert.equal(isProgressOnlyText(phrase), true, `expected transient for "${phrase}"`);
  }
  assert.equal(isProgressOnlyText('已完成本次分析：根据最新季度财报，营收同比增长 24%。'), false);

  assert.equal(
    detectRestrictedPage({ bodyText: 'Sorry, Muse is not available in your country yet.', composerVisible: false })?.code,
    'ACCOUNT_RESTRICTED'
  );
  assert.equal(
    detectRestrictedPage({ bodyText: '您的账号当前受限，无法访问该服务', composerVisible: false })?.code,
    'ACCOUNT_RESTRICTED'
  );
  assert.equal(
    detectRestrictedPage({ title: '403 Forbidden', bodyText: 'Access denied', composerVisible: false })?.code,
    'ACCOUNT_RESTRICTED'
  );
  assert.equal(
    detectRestrictedPage({ title: '502 Bad Gateway', bodyText: 'nginx', composerVisible: false })?.code,
    'WEBSITE_ERROR'
  );
  // If the composer is visible, never misclassify chat text as a restricted page
  assert.equal(
    detectRestrictedPage({ bodyText: '用户问：什么是 403 Forbidden 或账号受限？', composerVisible: true }),
    null
  );
});

test('evaluateAccountQuota scores weekly remaining quota and handles extra tokens cleanly', () => {
  const unchecked = evaluateAccountQuota({ id: 'u' });
  assert.equal(unchecked.tier, 3);
  assert.equal(unchecked.depleted, false);
  assert.equal(unchecked.scoreBonus, 0);

  const plenty = evaluateAccountQuota({ quota: { found: true, weekly_used_pct: 10 } });
  const medium = evaluateAccountQuota({ quota: { found: true, weekly_used_pct: 65 } });
  const low = evaluateAccountQuota({ quota: { found: true, weekly_used_pct: 85 } });
  const extraOnly = evaluateAccountQuota({ quota: { found: true, weekly_used_pct: 100, extra_used_pct: 30, extra_left: '70%' } });
  const depleted = evaluateAccountQuota({ quota: { found: true, weekly_used_pct: 100 } });
  const extraDepleted = evaluateAccountQuota({ quota: { found: true, weekly_used_pct: 100, extra_used_pct: 100 } });

  assert.ok(plenty.scoreBonus > medium.scoreBonus);
  assert.ok(medium.scoreBonus > low.scoreBonus);
  assert.ok(low.scoreBonus > unchecked.scoreBonus);
  assert.ok(unchecked.scoreBonus > extraOnly.scoreBonus);
  assert.equal(extraOnly.depleted, false);
  assert.equal(depleted.depleted, true);
  assert.equal(extraDepleted.depleted, true);
});

test('planTasks prefers higher weekly quota, skips cooling/restricted/depleted accounts, and ignores casual account names', () => {
  const now = Date.parse('2026-11-26T12:00:00Z');
  const mkAcc = (id, name, extra = {}) => ({
    id,
    platformId: 'muse',
    name,
    confirmed: true,
    profile: { role: '视频', skills: ['通用'], instructions: '', enabled: true, maxOpenTasks: 3 },
    ...extra
  });
  const state = {
    tasks: [],
    accounts: [
      mkAcc('a-depleted', '正常A', { quota: { found: true, weekly_used_pct: 100 } }),
      mkAcc('a-cooling', '正常B', {
        quota: { found: true, weekly_used_pct: 5 },
        cooldownUntil: new Date(now + 15 * 60_000).toISOString(),
        cooldownReason: '触发限流'
      }),
      mkAcc('a-restricted', '正常C', {
        quota: { found: true, weekly_used_pct: 5 },
        healthStatus: 'restricted',
        cooldownReason: '地区受限'
      }),
      mkAcc('a-low', '正常D', { quota: { found: true, weekly_used_pct: 70 } }),
      // User explicitly noted names like "失败/没有成功" are casual labels on healthy accounts.
      mkAcc('a-high-casual-name', '失败-其实正常号', { quota: { found: true, weekly_used_pct: 15 } })
    ]
  };

  // Should pick the highest-remaining-quota healthy account regardless of its casual name
  const firstPlan = planTasks(state, [{ prompt: '生成城市夜景视频', mode: 'execute', requiredSkills: [] }], { nowMs: now });
  assert.equal(firstPlan.canDispatch, true);
  assert.equal(firstPlan.assignments[0].accountId, 'a-high-casual-name');
  assert.match(firstPlan.assignments[0].reason, /周余 85%/);

  // Failover excludes already-tried account and picks next healthy account ('a-low'), skipping depleted/cooling/restricted
  const failoverPlan = planTasks(state, [{ prompt: '生成城市夜景视频', mode: 'execute', requiredSkills: [] }], {
    nowMs: now,
    excludeAccountIds: ['a-high-casual-name']
  });
  assert.equal(failoverPlan.canDispatch, true);
  assert.equal(failoverPlan.assignments[0].accountId, 'a-low');

  // Once cooldown expires, 'a-cooling' (95% left) becomes eligible again and wins
  assert.equal(isAccountCoolingDown(state.accounts[1], now).cooling, true);
  assert.equal(isAccountCoolingDown(state.accounts[1], now + 20 * 60_000).cooling, false);
  const afterCooldown = planTasks(state, [{ prompt: '生成城市夜景视频', mode: 'execute', requiredSkills: [] }], {
    nowMs: now + 20 * 60_000
  });
  assert.equal(afterCooldown.assignments[0].accountId, 'a-cooling');
});

test('store defaults autoApprove=true, records autoRouted on batch tasks, and compat exposes cooldown/restricted status', async () => {
  const dir = fs.mkdtempSync(path.join(__dirname, '.tmp-resilience-'));
  try {
    const store = new Store(dir);
    assert.equal(store.get().automation.autoApprove, true);
    store.settings({ automation: { enabled: true, port: 17462, allowSubmit: true, autoApprove: false } });
    assert.equal(store.get().automation.autoApprove, false);

    const a1 = store.add({ name: 'acc-1' });
    const a2 = store.add({ name: 'acc-2' });
    store.update(a1.id, { confirmed: true, quota: { found: true, weekly_used_pct: 20 } });
    store.update(a2.id, { confirmed: true, healthStatus: 'restricted', cooldownReason: '账号受限' });

    const autoBatch = store.addTaskBatch({ tasks: [{ prompt: '自动分配任务', mode: 'execute' }] });
    assert.equal(autoBatch.tasks[0].accountId, a1.id);
    assert.equal(autoBatch.tasks[0].autoRouted, true);

    const pinnedBatch = store.addTaskBatch({ tasks: [{ prompt: '指定账号任务', mode: 'execute', accountId: a2.id }] });
    assert.equal(pinnedBatch.tasks[0].accountId, a2.id);
    assert.equal(pinnedBatch.tasks[0].autoRouted, undefined);

    const healthEvents = [];
    const compat = createMuse2ApiCompat({
      getState: () => store.get(),
      getVersion: () => '1.5.0',
      mediaDir: dir,
      createMediaTask: () => { throw new Error('unused'); },
      getTask: id => store.task(id),
      observeAccount: async () => ({
        state: 'ACCOUNT_RESTRICTED',
        composerAvailable: false,
        blocker: { code: 'ACCOUNT_RESTRICTED', message: '地区不可用' }
      }),
      onAccountHealth: async (id, code, msg) => { healthEvents.push({ id, code, msg }); },
      keepaliveAccount: async () => ({}),
      checkQuota: async () => ({}),
      waitTaskCompletion: async () => ({})
    });

    const invoke = (method, url) => new Promise(resolve => {
      const res = {
        status: 200,
        body: '',
        writeHead(s) { this.status = s; },
        end(chunk) { this.body = String(chunk || ''); resolve({ status: this.status, json: JSON.parse(this.body) }); }
      };
      compat({ method }, res, url, {});
    });

    const listRes = await invoke('GET', '/compat/muse2api/admin/accounts');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.stats.ok, 1);
    assert.equal(listRes.json.stats.restricted, 1);
    const acc2 = listRes.json.accounts.find(x => x.id === a2.id);
    assert.equal(acc2.ok, false);
    assert.equal(acc2.health_status, 'restricted');

    const testRes = await invoke('POST', `/compat/muse2api/admin/accounts/${a1.id}/test`);
    assert.equal(testRes.status, 200);
    assert.equal(testRes.json.ok, false);
    assert.equal(healthEvents.length, 1);
    assert.equal(healthEvents[0].code, 'ACCOUNT_RESTRICTED');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('injected scripts for responseSnapshot and tryAutoApprove compile with valid JS syntax', async () => {
  const scripts = [];
  const mockContents = {
    isDestroyed: () => false,
    async executeJavaScript(code) {
      scripts.push(code);
      // Verify syntactically valid JavaScript (catches template-literal escaping regressions)
      new Function(code);
      return { clicked: false, blocked: false, messages: [] };
    }
  };
  await responseSnapshot(mockContents, {});
  await tryAutoApprove(mockContents);
  assert.equal(scripts.length, 2);
});
