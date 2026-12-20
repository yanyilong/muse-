'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { _electron: electron, expect } = require('playwright/test');
const { Store } = require('../src/store');
const pkg = require('../package.json');

const output = path.resolve(__dirname, '..', pkg.build.directories.output);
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
    card(103, '皮匠2', '离线乙稿审核', '待审核'),
    card(104, '皮匠3', '离线丙稿 <em id="board-fixture-tag">原文</em>', '已完成'),
    card(105, '皮匠1', '离线联调占位', '已完成', true),
    { ...card(106, '皮匠2', '离线待补资料', '等待中'), wait: '等待素材', note: '等待素材' },
    { ...card(107, '皮匠3', '离线暂停短片', '已暂停'), raw: '已暂停（用户决定）', note: '测试暂停说明', wait: '' },
  ],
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
    const snapshot = ${JSON.stringify(snapshot)};
    require('./relay/team-board').createTeamBoard = () => ({read:async () => snapshot});
    require('./src/main.js');
  `,
  );
  fs.writeFileSync(manifest, JSON.stringify({ ...entry, main: 'board-fixture.cjs' }));
  return profile;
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
  const member = (n) => board.locator('.member[data-n="' + n + '"]');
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

  const all = action('state:');
  await expect(all).toContainText('全部6');
  await expect(all).toHaveAttribute('aria-pressed', 'true');
  const rail = board.locator('.rail');
  await expect(rail.locator('.total')).toHaveText('3');
  await expect(rail.locator('.todo')).toHaveCount(3);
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
  await action('quota:2').click();
  await expect(table.locator('tr').filter({ hasText: '皮匠2' })).toContainText('43%', { timeout: 15000 });
  await action('view:0').click();
  await expect(member(2)).toContainText('43%');
  await expect(member(1)).toContainText('65%');
  await expect(member(3)).toContainText(/(?:^|\D)8%/);
  await action('exit').click();
  await expect(board).toBeHidden();
  await expect(page.locator('#accounts .account-row')).toHaveCount(4);
  await page.locator('#tasks-button').click();
  await page.locator('#board-from-tasks').click();
  await expect(board).toBeVisible();
  await action('exit').click();
  await expect(page.locator('#task-panel')).toBeVisible();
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
      'PASS: packaged board, role-bound weekly quota, hidden fixtures, four views, CSP and return to Manager',
    );
  } finally {
    if (app) await app.close();
    fs.rmSync(test, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
