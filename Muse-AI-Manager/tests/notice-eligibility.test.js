'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createHash } = require('node:crypto');
const { createClaims } = require('../relay/managed-claims');
const repo = 'yanyilong/zhuge-team-tasks', task = 'tasks/执行.md', ref = 'a'.repeat(40);
const pinned = '# 原任务\n主控：诸葛\n负责人：皮匠3\n状态：未领\n派单轮次：1\n## 说明\n原文';
const hash = (algo, text) => createHash(algo).update(text).digest('hex');
const title = 'claim-' + hash('sha256', JSON.stringify([repo, task, '1', '诸葛', '皮匠3']));

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notice-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const accounts = [1, 2, 3].map(n => ({
    id: '00000000-0000-4000-8000-00000000000' + n, platformId: 'muse', confirmed: true,
  }));
  const bind = member => fs.writeFileSync(path.join(root, 'claim-relay.json'),
    JSON.stringify({ accounts: { 诸葛: accounts[0].id, 皮匠3: member.id } }));
  bind(accounts[1]);
  const state = { accounts, bind, live: pinned, calls: [], root };
  const claims = createClaims({
    root, accounts: () => accounts, env: {},
    manager: () => assert.fail('不能调用 Manager'),
    recover: () => assert.fail('不能恢复或创建任务'),
    fetcher: async (url, opts) => {
      const u = new URL(url);
      state.calls.push({ method: opts.method, path: decodeURIComponent(u.pathname), ref: u.searchParams.get('ref') });
      if (state.unavailable) return { ok: false, status: 503 };
      if (!u.search) state.onRead?.();
      const text = u.search ? pinned : state.live;
      return { ok: true, json: async () => ({
        type: 'file', path: task, encoding: 'base64', sha: hash('sha1', text), content: Buffer.from(text).toString('base64'),
      }) };
    },
  });
  const assignment = { ...claims.binding({ controller: '诸葛', member: '皮匠3', task }), ref };
  state.job = { source: 'github-claim-notice', mode: 'execute', title, claimAssignment: assignment, accountId: accounts[1].id };
  state.check = (patch = {}) => claims.checkNotice({ ...state.job, ...patch });
  return state;
}
test('发前只读核对派单提交和默认分支，不写账本、不入队', async t => {
  const f = fixture(t);
  const out = await f.check();
  assert.equal(out.state, 'pending');
  assert.equal(out.taskStatus, '未领');
  assert.equal(out.noticeId, title);
  assert.deepEqual(f.calls, [ref, null].map(rev => ({ method: 'GET', path: '/repos/' + repo + '/contents/' + task, ref: rev })));
  assert.deepEqual(fs.readdirSync(f.root), ['claim-relay.json']);
});
test('任务已经进行、暂停或留有不匹配回执时跳过，只有本轮精确回执可确认领取', async t => {
  const f = fixture(t);
  for (const status of ['进行中', '已领', '已暂停', '已完成', '未领\n领单回执：其他人']) {
    f.live = pinned.replace('未领', status);
    assert.equal((await f.check()).state, 'not-pending');
  }
  f.live = pinned.replace('未领', '进行中\n领单回执：' + title + ' 皮匠1');
  assert.equal((await f.check()).state, 'not-pending');
  f.live = pinned.replace('未领', '进行中\n领单回执：' + title + ' 皮匠3');
  const result = await f.check();
  assert.equal(result.state, 'claimed');
  assert.equal(result.taskStatus, '进行中');
  await assert.rejects(f.check({ title: title + '0' }));
});
test('任务路径、绑定、平台、轮次、姓名或未领任务正文变化后，一律不批准发送', async t => {
  const f = fixture(t), a = f.job.claimAssignment;
  for (const patch of [{ task: 'tasks/../错.md' }, { repository: 'other/tasks' }, { ref: 'main' }, { controllerId: a.memberId }])
    await assert.rejects(f.check({ claimAssignment: { ...a, ...patch } }));
  await assert.rejects(f.check({ accountId: a.controllerId }));
  await assert.rejects(f.check({ platformId: 'other' }));
  await assert.rejects(f.check({ claimAssignment: null }));
  await assert.rejects(f.check({ title: title + '0' }));
  for (const [before, after] of [['轮次：1', '轮次：2'], ['皮匠3', '皮匠1'], ['诸葛', '皮匠2'], ['原文', '已编辑']]) {
    f.live = pinned.replace(before, after);
    await assert.rejects(f.check());
  }
  f.live = pinned;
  f.accounts[1].platformId = 'other';
  await assert.rejects(f.check());
  f.accounts[1].platformId = 'muse';
  f.onRead = () => f.bind(f.accounts[2]);
  await assert.rejects(f.check());
});
test('发前 GitHub 暂不可用时保留临时错误信息', async t => {
  const f = fixture(t);
  f.unavailable = true;
  await assert.rejects(f.check(), { code: 'HTTP_503', transient: true });
});
