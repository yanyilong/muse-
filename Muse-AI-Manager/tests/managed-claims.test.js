'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), os=require('node:os'), path=require('node:path'), fs=require('node:fs');
const {Store}=require('../src/store');
const {wirePrompt,collectResult,resultMarkers}=require('../src/response-adapter');
const {createClaims,controllerJob,exactRef}=require('../relay/managed-claims');
const task='tasks/版本测试.md',ref='a'.repeat(40);
function fixture(t) {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'managed-muse-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const store=new Store(root),a=store.add({name:'主管'}),b=store.add({name:'执行'}),c=store.add({name:'其他'});
 for(const x of [a,b,c])store.update(x.id,{confirmed:true});
 const assign=accounts=>fs.writeFileSync(path.join(root,'claim-relay.json'),JSON.stringify({accounts}));
 assign({诸葛:a.id,皮匠1:b.id,皮匠2:c.id});
 let calls=0;
 const claims=createClaims({root,accounts:()=>store.get().accounts,manager:async(route,body)=>{
   if(route==='/v1/status')return {allowSubmit:true,claimNoticeNoAutoApprove:true};
   if(route==='/v1/accounts')return store.get().accounts;
   if(route.startsWith('/v1/tasks?'))return store.tasks();
   if(route==='/v1/tasks/batch'){calls++;return store.addTaskBatch(body);}
   throw Error('unknown ' + route);
 },fetcher:async()=>({ok:true,json:async()=>({type:'file',path:task,encoding:'base64',sha:ref,content:Buffer.from('# 版本测试\n状态：未领\n主控：诸葛\n负责人：皮匠1\n派单轮次：1\n## 详情\n只跑测试').toString('base64')})})});
 const binding=claims.binding({controller:'诸葛',member:'皮匠1',task});
 return {a,b,c,store,claims,assign,binding,get calls(){return calls;}};
}
test('uses trusted job binding and only the exact result from the selected controller run',async t=>{
 const f=fixture(t), spec=controllerJob(f.binding,'写一份测试报告');
 assert.equal(spec.accountId,f.a.id);
 assert.doesNotMatch(spec.prompt,/Bearer|MUSE_TASKS_READ_TOKEN/);
 const fake=f.store.addTaskBatch({tasks:[{...spec,claimController:f.binding}]}).tasks[0];
 assert.equal(fake.claimController,undefined);
 const markers=resultMarkers('fixture-id'), wired=wirePrompt({...spec,id:'fixture-id'},{natural:true});
 assert.ok(wired.includes(markers.begin));
 const evidence=collectResult({...spec,id:'fixture-id'}, {messages:[
   {id:'old',role:'assistant',text:'earlier run'},
   {id:'prompt',role:'user',text:wired},
   {id:'reply',role:'assistant',text:'处理完成\n'+markers.begin+'\n'+JSON.stringify({task,ref})+'\n'+markers.end}
 ]});
 assert.equal(evidence.complete,true); assert.equal(evidence.fallback,false);
 const completed={status:'completed',result:evidence.text,completionEvidence:{kind:'task_bound_reply'}};
 assert.throws(()=>f.claims.fromCompleted({...fake,...completed}),/可验证/);
 const job=f.store.addTaskBatch({tasks:[spec]},f.binding).tasks[0];
 assert.throws(()=>f.claims.fromCompleted({...job,...completed,resultTruncated:true}),/可验证/);
 assert.throws(()=>f.claims.fromCompleted({...job,...completed,completionEvidence:{kind:'website_finished_reply'}}),/可验证/);
 assert.throws(()=>f.claims.fromCompleted({...job,...completed,result:'提案：'+completed.result}),/单一 JSON/);
 const out=await f.claims.fromCompleted({...job,...completed});
 assert.equal(out.state,'queued');assert.equal(f.store.task(out.managerTaskId).accountId,f.b.id);
 assert.equal((await f.claims.fromCompleted({...job,...completed})).state,'queued');
 assert.equal(f.calls,1);
});
test('changing an identity after dispatch selection never silently notifies a different account',async t=>{
 const f=fixture(t);
 f.assign({诸葛:f.a.id,皮匠1:f.c.id});
 await assert.rejects(f.claims.submit(f.binding,ref),/账号绑定已修改/);
 assert.equal(f.calls,0);
});
test('exact JSON or a single JSON fence, only expected path and a complete SHA',()=>{
 assert.equal(exactRef('\x60\x60\x60json\n'+JSON.stringify({task,ref})+'\n\x60\x60\x60',task),ref);
 assert.throws(()=>exactRef(JSON.stringify({task,ref,member:'other'}),task),/无效/);
 assert.throws(()=>exactRef(JSON.stringify({task,ref:'main'}),task),/无效/);
 assert.throws(()=>exactRef(JSON.stringify({task:'tasks/其他.md',ref}),task),/无效/);
});
