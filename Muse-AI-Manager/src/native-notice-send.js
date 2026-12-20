'use strict';
const {checkStopped,abortable}=require('./task-control');

function inspect({prompt,composerSelector,submitSelector,origin,runId}) {
  const visible = (e, {semantic=true}={}) => {
    if(!e||!e.getClientRects().length)return false;
    const rect=e.getBoundingClientRect();
    if(!(rect.width>0&&rect.height>0&&rect.right>0&&rect.bottom>0&&rect.left<innerWidth&&rect.top<innerHeight))return false;
    for(let node=e;node;node=node.parentElement){
      const css=getComputedStyle(node);
      if(node.hidden||css.display==='none'||css.visibility==='hidden'||css.visibility==='collapse'||(css.opacity!==''&&css.opacity!==undefined&&Number(css.opacity)===0)||
         semantic&&(node.getAttribute?.('aria-hidden')==='true'||node.inert===true))return false;
    }
    return true;
  };
  const any=(selector,qualifies)=>[...document.querySelectorAll(selector)].some(qualifies);
  const enabled = e => !e.disabled&&!e.readOnly&&e.getAttribute?.('aria-disabled')!=='true'&&e.getAttribute?.('aria-readonly')!=='true'&&!e.closest?.('[inert],fieldset[disabled]');
  const actuallyModal = e => {
    let modal=false;
    try{modal=e.matches?.(':modal')||false;}catch{}
    return modal||Boolean(document.activeElement&&e.contains?.(document.activeElement))||visible(e);
  };
  if(location.origin!==origin||document.visibilityState!=='visible'||!document.hasFocus()||window.__museManagerStoppedRuns?.has(runId))return {ok:false,code:'FOCUS_OR_ORIGIN'};
  if(/just a moment|checking your browser|人机验证|安全验证/i.test(document.title||'')||
     any('#challenge-running,[data-testid="captcha-challenge"],iframe[src*="challenges.cloudflare.com"],iframe[src*="captcha"]',e=>visible(e,{semantic:false})))return {ok:false,code:'SECURITY_CHECK'};
  if(any('dialog[open],[role="dialog"][aria-modal="true"],[role="alertdialog"]',actuallyModal))return {ok:false,code:'VISIBLE_DIALOG'};
  const markerLocked=any('[data-hatch-composer-lock-status="true"]',e=>visible(e)||Boolean(e.contains?.(document.activeElement)));
  let composers, buttons;
  try{
    composers=[...document.querySelectorAll(composerSelector)].filter(e=>visible(e));
    buttons=[...document.querySelectorAll(submitSelector)].filter(e=>visible(e));
  }catch{return {ok:false,code:'SELECTORS'};}
  if(composers.length!==1||buttons.length!==1)return {ok:false,code:'SELECTORS'};
  const input=composers[0],button=buttons[0];
  if(!(input.tagName==='TEXTAREA'||input.tagName==='INPUT'||input.isContentEditable)||button.tagName!=='BUTTON')return {ok:false,code:'SELECTORS'};
  const a=input.closest('form'),b=button.closest('form');
  if((a||b)&&a!==b)return {ok:false,code:'SELECTORS'};
  const label=(button.getAttribute('aria-label')||button.innerText||'').trim();
  if(!/^(?:发送|发送消息|Send|Send message)$/i.test(label))return {ok:false,code:'SELECTORS'};
  const draft=input.value??input.innerText??input.textContent??'';
  if(draft.replace(/\r\n/g,'\n')!==prompt.replace(/\r\n/g,'\n'))return {ok:false,code:'DRAFT_CHANGED'};
  if(markerLocked)return {ok:false,code:'VISIBLE_COMPOSER_LOCK'};
  if(!enabled(input))return {ok:false,code:'COMPOSER_LOCKED'};
  if(!enabled(button))return {ok:false,code:'SEND_DISABLED'};
  const box=button.getBoundingClientRect();
  const x=Math.round(box.left+box.width/2),y=Math.round(box.top+box.height/2);
  if(box.width<=0||box.height<=0||x<0||y<0||x>=innerWidth||y>=innerHeight)return {ok:false,code:'COVERED'};
  const hit=document.elementFromPoint(x,y);
  if(!hit||!(hit===button||button.contains(hit)))return {ok:false,code:'COVERED'};
  return {ok:true,x,y,url:location.href};
}

const problems=Object.freeze({
  FOCUS_OR_ORIGIN:'执行窗口或当前聊天已变化',
  SECURITY_CHECK:'当前网页检测到安全验证，请在执行窗口查看',
  VISIBLE_DIALOG:'当前网页检测到可见或活动的弹窗／审批界面',
  VISIBLE_COMPOSER_LOCK:'当前网页显示输入框锁定状态',
  COMPOSER_LOCKED:'当前输入框已禁用或只读',
  SEND_DISABLED:'当前发送按钮已禁用',
  SELECTORS:'未能唯一定位本次聊天的输入框和发送按钮',
  DRAFT_CHANGED:'发送前发现输入框内容已变化',
  COVERED:'发送按钮不在可操作位置或已被遮挡'
});
async function nativeNoticeSend(contents, input, options) {
  const {ensureFocus,checkWindow,signal,onWait,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now}=options;
  const unavailable={status:'needs_attention',message:problems.FOCUS_OR_ORIGIN+'，未点击发送'};
  checkStopped(signal);
  if(!await ensureFocus()||!checkWindow())return unavailable;
  const originalUrl=contents.getURL();
  let plan,deadline=null;
  const inspectCode='('+inspect.toString()+')('+JSON.stringify(input)+')';
  while(true){
    checkStopped(signal);
    if(!checkWindow()||contents.getURL()!==originalUrl)return unavailable;
    if(deadline!==null&&now()>=deadline)return {status:'needs_attention',message:'等待后网页输入框仍未确认解除锁定，未点击发送'};
    plan=await abortable(contents.executeJavaScript(inspectCode),signal);
    checkStopped(signal);
    if(!checkWindow()||contents.getURL()!==originalUrl)return unavailable;
    if(plan?.ok)break;
    if(!['VISIBLE_COMPOSER_LOCK','COMPOSER_LOCKED'].includes(plan?.code))return {status:'needs_attention',message:(problems[plan?.code]||'发送前的网页检查未通过')+'，未点击发送'};
    if(deadline===null){deadline=now()+12000;onWait?.();}
    await abortable(sleep(Math.min(350,Math.max(0,deadline-now()))),signal);
  }
  if(!checkWindow()||contents.getURL()!==originalUrl||plan.url!==originalUrl)return unavailable;
  if(deadline!==null&&now()>=deadline)return {status:'needs_attention',message:'等待网页解锁已到时，未点击发送'};
  const zoom=contents.getZoomFactor();
  if(!Number.isFinite(zoom)||zoom<=0)throw Error('无法核对页面缩放，未操作');
  const coords={x:Math.round(plan.x*zoom),y:Math.round(plan.y*zoom),button:'left',clickCount:1};
  // One Electron UI gesture, not DOM click, Enter, direct endpoint, or retry.
  contents.sendInputEvent({type:'mouseDown',...coords});
  contents.sendInputEvent({type:'mouseUp',...coords});
  await abortable(new Promise(r=>setTimeout(r,250)),signal);
  return {status:'submitted',sentPrompt:input.prompt,message:'已尝试在执行窗口单击发送；等待网页确认'};
}
module.exports={nativeNoticeSend,inspect};
