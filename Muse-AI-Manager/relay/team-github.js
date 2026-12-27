'use strict';
const { networkFailure, httpFailure } = require('./github-transport');
const BASE = 'https://api.github.com/repos/yanyilong/zhuge-team-tasks';
const SHA = /^[0-9a-f]{40}$/;

// Task cards and team messages use the same read-only repository and token.
function createTeamGithub({fetcher, env, now = Date.now}) {
  async function get(route) {
    let token;
    try {
      token = env.MUSE_TASKS_READ_TOKEN;
    } catch {
      throw Error('无法读取 GitHub 令牌，请在派单设置里检查。');
    }
    if (!token) throw Error('请在 GitHub 派单设置中配置任务仓只读令牌。');
    const signal = AbortSignal.timeout(12000);
    let response;
    try {
      response = await fetcher(BASE + route, {
        method: 'GET',
        signal,
        redirect: 'error',
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token },
      });
    } catch (err) {
      throw networkFailure(err, signal);
    }
    if (!response.ok) throw httpFailure(response, now());
    try {
      return await response.json();
    } catch {
      throw Error('GitHub 返回的任务数据无法读取。');
    }
  }
  async function tree(sha, recursive = false) {
    if (!SHA.test(sha)) throw Error('任务仓目录编号无效。');
    const doc = await get('/git/trees/' + sha + (recursive ? '?recursive=1' : ''));
    if (doc?.sha !== sha || doc.truncated !== false || !Array.isArray(doc.tree)) throw Error('任务仓目录不完整。');
    return doc.tree;
  }
  return { get, tree };
}
module.exports = { createTeamGithub };
