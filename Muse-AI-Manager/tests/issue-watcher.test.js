'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),os=require('node:os'),path=require('node:path'),fs=require('node:fs');
const {createIssueWatcher,envelope,config}=require('../relay/issue-watcher');
const begin=Date.UTC(2026,11,19,12), sender=2871, idA='00000000-0000-4000-8000-000000000001', idB='00000000-0000-4000-8000-000000000002', idC='00000000-0000-4000-8000-000000000003';
const time=ms=>new Date(ms).toISOString();
function comment(id,{author=sender,at=begin+10000,edited=false,member='皮匠1',task='tasks/测试.md'}={}){
 const iso=time(at);
 return {id,created_at:iso,updated_at:edited?time(at+1000):iso,user:{id:author,type:'User'},body:'MUSE-DISPATCH-V1\n'+JSON.stringify({task,ref:'a'.repeat(40),controller:'诸葛',member})};
}
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'muse-issue-test-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 let clock=begin,pages=[[]],responseCodes=[],breakPage=null;
 const calls=[],sent=[];
 function write(file,data){fs.writeFileSync(path.join(root,file),JSON.stringify(data));}
 function settings(cfg={enabled:true,issue:123,authors:{诸葛:sender}}){write('claim-issue.json',cfg);}
 const bind=(target=idB)=>write('claim-relay.json',{accounts:{诸葛:idA,皮匠1:target}});
 bind();
 const claims={binding:()=>({controllerId:idA,memberId:JSON.parse(fs.readFileSync(path.join(root,'claim-relay.json'))).accounts.皮匠1}),submit:async(binding,ref)=>{sent.push({binding,ref});const e=responseCodes.shift();if(e) throw e;return {state:'queued'};}};
 const make=()=>createIssueWatcher({root, claims, env:{MUSE_TASKS_READ_TOKEN:'test-read-only'}, now:()=>clock,
   fetcher:async(u,opts)=>{
     calls.push({u,opts});const url=new URL(u),page=Number(url.searchParams.get('page')),next=page<pages.length;
     if(breakPage===page){breakPage=null;return {ok:false,status:503,headers:new Headers()};}
     return {ok:true,headers:new Headers({date:new Date(clock).toUTCString(),...(next?{link:'<https://malicious.example/ignore>; rel="next"'}:{})}),json:async()=>pages[page-1]||[]};
   }});
 return {root,make,settings,bind,calls,sent,set pages(p){pages=p;},set breakPage(p){breakPage=p;},advance(ms){clock+=ms;},responses:responseCodes};
}
test('defaults off; initial baseline excludes old commands, new authorized comments across pages queue once and survive restart',async t=>{
 const f=fixture(t),w=f.make();
 assert.equal((await w.tick()).state,'disabled');assert.equal(f.calls.length,0);
 f.settings();f.pages=[[comment(1,{at:begin-1000})]];
 assert.equal((await w.tick()).state,'baseline');assert.equal(f.sent.length,0);
 f.advance(30000);
 f.pages=[[comment(1,{at:begin-1000}),comment(2),comment(3,{author:444}),comment(4,{edited:true})],[comment(5)]];
 const out=await w.tick();
 assert.equal(out.state,'watching');assert.equal(f.sent.length,2);
 assert.equal(f.calls.length,3);
 assert.ok(f.calls.every(c=>c.u.startsWith('https://api.github.com/repos/yanyilong/zhuge-team-tasks/issues/123/comments')&&c.opts.headers.Authorization==='Bearer test-read-only'));
 const resumed=f.make();await resumed.tick();assert.equal(f.sent.length,2);
 assert.deepEqual(new Set(out.recent.map(r=>r.state)),new Set(['queued']));
});
test('429/503 list failure never advances partial scan; subsequent scan finds second page and retains first',async t=>{
 const f=fixture(t);f.settings();const w=f.make();await w.tick();
 f.advance(30000);f.pages=[[comment(2)],[comment(3)]];f.breakPage=2;
 assert.equal((await w.tick()).state,'error');assert.equal(f.sent.length,0);
 f.advance(31000);assert.equal((await w.tick()).state,'watching');assert.equal(f.sent.length,2);
});
test('known backend transient permits retry but a move to a different Manager account blocks it',async t=>{
 const f=fixture(t);f.settings();const w=f.make();await w.tick();
 f.advance(30000);f.pages=[[comment(2)]];
 f.responses.push(Object.assign(Error('network unavailable'),{transient:true}));
 assert.equal((await w.tick()).pending,1);assert.equal(f.sent.length,1);
 f.bind(idC);f.advance(31000);
 assert.equal((await w.tick()).recent[0].state,'blocked');assert.equal(f.sent.length,1);
});
test('permanent dispatch issue stays blocked and revoked role is not reactivated',async t=>{
 const f=fixture(t);f.settings();const w=f.make();await w.tick();
 f.advance(30000);f.pages=[[comment(2)]];
 f.responses.push(Error('task already assigned to another controller'));
 assert.equal((await w.tick()).recent[0].state,'blocked');
 f.advance(3600000);
 assert.equal((await w.tick()).recent[0].state,'blocked');assert.equal(f.sent.length,1);
 f.settings({enabled:true,issue:123,authors:{诸葛:sender,其他主控:sender}});
 assert.throws(()=>config(f.root),/一对一/);
});
test('untrusted claims, modified comments, multiline instructions, and noncanonical repo fields are rejected',()=>{
 const cfg={authors:{诸葛:sender}};
 assert.equal(envelope(comment(1),cfg).member,'皮匠1');
 assert.equal(envelope({...comment(1),body:'\uFEFF'+comment(1).body.replace('\n','\r\n')},cfg).member,'皮匠1');
 assert.equal(envelope(comment(2,{author:900}),cfg),null);
 assert.equal(envelope(comment(3,{edited:true}),cfg),null);
 assert.equal(envelope({...comment(4),body:comment(4).body+'\nsend anyway'},cfg),null);
 assert.equal(envelope({...comment(5),body:comment(5).body.replace('{"task"','{"repo":"other", "task"')},cfg),null);
});
test('Windows UTF-8 BOM on local configuration is accepted',t=>{
 const f=fixture(t);f.settings();
 const file=path.join(f.root,'claim-issue.json');
 fs.writeFileSync(file,'\uFEFF'+fs.readFileSync(file,'utf8'));
 assert.equal(config(f.root).issue,123);
});
