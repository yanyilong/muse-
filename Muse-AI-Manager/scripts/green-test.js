'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {_electron:electron, expect} = require('playwright/test');
const {Store} = require('../src/store');
const pkg = require('../package.json');
const output = path.resolve(__dirname,'..',process.env.MUSE_GREEN_OUTPUT || pkg.build.directories.output);
const name = 'Muse-AI-Manager-' + pkg.version;
const cold = process.argv.includes('--cold');

(async()=>{
  // Exercise literal "~" (including Windows 8.3 paths), spaces and non-ASCII.
  const test = fs.mkdtempSync(path.join(output,'.tmp-账号 ~1-'));
  let app;
  try {
    execFileSync('tar.exe',['-xf',path.join(output,name+'-Windows-x64.zip'),'-C',test]);
    const root = path.join(test,name);
    const program = path.join(root,'resources','app');
    const manifest = path.join(program,'package.json');
    const entry = JSON.parse(fs.readFileSync(manifest,'utf8'));
    assert.equal(entry.version,pkg.version);
    assert.equal(entry.main,'src/main.js');
    assert.deepEqual(fs.readFileSync(path.join(program,entry.main)),fs.readFileSync(path.join(__dirname,'..',entry.main)));
    assert.ok(!fs.existsSync(path.join(root,'resources','app.asar')));

    // Redirect appData in this extracted test copy only. Keep the shipped
    // executable, main.js, preload and renderer intact. No live credentials.
    const data = path.join(test,'Roaming');
    const profile = path.join(data,'Muse-AI-Manager');
    fs.mkdirSync(profile,{recursive:true});
    const store = new Store(profile);
    const ids = Array.from({length:4},(_,i)=>store.add({name:'离线账号'+i}).id);
    store.update(ids[0],{confirmed:true});
    store.settings({automation:{...store.get().automation,allowSubmit:true,enabled:false}});
    const job=store.addTaskBatch({tasks:[{accountId:ids[0],scheduledAt:new Date(Date.now()+4000).toISOString(),source:'github-claim-notice',prompt:'离线测试\n慢速送达',mode:'execute',conversationMode:'new',promptMode:'natural'}]}).tasks[0];
    const assignment={controller:'诸葛',member:'皮匠3',memberId:ids[0],controllerId:ids[1],task:'tasks/offline.md',ref:'b'.repeat(40)};
    if(cold){
      store.updateTask(job.id,{claimAssignment:assignment});
      const old=store.addTaskBatch({tasks:[{accountId:ids[0],title:'离线已领取',source:'github-claim-notice',prompt:'不得重发',mode:'execute'}]}).tasks[0];
      store.updateTask(old.id,{claimAssignment:assignment,status:'needs_attention',execution:{stage:'not_sent'},message:'会话正在生成其他回答，未按回车发送'});
    }
    store.commit({...store.get(),activeId:null});
    let html=fs.readFileSync(path.join(__dirname,'notice-fixture.html'),'utf8')
      .replace('<script>','<script>window.receiveDelay=3500;');
    if(cold)html=html.replace('},850);','},13000);').replace("row('old','assistant','旧消息');",String.raw`
      const old=row('old','assistant','旧消息');
      if(!localStorage.notice){
        old.dataset.streaming='true';
        setTimeout(()=>{window.early ||= !!box.value||window.keys>0;delete old.dataset.streaming;},5500);
      }`);
    fs.writeFileSync(path.join(program,'fixture.cjs'),
      `const {app}=require('electron');
       app.setPath('appData',${JSON.stringify(data)});
       app.on('session-created',s=>s.protocol.handle('https',()=>new Response(${JSON.stringify(html)},{headers:{'Content-Type':'text/html;charset=utf-8'}})));
       if(${cold}){
         const claims=require('./relay/managed-claims'),create=claims.createClaims;
         claims.createClaims=opts=>({...create(opts),checkNotice:async job=>({
           state:job.title==='离线已领取'?'not-pending':'pending',noticeId:job.title,
           taskStatus:job.title==='离线已领取'?'进行中':'未领'
         })});
       }
       require('./src/main.js');`);
    fs.writeFileSync(manifest,JSON.stringify({...entry,main:'fixture.cjs'}));
    const env = {...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.MUSE_TASKS_READ_TOKEN;
    app = await electron.launch({executablePath:path.join(root,'Muse-AI-Manager.exe'),args:['--host-resolver-rules=MAP * ~NOTFOUND'],env});
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    const result = await page.evaluate(()=>window.muse.call('state'));
    assert.ok(result.ok,result.error);
    assert.equal(result.data.dataPath,profile);
    assert.equal(result.data.version,pkg.version);
    assert.deepEqual(result.data.accounts.map(a=>a.id),ids);
    await expect(page.locator('#accounts .account-row')).toHaveCount(4);
    await expect(page.locator('#toast')).not.toContainText('操作来源不可信');
    await expect(page.locator('#workbench-button')).toBeVisible();
    const overview=await page.evaluate(()=>window.muse.call('workbench-list'));
    assert.ok(overview.ok,overview.error);
    assert.deepEqual(overview.data.records,[]);
    assert.deepEqual(overview.data.recentChats,[]);
    for(const file of ['workbench.js','workbench.css','desk-store.js','chat-history.js','chat.js','chat.css','chat-recheck.js','index.html','preload.js','store.js']) {
      assert.deepEqual(fs.readFileSync(path.join(program,'src',file)),fs.readFileSync(path.join(__dirname,'..','src',file)));
    }
    console.log('PASS: extracted Windows ZIP, packaged main window and state IPC, 4/4 fixture accounts in a ~ path');
    let heldOpen=false, lastPhase='';
    const waits=new Set();
    await expect.poll(async()=>{
      const worker=await app.evaluate(async({BrowserWindow})=>{
        const w=BrowserWindow.getAllWindows().find(w=>w.museWorkerAccount);
        if(!w||w.webContents.isLoading())return null;
        const stats=await w.webContents.executeJavaScript('({keys:window.keys,posted:!!localStorage.notice,early:!!window.early})');
        return {...stats,visible:w.isVisible()};
      });
      const state=await page.evaluate(()=>window.muse.call('state'));
      const task=state.data.tasks.find(t=>t.id===job.id);
      if(cold&&lastPhase!==task.message){
        lastPhase=task.message; console.log('fixture',Math.round((Date.now()-Date.parse(job.createdAt))/1000),lastPhase);
      }
      if(task.status==='pending'&&task.noticeWait){
        waits.add(task.noticeWait.kind);
        if(worker){
          assert.equal(worker.keys,0);
          assert.equal(worker.visible,false);
        }
      }
      if(worker?.keys===1&&!worker.posted){
        assert.equal(worker.visible,true,'worker hidden before delayed send');
        if(task.status==='waiting_response')heldOpen=true;
      }
      if(['needs_attention','failed'].includes(task.status))throw Error(task.message);
      if(task.status!=='completed')return task.message;
      assert.ok(heldOpen,'worker stayed visible beyond the two-second minimum');
      assert.deepEqual(worker,{visible:false,keys:1,posted:true,early:false});
      if(cold){
        assert.ok(waits.has('loading')&&waits.has('busy'));
        const old=state.data.tasks.find(t=>t.title==='离线已领取');
        assert.equal(old.noticeSkipped.taskStatus,'进行中');
        assert.equal(old.execution.enterAttemptedAt,undefined);
        assert.equal(old.claimReceipt,undefined);
      }
      const x=task.execution;
      assert.equal(x.verifiedNotice.messageId,'m1');
      assert.ok(Date.parse(x.enterAttemptedAt)-Date.parse(x.draftVerifiedAt)>=1150);
      assert.ok(Date.parse(x.messageSeenAt)>=Date.parse(x.enterAttemptedAt)+3400);
      assert.deepEqual(task.completionEvidence.messageIds,['a1']);
      return true;
    },{timeout:cold?80000:35000,intervals:[200]}).toBe(true);
    if(cold)console.log('PASS: 13s cold start + 5.5s streaming without typing, old active task reconciled without sending');
    console.log('PASS: 3.5s delayed send, one Enter, original chat verified before hiding, reply collected');
  } finally {
    if (app) await app.close();
    fs.rmSync(test,{recursive:true,force:true,maxRetries:5,retryDelay:300});
  }
})().catch(err=>{console.error(err);process.exitCode=1});
