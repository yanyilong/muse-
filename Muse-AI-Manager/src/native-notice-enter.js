'use strict';
const {checkStopped,abortable}=require('./task-control');

// This function executes in the selected Muse document. It never inspects any
// submit button. Checks are reused before drafting, before Enter, and by diagnostics.
function inspectComposer({origin,composerSelector,prompt,phase,runId}) {
  const activeFor = el => el===document.activeElement;
  const visible = (e, semantic=true) => {
    if(!e||!e.getClientRects().length)return false;
    const r=e.getBoundingClientRect();
    if(!(r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight))return false;
    for(let n=e;n;n=n.parentElement){
      const s=getComputedStyle(n);
      if(n.hidden||s.display==='none'||s.visibility==='hidden'||s.visibility==='collapse'||(s.opacity!==''&&s.opacity!==undefined&&Number(s.opacity)===0)||
         semantic&&(n.inert===true||n.getAttribute('aria-hidden')==='true'))return false;
    }
    return true;
  };
  const any=(s,fn)=>[...document.querySelectorAll(s)].some(fn);
  const locked=e=>e.disabled||e.readOnly||e.getAttribute('aria-disabled')==='true'||e.getAttribute('aria-readonly')==='true'||!!e.closest('[inert],fieldset[disabled]');
  const editable=e=>e.tagName==='TEXTAREA'||e.tagName==='INPUT'&&['text','search'].includes(e.type)||e.isContentEditable&&!e.parentElement?.isContentEditable;
  const result=(code,extra={})=>({ok:!code,code:code||'READY',...extra});
  const probe=phase==='probe';
  if(location.origin!==origin||(!probe&&(document.visibilityState!=='visible'||phase!=='diagnose'&&!document.hasFocus()))||window.__museManagerStoppedRuns?.has(runId))return result('FOCUS_OR_ORIGIN');
  if(/just a moment|checking your browser|人机验证|安全验证/i.test(document.title||'')||
     any('#challenge-running,[data-testid="captcha-challenge"],iframe[src*="challenges.cloudflare.com"],iframe[src*="captcha"]',el=>visible(el,false)))return result('SECURITY_CHECK');
  if(any('dialog[open],[role="dialog"][aria-modal="true"],[role="alertdialog"]',el=>{
    let top=false;try{top=el.matches(':modal');}catch{}
    return top||Boolean(document.activeElement&&el.contains(document.activeElement))||visible(el);
  }))return result('VISIBLE_DIALOG');
  const visibleOrActive=el=>visible(el)||Boolean(document.activeElement&&el.contains(document.activeElement));
  if(any('[data-hatch-composer-approval-stack="true"]',visibleOrActive))return result('EXPLICIT_APPROVAL');
  // Muse always mounts a 1px live region. Its data attribute identifies the
  // announcer, not its state. Only exempt the exact empty, inactive markup.
  const idleRegion=el=>el.matches('div.sr-only[role="status"][aria-live="polite"]')&&
    !el.contains(document.activeElement)&&!el.childElementCount&&!el.textContent.trim()&&
    el.getAttributeNames().every(name=>['class','role','aria-live','data-hatch-composer-lock-status'].includes(name));
  const lockMarkers=[...document.querySelectorAll('[data-hatch-composer-lock-status="true"]')]
    .filter(el=>visibleOrActive(el)&&!idleRegion(el));
  const marker=lockMarkers.length>0;
  const markerText=lockMarkers.some(el=>[el.innerText,el.textContent,el.getAttribute('aria-label'),el.getAttribute('title')].some(v=>typeof v==='string'&&Boolean(v.trim())));
  // Never prepare a draft through an explicit approval or security marker.
  // Only transient booleans leave this process; no marker text is surfaced.
  const restrictedMarker=lockMarkers.some(el=>[
    el.innerText,el.textContent,el.getAttribute('aria-label'),el.getAttribute('title'),el.getAttribute('data-state'),el.getAttribute('data-status')
  ].some(v=>typeof v==='string'&&/审批|授权|批准|确认|验证|安全|允许|人机|权限|验证码|approve|approval|permission|verify|verification|captcha|security|authori[sz]|confirm|consent|challenge|allow/i.test(v)));
  if(restrictedMarker)return result('EXPLICIT_APPROVAL');
  let all;
  try{all=[...document.querySelectorAll(composerSelector)].filter(el=>visible(el,false)&&editable(el));}
  catch{return result('SELECTOR_INVALID');}
  const active=all.filter(e=>activeFor(e)||e.isContentEditable&&e.contains(document.activeElement));
  // Not the first matching textarea: either exactly one candidate, or the
  // uniquely focused editor under the supplied rule. Hold that exact node.
  const editor=active.length===1?active[0]:all.length===1?all[0]:null;
  if(!editor)return result(all.length?'COMPOSER_AMBIGUOUS':'COMPOSER_MISSING',{matches:all.length});
  if(!visible(editor))return result('COMPOSER_LOCKED',{matches:all.length});
  const frozen=window.__museNoticeComposer;
  if(!probe&&phase!=='prepare'&&phase!=='diagnose'&&(frozen?.runId!==runId||frozen?.editor!==editor))return result('EDITOR_CHANGED',{matches:all.length});
  const norm=s=>String(s).replace(/\r\n/g,'\n');
  const original=norm(editor.value??editor.innerText??editor.textContent??'');
  const expected=phase==='diagnose'?null:norm(prompt);
  const exact=phase!=='diagnose'&&original===expected;
  const empty=original.length===0;
  if(phase!=='diagnose'&&!exact&&!empty)return result('DRAFT_CHANGED',{matches:all.length});
  if(locked(editor))return result('COMPOSER_LOCKED',{matches:all.length});
  // The server-rendered textarea can accept text before Muse has attached
  // its handlers. The input attribute itself persists after hydration.
  const root=editor.closest('[data-hatch-composer-root]');
  if(root){
    const history=document.querySelector('[role="log"][data-hatch-chat-column]');
    if(root.querySelector('hatch-composer-prehydration-focus')||
       root.getAttribute('data-hatch-composer-chrome-deferred')==='true'||
       root.getAttribute('aria-busy')==='true'||history?.getAttribute('data-initial-history-motion')==='pending'||
       history?.getAttribute('aria-busy')==='true')return result('CHAT_LOADING');
    // An exact textarea value alone does not mean the controlled component
    // has consumed the input. The empty-state overlay goes away when it has.
    if(phase==='send'&&root.querySelector('[data-testid="hatch-composer-placeholder-overlay"]'))return result('DRAFT_SYNC');
  }
  if(probe)return result(null,{empty,exact,url:location.href});
  const hitTest=()=>{
    const box=editor.getBoundingClientRect(),x=Math.round((Math.max(0,box.left)+Math.min(innerWidth-1,box.right))/2),
      y=Math.round((Math.max(0,box.top)+Math.min(innerHeight-1,box.bottom))/2);
    const hit=document.elementFromPoint(x,y);
    return hit===editor||Boolean(hit&&editor.contains(hit));
  };
  if(!hitTest())return result('COVERED',{matches:all.length});
  if(phase==='send'&&empty)return result('DRAFT_SYNC');
  if(phase==='prepare'){
    editor.focus();
    if(!activeFor(editor)&&!(editor.isContentEditable&&editor.contains(document.activeElement)))return result('EDITOR_NOT_FOCUSED',{matches:all.length});
    window.__museNoticeComposer={runId,editor};
  }else if(phase!=='diagnose'&&(!activeFor(editor)&&!(editor.isContentEditable&&editor.contains(document.activeElement))))return result('EDITOR_NOT_FOCUSED',{matches:all.length});
  // A generic marker is not permission to send. It may coexist with an
  // editable, safe composer; in that case prepare the draft only.
  if(marker&&(phase==='send'||phase==='diagnose'))return result('VISIBLE_COMPOSER_LOCK',{matches:all.length,markerText,writable:true,draftExact:phase==='send'?exact:undefined,focused:activeFor(editor)});
  return result(null,{matches:all.length,exact,empty,url:location.href,museComposer:Boolean(root)});
}
const reasons=Object.freeze({
  READY:'已识别 Muse 对话输入框',
  FOCUS_OR_ORIGIN:'执行窗口或当前对话已变化',
  SECURITY_CHECK:'网页正在请求安全验证',
  VISIBLE_DIALOG:'网页有可见或活动的弹窗／审批界面',
  EXPLICIT_APPROVAL:'网页明确要求审批、授权或安全验证，未进行操作',
  SELECTOR_INVALID:'输入框规则格式错误',
  COMPOSER_AMBIGUOUS:'匹配到多个输入框，无法唯一确定当前编辑器',
  COMPOSER_MISSING:'未找到匹配规则的可见文本输入框',
  EDITOR_CHANGED:'准备后输入框已更换，无法确认同一编辑器',
  EDITOR_NOT_FOCUSED:'当前焦点不在本次准备的输入框',
  DRAFT_CHANGED:'草稿与本次通知不一致',
  VISIBLE_COMPOSER_LOCK:'网页仍显示输入框锁定',
  COMPOSER_LOCKED:'输入框禁用、只读或不可操作',
  CHAT_LOADING:'Muse 会话或输入框还在加载',
  DRAFT_SYNC:'网页尚未识别本次草稿',
  COVERED:'输入框被遮挡或没有可操作位置',
});
function script(args){return '('+inspectComposer.toString()+')('+JSON.stringify(args)+')';}
function message(code,details){
  const reason=reasons[code]||'输入框安全检查未通过';
  if(code!=='VISIBLE_COMPOSER_LOCK'||typeof details?.markerText!=='boolean')return reason;
  const state=[details.markerText?'状态提示有文字':'状态提示无文字'];
  if(details.writable)state.push('输入框可编辑');
  if(details.draftExact)state.push('草稿已核对');
  if(details.focused)state.push('焦点正确');
  return reason+'（'+state.join('；')+'）';
}
async function diagnoseComposer(contents,origin,composerSelector){
  const p=await contents.executeJavaScript(script({origin,composerSelector,phase:'diagnose'}));
  return {ok:p?.ok===true,reason:message(p?.code,p),...(Number.isInteger(p?.matches)?{matches:p.matches}:{})};
}
async function probeComposer(contents,input){
  const p=await contents.executeJavaScript(script({...input,phase:'probe'}));
  return {...p,message:message(p?.code,p)};
}
async function nativeNoticeEnter(contents,input,options){
  const {ensureFocus,checkWindow,signal,onWait,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now}=options;
  const refused=(code,details)=>({status:'needs_attention',message:message(code,details)+'，未按回车发送'});
  checkStopped(signal);
  if(!input.composerSelector?.trim())return refused('SELECTOR_INVALID');
  if(!await ensureFocus()||!checkWindow())return refused('FOCUS_OR_ORIGIN');
  const original=contents.getURL();
  let deadline=null,lastLock=null;
  const live=()=>checkWindow()&&contents.getURL()===original;
  const observe=async phase=>{
    checkStopped(signal);
    if(!live())return {ok:false,code:'FOCUS_OR_ORIGIN'};
    const x=await abortable(contents.executeJavaScript(script({...input,phase})),signal);
    checkStopped(signal);
    if(!live())return {ok:false,code:'FOCUS_OR_ORIGIN'};
    return x||{ok:false,code:'FOCUS_OR_ORIGIN'};
  };
  const wait=async phase=>{
    while(true){
      if(deadline!==null&&now()>=deadline)return lastLock||{ok:false,code:'VISIBLE_COMPOSER_LOCK'};
      const p=await observe(phase);
      if(p.ok||!['VISIBLE_COMPOSER_LOCK','COMPOSER_LOCKED','CHAT_LOADING','DRAFT_SYNC','COMPOSER_MISSING'].includes(p.code))return p;
      lastLock=p;
      if(deadline===null){deadline=now()+12000;onWait?.(phase,p.code);}
      await abortable(sleep(Math.min(300,Math.max(0,deadline-now()))),signal);
    }
  };
  const ready=await wait('prepare');
  if(!ready.ok){
    if(['CHAT_LOADING','COMPOSER_MISSING'].includes(ready.code))return {...refused(ready.code,ready),defer:'loading'};
    return refused(ready.code,ready);
  }
  if(options.beforeDraft){
    const reason=await abortable(options.beforeDraft(),signal);
    if(reason?.defer&&ready.empty)return reason;
    if(reason?.defer)return refused('COMPOSER_LOCKED');
    if(reason)return {status:'needs_attention',message:reason+'，未按回车发送'};
  }
  if(ready.empty){
    const prior=await observe('beforeInsert');
    if(!prior.ok)return refused(prior.code,prior);
    if(!prior.empty&&!prior.exact)return refused('DRAFT_CHANGED');
    if(prior.empty)await abortable(contents.insertText(input.prompt),signal);
  }
  // Controlled inputs may briefly echo the draft before the app has
  // consumed it. Require a stable full value and recheck all guards.
  const first=await wait('send');
  if(!first.ok)return refused(first.code,first);
  options.onDraftVerified?.();
  await abortable(sleep(1200),signal);
  if(options.beforeEnter){
    const reason=await abortable(options.beforeEnter(),signal);
    if(reason)return {status:'needs_attention',message:reason+'，已保留草稿，未按回车发送'};
  }
  const plan=await observe('send');
  checkStopped(signal);
  if(!plan.ok)return refused(plan.code,plan);
  if(!live()||plan.url!==original)return refused('FOCUS_OR_ORIGIN');
  // Exactly one normal Enter keystroke. No click, key fallback or resend.
  contents.sendInputEvent({type:'keyDown',keyCode:'Enter'});
  contents.sendInputEvent({type:'keyUp',keyCode:'Enter'});
  options.onEnter?.();
  // Allow the foreground page to handle the key. Hiding still requires
  // independent confirmation from the conversation or GitHub.
  await abortable(sleep(2000),signal);
  return {status:'submitted',sentPrompt:input.prompt,message:'已尝试在输入框按一次回车；等待网页确认'};
}
module.exports={nativeNoticeEnter,diagnoseComposer,inspectComposer,probeComposer};
