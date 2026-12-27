'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { run, checkNotice, diskLedger, githubReader, UUID, SHA, NAME, TASK } = require('./claim-notice');
const { isNotice } = require('../src/claim-proof');
const SOURCE = 'github-claim-controller';
const REPOSITORY = 'yanyilong/zhuge-team-tasks';
function loadConfig(root) {
  const file = path.join(root, 'claim-relay.json');
  if (!fs.existsSync(file)) return { repository: REPOSITORY, accounts: {} };
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!raw || !raw.accounts || typeof raw.accounts !== 'object' || Array.isArray(raw.accounts)) throw Error('claim-relay.json 缺少账号映射 accounts');
  const pairs = Object.entries(raw.accounts);
  if (pairs.length > 100 || pairs.some(([k,v]) => !NAME.test(k) || typeof v !== 'string' || !UUID.test(v)) || new Set(pairs.map(([,v])=>v.toLowerCase())).size !== pairs.length) throw Error('角色名和账号 UUID 必须有效且一对一');
  return { repository: REPOSITORY, accounts: Object.fromEntries(pairs) };
}
function getBinding(cfg, accounts, data) {
  const {task,controller,member} = data || {};
  if (typeof task !== 'string' || !TASK.test(task) || typeof controller !== 'string' || typeof member !== 'string') throw Error('请填写 tasks/任务名.md，并选择本次主控和负责人');
  const find = role => Object.hasOwn(cfg.accounts, role) && accounts.find(a => a.id === cfg.accounts[role] && a.platformId === 'muse' && a.confirmed === true && a.profile?.enabled !== false);
  const c = find(controller), m = find(member);
  if (!c || !m || c.id === m.id) throw Error('请选择两个已标记登录、未停用的不同 Muse 账号');
  return {task,controller,member,controllerId:c.id,memberId:m.id,repository:cfg.repository};
}
function controllerJob(binding, brief) {
  if (typeof brief !== 'string' || !brief.trim() || brief.length > 6500) throw Error('请输入任务简述（最多 6500 字）');
  const {task,controller,member,controllerId,repository} = binding;
  return { accountId:controllerId, platformId:'muse', source:SOURCE, title:'GitHub 主控派单：' + task.slice(6,82), mode:'execute', conversationMode:'new', promptMode:'marked', responseTimeoutSeconds:1200, prompt:[
    '你是本次已选定的主控。请只撰写并提交任务卡，不自行执行工作、不发送消息。',
    '仓库：' + repository + '。只在默认分支创建或更新：' + task,
    '任务卡首标题后、正文标题前，分别写独立行：',
    '状态：未领', '主控：' + controller, '负责人：' + member, '派单轮次：首次填 1；重新派单须按原任务规范递增，并清除旧领单回执。',
    '沿用任务仓原有格式。未能成功推送时如实报告，不得捏造提交。',
    '推送成功后，按文末的回执格式返回任务路径和本次提交的完整 SHA。',
    '以下为任务简述：', brief.trim()
  ].join('\n') };
}
function exactRef(result, task) {
  if (typeof result !== 'string' || result.length > 1000) throw Error('主控未返回有效的任务路径和提交 SHA');
  const cleaned = result.trim().replace(/^```(?:json)?\r?\n([\s\S]*?)\r?\n```$/i,'$1');
  let payload;
  try { payload = JSON.parse(cleaned); } catch { throw Error('主控未返回单一 JSON 对象，请核对 GitHub 后手动补发'); }
  if (!payload || Object.keys(payload).sort().join(',') !== 'ref,task' || payload.task !== task || typeof payload.ref !== 'string' || !SHA.test(payload.ref)) throw Error('主控返回的文件不是本次指定任务，或提交 SHA 无效');
  return payload.ref;
}
function createClaims({root, accounts, manager, recover, env = process.env, fetcher = fetch}) {
  const github = githubReader(env,fetcher), ledger = diskLedger(path.join(root,'claim-notice-ledger'));
  const config = () => loadConfig(root);
  const spec = (binding,ref) => ({
    repo:binding.repository, task:binding.task, ref,
    expectedController:binding.controller, expectedMember:binding.member,
    expectedControllerId:binding.controllerId, expectedMemberId:binding.memberId
  });
  const submit = (binding,ref,operation='send') => run(config(),{...spec(binding,ref),operation},{github,manager,recover},ledger);
  return {
    aliases: () => Object.fromEntries(Object.entries(config().accounts).map(([role,id])=>[id,role])),
    options: () => {
      const cfg = config(), active = accounts().filter(a=>a.platformId==='muse' && a.confirmed && a.profile?.enabled!==false);
      return { repository:cfg.repository, roles:Object.entries(cfg.accounts).map(([role,id])=>({role, account:active.find(a=>a.id===id)?.name || null})) };
    },
    binding: data => getBinding(config(),accounts(),data),
    async checkNotice(job) {
      const a = job?.claimAssignment;
      if (!isNotice(job) || !a || a.memberId !== job.accountId ||
          (job.platformId !== undefined && job.platformId !== 'muse') ||
          (a.repository !== undefined && a.repository !== REPOSITORY))
        throw Error('无法核对通知的原始派单或接收账号');
      const verify = cfg => {
        const binding = getBinding(cfg, accounts(), a);
        if (binding.controllerId !== a.controllerId || binding.memberId !== a.memberId)
          throw Error('账号绑定已修改，请重新核对');
        return binding;
      };
      const cfg = config();
      const result = await checkNotice(cfg, spec(verify(cfg), a.ref), github, job.title);
      verify(config()); // Account bindings or login may have changed during the two reads.
      return result;
    },
    submit,
    fromCompleted: job => {
      const b = job?.claimController;
      if (!b || job.source !== SOURCE || job.status !== 'completed' || job.accountId !== b.controllerId || job.resultTruncated || job.completionEvidence?.kind !== 'task_bound_reply') throw Error('没有可验证的本次主控网页回复；未自动转发');
      return submit(b,exactRef(job.result,b.task));
    }
  };
}
module.exports = {createClaims, controllerJob, exactRef, loadConfig, getBinding, SOURCE};
