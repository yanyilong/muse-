'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createTeamMessages } = require('../relay/team-messages');

const sha = n => n.toString(16).padStart(40, '0');
const message = '## [MSG-20261221-ZG-01] 诸葛 → 小乔 18:15 校对\n请看附件。\n状态：待回复';
const inbox = '小乔/2026-12-21.md';
function fixture() {
  const base = 'https://api.github.com/repos/yanyilong/zhuge-team-tasks';
  const token = 'fixture_only_token';
  const state = { now: Date.now(), version: 1, folder: 10, paths: [] };
  const docs = new Map();
  function file(path, text) {
    const id = sha(100 + docs.size);
    docs.set(id, Buffer.from(text));
    return { path, sha: id, type: 'blob', mode: '100644', size: docs.get(id).length };
  }
  const directory = [
    file(inbox, message),
    file('皮匠3/2026-12-21.md', '# 皮匠3 2026-12-21\n'),
    file('_广播/2026-12-21.md', '## [MSG-20261221-ZG-02] 诸葛 → 全员 18:18 通知\n更新。\n状态：已办结'),
    file('_索引.md', '# 未回清单\n- MSG-20261221-ZG-01 诸葛提醒小乔 — 待小乔回复'),
    file('留言板.md', '# 团队留言板\n## 留言\n- 2026-12-19 12:00 [诸葛] 欢迎加入 @小乔'),
    { path: 'Dot', type: 'tree', sha: sha(50), mode: '040000' },
    file('README.md', message),
  ];
  const ok = value => ({ ok: true, json: async () => value });
  async function fetcher(url, options) {
    assert.ok(url.startsWith(base + '/'));
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    const route = url.slice(base.length);
    state.paths.push(route);
    if (state.limited) return { ok: false, status: 429, headers: new Headers({ 'retry-after': '45' }) };
    if (route === '/commits?per_page=1')
      return ok([{ sha: sha(state.version), commit: { tree: { sha: sha(7) } } }]);
    if (route === '/git/trees/' + sha(7))
      return ok({ sha: sha(7), truncated: false, tree: [
        { path: 'tasks', type: 'tree', sha: sha(8) },
        { path: 'messages', type: 'tree', sha: sha(state.folder) },
      ] });
    if (route === '/git/trees/' + sha(state.folder) + '?recursive=1')
      return ok({ sha: sha(state.folder), truncated: !!state.truncated, tree: directory });
    const id = route.slice('/git/blobs/'.length);
    assert.equal(route, '/git/blobs/' + id);
    if (state.offline) throw Error('proxy://untrusted:' + token);
    return ok({ sha: id, encoding: 'base64', content: docs.get(id).toString('base64') });
  }
  const open = () => createTeamMessages({ fetcher, env: { MUSE_TASKS_READ_TOKEN: token }, now: () => state.now });
  return { open, file, directory, state, token };
}

test('留言仅读 messages 树，空箱、索引、历史、广播独立可见，合并并发刷新', async () => {
  const { open, state, token } = fixture();
  const box = open();
  assert.deepEqual((await box.read({ cachedOnly: true })).entries, []);
  assert.equal(state.paths.length, 0);
  const [a, b] = await Promise.all([box.read(), box.read({ force: true })]);
  assert.deepEqual(a, b);
  assert.equal(a.error, '');
  assert.equal(a.stale, false);
  assert.deepEqual(a.entries.map(e => e.kind).sort(), ['archive', 'broadcast', 'index', 'mail']);
  assert.deepEqual(new Set(a.members), new Set(['小乔', '皮匠3', 'Dot']));
  assert.equal(JSON.stringify(a).includes(token), false);
  assert.equal(state.paths.length, 8);
  await box.read();
  assert.equal(state.paths.length, 8);
  await box.read({ force: true });
  assert.equal(state.paths.length, 9);
  assert.deepEqual((await open().read({ cachedOnly: true })).entries, []);
});
test('任务仓其他改动不重读留言，信箱变更仅更新新 SHA 并清除已删除的信件', async () => {
  const { open, state, file, directory } = fixture();
  const box = open();
  await box.read();
  state.paths = [];
  state.version++;
  state.now += 60000;
  assert.equal((await box.read()).ref, sha(2));
  assert.equal(state.paths.length, 2);
  state.version++;
  state.folder++;
  directory[0] = file(inbox, message.replace('校对', '复核'));
  directory.splice(4, 1);
  const latest = await box.read({ force: true });
  assert.equal(state.paths.length, 6);
  assert.equal(latest.entries.find(e => e.file === inbox).title, '复核');
  assert.ok(!latest.entries.some(e => e.kind === 'archive'));
});
test('限流期禁止强刷，目录截断、网络异常和下载不完整保留原有快照且不暴露凭据', async () => {
  const { open, state, token, directory, file } = fixture();
  const box = open();
  const before = await box.read();
  state.version++;
  state.folder++;
  directory[0] = file(inbox, message + '\n备注');
  state.limited = true;
  assert.match((await box.read({ force: true })).error, /429/);
  state.limited = false;
  state.now += 44000;
  const count = state.paths.length;
  await box.read({ force: true });
  assert.equal(state.paths.length, count);
  state.now += 2000;
  state.truncated = true;
  assert.match((await box.read({ force: true })).error, /目录不完整/);
  state.truncated = false;
  state.offline = true;
  const offline = await box.read({ force: true });
  assert.deepEqual(offline.entries, before.entries);
  assert.equal(offline.stale, true);
  assert.equal(offline.ref, before.ref);
  assert.equal(JSON.stringify(offline).includes(token), false);
  state.offline = false;
  directory[0].size++;
  const broken = await box.read({ force: true });
  assert.equal(broken.ref, before.ref);
  assert.match(broken.error, /未完整下载/);
  directory[0].size--;
  assert.equal((await box.read({ force: true })).stale, false);
});
test('拒绝穿越、敏感目录名、链接、超大文件和无效编码', async () => {
  const { open, directory, file, state } = fixture();
  directory.push(
    ...['..', '../Dot', 'a/b', 'a\\b', 'ghp_fake'].map(name => file(name + '/2026-12-21.md', message)),
    { ...file('一/2026-12-21.md', message), mode: '120000' },
    { ...file('二/2026-12-21.md', message), size: 1024 * 1024 },
    file('三/2026-12-21.md', [255]),
  );
  const result = await open().read();
  assert.match(result.error, /已跳过 3 份/);
  assert.equal(result.entries.length, 4);
  assert.equal(state.paths.length, 9);
});
