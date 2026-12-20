'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {_electron:electron, expect} = require('playwright/test');
const {Store} = require('../src/store');
const pkg = require('../package.json');
const output = path.resolve(__dirname,'..',pkg.build.directories.output);
const name = 'Muse-AI-Manager-' + pkg.version;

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
    store.commit({...store.get(),activeId:null});
    const html=fs.readFileSync(path.join(__dirname,'notice-fixture.html'),'utf8')
      .replace('<script>','<script>window.receiveDelay=3500;');
    fs.writeFileSync(path.join(program,'fixture.cjs'),
      `const {app}=require('electron');
       app.setPath('appData',${JSON.stringify(data)});
       app.on('session-created',s=>s.protocol.handle('https',()=>new Response(${JSON.stringify(html)},{headers:{'Content-Type':'text/html;charset=utf-8'}})));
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
    console.log('PASS: extracted Windows ZIP, packaged main window and state IPC, 4/4 fixture accounts in a ~ path');
    let heldOpen=false;
    await expect.poll(async()=>{
      const worker=await app.evaluate(async({BrowserWindow})=>{
        const w=BrowserWindow.getAllWindows().find(w=>w.museWorkerAccount);
        if(!w||w.webContents.isLoading())return null;
        const stats=await w.webContents.executeJavaScript('({keys:window.keys,posted:!!localStorage.notice})');
        return {...stats,visible:w.isVisible()};
      });
      const state=await page.evaluate(()=>window.muse.call('state'));
      const task=state.data.tasks.find(t=>t.id===job.id);
      if(worker?.keys===1&&!worker.posted){
        assert.equal(worker.visible,true,'worker hidden before delayed send');
        if(task.status==='waiting_response')heldOpen=true;
      }
      if(['needs_attention','failed'].includes(task.status))throw Error(task.message);
      if(task.status!=='completed')return task.message;
      assert.ok(heldOpen,'worker stayed visible beyond the two-second minimum');
      assert.deepEqual(worker,{visible:false,keys:1,posted:true});
      const x=task.execution;
      assert.equal(x.verifiedNotice.messageId,'m1');
      assert.ok(Date.parse(x.enterAttemptedAt)-Date.parse(x.draftVerifiedAt)>=1150);
      assert.ok(Date.parse(x.messageSeenAt)>=Date.parse(x.enterAttemptedAt)+3400);
      assert.deepEqual(task.completionEvidence.messageIds,['a1']);
      return true;
    },{timeout:35000,intervals:[200]}).toBe(true);
    console.log('PASS: 3.5s delayed send, one Enter, original chat verified before hiding, reply collected');
  } finally {
    if (app) await app.close();
    fs.rmSync(test,{recursive:true,force:true,maxRetries:5,retryDelay:300});
  }
})().catch(err=>{console.error(err);process.exitCode=1});
