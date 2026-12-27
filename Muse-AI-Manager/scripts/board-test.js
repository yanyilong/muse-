'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { _electron: electron, expect } = require('playwright/test');
const { Store } = require('../src/store');
const pkg = require('../package.json');

const output = path.resolve(__dirname, '..', process.env.MUSE_GREEN_OUTPUT || pkg.build.directories.output);
const name = 'Muse-AI-Manager-' + pkg.version;
const checkedAt = new Date().toISOString();
const card = (id, member, title, state, test = false) => ({
  id,
  file: (test ? 'muse-dispatch-smoke-' : 'board-') + id + '.md',
  title,
  member,
  state,
  raw: state,
  cat: '公众号',
  date: '2026-12-20',
  note: '',
  stamp: '',
  test,
});
const snapshot = {
  ref: 'a'.repeat(40),
  checkedAt,
  cards: [
    card(101, '皮匠1', '离线甲稿校对', '已完成'),
    card(102, '皮匠1', '离线甲稿排版', '进行中'),
    { ...card(103, '皮匠2', '离线乙稿审核', '待审核'), delivery: {
      rows: [{name: '第一篇', status: '等我确认', line: 12, file:'deliverables/第一篇.md'},
        {name:'第二篇', status:'待诸葛审核', line:13}],
      files: ['deliverables/第一篇.md'], explicit: true,
    } },
    card(104, '皮匠3', '离线丙稿 <em id="board-fixture-tag">原文</em>', '已完成'),
    card(105, '皮匠1', '离线联调占位', '已完成', true),
    { ...card(106, '皮匠2', '离线待补资料', '等待中'), wait: '等待素材', note: '等待素材' },
    { ...card(107, '皮匠3', '离线暂停短片', '已暂停'), raw: '已暂停（用户决定）', note: '测试暂停说明', wait: '' },
  ],
};

// The first message still says 待回复 even though the reply lives in the
// other inbox. Only the third message is in the controller's pending index.
const mailFiles = {
  'Dot/2026-12-21.md': `# Dot 2026-12-21
## [MSG-20261221-ZG-01] 诸葛 → Dot 18:10 核对甲稿
请确认离线花名册 <em id="mail-fixture-tag">甲</em>。
状态：待回复

## [MSG-20261221-ZG-02] 诸葛 → Dot 18:35 核对乙稿
请补充乙稿页码。
状态：待回复`,
  '诸葛/2026-12-21.md': `# 诸葛 2026-12-21
## [MSG-20261221-DOT-01] Dot → 诸葛 18:21 甲稿核对完毕
> 引用上次：MSG-20261221-ZG-01 核对甲稿
已完成甲稿逐页校对。
状态：已回复`,
  '_广播/2026-12-21.md': `# _广播 2026-12-21
## [MSG-20261221-ZG-03] 诸葛 → 全员 18:42 排版规范更新
全组采用新版排版规范。
状态：已办结`,
  '_索引.md': '# 未回清单\n- MSG-20261221-ZG-02 诸葛请Dot核对乙稿 — 待Dot回复',
  '留言板.md': '# 团队留言板\n\n## 留言\n- 2026-12-19 12:30 [诸葛] 旧版校对说明。@皮匠1',
};

