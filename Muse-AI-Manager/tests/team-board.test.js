'use strict';
const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { parseCard, createTeamBoard } = require('../relay/team-board');
const name = '2026-12-20-公众号-皮匠1-任务测试.md';
const card =
  '# 任务令\n- **状态：** 进行中\n负责人：皮匠3（原皮匠1）\n## 说明\n状态：已完成\n负责人：皮匠2\n## 记录区\n- 2026-12-19 14:47 [诸葛] 已备齐。待七期发布数据回流后再交结论。';
test('看板按任务头分配，等待信息取自记录区，不改变原状态', () => {
  const a = parseCard(name, card);
  assert.equal(a.member, '皮匠3');
  assert.equal(a.date, '2026-12-20');
  assert.equal(a.stamp, '2026-12-19 14:47');
  assert.equal(a.state, '进行中');
  assert.equal(a.wait, '待七期发布数据回流后再交结论');
  assert.equal(a.test, false);
  assert.equal(a.cat, '公众号');
  assert.equal(a.id, parseCard(name, card + '更新').id);
  const b = parseCard(name, '状态：退回\n等待原因：等统一验收');
  assert.equal(b.member, '皮匠1');
  assert.equal(b.state, '退回');
  assert.equal(b.wait, '等统一验收');
  assert.equal(parseCard(name, '负责人：待安排').member, '未分配');
  assert.equal(parseCard(name, '负责人：皮匠1\n负责人：皮匠2').member, '未分配');
});
test('看板识别新角色和历史标注，改派后以任务头为准', () => {
  for (const role of ['皮匠4', '皮匠12', '周瑜', '小乔', '设计_A-2', '甲'.repeat(48)]) {
    const file = '2026-12-20-漫剧-' + role + '-分镜校对.md';
    const a = parseCard(file, '# 任务令\n- **负责人：** ' + role + '（主笔）\n状态：进行中\n## 记录区\n[' + role + '] 已校对');
    assert.equal(a.member, role);
    assert.equal(a.title, '分镜校对');
    assert.equal(a.note, '已校对');
  }
  assert.equal(parseCard(name, '负责人：小乔 (原皮匠1)').member, '小乔');
  assert.equal(parseCard(name, '负责人：皮匠2 派单：诸葛').member, '皮匠2');
  assert.equal(parseCard(name, '负责人：皮匠2，截止：12:00').member, '皮匠2');
  assert.equal(parseCard('2026-12-20-漫剧-皮匠12-分镜.md', '状态：已完成').member, '皮匠12');
  assert.equal(parseCard('2026-12-20-漫剧-分镜-校对.md', '状态：已完成').member, '未分配');
  assert.equal(parseCard('2026-12-20-漫剧-皮匠4-皮匠5-分镜.md', '状态：已完成').member, '未分配');
});
test('空白、占位、敏感和多人负责人不创建成员，不回退到旧文件名', () => {
  for (const value of [
    '', '-', '待定', '暂无', '未指派', '待分配', '待安排', 'TBD', '多处标注', '甲'.repeat(49),
    '小乔、周瑜', '皮匠1，皮匠2', '皮匠2 小乔', '小乔/周瑜', '小乔\n负责人：皮匠2', '<img>', 'ghp_' + 'a'.repeat(36),
  ]) assert.equal(parseCard(name, '负责人：' + value).member, '未分配', value);
});
test('看板区分联调、常驻、未标注、首轮、撤销和完成', () => {
  assert.equal(parseCard(name, '# 常驻任务池（皮匠1）状态：进行中').state, '常驻');
  assert.equal(parseCard(name, '# 更正\n## 示例\n状态：已完成').state, '待核对');
  assert.equal(parseCard(name, '状态：已完成\n状态：未领').state, '待核对');
  for (const [raw, status] of Object.entries({
    '已完成（第一轮）': '首轮完成',
    已撤销: '已取消',
    已完成: '已完成',
    未领: '待领取',
    已领: '已领取',
    待验收: '待审核',
  })) {
    assert.equal(parseCard(name, '状态：' + raw).state, status);
  }
  const a = parseCard('muse-dispatch-smoke-20261220-1415.md', card);
  assert.equal(a.test, true);
  assert.equal(a.note, '');
  assert.equal(a.date, '2026-12-20');
  assert.equal(parseCard(name, '状态：待验收\n下一步：token=hidden').note, '');
  assert.throws(() => parseCard('../escape.md', card));
});
const annotated = '状态：已完成（2026-12-20 18:20 诸葛巡检补状态行：记录区已验收通过，原缺状态行）';
test('看板合并历史卡中含巡检备注的相同状态，保留冲突、首轮完成和未知限定', () => {
  for (const header of [annotated + '\n- 状态：已完成', '- 状态：已完成\n' + annotated, '状态：已完成\n状态：已完成']) {
    assert.equal(parseCard(name, header).state, '已完成');
  }
  assert.equal(parseCard(name, '状态：已完成（已验收）\n状态：已完成').state, '已完成');
  for (const other of ['未领', '已完成（首轮）', '已完成（待验收）', '已完成（仅部分）', '已完成（首轮已验收通过）', '']) {
    assert.equal(parseCard(name, annotated + '\n状态：' + other).state, '待核对');
  }
  assert.equal(parseCard(name, '状态：已完成\n状态：未领\n状态：已完成').state, '待核对');
  assert.equal(parseCard(name, '# 卡片\n## 记录区\n' + annotated).state, '待核对');
});
test('暂停独立于等待，保留暂停说明，不引入记录区的跟进内容', () => {
  const raw = '已暂停（用户2026-12-20决定）';
  const paused = parseCard(name, '状态：' + raw + '\n## 记录区\n- 2026-12-19 11:22 [诸葛] 待确认后开工');
  assert.equal(paused.state, '已暂停');
  assert.equal(paused.raw, raw);
  assert.equal(paused.wait, '');
  assert.match(paused.note, /用户2026-12-20决定/);
  assert.equal(parseCard(name, '状态：已暂停（token=hidden）').note, '');
  for (const raw of ['暂停', '已暂停', '暂停 (用户决定)']) {
    const t = parseCard(name, '状态：' + raw + '\n暂停原因：暂缓上线');
    assert.equal(t.state, '已暂停');
    assert.equal(t.note, '暂缓上线');
  }
  assert.equal(parseCard(name, '状态：已暂停\n等待原因：资源不足').note, '资源不足');
  for (const raw of ['排队', '阻塞', '等待', '等待中'])
    assert.equal(parseCard(name, '状态：' + raw).state, '等待中');
  assert.equal(parseCard(name, '状态：等待中\n状态：已暂停').state, '待核对');
});
test('被新卡替代的旧卡单列，避免旧暂停记录继续触发跟进或重复计算交付', () => {
  const t = parseCard(name, '状态：已完成（用户重启项目，本卡被新卡替代：tasks/新卡.md）\n## 记录区\n- 2026-12-19 [诸葛] 等待恢复');
  assert.equal(t.state, '已替代');
  assert.equal(t.wait, '');
  assert.equal(parseCard(name, '状态：进行中\n## 记录区\n- 2026-12-19 [诸葛] 已暂停').state, '进行中');
});
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-board-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sha = (n) => n.toString(16).padStart(40, '0');
  const token = 'ghp_' + 'z'.repeat(36);
  const docs = new Map();
  const files = Array.from({ length: 6 }, (_, n) => entry(n + 10));
  function entry(n, text = card) {
    docs.set(sha(n), text);
    return { path: n + '.md', mode: '100644', type: 'blob', sha: sha(n), size: Buffer.byteLength(text) };
  }
  const state = { version: 1, offline: false, paths: [], peak: 0, active: 0 };
  const ok = (data) => ({ ok: true, json: async () => data });
  async function fetcher(url, options) {
    const base = 'https://api.github.com/repos/yanyilong/zhuge-team-tasks';
    assert.ok(url.startsWith(base));
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    const route = url.slice(base.length);
    state.paths.push(route);
    if (state.offline) throw Error('offline ' + token);
    if (route === '/commits?per_page=1') return ok([{ sha: sha(state.version), commit: { tree: { sha: sha(7) } } }]);
    if (route === '/git/trees/' + sha(7))
      return ok({ sha: sha(7), truncated: false, tree: [{ path: 'tasks', type: 'tree', sha: sha(8) }] });
    if (route === '/git/trees/' + sha(8)) return ok({ sha: sha(8), truncated: !!state.truncated, tree: files });
    const id = route.slice('/git/blobs/'.length);
    assert.equal(route, '/git/blobs/' + id);
    assert.ok(docs.has(id));
    state.peak = Math.max(state.peak, ++state.active);
    await new Promise((resolve) => setTimeout(resolve, 3));
    state.active--;
    return ok({ sha: id, encoding: 'base64', content: Buffer.from(docs.get(id)).toString('base64') });
  }
  const open = () => createTeamBoard({ root, fetcher, env: { MUSE_TASKS_READ_TOKEN: token } });
  return { root, open, files, token, entry, state, sha };
}
test('看板只读拉取，合并同时刷新，按文件 SHA 增量更新，删除的任务不残留', async (t) => {
  const { open, files, entry, state } = fixture(t);
  const b = open();
  assert.deepEqual((await b.read({ cachedOnly: true })).cards, []);
  assert.equal(state.paths.length, 0);
  const [a, c] = await Promise.all([b.read(), b.read({ force: true })]);
  assert.deepEqual(a, c);
  assert.equal(a.cards.length, 6);
  assert.equal(state.paths.length, 9);
  assert.equal(state.peak, 3);
  await b.read({ force: true });
  assert.equal(state.paths.length, 10);
  state.version++;
  const updated = entry(20, '状态：已完成');
  files[0] = { ...updated, path: files[0].path };
  files.pop();
  files.push({ ...entry(21), mode: '120000' });
  const next = await b.read({ force: true });
  assert.equal(next.cards.length, 5);
  assert.equal(next.cards[0].id, a.cards[0].id);
  assert.equal(next.cards[0].state, '已完成');
  assert.equal(next.partial, true);
  assert.equal(state.paths.length, 14);
});
test('1.5.18 缓存离线也区分暂停，在线只重读旧等待类并保留真正的等待', async (t) => {
  const { open, state, root, files, entry } = fixture(t);
  files[0] = entry(10, '状态：已暂停（用户决定）\n暂停原因：待预算确认');
  files[1] = entry(11, '状态：等待中\n等待原因：等待审批');
  await open().read();
  const file = path.join(root, 'team-board-v1.json');
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
  legacy.statusVersion = 2;
  const old = legacy.items[0].card;
  Object.assign(old, {state:'等待中', wait:old.raw, note:old.raw});
  fs.writeFileSync(file, JSON.stringify(legacy));
  const b = open();
  const cached = await b.read({ cachedOnly: true });
  assert.equal(cached.cards[0].state, '已暂停');
  assert.equal(cached.cards[0].wait, '');
  assert.equal(cached.cards[1].state, '等待中');
  state.paths.length = 0;
  const fresh = await b.read();
  assert.equal(fresh.cards[0].note, '待预算确认');
  assert.equal(fresh.cards[1].wait, '等待审批');
  assert.equal(state.paths.filter(p => p.startsWith('/git/blobs/')).length, 2);
  state.paths.length = 0;
  assert.equal((await open().read()).cards[0].state, '已暂停');
  assert.equal(state.paths.length, 1);
});
test('旧版缓存离线可看，联网后即使提交没变也仅重新解析待核对卡一次', async (t) => {
  const { open, state, root, files, entry } = fixture(t);
  files[0] = entry(10, annotated + '\n- 状态：已完成');
  files[1] = entry(11, '状态：未领\n状态：已完成');
  await open().read();
  const file = path.join(root, 'team-board-v1.json');
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete legacy.statusVersion;
  legacy.items[0].card.state = '待核对';
  legacy.items[0].card.raw = '多处标注';
  fs.writeFileSync(file, JSON.stringify(legacy));
  state.offline = true;
  const b = open();
  assert.equal((await b.read()).cards.length, 6);
  state.offline = false;
  state.paths.length = 0;
  const next = await b.read({ force: true });
  assert.equal(next.cards[0].state, '已完成');
  assert.equal(next.cards[1].state, '待核对');
  assert.equal(state.paths.filter(p => p.startsWith('/git/blobs/')).length, 2);
  state.paths.length = 0;
  assert.equal((await open().read()).cards[0].state, '已完成');
  assert.equal(state.paths.length, 1);
});
test('升级后即使仓库无新提交也会重读旧缓存未分配任务，离线保留，成功后只读一次', async (t) => {
  const { open, state, root, files, entry } = fixture(t);
  files[0] = entry(10, '负责人：小乔\n状态：已完成');
  files[1] = entry(11, '负责人：待定\n状态：未领');
  await open().read();
  const file = path.join(root, 'team-board-v1.json');
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete legacy.memberVersion;
  legacy.items[0].card.member = '未分配';
  fs.writeFileSync(file, JSON.stringify(legacy));
  state.offline = true;
  const b = open();
  assert.equal((await b.read()).cards[0].member, '未分配');
  state.offline = false;
  state.paths.length = 0;
  const next = await b.read({ force: true });
  assert.equal(next.cards[0].member, '小乔');
  assert.equal(next.cards[1].member, '未分配');
  assert.equal(state.paths.filter(p => p.startsWith('/git/blobs/')).length, 2);
  state.paths.length = 0;
  assert.equal((await open().read()).cards[0].member, '小乔');
  assert.equal(state.paths.length, 1);
});
test('看板网络异常、目录截断都保留上次成功完整快照，缓存和错误不含令牌', async (t) => {
  const { open, state, token, root } = fixture(t);
  const first = await open().read();
  assert.equal(first.cards.length, 6);
  assert.ok(!fs.readFileSync(path.join(root, 'team-board-v1.json'), 'utf8').includes(token));
  state.version++;
  state.truncated = true;
  const b = open(),
    bad = await b.read();
  assert.equal(bad.ref, first.ref);
  assert.equal(bad.stale, true);
  assert.deepEqual(bad.cards, first.cards);
  state.offline = true;
  const fallback = await b.read({ force: true });
  assert.equal(fallback.checkedAt, first.checkedAt);
  assert.equal(fallback.stale, true);
  assert.ok(!JSON.stringify(fallback).includes(token));
  assert.deepEqual(fallback.cards, first.cards);
});
