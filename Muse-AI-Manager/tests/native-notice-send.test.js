'use strict';
const assert=require('node:assert/strict'),{test}=require('node:test'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {nativeNoticeSend,inspect}=require('../src/native-notice-send');
const input={origin:'https://muse.ai',composerSelector:'textarea',submitSelector:'button',prompt:'精确通知\n不改变文本',runId:'id'};
const url=input.origin+'/chat/mocked';
function fixture({covered=false,modal=false,draft=input.prompt,label='Send',focus=true,origin=input.origin,otherForm=false,modalStyle={},modalAttrs={},modalTop=false,lock=false,lockStyle={},lockAttrs={},lockRect={},captcha=false,title='',disabled=false,disabledSend=false,lockParent=null}={}){
 let domClicks=0;
 const form={};
 const rect=(over={})=>({left:20,top:30,width:30,height:20,right:50,bottom:50,...over});
 const tag=(props={})=>({getClientRects:()=>[{}],getBoundingClientRect:()=>rect(props.rect),getAttribute:k=>props.attrs?.[k]??null,...props});
 const draftEl=tag({tagName:'TEXTAREA',value:draft,closest:sel=>sel==='form'?form:null,disabled});
 const child={};
 const button=tag({tagName:'BUTTON',attrs:{'aria-label':label},disabled:disabledSend,
   contains:n=>n===child,closest:sel=>sel==='form'?(otherForm?{}:form):null,click:()=>{domClicks++;}});
 const dialog=tag({css:modalStyle,attrs:modalAttrs,matches:s=>s===':modal'&&modalTop});
 const lockNode=tag({css:lockStyle,attrs:lockAttrs,rect:lockRect,parentElement:lockParent});
 const challenge=tag();
 const document={title,visibilityState:'visible',hasFocus:()=>focus,elementFromPoint:()=>covered?dialog:child,
   querySelectorAll:q=>q==='textarea'?[draftEl]:q==='button'?[button]:q.startsWith('#challenge-running')?(captcha?[challenge]:[]):q.startsWith('dialog[')?(modal?[dialog]:[]):q.startsWith('[data-hatch-composer-lock-status')?(lock?[lockNode]:[]):[]};
 const context={location:{href:url,origin},document,window:{},getComputedStyle:e=>({visibility:'visible',opacity:'1',display:'block',...e.css}),innerWidth:100,innerHeight:100};
 return {get domClicks(){return domClicks;},inspect:()=>vm.runInNewContext('('+inspect.toString()+')('+JSON.stringify(input)+')',context),context};
}
test('notice sends exactly one native mouse down/up for a topmost send button, never DOM click or Enter',async()=>{
 const f=fixture(),events=[];
 const contents={getURL:()=>url,getZoomFactor:()=>1.5,executeJavaScript:code=>Promise.resolve(vm.runInNewContext(code,f.context)),sendInputEvent:e=>events.push(e)};
 const outcome=await nativeNoticeSend(contents,input,{ensureFocus:async()=>true,checkWindow:()=>true});
 assert.equal(outcome.status,'submitted');assert.equal(outcome.sentPrompt,input.prompt);
 assert.deepEqual(events,[{type:'mouseDown',x:53,y:60,button:'left',clickCount:1},{type:'mouseUp',x:53,y:60,button:'left',clickCount:1}]);
 assert.equal(f.domClicks,0);
});
test('wrong draft, overlay, dialog, non-send control, wrong form, unfocused page, or wrong origin block native click',async()=>{
 for(const [controls,code] of [[{covered:true},'COVERED'],[{modal:true},'VISIBLE_DIALOG'],[{draft:'other'},'DRAFT_CHANGED'],[{label:'Approve'},'SELECTORS'],[{otherForm:true},'SELECTORS'],[{focus:false},'FOCUS_OR_ORIGIN'],[{origin:'https://other.test'},'FOCUS_OR_ORIGIN']]){
   const f=fixture(controls);
   assert.equal(f.inspect().code,code);
   const contents={getURL:()=>url,getZoomFactor:()=>1,executeJavaScript:s=>Promise.resolve(vm.runInNewContext(s,f.context)),sendInputEvent:()=>assert.fail('must not send')};
   assert.equal((await nativeNoticeSend(contents,input,{ensureFocus:async()=>true,checkWindow:()=>true})).status,'needs_attention');
 }
});
test('lost account window or navigation after target checks stops before mouse input',async()=>{
 const f=fixture();
 for(const [checkWindow,returnedURL] of [[(()=>{let n=0;return()=>n++===0;})(),url],[()=>true,'https://muse.ai/chat/wrong']]){
   const contents={getURL:()=>returnedURL,getZoomFactor:()=>1,executeJavaScript:s=>Promise.resolve(vm.runInNewContext(s,f.context)),sendInputEvent:()=>assert.fail('must not send')};
   assert.equal((await nativeNoticeSend(contents,input,{ensureFocus:async()=>true,checkWindow})).status,'needs_attention');
 }
});
test('native send wiring short-circuits synthetic DOM click only on claim notice path',()=>{
 const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8'),adapter=fs.readFileSync(path.join(__dirname,'../src/adapters.js'),'utf8');
 assert.match(main,/const nativeComposer=isNotice\(task\) \?/);
 assert.match(adapter,/if \(config.nativeSend\) return \{ status: 'native_send_ready', preparedDraft \};\s+button\.click\(\)/);
 assert.match(adapter,/answer\?\.status === 'native_send_ready' && nativeSend\) return nativeSend/);
});
test('inactive offscreen, aria-hidden or transparent status mounts caused the 1.5.6 false positive but no longer obscure a normal send target',()=>{
 for(const originalMount of [
   {lock:true,lockRect:{left:-200,right:-170}},
   {lock:true,lockStyle:{opacity:'0'}},
   {lock:true,lockAttrs:{'aria-hidden':'true'}},
   {lock:true,lockParent:{getAttribute:()=> 'true'}},
   {lock:true,lockParent:{css:{visibility:'hidden'}}},
   {modal:true,modalAttrs:{'aria-hidden':'true'},modalStyle:{opacity:'0'}}
 ]){
   const f=fixture(originalMount);
   // Each inactive node retains client rects and its own CSS visibility, as in the 1.5.6 broad selector gate.
   const q=originalMount.lock?'[data-hatch-composer-lock-status="true"]':'dialog[open]';
   assert.ok(f.context.document.querySelectorAll(q).some(e=>e.getClientRects().length&&f.context.getComputedStyle(e).visibility==='visible'));
   assert.equal(f.inspect().ok,true);
 }
});
test('active or unknown visible lock, disabled inputs, genuine approvals and security checks remain fail-closed',()=>{
 for(const [fixtureOptions,code] of [
  [{lock:true},'VISIBLE_COMPOSER_LOCK'],
  [{lock:true,lockStyle:{opacity:'0'},disabled:true},'COMPOSER_LOCKED'],
  [{disabledSend:true},'SEND_DISABLED'],
  [{captcha:true},'SECURITY_CHECK'],
  [{title:'Checking your browser'},'SECURITY_CHECK'],
  [{modal:true,modalTop:true,modalStyle:{opacity:'0'}},'VISIBLE_DIALOG'],
  [{modal:true,modalAttrs:{'aria-hidden':'true'},modalStyle:{opacity:'0'},covered:true},'COVERED']
 ])assert.equal(fixture(fixtureOptions).inspect().code,code);
});
function waitFixture({statuses=[],loseFocus=false,abort=false}={}){
 const c=new AbortController(),events=[];
 let count=0,time=0,waits=0,focus=true;
 const contents={getURL:()=>url,getZoomFactor:()=>1,
   executeJavaScript:async code=>{
     const f=fixture(statuses[Math.min(count,statuses.length-1)]||{});
     count++;return vm.runInNewContext(code,f.context);
   },
   sendInputEvent:e=>events.push(e)
 };
 const options={signal:c.signal,ensureFocus:async()=>true,checkWindow:()=>focus,now:()=>time,onWait:()=>waits++,sleep:async ms=>{
   time+=ms;
   if(loseFocus)focus=false;
   if(abort)c.abort();
 }};
 return {contents,options,events,stats:()=>({count,time,waits})};
}
test('waits for a naturally clearing lock, then clicks exactly once with unchanged draft and account',async()=>{
 const f=waitFixture({statuses:[{lock:true},{lock:true},{lock:false}]});
 const result=await nativeNoticeSend(f.contents,input,f.options);
 assert.equal(result.status,'submitted');
 assert.deepEqual(f.events.map(e=>e.type),['mouseDown','mouseUp']);
 assert.deepEqual(f.stats(),{count:3,time:700,waits:1});
});
test('persistent lock never clicks, waking merely for the bounded read-only checks',async()=>{
 const f=waitFixture({statuses:[{lock:true}]});
 const result=await nativeNoticeSend(f.contents,input,f.options);
 assert.equal(result.status,'needs_attention');assert.match(result.message,/仍未确认解除锁定/);
 assert.deepEqual(f.events,[]);assert.equal(f.stats().time,12000);assert.equal(f.stats().waits,1);
});
test('an approval, challenge, or changed draft immediately stops the lock wait without any click',async()=>{
 for(const [next,msg] of [
   [{lock:true,modal:true},/弹窗／审批/],
   [{lock:true,captcha:true},/安全验证/],
   [{lock:true,draft:'人工输入'},/内容已变化/]
 ]){
  const f=waitFixture({statuses:[{lock:true},next]});
  const result=await nativeNoticeSend(f.contents,input,f.options);
  assert.equal(result.status,'needs_attention');assert.match(result.message,msg);
  assert.deepEqual(f.events,[]);assert.deepEqual(f.stats(),{count:2,time:350,waits:1});
 }
});
test('lost focus and cancellation stop observation without delivering a native event',async()=>{
 const f=waitFixture({statuses:[{lock:true}],loseFocus:true});
 const out=await nativeNoticeSend(f.contents,input,f.options);
 assert.equal(out.status,'needs_attention');assert.match(out.message,/窗口或当前聊天已变化/);assert.deepEqual(f.events,[]);
 const a=waitFixture({statuses:[{lock:true}],abort:true});
 await assert.rejects(nativeNoticeSend(a.contents,input,a.options));
 assert.deepEqual(a.events,[]);
});