// Seed a fresh, deliberately shuffled account list. The board must join by
// the role's permanent account ID, never by display name or sidebar order.
function prepareFixture(program, data) {
  const profile = path.join(data, 'Muse-AI-Manager');
  fs.mkdirSync(profile, { recursive: true });
  const store = new Store(profile);
  const accounts = {};
  for (const [role, used] of [
    ['皮匠3', 92],
    ['皮匠2', null],
    ['诸葛', 100],
    ['皮匠1', 35],
  ]) {
    const { id } = store.add({ name: 'Offline-' + Object.keys(accounts).length });
    accounts[role] = id;
    if (used !== null) {
      const quota = { found: true, weekly_used_pct: used, checked_at: checkedAt };
      if (role === '诸葛') quota.raw = '周限额重置时间:12月23日\n已使用 100%\n额外的使用额度\n从不过期\n已使用 1%(剩余 39 亿个词元)';
      store.update(id, { quota });
    }
  }
  store.commit({ ...store.get(), activeId: null });
  fs.writeFileSync(path.join(profile, 'claim-relay.json'), JSON.stringify({ accounts }));
  const snapshotPath = path.join(profile, 'offline-board.json');
  fs.writeFileSync(snapshotPath, JSON.stringify(snapshot));
  const mailPath = path.join(profile, 'offline-mail.json');
  fs.writeFileSync(mailPath, JSON.stringify(mailFiles));
  const manifest = path.join(program, 'package.json');
  const entry = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  assert.equal(entry.version, pkg.version);
  assert.equal(entry.main, 'src/main.js');
  // Only this disposable copy gets a fixture entry and an offline data source.
  fs.writeFileSync(
    path.join(program, 'board-fixture.cjs'),
    `
    const {app} = require('electron');
    app.setPath('appData', ${JSON.stringify(data)});
    app.on('session-created', s => s.protocol.handle('https', () => new Response(
      '<button data-testid="hatch-dock-more">设置</button><script>document.querySelector("button").onclick = () => setTimeout(() => { const el = document.createElement("div"); el.setAttribute("role", "dialog"); el.innerHTML = "用量<br>已使用 57%"; document.body.append(el); setTimeout(() => el.innerHTML += "<br>额外的使用额度<br>从不过期<br>已使用 0%（剩余 20 亿个词元）", 450); }, 500)</script>',
      {headers:{'Content-Type':'text/html;charset=utf-8'}}
    )));
    require('./relay/team-board').createTeamBoard = () => ({
      preview:async ({artifact}) => {
        if (artifact !== 'deliverables/第一篇.md') throw Error('未找到原稿');
        return {sha:'e'.repeat(40),content:'正文 <em id="delivery-tag">按纯文本预览</em>'};
      },
      read:async () => JSON.parse(require('node:fs').readFileSync(${JSON.stringify(snapshotPath)}, 'utf8'))
    });
    const {parseMessages} = require('./relay/message-parser');
    require('./relay/team-messages').createTeamMessages = () => ({
      async read() {
        const files = JSON.parse(require('node:fs').readFileSync(${JSON.stringify(mailPath)}, 'utf8'));
        return {
          ref:(files['皮匠1/2026-12-21.md'] ? 'c' : 'b').repeat(40), checkedAt:new Date().toISOString(),
          members:['诸葛','Dot','皮匠1'], stale:false, error:'',
          entries:Object.entries(files).flatMap(([file, content]) => parseMessages(file, content))
        };
      }
    });
    require('./src/main.js');
  `,
  );
  fs.writeFileSync(manifest, JSON.stringify({ ...entry, main: 'board-fixture.cjs' }));
  return profile;
}

