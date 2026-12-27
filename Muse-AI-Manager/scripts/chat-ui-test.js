'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, expect } = require('playwright/test');
const { Store } = require('../src/store');

// Real shell + file-backed store. IPC and streaming responses are simulated.
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-chat-ui-'));
  const shots = path.resolve(__dirname, '../../.tmp-qa');
  let browser;
  try {
    fs.mkdirSync(shots, { recursive:true });
    let store = new Store(root);
    store.settings({ automation:{ enabled:false, port:17462, allowSubmit:true, autoApprove:false } });
    const ids = ['诸葛','皮匠1','皮匠2','皮匠3'].map((name, i) => {
      const role = ['主控','编剧','美术设计','剪辑'][i];
      const {id} = store.add({ name, profile:{role} });
      store.update(id, { confirmed:true, quota:{
        found:true, weekly_used_pct:[12,16,33,9][i], checked_at:new Date().toISOString(), extra_left:'剩余 40 亿个词元'
      }});
      return id;
    });
    const [host, writer, artist, editor] = ids;
    store.select(host);
    const snapshot = () => {
      const data = store.get();
      data.version = require('../package.json').version;
      for (const a of data.accounts) a.loginMonitor = {
        state:'verified', label:'已验证', checkedAt:new Date().toISOString(), verifiedAt:new Date().toISOString()
      };
      return data;
    };
    const calls = [], errors = [], drafts=new Map();
    browser = await chromium.launch({headless:true, ...(process.env.MUSE_TEST_CHROMIUM
      ? { executablePath:process.env.MUSE_TEST_CHROMIUM } : {})});
    const page = await browser.newPage({viewport:{width:1320,height:860}});
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route(/^https?:/, route => route.abort());
    await page.exposeFunction('mockChatIPC', (action, data) => {
      calls.push({action, data});
      try {
        let result;
        if (action === 'state') return {ok:true, data:snapshot()};
        if (action === 'overlay') return {ok:true};
        if (action === 'chat-draft-read') return {ok:true,data:drafts.get(data.id)||null};
        if (action === 'chat-draft-save') {
          if (data.clear) drafts.delete(data.id); else drafts.set(data.id,data);
          return {ok:true};
        }
        if (action === 'chat-history') return {ok:true,data:store.chatHistory?.(data)||{tasks:[]}};
        if (action === 'chat-room-save') result = store.saveChatRoom(data);
        else if (action === 'chat-room-send') {
          const batch = store.sendChatRound(data);
          result = { taskIds:batch.taskIds, alreadyCreated:batch.alreadyCreated };
        } else if (action === 'manager-chat') {
          const batch = store.addTaskBatch({requestId:'chat-' + data.requestId, tasks:[{
            accountId:data.accountId, prompt:data.prompt, title:'快捷对话', platformId:'muse',
            source:'manager-chat', mode:'execute', promptMode:'natural', conversationMode:'continue'
          }]});
          result = {taskId:batch.taskIds[0]};
        } else throw Error('Unexpected call ' + action);
        return {ok:true, data:result, next:snapshot()};
      } catch (error) { return {ok:false, error:error.message}; }
    });
    await page.addInitScript(() => {
      window.muse = {
        onState:fn => {window.pushChatState = fn;}, onChatPreview:fn => {window.pushPreview = fn;},
        onNotice:()=>{}, onPage:()=>{},
        async call(action,data) {
          const {ok, data:result, next, error} = await window.mockChatIPC(action,data);
          if (next) window.pushChatState(next);
          return {ok, data:result, error};
        }
      };
    });
    const ui = selector => page.locator(selector);
    const input = ui('#chat-input'), timeline = ui('#chat-timeline');
    const choose = id => ui('#chat-rail button[data-chat="' + id + '"]').click();
    const member = id => ui('#room-members input[value="' + id + '"]');
    const target = id => ui('#chat-targets input[value="' + id + '"]');
    const selected = () => ui('#chat-targets input:checked').evaluateAll(nodes => nodes.map(n => n.value));
    const sends = () => calls.filter(c => ['manager-chat','chat-room-send'].includes(c.action));
    const push = () => page.evaluate(data => window.pushChatState(data), snapshot());
    const finish = (job, result) => store.updateTask(job.id, {
      status:'completed', message:'已收到回复', result, completedAt:new Date().toISOString()
    });
    const shot = name => page.screenshot({path:path.join(shots,'chat23-' + name + '.png'), animations:'disabled'});

    await page.goto(pathToFileURL(path.join(__dirname, '../src/index.html')).href);
    await ui('#quick-chat').click();
    await expect(ui('#chat-space[open]')).toBeVisible();
    await expect(ui('#chat-title')).toContainText('诸葛');
    await input.fill('《夜渡》这一集，怎么在开头三秒留住观众？');
    await input.press('Enter');
    assert.equal(sends().length, 0);
    await choose(writer);
    await expect(input).toHaveValue('');
    await input.fill('保留我的编剧草稿');
    await choose(host);
    await expect(input).toHaveValue(/夜渡/);
    await ui('#chat-send').click();
    await expect(input).toHaveValue('');
    assert.equal(sends().length, 1);
    const [direct] = store.tasks();
    assert.equal(direct.accountId, host);
    store.updateTask(direct.id, {status:'waiting_response', message:'正在生成'});
    await push();
    await page.evaluate(id => window.pushPreview({id, text:'建议从一声落水开始'}), direct.id);
    await expect(timeline).toContainText('建议从一声落水开始');
    finish(direct, '建议从一声落水开始。\n\n第一秒，船夫突然停桨。第二秒，水面浮起一盏熄灭的灯。第三秒，船底传来两声敲击。\n\n先给观众一个疑问，再切远景交代渡口。');
    await push();
    await expect(timeline).toContainText('船底传来两声敲击');
    await shot('single');

    await ui('#chat-new').click();
    await ui('#room-name').fill('短剧创作组');
    for (const id of ids) await member(id).check();
    await ui('#room-save').click();
    await expect(ui('#chat-title')).toContainText('短剧创作组');
    const [room] = store.get().chatRooms;
    assert.deepEqual((await selected()).sort(), [...ids].sort());
    await expect(timeline).not.toContainText('船底传来两声敲击');
    await input.fill('《夜渡》第一集的雨夜渡口，大家各给一个最值得保留的细节。');
    await expect(ui('#chat-send')).toBeEnabled();
    // Rapid double activation during one pending IPC must stay one round.
    await ui('#chat-send').evaluate(button => { button.click(); button.click(); });
    await expect(input).toHaveValue('');
    assert.equal(sends().length, 2);
    const jobs = store.tasks().filter(t => t.chatRoomId === room.id);
    assert.equal(jobs.length, 4);
    const job = id => jobs.find(t => t.accountId === id);
    finish(job(host), '让整场戏只围绕一个问题展开。船上明明只有一人，为什么会有两道影子？');
    finish(job(writer), '我会留一句对白。“今夜的船，不载活人。” 船夫说完，才把船绳解开。');
    finish(job(artist), '冷青色的水面只留一处暖光。灯笼一晃，船篷上多出第二个人影。');
    finish(job(editor), '敲击声前留半秒静默。第二声落下时切黑，别急着揭开船板。');
    await push();
    await expect(timeline).toContainText('灯笼一晃');
    await expect(timeline).toContainText('敲击声前');
    await shot('group');
    await page.setViewportSize({width:900,height:640});
    for (const sel of ['#chat-space','#chat-targets','#chat-timeline','#chat-compose']) {
      const fit = await ui(sel).evaluate(n => n.scrollWidth <= n.clientWidth + 1 && n.getBoundingClientRect().bottom <= innerHeight + 1);
      assert.ok(fit,sel);
    }
    await page.setViewportSize({width:1320,height:850});

    for (const id of [writer, artist]) await ui('#chat-timeline button[data-quote="' + job(id).id + '"]').click();
    await ui('#meeting-open').click();
    await ui('#meeting-topic').fill('灯笼和船绳只能留一个。请分别说明保留哪个细节，并给出开场动作。');
    for(const id of [host,editor]) await ui('.ch-attendees input[value="'+id+'"]').uncheck();
    await expect(ui('#chat-sheet')).toContainText('预计 2 次请求');
    await shot('meeting');
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('');
    await ui('#summary-author').selectOption(host);
    await ui('#summary-draft').click();
    await expect(input).toHaveValue(/今夜的船/);
    await expect(input).toHaveValue(/灯笼一晃/);
    assert.equal((await input.inputValue()).split('问题：').length,2,'One original per round');
    await expect(ui('#chat-address')).toContainText('仅发给 诸葛');
    await expect(timeline).toContainText('已回复 4');
    await expect(timeline).not.toContainText('人接收');
    assert.doesNotMatch(await input.inputValue(), /敲击声前|船底传来两声敲击/);
    assert.deepEqual(await selected(), [host]);
    assert.equal(sends().length, 2, 'Compiling selected replies must not send anything');
    await shot('summary');
    await input.fill('');
    await choose(writer);
    await expect(input).toHaveValue('保留我的编剧草稿');
    await expect(timeline).not.toContainText('今夜的船');
    await choose(room.id);
    await ui('#chat-edit').click();
    const special = '夜渡 <b>剪辑</b> & 审阅';
    await ui('#room-name').fill(special);
    await ui('#room-save').click();
    await expect(ui('#chat-title')).toContainText(special);
    assert.equal(store.get().chatRooms[0].id, room.id);
    // Same display name in two accounts must not affect addressing.
    store.update(artist, {name:'皮匠1'});
    await push();
    await target(artist).check();
    for (const id of [host, writer, editor]) await target(id).uncheck();
    assert.deepEqual(await selected(), [artist]);
    await input.fill('只请美术补充一个分镜。');
    await ui('#chat-send').click();
    await expect(input).toHaveValue('');
    assert.equal(sends().length, 3);
    const last = store.tasks().at(-1);
    assert.equal(last.accountId, artist);
    assert.equal(store.tasks().length, 6);
    const unsafe = '<img id="fixture-tag" src="x"> 用雨滴涟漪转场。';
    finish(last, unsafe);
    await push();
    await expect(timeline).toContainText(unsafe);
    assert.equal(await timeline.locator('#fixture-tag').count(), 0);
    await input.fill('重载后仍然只给这一位。');
    await ui('#chat-back').click();
    await expect(ui('#chat-space')).toBeHidden();
    store = new Store(root);
    await page.reload();
    await ui('#chat-button').click();
    await choose(room.id);
    await expect(ui('#chat-title')).toContainText(special);
    await expect(timeline).toContainText(unsafe);
    await expect(timeline).toContainText('今夜的船');
    await expect(input).toHaveValue('重载后仍然只给这一位。');
    assert.deepEqual(await selected(),[artist]);
    const makeDraft=(memberId,version=snapshot().chatRooms[0].updatedAt)=>({
      roomId:room.id,memberId,memberIds:room.memberIds,roomUpdatedAt:version,text:'从工作台带入的汇总草稿'
    });
    const importDraft=data=>page.evaluate(arg=>window.teamChat.importDraft(arg),data);
    await assert.rejects(importDraft(makeDraft(host)),/草稿/);
    await input.fill('');
    await assert.rejects(importDraft(makeDraft(host,'stale')),/群成员/);
    await importDraft(makeDraft(host));
    await expect(input).toHaveValue('从工作台带入的汇总草稿');
    assert.deepEqual(await selected(),[host]);
    await input.fill('');
    // Selected source text is quoted verbatim and never executed as markup.
    const writerRow=ui('[data-job="'+job(writer).id+'"]');
    await writerRow.locator('.ch-bubble').evaluate(node=>{
      const t=node.firstChild, range=document.createRange(),start=t.nodeValue.indexOf('今夜的船');
      range.setStart(t,start);range.setEnd(t,start+4);
      getSelection().removeAllRanges();getSelection().addRange(range);
    });
    await writerRow.locator('[data-excerpt]').click();
    await expect(ui('#summary-count')).toContainText('节选');
    await ui('#meeting-open').click();
    await ui('#meeting-topic').fill('哪种方案更容易落地？');
    const names=ui('.ch-attendees input');
    const pickMember=id=>ui('.ch-attendees input[value="'+id+'"]').check();
    const mode=k=>ui('[data-mode="'+k+'"]').click();
    await expect(ui('.ch-preview')).toContainText('今夜的船');
    await expect(ui('.ch-preview')).not.toContainText('船绳');
    await mode(0);await expect(ui('.ch-preview')).toContainText('独立评审');
    await mode(1);await expect(ui('#meeting-use')).toBeDisabled();
    await pickMember(writer);await expect(ui('.ch-preview')).toContainText('站在正方');
    await mode(2);await expect(names.nth(1)).not.toBeChecked();
    await expect(ui('.ch-preview')).toContainText('站在反方');
    await mode(3);await pickMember(editor);await pickMember(host);
    await expect(ui('#meeting-use')).toBeDisabled();
    await mode(5);await pickMember(host);await expect(ui('#meeting-use')).toBeEnabled();
    await mode(4);await pickMember(editor);
    await expect(ui('#chat-sheet')).toContainText('预计 2 次请求');
    await ui('#meeting-use').click();
    await expect(input).toHaveValue(/判断方法/);
    assert.deepEqual((await selected()).sort(),[host,editor].sort());
    assert.equal(sends().length,3);
    // A roster revision invalidates the previous selection without losing text.
    store.saveChatRoom({id:room.id,memberIds:[host,artist],name:special});
    await push();await expect(ui('#chat-send')).toBeDisabled();
    assert.deepEqual(await selected(),[]);
    await expect(input).toHaveValue(/判断方法/);
    await choose(host);
    await choose(room.id);
    assert.deepEqual(await selected(),[]);
    // Exercise real archival paging on a fresh renderer.
    for(let k=0;k<32;k++){
      const batch=store.sendChatRound({roomId:room.id,memberIds:[host,artist],recipients:[host],
        requestId:crypto.randomUUID(),prompt:'第 '+k+' 个历史问题'});
      finish(batch.tasks[0],'历史回答 #'+k);
    }
    store.clearTasks();
    store=new Store(root);
    await page.reload();await ui('#chat-button').click();await choose(room.id);
    await expect(timeline).toContainText('历史回答 #31');
    await expect(timeline).not.toContainText('历史回答 #0');
    await ui('#chat-timeline [data-archive]').click();
    await expect(timeline).toContainText('历史回答 #0');
    await expect(timeline).toContainText('今夜的船');
    await expect(input).toHaveValue(/判断方法/);
    assert.deepEqual(await selected(),[]);
    // A large room requires explicit confirmation even with Ctrl+Enter.
    assert.equal(store.get().activeId, host);
    const large=store.saveChatRoom({name:'十二人评审',memberIds:[...ids,...Array.from({length:8},(_,i)=>{
      const {id}=store.add({name:'评审'+(i+5)+' · 非常长的审核成员名称'});
      store.update(id,{confirmed:true});return id;
    })]});
    store.select(host);
    await push();
    await page.evaluate(id=>window.teamChat.open(id),large.id);
    await page.setViewportSize({width:900,height:640});
    await expect(ui('#chat-send')).toBeDisabled();
    await ui('#chat-targets [data-all]').click();
    await input.fill('完整确认名单以后才可以发。');
    await input.press('Control+Enter');
    await expect(ui('#chat-sheet')).toContainText('确认发送给 12 人');
    await expect(ui('#chat-sheet .ch-choice')).toHaveCount(12);
    await page.keyboard.press('Escape');
    await ui('#chat-targets [data-all]').click();
    await target(large.memberIds.at(-1)).check();
    await expect(ui('#chat-address')).toContainText('仅发给 评审12');
    await shot('target');
    assert.equal(sends().length, 3);
    assert.equal(store.get().activeId, host);
    assert.deepEqual(errors, []);
    console.log('PASS: chat UI, drafts and reload, meeting modes, excerpts, recipient guards, workbench import, previews, escaping and archived history paging.');
  } finally {
    try { if (browser) await browser.close(); }
    finally { fs.rmSync(root, { recursive:true, force:true }); }
  }
})().catch(error => { console.error(error); process.exitCode=1; });
