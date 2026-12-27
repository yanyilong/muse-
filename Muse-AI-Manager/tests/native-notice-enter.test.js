'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {nativeNoticeEnter,diagnoseComposer}=require('../src/native-notice-enter');
const {prepareTask}=require('../src/adapters');
const origin='https://muse.ai',url=origin+'/chat/testing';
const input={origin,composerSelector:'textarea.known',runId:'r1',prompt:'GitHub 请求：\n保持本文'};
test('a duplicate discovered after the chat loads never inserts a draft or presses Enter',async()=>{
 const f=sample();
 const out=await nativeNoticeEnter(f.contents,input,{...f.options,beforeDraft:async()=>'当前会话已有相同通知'});
 assert.equal(out.status,'needs_attention');
 assert.deepEqual(f.timeline,[]);
});
test('a busy session after focus returns to the queue before typing; a late busy signal prevents Enter',async()=>{
 const cold=sample();
 const held=await nativeNoticeEnter(cold.contents,input,{...cold.options,beforeDraft:async()=>({defer:'busy',message:'生成中'})});
 assert.equal(held.defer,'busy');
 assert.deepEqual(cold.timeline,[]);
 const late=sample();
 const out=await nativeNoticeEnter(late.contents,input,{...late.options,beforeEnter:async()=>'生成中'});
 assert.equal(out.status,'needs_attention');
 assert.deepEqual(late.timeline,['draft']);
});
test('an editor missing briefly during resume can appear before typing',async()=>{
 const opts={missing:true},f=sample(opts);
 const out=await nativeNoticeEnter(f.contents,input,{...f.options,sleep:async ms=>{await f.options.sleep(ms);opts.missing=false;}});
 assert.equal(out.status,'submitted');
 assert.deepEqual(f.timeline,['draft','keyDown','keyUp']);
});
function sample(opts={}){
 const c=new AbortController();
 const events=[], inserts=[], selectors=[], timeline=[];
 const ui={draft:opts.draft||'',focused:opts.focused!==false,lock:!!opts.lock,safe:!!opts.safe,modal:!!opts.modal,blur:false,address:url};
 let time=0,reads=0,waits=0;
 const rect={left:5,top:5,right:100,bottom:45,width:95,height:40};
 const base={
   tagName:'TEXTAREA',getClientRects:()=>[rect],getBoundingClientRect:()=>rect,
   getAttribute:()=>null,closest:()=>null,contains:()=>false,matches:()=>false,focus:()=>{doc.activeElement=editor;},
 };
 const editor={...base,disabled:!!opts.disabled,get value(){return ui.draft;}};
 const duplicate={...base};
 const marker={...base,innerText:opts.markerText||'',getAttribute:k=>k==='aria-label'?opts.markerLabel||null:null};
 const doc={title:'Muse',visibilityState:'visible',activeElement:opts.focused||opts.draft?editor:null,hasFocus:()=>ui.focused&&!ui.blur,
   elementFromPoint:()=>opts.covered?duplicate:editor,
   querySelectorAll:s=>{
     selectors.push(s);
     if(s===input.composerSelector)return opts.ambiguous?[editor,duplicate]:opts.missing?[]:[editor];
     if(s.startsWith('#challenge-running'))return ui.safe?[marker]:[];
     if(s.startsWith('dialog['))return ui.modal?[marker]:[];
     if(s.startsWith('[data-hatch-composer-approval-stack'))return opts.approvalStack?[marker]:[];
     if(s.startsWith('[data-hatch-composer-lock-status'))return ui.lock?[marker]:[];
     throw Error('unexpected selector: '+s);
   }
 };
 const context={document:doc,window:{},location:{origin,href:url},getComputedStyle:()=>({visibility:'visible',opacity:'1',display:'block'}),innerWidth:150,innerHeight:100};
 const contents={getURL:()=>ui.address,executeJavaScript:async code=>{
   reads++;return vm.runInNewContext(code,context);
 },insertText:async s=>{inserts.push(s);ui.draft=opts.ignoreInsert?'':s;timeline.push('draft');},
 sendInputEvent:e=>{events.push(e);timeline.push(e.type);if(opts.newline&&e.type==='keyDown')ui.draft+='\n';}};
 const options={signal:c.signal,ensureFocus:async()=>true,checkWindow:()=>!ui.blur,now:()=>time,onWait:()=>waits++,sleep:async ms=>{
   time+=ms;if(ui.lock&&opts.unlock)ui.lock=false;
   if(ui.lock&&opts.abort)c.abort();
   if(ui.lock&&opts.blurAfter)ui.blur=true;
   if(ui.lock&&opts.approvalAfter)ui.modal=true;
   if(ui.lock&&opts.navAfter)ui.address=origin+'/chat/other';
 }};
 return {ui,selector:selectors,events,inserts,timeline,contents,options,stats:()=>({time,reads,waits})};
}
test('missing, restyled or duplicate buttons are irrelevant: no selector is looked up; exact draft and single Enter',async()=>{
 for(const buttonState of ['missing','restyled','duplicate']){
  const f=sample({buttonState});
  const out=await nativeNoticeEnter(f.contents,input,f.options);
  assert.equal(out.status,'submitted');assert.equal(out.sentPrompt,input.prompt);
  assert.deepEqual(f.timeline,['draft','keyDown','keyUp']);assert.deepEqual(f.inserts,[input.prompt]);
  assert.deepEqual(f.events,[{type:'keyDown',keyCode:'Enter'},{type:'keyUp',keyCode:'Enter'}]);
  assert.equal(f.selector.filter(s=>s===input.composerSelector).length,4);
 }
});
test('delayed insertion settles before Enter and the foreground is retained after Enter',async()=>{
 const f=sample({ignoreInsert:true});
 let draft,entered;
 const result=await nativeNoticeEnter(f.contents,input,{...f.options,
  sleep:async ms=>{await f.options.sleep(ms);if(f.stats().time>=900)f.ui.draft=input.prompt},
  onDraftVerified:()=>{draft=f.stats().time},onEnter:()=>{entered=f.stats().time}
 });
 assert.equal(result.status,'submitted');
 assert.ok(draft>=900&&entered-draft>=1200&&f.stats().time-entered>=2000);
 assert.deepEqual(f.timeline,['draft','keyDown','keyUp']);
});
test('draft loss, edits, approval or blur in the final settling interval prevent Enter',async()=>{
 for(const change of [{draft:''},{draft:'手动修改'},{modal:true},{blur:true}]){
  const f=sample();
  const out=await nativeNoticeEnter(f.contents,input,{...f.options,onDraftVerified:()=>Object.assign(f.ui,change)});
  assert.equal(out.status,'needs_attention');
  assert.deepEqual(f.events,[]);
  assert.deepEqual(f.inserts,[input.prompt]);
 }
});
test('read-only adapter diagnosis uses only same composer resolver and never focuses or drafts',async()=>{
 const f=sample({ambiguous:true});
 const out=await diagnoseComposer(f.contents,origin,input.composerSelector);
 assert.equal(out.ok,false);assert.equal(out.matches,2);
 assert.deepEqual(f.timeline,[]);
 const g=sample({ambiguous:true,draft:input.prompt,focused:true});
 const valid=await diagnoseComposer(g.contents,origin,input.composerSelector);
 assert.equal(valid.ok,true);assert.equal(valid.matches,2);
});
test('wrong draft, ambiguous/covered composer or no inserted draft never send',async()=>{
 for(const opts of [{draft:'user work'},{missing:true},{ambiguous:true},{covered:true},{ignoreInsert:true}]){
  const f=sample(opts);assert.equal((await nativeNoticeEnter(f.contents,input,f.options)).status,'needs_attention');
  assert.deepEqual(f.events,[]);
 }
});
test('generic marker with editable composer fills unchanged draft but sends zero times while marker persists',async()=>{
 const f=sample({lock:true});
 const out=await nativeNoticeEnter(f.contents,input,f.options);
 assert.equal(out.status,'needs_attention');assert.match(out.message,/状态提示无文字.*输入框可编辑.*草稿已核对/); assert.doesNotMatch(out.message,/GitHub 请求/);
 assert.deepEqual(f.inserts,[input.prompt]);assert.deepEqual(f.events,[]);assert.equal(f.stats().waits,1);assert.equal(f.stats().time,12000);
});
test('a generic lock clearing after safe draft permits one Enter, no extra insertion or fallback',async()=>{
 const f=sample({lock:true,unlock:true});
 assert.equal((await nativeNoticeEnter(f.contents,input,f.options)).status,'submitted');
 assert.equal(f.stats().waits,1);assert.deepEqual(f.timeline,['draft','keyDown','keyUp']);
});
test('approval, verification, readonly/disabled, or initial modal block both draft insertion and Enter',async()=>{
 for(const opts of [{safe:true},{modal:true},{approvalStack:true},{lock:true,disabled:true},{lock:true,markerText:'等待管理员批准'},{lock:true,markerLabel:'Approval pending'}]){
  const f=sample(opts);assert.equal((await nativeNoticeEnter(f.contents,input,f.options)).status,'needs_attention');
  assert.deepEqual(f.events,[]);assert.deepEqual(f.inserts,[]);
 }
});
test('focus loss, approval or navigation arising after draft stops Enter',async()=>{
 for(const opts of [{lock:true,approvalAfter:true},{lock:true,blurAfter:true},{lock:true,navAfter:true}]){
  const f=sample(opts);assert.equal((await nativeNoticeEnter(f.contents,input,f.options)).status,'needs_attention');
  assert.deepEqual(f.events,[]);assert.deepEqual(f.inserts,[input.prompt]);
 }
 const a=sample({lock:true,abort:true});await assert.rejects(nativeNoticeEnter(a.contents,input,a.options));assert.deepEqual(a.events,[]);
});
test('if Enter inserts only a newline, the route attempts a single key, never repeats or falls back to button',async()=>{
 const f=sample({newline:true});
 const result=await nativeNoticeEnter(f.contents,input,f.options);
 assert.equal(result.status,'submitted'); // caller still must independently verify delivery.
 assert.equal(f.ui.draft,input.prompt+'\n');
 assert.deepEqual(f.events.map(e=>e.type),['keyDown','keyUp']);
});
test('prepareTask explicit Muse route does not inspect readiness selector and diagnostics do not receive send selector',async()=>{
 const task={source:'github-claim-notice',mode:'execute',prompt:'测试通知'};
 const res=await prepareTask(null,task,{composerSelector:'textarea',get submitSelector(){assert.fail('must not inspect');}},{nativeComposer:async p=>({status:'submitted',...p})});
 assert.equal(res.composerSelector,'textarea');assert.match(res.prompt,/测试通知/);
 const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8');
 assert.match(main,/return diagnoseComposer\(worker.webContents,new URL\(platform.url\).origin,selector\)/);
});