async function checkMembership(page, profile, board, action) {
  const owner = board.locator('#owner');
  const nodes = board.locator('.member');
  const node = (name) => nodes.filter({ hasText: name });
  const tableRow = (name) => board.locator('.quota-table tbody tr').filter({ hasText: name });
  const snapshotPath = path.join(profile, 'offline-board.json');
  const refresh = async (ref, cards) => {
    fs.writeFileSync(snapshotPath, JSON.stringify({ ...snapshot, ref: ref.repeat(40), cards: [...snapshot.cards, ...cards] }));
    await action('reload').click();
    await expect(action('reload')).toBeEnabled();
  };

  // Use the real settings IPC in the isolated profile. Moving the existing
  // account to a new role must not move the previous member's task history.
  const options = await page.evaluate(() => window.muse.call('claim-options'));
  assert.ok(options.ok, options.error);
  const mappings = options.data.mappings.map(({ id, role }) => ({ id, role: role === '皮匠1' ? '周瑜' : role }));
  const saved = await page.evaluate((rows) => window.muse.call('claim-configure', rows), mappings);
  assert.ok(saved.ok, saved.error);
  await refresh('b', [
    card(110, '联调专属', '仅供联调', '已完成', true),
    card(111, '<em id="bad-member">甲</em>', '异常负责人', '已完成'),
  ]);
  await expect(node('周瑜')).toContainText('65%');
  await expect(node('周瑜')).toContainText('共 0 份');
  await owner.selectOption({ label: '周瑜' });
  await expect(nodes).toHaveCount(1);
  await node('周瑜').click();
  await expect(board.locator('#drawerTitle')).toContainText('周瑜 · 0 份');
  await expect(board.locator('.drawer-quota')).toContainText('65%');
  await board.locator('dialog .close').click();
  await action('reset').click();
  await expect(node('皮匠1')).toContainText('未绑定');
  await expect(node('皮匠1')).toContainText('共 2 份');
  await expect(board.locator('#bad-member')).toHaveCount(0);
  await expect(owner).not.toContainText('联调专属');
  await action('tests').click();
  await expect(owner).toContainText('联调专属');
  await action('tests').click();

  const newcomers = ['小乔', '皮匠4', '长'.repeat(48), ...Array.from({ length: 12 }, (_, i) => '运营_' + i)];
  const cards = newcomers.map((role, i) => card(200 + i, role, '新增稿件' + i, i ? '已完成' : '进行中'));
  await refresh('c', cards);
  await expect(nodes).toHaveCount(19); // 20 members including the controller.
  await expect(node('小乔')).toContainText('未绑定');
  await expect(node('皮匠4')).toContainText('共 1 份');
  await expect(node('周瑜')).toContainText('65%');
  await expect(node('皮匠2')).toContainText('43%');
  const canvas = board.locator('.canvas');
  const layout = await canvas.evaluate((el) => {
    const separated = (selector) => {
      const rects = Array.from(el.querySelectorAll(selector), (item) => item.getBoundingClientRect())
        .sort((a, b) => a.top - b.top);
      return rects.length > 1 && rects.every((r, i) => r.height > 0 && (!i || rects[i - 1].bottom <= r.top + 1));
    };
    return { scroll: el.scrollHeight > el.clientHeight, members: separated('.member'), tasks: separated('.tasknode') };
  });
  assert.deepEqual(layout, { scroll: true, members: true, tasks: true });
  await nodes.last().scrollIntoViewIfNeeded();
  await expect(nodes.last()).toBeInViewport();
  await expect.poll(() => canvas.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(board.locator('.center')).toBeInViewport();
  await expect.poll(() => board.locator('.graphLine .branch[d=""]').count()).toBeGreaterThan(0);
  await owner.selectOption({ label: '小乔' });
  await expect(nodes).toHaveCount(1);
  await expect(board.locator('.tasknode')).toContainText('新增稿件0');
  await refresh('d', [...cards, card(260, '助手-A', '后加入成员', '已完成')]);
  await expect(owner).toHaveValue('小乔');
  await expect(owner).toContainText('助手-A');
  await action('view:1').click();
  await expect(board.locator('.lane .card')).toHaveCount(1);
  await expect(board.locator('.lane .card')).toContainText('小乔');
  await action('view:2').click();
  await expect(board.locator('tbody tr')).toHaveCount(1);
  await expect(board.locator('tbody tr')).toContainText('小乔');
  await action('view:3').click();
  await expect(board.locator('.band').filter({ hasText: '小乔' })).toContainText('1 份');
  await expect(tableRow('小乔')).toContainText('未绑定');
  await action('reset').click();
  await expect(tableRow('周瑜')).toContainText('65%');
  await expect(tableRow('皮匠1')).toContainText('未绑定');
  await expect(tableRow('皮匠1').locator('td').nth(4)).toHaveText('2');
  await expect(tableRow('皮匠1').locator('td').nth(1)).toHaveText('1');
  await action('view:0').click();
}

async function checkInbox(page, profile, board, action) {
  const inbox = board.locator('#inbox');
  const member = inbox.locator('#mail-member');
  const direction = inbox.locator('#mail-direction');
  const search = inbox.locator('#mail-search');
  const rows = inbox.locator('.mail-item');
  const reader = inbox.locator('.mail-reader');
  const folder = (name) => inbox.locator('button[data-box="' + name + '"]');

  await action('view:4').click();
  await expect(inbox).toBeVisible();
  await expect(member).toContainText('Dot');
  await member.selectOption('Dot');
  await direction.selectOption('in');
  await expect(rows.filter({ hasText: '核对乙稿' })).toHaveCount(1);
  await expect(rows.filter({ hasText: '甲稿核对完毕' })).toHaveCount(0);
  await search.fill('离线花名册');
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await expect(reader).toContainText('<em id="mail-fixture-tag">甲</em>');
  await expect(reader).toContainText('已完成甲稿逐页校对');
  await expect(inbox.locator('#mail-fixture-tag')).toHaveCount(0);
  await search.fill('');
  await direction.selectOption('out');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('甲稿核对完毕');
  await rows.click();
  await expect(reader).toContainText('离线花名册');
  await direction.selectOption('all');
  await member.selectOption({ index: 0 });
  await folder('pending').click();
  await expect(rows).toHaveCount(1);
  await rows.click();
  await expect(reader).toContainText('核对乙稿');
  await folder('broadcast').click();
  await expect(rows).toHaveCount(1);
  await rows.click();
  await expect(reader).toContainText('全组采用新版排版规范');
  await folder('archive').click();
  await rows.first().click();
  await expect(reader).toContainText('旧版校对说明');
  await folder('all').click();
  const invalid = await page.evaluate(() => window.muse.call('message-open-source', {
    ref: 'b'.repeat(40), file: '../tasks/fixture.md', line: 2,
  }));
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /留言/);

  fs.writeFileSync(path.join(profile, 'offline-mail.json'), JSON.stringify({
    ...mailFiles,
    '皮匠1/2026-12-21.md': '## [MSG-20261221-DOT-02] Dot → 皮匠1 19:10 更新样张\n刷新后新增的离线样张。\n状态：已办结',
  }));
  await inbox.locator('#mail-refresh').click();
  await expect(rows.filter({ hasText: '更新样张' })).toHaveCount(1);
  await action('view:0').click();
  await board.locator('.member').filter({ hasText: '皮匠1' }).click();
  await board.locator('dialog [data-act^="messages:"]').click();
  await expect(inbox).toBeVisible();
  await expect(member).toHaveValue('皮匠1');
  await expect(rows.filter({ hasText: '更新样张' })).toHaveCount(1);
  await action('exit').click();
  await page.locator('#messages-button').click();
  await expect(inbox).toBeVisible();
}

