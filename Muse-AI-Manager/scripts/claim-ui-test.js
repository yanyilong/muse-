'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
const {diagnoseComposer,nativeNoticeEnter}=require('../src/native-notice-enter');

async function checkNoticeComposer(page){
  // Muse keeps an empty, clipped live region mounted even while typing is allowed.
  await page.setContent(`<style>
    body{padding:40px}.sr-only{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
    textarea{display:block;width:320px;height:80px}
  </style><div class="sr-only" role="status" aria-live="polite" data-hatch-composer-lock-status="true"></div>
  <textarea aria-label="消息"></textarea>`);
  const status=page.locator('[role=status]');
  assert.equal((await status.boundingBox()).width,1);
  const input={origin:await page.evaluate(()=>location.origin),composerSelector:'textarea[aria-label="消息"]',prompt:'测试通知\n第二行',runId:'fixture'};
  const events=[];
  const contents={getURL:()=>page.url(),executeJavaScript:s=>page.evaluate(s),
    insertText:text=>page.keyboard.insertText(text),sendInputEvent:e=>events.push(e)};
  const diagnose=()=>diagnoseComposer(contents,input.origin,input.composerSelector);
  const idle=await diagnose();
  assert.ok(idle.ok,idle.reason);
  const result=await nativeNoticeEnter(contents,input,{ensureFocus:async()=>true,checkWindow:()=>true,
    onWait:()=>assert.fail('empty live region must not delay sending')});
  assert.equal(result.status,'submitted');
  assert.equal(await page.locator('textarea').inputValue(),input.prompt);
  assert.deepEqual(events,[{type:'keyDown',keyCode:'Enter'},{type:'keyUp',keyCode:'Enter'}]);
  await status.evaluate(el=>el.textContent='Approval required');
  assert.match((await diagnose()).reason,/审批/);
  await status.evaluate(el=>{el.textContent='';el.dataset.state='locked'});
  assert.equal((await diagnose()).ok,false);
  await status.evaluate(el=>el.removeAttribute('data-state'));
  await page.locator('textarea').evaluate(el=>el.readOnly=true);
  assert.match((await diagnose()).reason,/只读/);
  console.log('PASS: empty 1px Muse live region permits one Enter, approvals and locks still block.');
}
async function checkClaimProgress(page,state){
  const time='2026-12-20T06:41:09.000Z',ref='b'.repeat(40);
  const master={id:'master',title:'主控',source:'github-claim-controller',status:'completed',completedAt:time,
    claimDispatch:{managerTaskId:'notification',noticeId:'claim-abc',state:'queued'}};
  const job={id:'notification',title:'claim-abc',source:'github-claim-notice',status:'waiting_response',createdAt:time,
    claimAssignment:{task:'tasks/测试.md',ref,member:'皮匠1',controller:'诸葛',checkedAt:time},
    execution:{stage:'verifying_notice',draftVerifiedAt:time,enterAttemptedAt:time}};
  const external={id:'external',title:'claim-external',source:job.source,status:'needs_attention',createdAt:time,
    message:'草稿与通知不一致，未按回车发送',updatedAt:time};
  state.tasks=[master,job,external,{id:'other',title:'普通任务',status:'pending'}];
  const refresh=()=>page.evaluate(data=>window.updateTasks(data),state);
  await refresh();
  const panels=page.locator('#task-list .claim-progress');
  assert.equal(await panels.count(),3);
  assert.equal(await page.locator('.claim-progress[open]').count(),0);
  const panel=id=>page.locator('[data-id="'+id+'"] .claim-progress');
  const child=panel('notification');
  await child.locator('summary').click();
  await child.locator('ol').waitFor();
  assert.match(await child.innerText(),/已按回车/);
  assert.match(await child.innerText(),/等待网页确认/);
  assert.doesNotMatch(await child.innerText(),new RegExp(ref));
  assert.match(await panel('master').locator('summary').innerText(),/等待网页确认/);
  await panel('external').locator('summary').click();
  await panel('external').locator('ol').waitFor();
  assert.match(await panel('external').innerText(),/跳过/);
  assert.match(await panel('external').locator('li.claim-error').innerText(),/草稿[\s\S]*草稿与通知不一致/);
  job.execution.messageSeenAt=time;
  job.status='needs_attention';job.message='未确认送达';job.updatedAt=time;
  await refresh();
  assert.equal(await child.getAttribute('open'),'');
  assert.match(await child.locator('li.claim-error').innerText(),/网页确认[\s\S]*未确认送达/);
  assert.match(await child.locator('li.claim-error time').innerText(),/:\d\d:09/);
  job.status='completed';
  job.claimReceipt={state:'claimed',noticeId:job.title,checkedAt:time,taskStatus:'进行中'};
  await refresh();
  assert.match(await child.innerText(),/网页确认[\s\S]*未核实/);
  assert.match(await child.innerText(),/已领单/);
  assert.doesNotMatch(await child.innerText(),/已回写/);
  assert.equal(await child.locator('li.claim-error').count(),0);
  job.claimReceipt.completedAt=time;job.claimReceipt.resultConfirmedAt=time;
  await refresh();
  assert.match(await child.innerText(),/已回写/);
  assert.match(await panel('master').locator('summary').innerText(),/已回写/);
  master.claimDispatch.managerTaskId='different';
  job.claimReceipt.noticeId='claim-other';
  await refresh();
  assert.doesNotMatch(await child.innerText(),/已回写|已领单/);
  assert.match(await panel('master').locator('summary').innerText(),/原通知记录不可用/);
  master.claimDispatch={state:'blocked',error:'主控未返回有效的任务路径'};
  await refresh();
  await panel('master').locator('summary').click();
  assert.match(await panel('master').locator('li.claim-error').innerText(),/提交核对与转发[\s\S]*主控未返回有效的任务路径/);
  state.tasks=[];await refresh();
  console.log('PASS: linked dispatch details survive refresh and separate delivery, receipt and result evidence.');
}
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.MUSE_TEST_CHROMIUM ? {executablePath:process.env.MUSE_TEST_CHROMIUM} : {}),args:['--no-sandbox']});
  try{
    const composer=await browser.newPage({offline:true});
    await checkNoticeComposer(composer);
    await composer.close();
    const page=await browser.newPage();
    const calls=[], errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const state={accounts:[],tasks:[],prompts:[],platforms:[],automation:{enabled:false,allowSubmit:true,port:17462}};
    const gitWatch={state:'ready',repository:'yanyilong/muse-dispatch',pending:0,recent:[
      {task:'tasks/muse-dispatch-smoke-20261220-1441.md',member:'皮匠1',state:'submission-uncertain'},
      {task:'tasks/muse-dispatch-smoke-157-20261220.md',member:'皮匠1',state:'delivery-blocked'},
      {task:'tasks/muse-dispatch-smoke-20261220.md',member:'皮匠1',state:'blocked'},
      {task:'tasks/muse-dispatch-smoke-正式任务.md',member:'皮匠3',state:'blocked',error:'任务文件已更新'}
    ]};
    await page.exposeFunction('fixtureMuseCall',(action,data)=>{
      calls.push({action,data});
      if(action==='state')return {ok:true,data:state};
      if(action==='claim-options')return {ok:true,data:{gitWatch,issueWatch:{state:'paused'},repository:'yanyilong/zhuge-team-tasks',roles:[{role:'诸葛',account:'主账号'},{role:'皮匠1',account:'成员一'}],mappings:[{role:'诸葛',name:'主账号',id:'a'},{role:'皮匠1',name:'成员一',id:'b'}]}};
      if(action==='claim-start')return {ok:true,data:{taskId:'controller-test-id'}};
      if(action==='claim-submit')return {ok:true,data:{state:'claimed',label:'GitHub 已确认领单'}};
      return {ok:true,data:true};
    });
    await page.addInitScript(()=>{window.muse={call:(...args)=>window.fixtureMuseCall(...args),onState:fn=>{window.updateTasks=fn},onPage:()=>{},onNotice:()=>{}};});
    await page.goto(require('node:url').pathToFileURL(path.join(__dirname,'../src/index.html')).href);
    assert.equal(await page.locator('#tasks-button').isVisible(),false);
    await page.locator('#tools-button').click();
    await page.locator('#bind-accounts').click();
    await page.locator('#claim-role-1').waitFor();
    assert.equal(await page.getByText('返回 GitHub 派单').count(),0);
    await page.locator('#cancel').click();
    await page.locator('#tools-button').click(); await page.locator('#tasks-button').click();
    assert.equal(await page.locator('#github-claim').isVisible(),false);
    await checkClaimProgress(page,state);
    await page.locator('#legacy-toggle').click();
    await page.locator('#github-claim').click();
    const records=page.locator('#dialog-body > details');
    const summary=records.locator(':scope > summary');
    await summary.waitFor();
    assert.match(await summary.innerText(),/连接与派单记录.*皮匠3：无法通知/);
    assert.equal(await records.locator('p:visible').count(),0);
    await summary.click();
    await records.getByText(/正式任务.*任务文件已更新/).waitFor();
    await records.getByText('旧 Issue 自动派单已暂停').waitFor();
    assert.equal(await records.locator('details p:visible').count(),0);
    await records.getByText('测试记录（3）').click();
    assert.equal(await records.locator('details p:visible').count(),3);
    await records.getByText(/157-20261220.*发送受阻/).waitFor();
    await summary.click();
    await page.getByRole('button',{name:'设置角色与账号'}).click();
    await page.locator('#claim-role-1').fill('皮匠1');
    await page.getByRole('button',{name:'保存',exact:true}).click();
    assert.deepEqual(calls.find(c=>c.action==='claim-configure')?.data,[{id:'a',role:'诸葛'},{id:'b',role:'皮匠1'}]);
    gitWatch.state='error';gitWatch.error='暂时无法连接';gitWatch.recent=gitWatch.recent.slice(0,3);
    await page.locator('#github-claim').click();
    await page.getByText('派单仓连接异常').waitFor();
    assert.equal(await records.locator('p:visible').count(),0);
    await page.locator('#claim-controller').selectOption('诸葛');
    await page.locator('#claim-member').selectOption('皮匠1');
    await page.locator('#claim-task').fill('tasks/流程.md');
    await page.locator('#claim-brief').fill('创建测试报告');
    await page.getByRole('button',{name:'启动主控',exact:true}).click();
    assert.deepEqual(calls.find(c=>c.action==='claim-start')?.data,{controller:'诸葛',member:'皮匠1',task:'tasks/流程.md',brief:'创建测试报告'});
    await page.locator('#github-claim').click();
    await page.locator('#claim-mode').selectOption('status');
    await page.locator('#claim-controller').selectOption('皮匠1');
    await page.locator('#claim-member').selectOption('诸葛');
    await page.locator('#claim-task').fill('tasks/下一项.md');
    await page.locator('#claim-ref').fill('a'.repeat(40));
    await page.getByRole('button',{name:'查询',exact:true}).click();
    await page.getByText('GitHub 已确认领单',{exact:true}).waitFor();
    assert.deepEqual(calls.find(c=>c.action==='claim-submit')?.data,{controller:'皮匠1',member:'诸葛',task:'tasks/下一项.md',ref:'a'.repeat(40),operation:'status'});
    assert.deepEqual(errors,[]);
    console.log('PASS: desktop HTML role binding, dispatch and switched-controller status, through renderer and mocked IPC.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
