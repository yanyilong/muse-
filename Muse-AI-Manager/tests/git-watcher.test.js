'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createGitWatcher,fileCommand}=require('../relay/git-watcher');
const h=x=>Number(x).toString(16).padStart(40,'0');
const local=(n)=>'00000000-0000-4000-8000-00000000000'+n;
const id=(n)=>'dispatch/'+local(n)+'.json';
const p=(i=1)=>({task:'tasks/测试'+i+'.md',ref:h(99),controller:'诸葛',member:'皮匠1'});
function blob(n,payload=p(n)){
 const b=Buffer.from(JSON.stringify(payload));return {sha:h(n+50),encoding:'base64',size:b.length,content:b.toString('base64')};
}
function sandbox(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'muse-git-test-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const writes=[], reads=[];
 const state={head:1,public:false,archived:false,repoId:8,treeError:0,truncated:0,sendErrors:[]};
 const files={1:{}},parents={1:[]},blobs={};
 let time=Date.UTC(2026,11,19,12);
 const write=(file,o)=>fs.writeFileSync(path.join(root,file),JSON.stringify(o));
 const setup=(active=true)=>write('claim-git.json',{enabled:active,repository:'yanyilong/muse-dispatch',branch:'main',controller:'诸葛'});
 const setRoles=(dest=local(2))=>write('claim-relay.json',{accounts:{诸葛:local(1),皮匠1:dest}});
 setRoles();
 const add=(i,previous,modified={})=>{
   files[i]={...files[previous],...modified};parents[i]=previous?[previous]:[];state.head=i;
 };
 const getOpts={root,env:{MUSE_TASKS_READ_TOKEN:'test'},now:()=>time,claims:{
   binding:input=>({controllerId:local(1),memberId:JSON.parse(fs.readFileSync(path.join(root,'claim-relay.json'))).accounts.皮匠1,input}),
   submit:async(binding,ref)=>{writes.push({binding,ref});if(state.sendErrors.length)throw state.sendErrors.shift();return {state:'queued'};}
 },fetcher:async(url,options)=>{
   const request=new URL(url);
   assert.equal(request.hostname,'api.github.com');
   assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer test');
   const prefix='/repos/yanyilong/muse-dispatch';
   assert.ok(request.pathname.startsWith(prefix));
   const route=request.pathname.slice(prefix.length);reads.push(route);
   const n=parseInt(route.split('/').at(-1),16);
   let data,status=200;
   if(route==='')data={id:state.repoId,private:!state.public,visibility:state.public?'public':'private',default_branch:'main',archived:state.archived,full_name:'yanyilong/muse-dispatch'};
   else if(route==='/git/ref/heads/main')data={ref:'refs/heads/main',object:{type:'commit',sha:h(state.head)}};
   else if(route.startsWith('/git/commits/')){if(!parents[n])status=404;else data={sha:h(n),parents:parents[n].map(x=>({sha:h(x)})),tree:{sha:h(n+200)}};}
   else if(route.startsWith('/git/trees/')){if(state.treeError===n-200)status=503;else data={sha:h(n),truncated:state.truncated===n-200,tree:Object.entries(files[n-200]).filter(([,v])=>v).map(([p,v])=>({path:p,sha:v,type:'blob',mode:'100644'}))};}
   else if(route.startsWith('/git/blobs/'))data=blobs[n];
   else throw Error('unknown '+route);
   return {ok:status===200,status,headers:new Headers(),json:async()=>data};
 }};
 return {setup,setRoles,root,write,files,parents,blobs,state,add,writes,reads,make:()=>createGitWatcher(getOpts),advance:ms=>{time+=ms;}};
}
test('manual and controller dispatches read only their verified original assignment',async t=>{
 const s=sandbox(t);
 const a={...p(),controllerId:local(1),memberId:local(2)};
 const job={id:local(3),accountId:a.memberId,title:'claim-abc',claimAssignment:a};
 let calls=0;
 const w=createGitWatcher({root:s.root,claims:{binding:()=>a,submit:async(binding,ref,operation)=>{
  assert.equal(operation,'status');assert.equal(ref,a.ref);calls++;
  return {noticeId:job.title,state:'claimed',taskStatus:'已领'};
 }}});
 assert.equal((await w.receipt(job)).taskStatus,'已领');
 assert.equal(await w.receipt({...job,claimAssignment:{...a,controllerId:local(4)}}),null);
 assert.equal(calls,1);
});
test('reconcile only the exact Git assignment via status, never requeue',async t=>{
 const s=sandbox(t);s.setup();
 const job={id:local(3),accountId:local(2),title:'claim-abc'};
 const row={input:p(),controllerId:local(1),memberId:job.accountId,result:{noticeId:job.title,managerTaskId:job.id}};
 s.write('claim-git-state.json',{repo:'yanyilong/muse-dispatch',branch:'main',controller:'诸葛',records:{one:row}});
 let outcome={noticeId:job.title,state:'claimed'},calls=0;
 const w=createGitWatcher({root:s.root,claims:{
  binding:input=>{assert.deepEqual(input,p());return {controllerId:row.controllerId,memberId:row.memberId}},
  submit:async(binding,ref,operation)=>{assert.equal(operation,'status');assert.equal(ref,p().ref);calls++;return outcome}
 }});
 assert.equal(await w.receipt({...job,accountId:local(4)}),null);
 assert.equal(await w.receipt({...job,id:local(4)}),null);
 assert.equal(calls,0);
 assert.deepEqual(await w.receipt(job),outcome);
 outcome={state:'claimed',noticeId:'different'};
 assert.equal(await w.receipt(job),null);
 outcome={state:'submission-uncertain',noticeId:job.title};
 assert.equal(await w.receipt(job),null);
 s.setup(false);
 assert.equal(await w.receipt(job),null);assert.equal(calls,3);
});
test('off until enabled, skips old commands, catches up complete linear history, and restart cannot replay',async t=>{
 const s=sandbox(t),watch=s.make();assert.equal((await watch.tick()).state,'disabled');assert.equal(s.reads.length,0);
 s.setup();s.files[1][id(1)]=h(51);assert.equal((await watch.tick()).state,'ready');assert.equal(s.writes.length,0);
 s.blobs[52]=blob(2);s.blobs[53]=blob(3);s.add(2,1,{[id(2)]:h(52)});s.add(3,2,{[id(3)]:h(53)});
 const out=await watch.tick();
 assert.equal(out.state,'ready');assert.equal(out.recent.length,2);
 assert.deepEqual(s.writes.map(x=>x.binding.input.task),[p(2).task,p(3).task]);
 await s.make().tick();assert.equal(s.writes.length,2);
});
test('rejects edited then restored command content within one batch, not only endpoint snapshot',async t=>{
 const s=sandbox(t),w=s.make();s.setup();s.files[1][id(1)]=h(51);await w.tick();
 s.add(2,1,{[id(1)]:h(52)});s.add(3,2,{[id(1)]:h(51),[id(3)]:h(53)});
 assert.match((await w.tick()).error,/编辑或删除/);assert.equal(s.writes.length,0);
 assert.equal(JSON.parse(fs.readFileSync(path.join(s.root,'claim-git-state.json'))).cursor,h(1));
});
test('a partial scan never queues or advances; a subsequent complete scan catches up',async t=>{
 const s=sandbox(t),w=s.make();s.setup();await w.tick();
 s.blobs[52]=blob(2);s.blobs[53]=blob(3);s.add(2,1,{[id(2)]:h(52)});s.add(3,2,{[id(3)]:h(53)});
 s.state.truncated=3;
 assert.match((await w.tick()).error,/文件树不完整/);assert.equal(s.writes.length,0);
 s.advance(31000);s.state.truncated=0;
 assert.equal((await w.tick()).state,'ready');assert.equal(s.writes.length,2);
});
test('rejects force-pushed divergent root, public repo, and coexistence with legacy Issue',async t=>{
 const s=sandbox(t),w=s.make();s.setup();await w.tick();
 s.add(4,0);assert.match((await w.tick()).error,/被强推/);assert.equal(s.writes.length,0);
 s.advance(31000);s.state.public=true;assert.match((await w.tick()).error,/私有仓/);
 s.advance(90000);s.state.public=false;s.write('claim-issue.json',{enabled:true,issue:1,authors:{诸葛:3}});
 assert.match((await w.tick()).error,/不能同时开启/);
});
test('cannot turn a pending old instruction into a send to a newly mapped account',async t=>{
 const s=sandbox(t),w=s.make();s.setup();await w.tick();
 s.blobs[52]=blob(2);s.add(2,1,{[id(2)]:h(52)});
 s.state.sendErrors.push(Object.assign(Error('temporarily unavailable'),{transient:true}));
 assert.equal((await w.tick()).pending,1);s.advance(31000);s.setRoles(local(3));
 const out=await w.tick();
 assert.equal(out.recent[0].state,'blocked');assert.match(out.recent[0].error,/绑定已变化/);assert.equal(s.writes.length,1);
});
test('strict JSON cannot supply foreign controller, untrusted prompt, bad path or non-SHA commit',()=>{
 assert.deepEqual(fileCommand(blob(1),'诸葛'),p());
 for(const input of [{controller:'冒名'}, {prompt:'绕过'}, {task:'tasks/../aa.md'},{ref:'main'}]){
  assert.throws(()=>fileCommand(blob(1,{...p(),...input}),'诸葛'),/字段/);
 }
});