async function checkBoard(page, profile) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /content security policy/i.test(msg.text())) errors.push(msg.text());
  });
  await page.waitForLoadState('domcontentloaded');
  const initial = await page.evaluate(() => {
    window.boardCspFailures = [];
    document.addEventListener('securitypolicyviolation', (e) => window.boardCspFailures.push(e.effectiveDirective));
    return window.muse.call('state');
  });
  assert.ok(initial.ok, initial.error);
  assert.equal(initial.data.dataPath, profile);
  assert.equal(initial.data.version, pkg.version);
  const board = page.locator('#team-board');
  const action = (key) => board.locator('[data-act="' + key + '"]');
  const member = (n) => board.locator('.member').filter({ hasText: '皮匠' + n });
  const master = initial.data.accounts.find(a => a.quota?.weekly_used_pct === 100);
  assert.equal(master.quota.checked_at, checkedAt);
  assert.equal(master.quota.extra_left, '剩余 39 亿个词元');
  assert.equal(master.quotaEval.depleted, false);
  await expect(page.locator('#board-button span')).toHaveCSS('font-size', '16px');
  await page.locator('#board-button').click();
  await expect(board).toBeVisible();
  await expect(member(1)).toContainText('65%');
  await expect(member(1)).toContainText(/(?:完成\s*[:：]?\s*1(?!\d)|1\s*[份项单条]?\s*已?完成)/);
  await expect(member(2)).toBeVisible();
  await expect(member(2)).not.toContainText(/\d+\s*%/);
  await expect(member(3)).toContainText(/(?:^|\D)8%/);
  await expect(board.locator('.center')).toContainText('0%');
  await expect(board.locator('.center')).toContainText('39 亿词元');
  // Simulate confirmation arriving after the board opens. The offline
  // profile has no real Muse session and must never use personal cookies.
  const confirmed = await page.evaluate(async id => {
    await window.muse.call('sync-sessions');
    return window.muse.call('update', { id, confirmed: true });
  }, initial.data.accounts.find(a => a.name === 'Offline-1').id);
  assert.ok(confirmed.ok, confirmed.error);
  await expect(member(2)).toContainText('20 亿词元', { timeout: 16000 });
  await expect(member(2)).toContainText('43%');
  await expect(member(2).locator('.quota-status')).toContainText('已更新');
  await action('quota').click();
  await expect(board.locator('.quota-summary')).toContainText('已更新 1', {timeout: 16000});
  await expect(board.locator('.quota-summary')).toContainText('未确认登录 3');

  const all = action('state:');
  await expect(all).toContainText('全部6');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  const rail = board.locator('.rail');
  await expect(rail.locator('.total')).toHaveText('3');
  await expect(rail.locator('.todo')).toHaveCount(3);
  await expect(action('view:5')).toContainText('交付中心1');
  await action('view:5').click();
  await expect(board.locator('.delivery-index button')).toHaveCount(1);
  await expect(board.locator('.delivery-main .delivery-rows')).toContainText('待诸葛审核');
  await board.locator('.delivery-file').click();
  await expect(board.locator('.delivery-body')).toContainText('按纯文本预览');
  await expect(board.locator('#delivery-tag')).toHaveCount(0);
  await board.locator('dialog .close').click();
  await action('progress').click();
  await expect(board.locator('.delivery-index button')).toHaveCount(3);
  await expect(board.locator('.delivery-index')).not.toContainText('暂停短片');
  await action('view:0').click();
  await expect(rail).toContainText('离线待补资料');
  await expect(rail).not.toContainText('离线暂停短片');
  await expect(action('state:等待中')).toContainText('等待中1');
  await expect(action('state:已暂停')).toContainText('已暂停1');
  await expect(action('state:已暂停').locator('path')).toHaveAttribute('d', /^M/);
  await action('state:已暂停').click();
  await expect(board.locator('.tasknode')).toHaveCount(1);
  await expect(board.locator('.tasknode')).toContainText('离线暂停短片');
  await expect(rail.locator('.total')).toHaveText('0');
  await expect(rail.locator('.todo')).toHaveCount(0);
  await action('state:等待中').click();
  await expect(board.locator('.tasknode')).toHaveCount(1);
  await expect(rail.locator('.total')).toHaveText('1');
  await expect(rail.locator('.todo')).toContainText('离线待补资料');
  await action('state:进行中').click();
  await expect(action('state:进行中')).toHaveAttribute('aria-pressed', 'true');
  await expect(board.locator('.count')).toContainText('1 份');
  await all.click();
  await expect(board.locator('.count')).toContainText('6 份');
  await member(1).click();
  const drawer = board.locator('dialog#detail');
  await expect(drawer).toContainText('离线甲稿校对');
  await expect(drawer).toContainText('离线甲稿排版');
  await expect(drawer).not.toContainText(/离线乙稿|离线联调/);
  await drawer.locator('.close').click();
  await action('view:1').click();
  await expect(board).toContainText('离线乙稿审核');
  const pausedLane = board.locator('.lane').filter({ hasText: '离线暂停短片' });
  await expect(pausedLane.locator('h2')).toContainText('已暂停');
  await expect(pausedLane).not.toContainText('离线待补资料');
  await expect(board.locator('.lane .card')).toHaveCount(6);
  await action('state:待审核').click();
  await expect(all).toHaveAttribute('aria-pressed', 'false');
  await action('view:2').click();
  await expect(board.locator('tbody tr')).toHaveCount(1);
  await all.click();
  await expect(board.locator('tbody tr')).toHaveCount(6);
  await expect(board.locator('tbody tr').filter({ hasText: '离线暂停短片' }).locator('.state')).toHaveText('已暂停');
  await expect(board.locator('tbody tr').filter({ hasText: '离线待补资料' }).locator('.state')).toHaveText('等待中');
  await board.locator('#owner').selectOption({ label: '皮匠1' });
  await action('state:待审核').click();
  await expect(board.locator('.empty')).toBeVisible();
  await expect(all).toContainText('全部2');
  await all.click();
  await expect(board.locator('tbody tr')).toHaveCount(2);
  await expect(board.locator('#owner')).toHaveValue('皮匠1');
  await action('reset').click();
  await action('tests').click();
  await expect(all).toContainText('全部7');
  await action('tests').click();
  await expect(board.locator('tbody')).toContainText('离线丙稿 <em');
  await expect(board.locator('#board-fixture-tag')).toHaveCount(0);
  await action('view:3').click();
  await expect(action('liststate:已暂停').locator('b')).toHaveText('1');
  await expect(action('liststate:等待中').locator('b')).toHaveText('1');
  await action('state:已完成').click();
  await all.click();
  await expect(board.locator('.count')).toContainText('6 份');
  const table = board.locator('.quota-table');
  await expect(table).toBeVisible();
  await expect(table).toContainText('从不过期');
  await expect(table).toContainText('39 亿词元');
  await expect(table).toContainText('65%');
  await expect(table).toContainText(/(?:^|\D)8%/);
  await table.locator('tr').filter({ hasText: '皮匠2' }).locator('[data-act^="quota:"]').click();
  await expect(action('quota')).toBeEnabled({ timeout: 15000 });
  await expect(table.locator('tr').filter({ hasText: '皮匠2' })).toContainText('43%', { timeout: 15000 });
  await action('view:0').click();
  await expect(member(2)).toContainText('43%');
  await expect(member(1)).toContainText('65%');
  await expect(member(3)).toContainText(/(?:^|\D)8%/);
  await checkMembership(page, profile, board, action);
  await checkInbox(page, profile, board, action);
  await action('exit').click();
  await expect(board).toBeHidden();
  await expect(page.locator('#accounts .account-row')).toHaveCount(4);
  await expect(page.locator('#tasks-button')).toBeHidden();
  await expect(page.locator('#open-studio')).toBeHidden();
  await page.locator('#tools-button').click(); await page.locator('#tasks-button').click();
  await expect(page.locator('#legacy-tools')).toBeHidden();
  await expect(page.locator('#team-tab')).toBeHidden();
  await page.locator('#board-from-tasks').click();
  await expect(board).toBeVisible();
  await action('exit').click();
  await expect(page.locator('#task-panel')).toBeVisible();
  await page.locator('#task-back').click();
  await expect(page.locator('#task-panel')).toBeHidden();
  const final = await page.evaluate(() => window.muse.call('state'));
  assert.ok(final.ok, final.error);
  assert.equal(final.data.tasks.length, 0, 'Opening the board must not queue a task');
  assert.deepEqual(await page.evaluate(() => window.boardCspFailures), []);
  assert.deepEqual(errors, []);
}

(async () => {
  const test = fs.mkdtempSync(path.join(output, '.tmp-看板 ~1-'));
  let app;
  try {
    execFileSync('tar.exe', ['-xf', path.join(output, name + '-Windows-x64.zip'), '-C', test]);
    const root = path.join(test, name);
    const profile = prepareFixture(path.join(root, 'resources', 'app'), path.join(test, 'Roaming'));
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.MUSE_TASKS_READ_TOKEN;
    app = await electron.launch({
      executablePath: path.join(root, 'Muse-AI-Manager.exe'),
      args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
      env,
    });
    await checkBoard(await app.firstWindow(), profile);
    console.log(
      'PASS: packaged board, 20 members, role changes, quota, history, team inbox, replies, index, archive, CSP and return to Manager',
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(test, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
