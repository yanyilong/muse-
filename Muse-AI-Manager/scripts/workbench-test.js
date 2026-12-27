'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomUUID} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {chromium,expect} = require('playwright/test');
const {Store} = require('../src/store');
const {createDesk} = require('../src/desk-store');

// Real renderer and local review store. Synthetic accounts, repository, and
// network responses only. No user data, authentication or message submission.
(async function () {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'muse-workbench-'));
  const shots = path.resolve(__dirname,'../../.tmp-qa');
  let browser;
  try {
    fs.mkdirSync(shots,{recursive:true});
    const store=new Store(root);
    store.settings({automation:{enabled:false,port:17462,allowSubmit:true,autoApprove:false}});
    const ids=['诸葛','皮匠1','皮匠2','皮匠3','新成员'].map((name,i)=>{
      const {id}=store.add({name});
      store.update(id,{confirmed:true,quota:{weekly_used_pct:8+i*3,extra_left:'40 亿词元',checked_at:new Date().toISOString()}});
      return id;
    });
    store.select(ids[0]);
    const room=store.saveChatRoom({name:'来时帝路 · 分镜评审',memberIds:ids.slice(0,4)});
    const {tasks}=store.sendChatRound({roomId:room.id,memberIds:room.memberIds,recipients:ids.slice(1,4),requestId:randomUUID(),prompt:'夜渡开场要留几秒静默？'});
    const answers=['留 2 秒。先让观众看清船上只有一个人，再让旁白进入。','留 1 秒。首帧就交代孤舟，给后面的过河动作多留 1 秒。','留 2 秒不说话，保留水声和木桨声，让第一句接在第二次划桨后。'];
    tasks.forEach((t,i)=>store.updateTask(t.id,{status:'completed',result:answers[i]}));
    const data=store.get();
    data.version=require('../package.json').version;
    const missing={...data.tasks[0],id:randomUUID(),chatRoomId:'',chatRoundId:'',status:'needs_attention',message:'回执待核对',prompt:'标题评审',execution:{stage:'submitted',sentPrompt:'标题评审',baselineIds:[],conversationURL:'https://muse.ai/'}};
    data.tasks.push(missing);
    data.accounts[4].loginMonitor={state:'expired',label:'需要重新登录'};
    const file='deliverables/episode.md';
    const card={title:'片尾字幕校对',file:'episode.md',member:'皮匠2',state:'待审核',cat:'来时帝路',
      delivery:{files:[file],rows:[]},cardSha:'d'.repeat(40)};
    const snapshot={ref:'a'.repeat(40),checkedAt:new Date().toISOString(),
      cards:[card,...['已暂停','已完成','已取消','等待中'].map(state=>({...card,file:state+'.md',state,title:state+'样例'}))]};
    const version={sha:'b'.repeat(40),content:'片尾字幕\n他走向来时的路。\n结束'};
    const board={read:async()=>snapshot,preview:async()=>version};
    const fake={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
    const desk=createDesk(root,fake,store);
    const calls=[], errors=[];
    browser=await chromium.launch({headless:true,...(process.env.MUSE_TEST_CHROMIUM?{executablePath:process.env.MUSE_TEST_CHROMIUM}:{})});
    const page=await browser.newPage({viewport:{width:1280,height:840}});
    page.setDefaultTimeout(4000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route(/^https?:/,route=>route.abort());
    await page.exposeFunction('testWorkIPC',async(action,p)=>{
      calls.push(action);
      try {
        let result;
        switch(action){
          case 'overlay': break;
          case 'state':result=data;break;
          case 'team-board':result={snapshot};break;
          case 'workbench-list':result={...desk.list(),recentChats:[{...data.tasks[0],archived:true}]};break;
          case 'workbench-read':result=desk.read(p);break;
          case 'workbench-decide':result=desk.decide(p);break;
          case 'workbench-accept':result=await desk.accept(p,()=>board);break;
          case 'board-open-card':assert.ok(p.preview);assert.equal(p.artifact,file);result=version;break;
          case 'chat-history':result={tasks:[],nextBefore:null};break;
          case 'chat-draft-read':result=desk.readDraft(p);break;
          case 'chat-draft-save':result=desk.saveDraft(p);break;
          case 'chat-recheck':assert.equal(p.id,missing.id); result={message:'核对完成 · 未重发'};break;
          case 'check-quota':assert.deepEqual(p,{accountId:ids[4],force:true});data.accounts[4].loginMonitor={state:'verified',label:'已验证'}; result={state:data};break;
          default:throw Error(action);
        }
        return {ok:true,data:result};
      }catch(e){return {ok:false,error:e.message};}
    });
    await page.addInitScript(()=>{
      window.muse={call:(a,p)=>window.testWorkIPC(a,p),onState:()=>{},onPage:()=>{},onNotice:()=>{},onChatPreview:()=>{}};
    });
    const q=s=>page.locator(s);
    const click=text=>q('#workbench button').filter({hasText:text}).first().click();
    const shot=tag=>page.screenshot({path:path.join(shots,'workbench23-'+tag+'.png'),animations:'disabled'});
    await page.goto(pathToFileURL(path.join(__dirname,'../src/index.html')).href);
    await expect(q('#account-count')).toHaveText('5');
    await q('#workbench-button').click();
    await expect(q('.wb-items .wb-item')).toHaveCount(4);
    await expect(q('.wb-items')).not.toContainText('样例');
    await expect(q('.wb-quote')).toHaveCount(3);
    await q('.wb-quote').nth(1).click();
    await q('.wb-actions select').selectOption(ids[0]);
    await shot('meeting');
    await click('预览草稿');
    const text=await q('.wb-document').textContent();
    assert.equal(text.split('夜渡开场').length,2);
    assert.ok(!text.includes(answers[1]));
    await click('放入聊天草稿');
    await expect(q('#chat-input')).toHaveValue(text);
    assert.deepEqual(await q('#chat-targets input:checked').evaluateAll(rows=>rows.map(row=>row.value)),[ids[0]]);
    await page.keyboard.press('Escape');
    await q('#workbench-button').click();
    await click('本轮已处理');
    await expect(q('.wb-items .wb-item')).toHaveCount(3);
    await q('.wb-top select').selectOption('来时帝路');
    await click('查看交付原件');
    await q('.wb-notes summary').click();
    await q('.wb-notes textarea').fill('已核对片尾字幕时间与旁白。');
    await q('.wb-notes select').selectOption(tasks[0].chatRoundId);
    await click('验收并存入成果库');
    await expect(q('.wb-banner')).toContainText('请勾选采纳的意见');
    await q('.wb-choices input').first().check();
    await expect(q('.wb-banner')).toBeHidden();
    await shot('evidence');
    await click('验收并存入成果库');
    await expect(q('.wb-banner')).toContainText('已在本机');
    await click('成果库');
    await expect(q('.wb-document')).toHaveText(version.content);
    await q('.wb-notes summary').click();
    await expect(q('.wb-notes')).toContainText('已核对片尾字幕时间与旁白。');
    await expect(q('.wb-notes .wb-pane')).toHaveCount(1);
    await expect(q('.wb-notes')).toContainText('查看原轮');
    snapshot.ref='c'.repeat(40);
    await click('刷新');await click('待决定');await click('与已验收版对比');
    await expect(q('.wb-banner')).toContainText('与上次验收相同');
    snapshot.ref='d'.repeat(40);version.sha='f'.repeat(40);
    version.content='片尾字幕\n他转身走向来时的路。\n<img src=x onerror=alert(1)>\n结束';
    await click('刷新');await click('与已验收版对比');
    await expect(q('.wb-diff')).toContainText('他转身');
    await expect(q('.wb-detail img')).toHaveCount(0);
    await shot('compare');
    snapshot.ref='e'.repeat(40);
    await click('验收并存入成果库');
    await expect(q('.wb-banner')).toContainText('已更新');
    assert.equal(desk.list().records.length,1);
    await click('刷新');await click('与已验收版对比');await click('验收并存入成果库');
    await expect(q('.wb-banner')).toContainText('已在本机');
    await click('成果库');
    await expect(q('.wb-item')).toHaveCount(2);
    await q('.wb-top select').selectOption('');
    await click('异常');await click('核对回执');
    await expect(q('.wb-banner')).toContainText('未重发');
    await click('新成员');await q('.wb-detail button.primary').click();
    await expect(q('.wb-banner')).toContainText('已验证');
    await expect(q('.wb-item')).toHaveCount(1);
    await page.setViewportSize({width:900,height:640});
    assert.ok(await q('#workbench').evaluate(d=>d.scrollWidth<=d.clientWidth));
    assert.ok(!calls.some(a=>['manager-chat','chat-room-send','task-action','claim-start'].includes(a)));
    assert.deepEqual(errors,[]);
    console.log('PASS workbench: one-recipient preview, version pinning, safe text comparison, local archive, login and read-only checks');
  } finally {await browser?.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:5});}
})().catch(e=>{console.error(e);process.exitCode=1;});