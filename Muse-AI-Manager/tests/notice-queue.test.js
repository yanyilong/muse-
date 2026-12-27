'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {deferNotice,skipNotice,unattempted}=require('../src/notice-queue');
const job={title:'claim-demo',mode:'execute',source:'github-claim-notice',status:'running',claimAssignment:{},execution:{stage:'not_sent'}};
test('only an unattempted reminder may return to the scheduled queue, bounded across restarts',()=>{
  const first=deferNotice(job,'busy','会话仍在输出内容',1000);
  assert.equal(first.status,'pending');
  assert.equal(Date.parse(first.scheduledAt),6000);
  assert.match(first.message,/5 秒/);
  const resumed={...job,...JSON.parse(JSON.stringify(first)),status:'running'};
  const second=deferNotice(resumed,'loading','页面加载中',6000);
  assert.equal(Date.parse(second.scheduledAt),16000);
  assert.equal(deferNotice(resumed,'busy','会话正忙',601001).status,'needs_attention');
  for(const patch of [{submittedAt:'x'},{execution:{stage:'verifying_notice'}},{execution:{stage:'not_sent',enterAttemptedAt:'x'}},{source:'manual'},{status:'cancelled'}]) {
    assert.equal(deferNotice({...job,...patch},'busy','忙',1000),null);
  }
});
test('a card independently picked up skips chat without inventing delivery or a receipt',()=>{
  const progress={state:'not-pending',noticeId:job.title,taskStatus:'进行中'};
  const skip=skipNotice(job,progress);
  assert.equal(skip.noticeSkipped.taskStatus,'进行中');
  assert.equal(skip.claimReceipt,undefined);
  assert.equal(skip.execution.stage,'not_sent');
  assert.equal(skipNotice(job,{...progress,state:'pending'}),null);
  assert.equal(skipNotice(job,{...progress,noticeId:'other'}),null);
  assert.equal(skipNotice({...job,submittedAt:'yes'},progress),null);
  assert.equal(skipNotice(job,{...progress,state:'claimed'}).claimReceipt.noticeId,job.title);
  assert.equal(unattempted({...job,status:'needs_attention'}),true);
  assert.equal(unattempted({...job,execution:{stage:'sending'}}),false);
});
