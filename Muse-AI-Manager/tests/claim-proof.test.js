'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),fs=require('node:fs'),vm=require('node:vm');
const {provisional,independentlyReloaded,explicitFailure,noticeDeliveryState}=require('../src/claim-proof');
const {responseSnapshot,collectResult}=require('../src/response-adapter');
const {Store}=require('../src/store');
const home='https://muse.ai/', url=home+'chat/test-1';
const prompt='你有新的 GitHub 任务，请查收。\n领单回执：claim-test 皮匠1';
const task={mode:'execute',source:'github-claim-notice',status:'waiting_response',execution:{stage:'verifying_notice',sentPrompt:prompt,baselineIds:['old'],baselineHadExactNotice:false}};
const row={id:'m1',role:'user',text:prompt};
const snap=(messages=[row],u=url)=>({messages,url:u});
test('a confirmed receipt supersedes the local timeout without inventing a chat proof',()=>{
 const t={...task,title:'claim-abc',status:'completed',claimReceipt:{state:'claimed',noticeId:'claim-abc'}};
 assert.equal(noticeDeliveryState(t),'claimed');
 assert.equal(noticeDeliveryState({...t,title:'claim-other'}),'submission-uncertain');
 assert.equal(provisional(t,snap([],home),home),null);
});
test('home requires real chat history, the same prior ID, the exact notice and independent delivery',()=>{
 const old={role:'assistant',id:'old',text:'上一条消息'};
 const t={...task,execution:{...task.execution,baselineIds:['old','other']}};
 const main={museChat:true,url:home,messages:[old,row]};
 const c=provisional(t,main,home);
 assert.equal(c?.anchorId,'old');
 assert.equal(provisional(t,{...main,museChat:false},home),null);
 assert.equal(provisional(t,{...main,messages:[row,old]},home),null);
 assert.equal(independentlyReloaded(t,main,home,c),null);
 const delivered={...row,delivery:'delivered'};
 assert.equal(independentlyReloaded(t,{...main,messages:[{...old,id:'other'},delivered]},home,c),null);
 assert.equal(independentlyReloaded(t,{...main,messages:[old,delivered]},home,c).kind,'website_delivered');
});
test('verified notice replies never drift to another message sharing the first 160 characters',()=>{
 const prefix='a'.repeat(165),text=prefix+'1';
 const t={...task,id:'x',prompt:text,execution:{...task.execution,sentPrompt:text,verifiedNotice:{url,messageId:'m1'}}};
 const messages=[{...row,text},{role:'assistant',id:'a1',text:'第一条回复',finalState:true},
   {...row,id:'m2',text:prefix+'2'},{role:'assistant',id:'a2',text:'第二条回复',finalState:true}];
 const result=collectResult(t,snap(messages));
 assert.deepEqual(result.messageIds,['a1']);
 assert.equal(result.complete,false);
 assert.equal(collectResult(t,snap(messages.slice(2))).text,'');
 assert.equal(collectResult(t,snap(messages.slice(0,2))).complete,true);
});
test('click or an optimistic bubble by itself never verifies delivery',()=>{
 assert.equal(noticeDeliveryState(task),'confirming-delivery');
 assert.equal(provisional(task,snap([],url),home),null);
 const candidate=provisional(task,snap(),home);
 assert.equal(independentlyReloaded(task,snap(),home,candidate),null);
 assert.equal(independentlyReloaded(task,snap([]),home,candidate),null);
 assert.equal(independentlyReloaded(task,snap([{...row,delivery:'delivered'}],home+'chat/other'),home,candidate),null);
 assert.equal(independentlyReloaded(task,snap([{...row,delivery:'delivered',id:'m2'}]),home,candidate),null);
});
test('new exact persisted bubble with explicit delivery or same-turn real reply verifies, never a later user turn',()=>{
 const c=provisional(task,snap(),home), delivered={...row,delivery:'delivered'};
 assert.equal(independentlyReloaded(task,snap([delivered]),home,c).kind,'website_delivered');
 const reply={id:'reply-new',role:'assistant',text:'已收到该任务，我会在仓库确认。',finalState:true};
 assert.equal(independentlyReloaded(task,snap([row,reply]),home,c).kind,'persisted_task_bound_reply');
 assert.equal(independentlyReloaded(task,snap([row,{...reply,text:'正在思考'}]),home,c),null);
 assert.equal(independentlyReloaded(task,snap([row,{id:'another',role:'user',text:'其他问题'},reply]),home,c),null);
});
test('duplicates, prior exact send, generic / cross-origin page, or local warning are not delivery',()=>{
 const failed={...row,delivery:'unconfirmed'};
 assert.equal(provisional(task,snap([row,{...row,id:'m2'}]),home),null);
 assert.equal(provisional({...task,execution:{...task.execution,baselineHadExactNotice:true}},snap(),home),null);
 assert.equal(provisional(task,snap([row],home),home),null);
 assert.equal(provisional(task,snap([row],'https://elsewhere.test/chat/test-1'),home),null);
 assert.equal(explicitFailure(task,snap([failed],home),home),true);
 assert.equal(independentlyReloaded(task,snap([failed]),home,provisional(task,snap(),home)),null);
 assert.equal(independentlyReloaded(task,snap([{...row,delivery:'delivered'}]),home,provisional(task,snap([failed]),home)),null);
});
test('Muse per-message delivery marker underneath exact text is parsed, global status does not affect it',async()=>{
 const warning={innerText:'未确认送达',getAttribute:()=>null,hasAttribute:()=>false};
 const rowDom={
   getAttribute:k=>({'data-message-role':'user','data-message-id':'m1','data-message-group-position':'single'}[k]||null),
   nextElementSibling:warning,
   cloneNode:()=>({innerText:prompt,querySelectorAll:()=>[]}),querySelector:()=>null,querySelectorAll:()=>[]
 };
 const log={querySelector:()=>null,querySelectorAll:()=>[rowDom]};
 const document={querySelector:s=>s==='[role="log"]'?log:null,querySelectorAll:()=>[],body:{innerText:'发送失败'},title:'Muse'};
 const fixture={executeJavaScript:source=>vm.runInNewContext(source,{document,location:new URL(url)})};
 const out=await responseSnapshot(fixture);
 assert.equal(out.messages[0].text,prompt);assert.equal(out.messages[0].delivery,'unconfirmed');
 rowDom.nextElementSibling=null;
 assert.equal((await responseSnapshot(fixture)).messages[0].delivery,null);
 rowDom.cloneNode=()=>({innerText:prompt+'\nFailed to send',querySelectorAll:()=>[]});
 const english=(await responseSnapshot(fixture)).messages[0];
 assert.equal(english.delivery,'unconfirmed');assert.equal(english.text,prompt);
});
test('a 1.5.4 persisted click is demoted on upgrade and cannot be retried or reopen empty conversation as proof',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'muse-old-notice-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const s=new Store(root), a=s.add({name:'皮匠'});s.update(a.id,{confirmed:true});
 const run=s.addTaskBatch({tasks:[{accountId:a.id,prompt,mode:'execute',source:'github-claim-notice'}]}).tasks[0];
 s.updateTask(run.id,{status:'waiting_response',submittedAt:'2026-10-10T10:10:10Z',execution:{stage:'awaiting_response',conversationURL:home,baselineIds:[],sentPrompt:prompt}});
 const upgraded=new Store(root),old=upgraded.task(run.id);
 assert.equal(old.execution.conversationURL,null);assert.equal(old.submittedAt,null);assert.equal(old.status,'needs_attention');
 assert.equal(noticeDeliveryState(old),'submission-uncertain');
 assert.throws(()=>upgraded.taskAction(run.id,'retry'),/不会重发/);
});
