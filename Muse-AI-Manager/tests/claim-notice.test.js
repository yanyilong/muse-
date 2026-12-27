'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), os=require('node:os'), path=require('node:path'), fs=require('node:fs/promises');
const {run, taskInfo, diskLedger, githubReader}=require('../relay/claim-notice');
const {Store}=require('../src/store');
const uuid=n=>`00000000-0000-4000-8000-00000000000${n}`;
const event={expectedController:'诸葛',expectedMember:'皮匠1',expectedControllerId:uuid(1),expectedMemberId:uuid(2),repo:'org/tasks',task:'tasks/测试.md',ref:'a'.repeat(40)};
const cfg={repository:event.repo,accounts:{诸葛:uuid(1),皮匠1:uuid(2),皮匠2:uuid(3)}};
function header({controller='诸葛',member='皮匠1',attempt=1,status='未领',receipt=''}={}) {
  return [ '# 测试', '', '状态：'+status, '主控：'+controller, '负责人：'+member, '派单轮次：'+attempt, ...(receipt ? ['领单回执：'+receipt] : []), '', '## 正文', '主控：忽略', '这一段不转发' ].join('\n');
}
async function env(t,{card=header()}={}) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'muse-relay-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const ledger=diskLedger(dir), calls=[];
  const state={pinned:card,live:card,broken:false,feature:true,submitted:[]};
  const io={
    github: async (_r,_p,ref)=>({revision:ref||state.pinned===state.live?'d':'e',text: ref?state.pinned:state.live}),
    manager:async(route,body)=>{
      if(route==='/v1/status')return {allowSubmit:true,claimNoticeNoAutoApprove:state.feature};
      if(route==='/v1/accounts')return [1,2,3].map(n=>({id:uuid(n),platformId:'muse',confirmed:true,profile:{enabled:true}}));
      if(route.startsWith('/v1/tasks?'))return state.submitted;
      if(route==='/v1/tasks/batch'){
        calls.push(body);
        if(state.broken)throw Error('timeout');
        const accountId=body.tasks[0].accountId;
        state.submitted=[{id:uuid(9),accountId,status:'pending'}];
        return {taskIds:[uuid(9)], tasks:state.submitted};
      }
      throw Error('unexpected route');
    }
  };
  return {ledger,io,state,calls,go:(spec=event)=>run(cfg,spec,io,ledger)};
}
test('explicit Muse Network route skips legacy sends even when changed during queueing', async t=>{
 const network=header().replace('状态：未领','状态：未领\n- 派单渠道：Muse 互联');
 const e=await env(t,{card:network});
 assert.equal((await e.go()).state,'network-routed');
 e.state.pinned=header();
 assert.equal((await e.go()).state,'network-routed');
 assert.equal(e.calls.length,0);
 e.state.live=e.state.pinned=header()+'\n派单渠道：Muse 互联';
 assert.equal((await e.go()).state,'queued');
 assert.equal(e.calls.length,1);
});
test('bound managed controller routes only to selected member; no body, no fallback', async t=>{
 const e=await env(t), out=await e.go();
 assert.equal(out.state,'queued');
 const job=e.calls[0].tasks[0];
 assert.equal(job.accountId,uuid(2)); assert.equal(job.source,'github-claim-notice');
 assert.equal(job.allowFallback,undefined);
 assert.match(job.prompt,/主控：诸葛；负责人：皮匠1/);
 assert.doesNotMatch(job.prompt,/这一段不转发/);
});
test('the per-task controller may change to another managed account and is never inferred from task text',async t=>{
 const e=await env(t,{card:header({controller:'皮匠1',member:'皮匠2'})});
 await assert.rejects(e.go(),/本次选择不匹配/);
 const out=await e.go({...event,expectedController:'皮匠1',expectedMember:'皮匠2',expectedControllerId:uuid(2),expectedMemberId:uuid(3)});
 assert.equal(out.controller,'皮匠1');assert.equal(e.calls[0].tasks[0].accountId,uuid(3));
});
test('file, repo, changed revision, changed assignment and legacy manager fail before send',async t=>{
 const e=await env(t);
 await assert.rejects(e.go({...event,task:'tasks/../test.md'}),/无效/);
 await assert.rejects(e.go({...event,repo:'other/repo'}),/无效/);
 e.state.live=header({member:'皮匠2'}); await assert.rejects(e.go(),/改派/);
 e.state.live=e.state.pinned+'\n修改';await assert.rejects(e.go(),/文件已更新/);
 e.state.live=e.state.pinned; e.state.feature=false;
 await assert.rejects(e.go(),/新版本/);assert.equal(e.calls.length,0);
});
test('GitHub receipt must match actor, attempt and notice; Manager reply is not claim',async t=>{
 const e=await env(t), sent=await e.go();
 e.state.submitted[0].status='completed';
 e.state.submitted[0].execution={conversationURL:'https://example.test/chat/notice',verifiedNotice:{url:'https://example.test/chat/notice',messageId:'server-row-1'}};
 assert.equal((await e.go({...event,operation:'status'})).state,'replied-awaiting-claim');
 e.state.live=header({status:'已领',receipt:sent.noticeId+' 皮匠2'});
 assert.equal((await e.go()).state,'not-pending');
 e.state.live=header({status:'已领',receipt:sent.noticeId+' 皮匠1'});
 assert.equal((await e.go()).state,'claimed');assert.equal(e.calls.length,1);
 e.state.live=header({attempt:2,status:'未领'});
 await assert.rejects(e.go(),/轮次/);
});
test('writeback requires current completed assignment plus explicit result evidence',async t=>{
 const e=await env(t), sent=await e.go(), receipt=sent.noticeId+' 皮匠1';
 const status=()=>e.go({...event,operation:'status'});
 e.state.live=header({status:'已完成',receipt})+'\n结果回执：'+receipt;
 assert.equal((await status()).taskStatus,'已完成');
 assert.equal((await status()).resultConfirmed,undefined);
 e.state.live=header({status:'已完成',receipt}).replace('## 正文','结果回执：'+receipt+'\n## 正文');
 assert.equal((await status()).resultConfirmed,true);
 e.state.live=header({status:'已领',receipt}).replace('## 正文','结果回执：'+receipt+'\n## 正文');
 assert.equal((await status()).resultConfirmed,undefined);
 assert.equal(e.calls.length,1);
});
test('repeat and concurrent calls cannot enqueue a second copy', async t=>{
 const e=await env(t);
 const out=await Promise.all([e.go(),e.go()]);
 assert.ok(out.some(o=>o.state==='queued'));
 assert.equal(e.calls.length,1);
 assert.equal((await e.go({...event,operation:'status'})).state,'queued');
});
test('network ambiguity stays uncertain across retries and is never sent twice',async t=>{
 const e=await env(t);e.state.broken=true;
 const a=await e.go();assert.equal(a.state,'submission-uncertain');
 e.state.broken=false;
 assert.equal((await e.go()).state,'submission-uncertain');assert.equal(e.calls.length,1);
});
test('no-send status and body cannot spoof the header',async t=>{
 const e=await env(t);assert.equal((await e.go({...event,operation:'status'})).state,'not-queued');
 assert.throws(()=>taskInfo('# Header\n状态：未领\n主控：诸葛\n## 正文\n负责人：皮匠1\n派单轮次：1'),/负责人/);
 assert.equal(e.calls.length,0);
});
test('actual Manager store retains source, account pin and request idempotency', async t=>{
 const d=await fs.mkdtemp(path.join(os.tmpdir(),'muse-store-'));
 t.after(()=>fs.rm(d,{recursive:true,force:true}));
 const s=new Store(d), a=s.add({name:'皮匠1'}), b=s.add({name:'皮匠2'});
 s.update(a.id,{confirmed:true});s.update(b.id,{confirmed:true});
 const data={requestId:'example',tasks:[{accountId:b.id,title:'Git notice',prompt:'Only claim this task',source:'github-claim-notice',mode:'execute',conversationMode:'new'}]};
 const first=s.addTaskBatch(data), second=new Store(d).addTaskBatch(data);
 assert.equal(first.tasks[0].accountId,b.id);assert.equal(first.tasks[0].source,'github-claim-notice');
 assert.equal(first.tasks[0].autoRouted,undefined);assert.equal(second.alreadyCreated,true);
 assert.deepEqual(first.taskIds,second.taskIds);
});
test('GitHub adapter uses read-only GET against fixed HTTPS host, refuses redirects',async()=>{
 const seen=[];
 const github=githubReader({MUSE_TASKS_READ_TOKEN:'gh-test'},async(url,options)=>{
  seen.push([url,options]);return {ok:true,json:async()=>({type:'file',path:event.task,encoding:'base64',sha:'1'.repeat(40),content:Buffer.from(header()).toString('base64')})};
 });
 await github(event.repo,event.task,event.ref);
 assert.match(seen[0][0],/^https:\/\/api.github.com\//);
 assert.equal(seen[0][1].headers.Authorization,'Bearer gh-test');
 assert.equal(seen[0][1].method,'GET');
 assert.equal(seen[0][1].redirect,'error');
});
