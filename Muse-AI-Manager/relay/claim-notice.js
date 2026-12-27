'use strict';
const {networkFailure,httpFailure}=require('./github-transport');
const {noticeDeliveryState}=require('../src/claim-proof');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const SHA = /^[a-f\d]{40}$/i;
const NAME = /^[\p{L}\p{N}_-]{1,48}$/u;
const TASK = /^tasks\/[\p{L}\p{N} _·.-]{1,160}\.md$/u;
const PENDING = new Set(['未领', '未接单', '退回待重领']);
function field(markdown, label, { optional = false } = {}) {
  // Only the task header is authoritative; body examples cannot set identity.
  const header = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
  const first = header.findIndex(s => s.trim());
  const end = header.findIndex((s, i) => i > first && /^#{1,6}\s/.test(s));
  const found = header.slice(0, end < 0 ? 24 : Math.min(end, 24)).map(
    l => l.replace(/^\s*(?:-\s+)?/, '').replace(/\*\*/g, '')
  ).filter(l => l.startsWith(label + '：') || l.startsWith(label + ':'));
  if (optional && !found.length) return '';
  if (found.length !== 1) throw Error('任务头须有唯一' + label);
  return found[0].slice(label.length + 1).trim();
}
function taskInfo(markdown) {
  const name = label => field(markdown, label).replace(/\s*[（(][^\n]*[）)]$/, '').trim();
  const data = { controller: name('主控'), member: name('负责人'), status: field(markdown, '状态'), attempt: field(markdown, '派单轮次'), receipt: field(markdown, '领单回执', { optional: true }) };
  if (!NAME.test(data.controller) || !NAME.test(data.member) || !/^[1-9]\d{0,7}$/.test(data.attempt)) throw Error('主控、负责人或派单轮次格式无效');
  const channel = field(markdown,'派单渠道',{optional:true});
  if (/^(?:Muse\s*(?:互联|Network)|互联)$/i.test(channel)) data.network = true;
  else if (channel && !/^(?:GitHub|Manager|网页|GitHub\s*派单)$/i.test(channel)) throw Error('无法识别派单渠道，已暂停网页通知');
  return data;
}
function authorize(cfg, spec, task) {
  const {controller, member} = task;
  const accounts = cfg.accounts || {};
  if (spec.expectedController !== controller || spec.expectedMember !== member) throw Error('任务主控或负责人和本次选择不匹配');
  if (!Object.hasOwn(accounts,controller) || !Object.hasOwn(accounts,member) || !UUID.test(accounts[controller]) || !UUID.test(accounts[member]) || accounts[controller].toLowerCase() === accounts[member].toLowerCase()) throw Error('主控和负责人必须绑定不同的 Manager 账号');
  if (spec.expectedControllerId !== accounts[controller] || spec.expectedMemberId !== accounts[member]) throw Error('账号绑定已修改，请重新核对');
  return accounts[member];
}
function noticeId(repo, task, info) {
  return 'claim-' + createHash('sha256').update(JSON.stringify([repo.toLowerCase(), task, info.attempt, info.controller, info.member])).digest('hex');
}
async function request(fetcher, url, token) {
  const signal=AbortSignal.timeout(12000);
  let r;
  try { r=await fetcher(url,{method:'GET',headers:{Accept:'application/vnd.github+json',...(token?{Authorization:'Bearer '+token}:{})},redirect:'error',signal}); }
  catch(err){throw networkFailure(err,signal);}
  if(!r.ok)throw httpFailure(r);
  return r.json();
}
function githubReader(env, fetcher = fetch) {
  return async (repo, task, ref) => {
    const url = 'https://api.github.com/repos/' + repo + '/contents/' + task.split('/').map(encodeURIComponent).join('/') + (ref ? '?ref=' + ref : '');
    const f = await request(fetcher, url, env.MUSE_TASKS_READ_TOKEN);
    if (f.type !== 'file' || f.path !== task || f.encoding !== 'base64' || !SHA.test(f.sha || '') || typeof f.content !== 'string' || f.content.length > 360000) throw Error('GitHub 未返回有效任务文件');
    return { revision: f.sha, text: Buffer.from(f.content, 'base64').toString('utf8') };
  };
}
function diskLedger(dir) {
  return {
    async reserve(id, record) {
      await fs.mkdir(dir, { recursive: true });
      try { await fs.writeFile(path.join(dir, id + '.json'), JSON.stringify(record), { flag: 'wx', mode: 0o600 }); return true; }
      catch (e) { if (e.code === 'EEXIST') return false; throw e; }
    },
    async get(id) {
      try { return JSON.parse(await fs.readFile(path.join(dir, id + '.json'), 'utf8')); }
      catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async finish(id, record) {
      const dest = path.join(dir, id + '.json'), tmp = dest + '.new';
      await fs.writeFile(tmp, JSON.stringify(record), { mode: 0o600 });
      await fs.rename(tmp, dest);
    }
  };
}
// Only GitHub reads here. A queued notification can become obsolete before
// its composer is ready, and checking it must never reserve or enqueue a job.
async function inspectAssignment(cfg, spec, github) {
  const { repo, task, ref } = spec;
  if (!/^[a-z\d_.-]+\/[a-z\d_.-]+$/i.test(repo || '') || cfg.repository?.toLowerCase() !== repo.toLowerCase() ||
      !TASK.test(task || '') || typeof ref !== 'string' || !SHA.test(ref)) throw Error('仓库、任务路径、提交或操作无效');
  const before = await github(repo, task, ref);
  const assignment = taskInfo(before.text);
  const accountId = authorize(cfg, spec, assignment);
  const id = noticeId(repo, task, assignment);
  const current = await github(repo, task);
  const live = taskInfo(current.text);
  if (['controller','member','attempt'].some(k => assignment[k] !== live[k])) throw Error('任务已改派或轮次已变化');
  const result = state => ({ noticeId: id, controller: live.controller, member: live.member, attempt: live.attempt, state });
  const requireUnchanged = () => {
    if (!PENDING.has(assignment.status) || assignment.receipt || before.revision !== current.revision || before.text !== current.text)
      throw Error('任务文件已更新，请用当前派单提交重新提交');
  };
  let outcome;
  if (live.receipt === id + ' ' + live.member && ['已领','已接单','已接单未开始','排队','进行中','正在干','待审核','待验收','已完成'].includes(live.status)) {
    const receipt={...result('claimed'),taskStatus:live.status};
    // Completion and result writeback are separate. Never infer either
    // from the assistant's reply, a template, or a prior round's result.
    if(live.status==='已完成'){
      try{
        const evidence=field(current.text,'结果回执',{optional:true});
        const commit=field(current.text,'结果提交',{optional:true});
        if(evidence===live.receipt || (SHA.test(commit)&&commit!==field(before.text,'结果提交',{optional:true})))receipt.resultConfirmed=true;
      }catch{ /* Ambiguous optional fields cannot establish writeback. */ }
    }
    outcome = receipt;
  } else if (live.receipt || !PENDING.has(live.status)) outcome = result('not-pending');
  else if (assignment.network || live.network) outcome = result('network-routed');
  return { id, accountId, live, result, outcome, requireUnchanged };
}
async function checkNotice(cfg, spec, github, expectedId) {
  const { id, live, result, outcome, requireUnchanged } = await inspectAssignment(cfg, spec, github);
  if (id !== expectedId) throw Error('通知编号与原派单不匹配');
  if (!outcome) requireUnchanged();
  return { ...(outcome || result('pending')), taskStatus: live.status };
}
async function run(cfg, spec, io, ledger) {
  const { repo, task, ref, operation = 'send' } = spec;
  if (!['send','status'].includes(operation)) throw Error('仓库、任务路径、提交或操作无效');
  const { id, accountId, live, result, outcome, requireUnchanged } = await inspectAssignment(cfg, spec, io.github);
  if (outcome) return outcome;
  const old = await ledger.get(id);
  if (old?.managerTaskId) {
    if (old.accountId !== accountId) throw Error('通知已绑定其他账号，请开新派单轮次');
    const tasks = await io.manager('/v1/tasks?ids=' + encodeURIComponent(old.managerTaskId));
    const job = Array.isArray(tasks) && tasks.find(t => t.id === old.managerTaskId && t.accountId === accountId);
    const state = noticeDeliveryState(job);
    return { ...result(state), managerTaskId: old.managerTaskId, ...(job?.errorCode ? { errorCode: job.errorCode } : {}) };
  }
  if (old) {
    // A crash may have happened after the Manager persisted the batch.
    const recovered = await io.recover?.(id,accountId);
    if (recovered) {
      await ledger.finish(id,{...old,managerTaskId:recovered});
      return run(cfg,spec,io,ledger);
    }
    return result('submission-uncertain');
  }
  if (operation === 'status') return result('not-queued');
  requireUnchanged();
  const status = await io.manager('/v1/status');
  if (status.allowSubmit !== true || status.claimNoticeNoAutoApprove !== true) throw Error('需要支持领单通知的新版本 Manager 并开启网页发送');
  const accounts = await io.manager('/v1/accounts');
  if (!accounts?.some(a => a.id === spec.expectedControllerId && a.confirmed === true && a.profile?.enabled !== false && a.platformId === 'muse')) throw Error('Manager 内主控账号配置不匹配');
  const target = accounts?.find(a => a.id === accountId && a.platformId === 'muse' && a.confirmed === true && a.profile?.enabled !== false);
  if (!target) throw Error('指定的 Muse 成员未登录、已停用或映射错误');
  const record = { accountId, managerTaskId: null, reservedAt: new Date().toISOString() };
  if (!await ledger.reserve(id, record)) return result('already-queued-or-uncertain');
  const prompt = [
    '你有新的 GitHub 任务，请查收。这是一条接单通知，不是审批授权。',
    '主控：' + live.controller + '；负责人：' + live.member + '；派单轮次：' + live.attempt,
    '请打开 ' + repo + ' 默认分支的 ' + task + '，先核对主控、负责人、派单轮次和未领状态。',
    '匹配才领取：在同一文件头把状态改为“已领”，并添加“领单回执：' + id + ' ' + live.member + '”。提交并推到默认分支，再执行卡片任务；完成后照原流程回写结果。',
    '只处理这一项。若已领、已改派或无权限，就报告原因，不重复领取、不另找任务。'
  ].join('\n');
  try {
    const assignmentRecord={task,ref,controller:live.controller,member:live.member,controllerId:spec.expectedControllerId,memberId:accountId,checkedAt:new Date().toISOString()};
    const queued = await io.manager('/v1/tasks/batch', { requestId: id, tasks: [{ accountId, platformId: 'muse', title: id, prompt, mode: 'execute', conversationMode: 'new', promptMode: 'natural', source: 'github-claim-notice' }] },assignmentRecord);
    const managerTaskId = queued.taskIds?.[0];
    if (!UUID.test(managerTaskId || '') || queued.tasks?.some(t => t.accountId !== accountId)) throw Error('Manager 没有返回对应任务');
    await ledger.finish(id, { ...record, managerTaskId });
    return { ...result('queued'), managerTaskId };
  } catch { return result('submission-uncertain'); }
}
module.exports = { run, checkNotice, taskInfo, diskLedger, githubReader, UUID, SHA, NAME, TASK };
