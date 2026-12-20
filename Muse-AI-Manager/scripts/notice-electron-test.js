'use strict';
// A local fixture simulates server-rendered markup followed by an interactive chat.
const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {nativeNoticeEnter}=require('../src/native-notice-enter');
const {responseSnapshot}=require('../src/response-adapter');
const {provisional,independentlyReloaded}=require('../src/claim-proof');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notice-fixture-'));
app.setPath('userData',dir);
const home='https://muse.ai/';
const input={origin:new URL(home).origin,composerSelector:'textarea',runId:'offline',prompt:'领单测试\n只在本地网页执行'};
const html=fs.readFileSync(path.join(__dirname,'notice-fixture.html'),'utf8');
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:true,webPreferences:{partition:'offline-notice',sandbox:true}});
  const wc=win.webContents;
  // Intercept the entire isolated session. No external request or real account.
  wc.session.protocol.handle('https',()=>new Response(html,{headers:{'Content-Type':'text/html;charset=utf-8'}}));
  await win.loadURL(home);
  win.focus();wc.focus();
  let before=await responseSnapshot(wc);
  const result=await nativeNoticeEnter(wc,input,{
    ensureFocus:async()=>wc.isFocused(),checkWindow:()=>wc.isFocused(),
    beforeDraft:async()=>{before=await responseSnapshot(wc)}
  });
  assert.equal(result.status,'submitted',result.message);
  await new Promise(r=>setTimeout(r,1000));
  const stats=await wc.executeJavaScript('({early,keys,posted:!!localStorage.notice})');
  console.log(stats);
  assert.deepEqual(stats,{early:false,keys:1,posted:true});
  const task={mode:'execute',source:'github-claim-notice',execution:{sentPrompt:input.prompt,
    baselineIds:before.messages.map(m=>m.id),baselineHadExactNotice:false}};
  assert.deepEqual(task.execution.baselineIds,['old']);
  const current=await responseSnapshot(wc);
  const candidate=provisional(task,current,home);
  assert.equal(candidate?.messageId,'m1');
  const second=new BrowserWindow({show:false,webPreferences:{session:wc.session,sandbox:true}});
  await second.loadURL(home);
  await new Promise(r=>setTimeout(r,1100));
  const fresh=await responseSnapshot(second.webContents);
  assert.equal(independentlyReloaded(task,fresh,home,candidate)?.kind,'persisted_task_bound_reply');
  console.log('PASS: hydrated chat, one trusted Enter, exact message and independent reload on unchanged home URL');
  app.exit(0);
}).catch(err=>{console.error(err);app.exit(1)});
