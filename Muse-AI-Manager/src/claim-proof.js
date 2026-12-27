'use strict';
const {isProgressOnlyText}=require('./response-adapter');
const SOURCE='github-claim-notice';
const isNotice=task=>task?.source===SOURCE && task.mode==='execute';
const normalized=s=>String(s||'').replace(/\s+/gu,' ').trim();
function address(s,origin){
 try{
   const u=new URL(s);
   if(u.origin!==new URL(origin).origin||u.username||u.password)return null;
   return u.href;
 }catch{return null;}
}
function explicitFailure(task,snapshot,home){
 const e=task.execution||{}, expected=normalized(e.sentPrompt);
 return Boolean(isNotice(task)&&expected&&address(snapshot?.url,home)&&Array.isArray(e.baselineIds)&&
  (snapshot.messages||[]).some(m=>m.role==='user'&&m.delivery==='unconfirmed'&&!e.baselineIds.includes(m.id)&&normalized(m.text)===expected));
}
function provisional(task,snapshot,home){
 const e=task.execution||{},expected=normalized(e.sentPrompt);
 const url=address(snapshot?.url,home);
 if(!isNotice(task)||!expected||!url||snapshot.blocker||!Array.isArray(e.baselineIds)||e.baselineHadExactNotice!==false)return null;
 // Muse can keep the main chat at /. Require the real chat log plus a
 // pre-existing message in both snapshots, never a generic landing page.
 const main=url===address(home,home);
 if(main&&!snapshot.museChat)return null;
 const matches=(snapshot.messages||[]).filter(m=>m.role==='user'&&normalized(m.text)===expected);
 if(matches.length!==1)return null;
 const row=matches[0];
 if(!row.id||row.id.startsWith('row-')||e.baselineIds.includes(row.id))return null;
 const anchor=main&&snapshot.messages.slice(0,snapshot.messages.indexOf(row)).reverse().find(m=>
   m.id&&!m.id.startsWith('row-')&&['user','assistant'].includes(m.role)&&e.baselineIds.includes(m.id));
 if(main&&!anchor)return null;
 return {messageId:row.id,url,delivery:row.delivery||null,...(anchor?{anchorId:anchor.id}:{})};
}
function independentlyReloaded(task,snapshot,home,candidate){
 const evidence=provisional(task,snapshot,home);
 if(!evidence||!candidate||evidence.messageId!==candidate.messageId||evidence.url!==candidate.url||evidence.anchorId!==candidate.anchorId||evidence.delivery==='unconfirmed'||candidate.delivery==='unconfirmed')return null;
 const messages=snapshot.messages||[], at=messages.findIndex(m=>m.id===evidence.messageId&&m.role==='user');
 const following=[];
 for(let i=at+1;i<messages.length;i++){
   if(messages[i].role==='user')break;
   following.push(messages[i]);
 }
 const reply=following.some(m=>m.role==='assistant'&&m.finalState===true&&normalized(m.text).length>0&&!isProgressOnlyText(m.text)&&!(task.execution?.baselineIds||[]).includes(m.id));
 return evidence.delivery==='delivered'||reply ? {...evidence,kind:evidence.delivery==='delivered'?'website_delivered':'persisted_task_bound_reply'} : null;
}
function verified(task){
 const p=task.execution?.verifiedNotice;
 if(!p?.messageId||!p.url||p.url!==task.execution?.conversationURL)return null;
 return p;
}
function noticeDeliveryState(task){
 if(!task)return 'manager-record-unavailable';
 if(task.source&&task.source!==SOURCE)return 'manager-record-unavailable';
 if(task.claimReceipt?.state==='claimed'&&task.claimReceipt.noticeId===task.title)return 'claimed';
 if(task.noticeSkipped)return 'not-pending';
 if(task.status==='pending'&&task.noticeWait)return 'waiting-ready';
 if(verified(task))return task.status==='completed'?'replied-awaiting-claim':'sent-awaiting-claim';
 if(task.execution?.stage==='sending'||task.execution?.stage==='verifying_notice'||task.execution?.stage==='legacy_unverified'||task.submittedAt||task.status==='completed')
   return ['failed','cancelled','needs_attention','completed'].includes(task.status)?'submission-uncertain':'confirming-delivery';
 if(['failed','cancelled','needs_attention'].includes(task.status))return 'delivery-blocked';
 return 'queued';
}
module.exports={isNotice,normalized,address,explicitFailure,provisional,independentlyReloaded,verified,noticeDeliveryState};
