'use strict';
const {isNotice,verified}=require('./claim-proof');
const LIMIT=10*60*1000;

// Only a positive pre-key state can be deferred. In particular, a crashed
// attempt in "sending" is never made sendable by the absence of a timestamp.
function unattempted(task){
  return isNotice(task)&&['pending','running','needs_attention'].includes(task.status)&&
    (!task.execution||task.execution.stage==='not_sent')&&!task.submittedAt&&!task.legacySubmittedAt&&
    !task.execution?.enterAttemptedAt&&!verified(task)&&!task.claimReceipt;
}
function deferNotice(task,kind,reason,now=Date.now(),retryAfter=0){
  if(!unattempted(task)||task.status!=='running'||task.execution?.draftVerifiedAt)return null;
  const since=task.noticeWait?.since??now;
  const attempt=(task.noticeWait?.attempt||0)+1;
  const delay=Math.max(retryAfter,Math.min(30000,5000*2**Math.min(attempt-1,3)));
  const base={execution:{stage:'not_sent'},responseDeadline:null,noticeWait:{kind,since,attempt}};
  if(now+delay>since+LIMIT)return {...base,status:'needs_attention',errorCode:'NOTICE_WAIT_TIMEOUT',
    message:reason+'，已达到自动等待上限（10 分钟），未输入或发送。请检查账号后重试。'};
  return {...base,status:'pending',errorCode:null,scheduledAt:new Date(now+delay).toISOString(),
    message:reason+'，尚未发送。'+Math.ceil(delay/1000)+' 秒后自动复查，已接单则跳过提醒。'};
}
function skipNotice(task,outcome){
  if(!unattempted(task)||!task.claimAssignment||outcome?.noticeId!==task.title||
     !['claimed','not-pending','network-routed'].includes(outcome.state))return null;
  const checkedAt=new Date().toISOString(),confirmed=outcome.state==='claimed';
  const taskStatus=String(outcome.taskStatus||'非待领').slice(0,60);
  return {status:'completed',completedAt:checkedAt,errorCode:null,noticeWait:null,execution:{stage:'not_sent'},
    noticeSkipped:{taskStatus,checkedAt},completionEvidence:{kind:confirmed?'github_claim_receipt':'notification_unnecessary'},
    ...(confirmed?{claimReceipt:{...outcome,checkedAt}}:{}),
    message:outcome.state==='network-routed'?'该任务已指定 Muse 互联，已跳过网页提醒。请在互联中核对接单。':
      'GitHub 任务状态为「'+taskStatus+'」，已跳过网页提醒。'+(confirmed?'已核对本轮领单回执。':'未核实本轮领单回执。')};
}
module.exports={unattempted,deferNotice,skipNotice};
