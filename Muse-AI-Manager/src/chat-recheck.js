'use strict';
const { address } = require('./claim-proof');
const { collectResult } = require('./response-adapter');

// A recovery check never navigates, focuses, approves, submits, or re-queues.
// Use only the pinned page of this account and re-read before saving a reply.
async function verifyChat({task,home,observe,readTask,update,pause}) {
  const {id,execution:e}=task;
  const url=e?.chatProof?.url || e?.conversationURL;
  if (task.source!=='manager-chat' || !['needs_attention','failed'].includes(task.status) ||
      !address(url,home) || !Array.isArray(e?.baselineIds) || e.stage==='not_sent' || !e.sentPrompt)
    throw Error('这条记录没有可复核的提交证据，未重发');
  const review=async()=>{
    const snap=await observe(url);
    if (snap?.url!==url || snap.blocker) throw Error('请先在原账号打开对应的网页会话，再核对。未重发');
    const result=collectResult(task,snap);
    if (!result.chatProof || !result.userSeen || result.chatIssue)
      throw Error('未核实本轮发送，已保留记录，不会自动重发');
    return result;
  };
  const a=await review();
  if (!a.complete) return {message:'已找到本次提问，暂无可确认的完整回复。未重发'};
  await pause(a.fallback?5000:1500);
  const b=await review();
  if (!b.complete || a.chatProof.id!==b.chatProof.id || a.text!==b.text ||
      JSON.stringify(a.messageIds)!==JSON.stringify(b.messageIds)) throw Error('回复仍在变化，稍后再核对。未重发');
  const fresh=readTask(id);
  if (fresh.status!==task.status || fresh.updatedAt!==task.updatedAt || fresh.execution?.conversationURL!==e.conversationURL ||
      fresh.accountId!==task.accountId) throw Error('记录已变化，请刷新');
  const message='原会话已核对，已收录完整回复。没有重发';
  update(id,{status:'completed',errorCode:null,message,result:b.text,resultTruncated:b.truncated,completedAt:new Date().toISOString(),
    completionEvidence:{kind:'rechecked_reply',messageIds:b.messageIds},execution:{...e,stage:'completed',chatProof:b.chatProof,conversationURL:url}});
  return {message};
}

module.exports={verifyChat};
