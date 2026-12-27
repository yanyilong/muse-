'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron, expect } = require('playwright/test');
const { Store } = require('../src/store');

// Run the production scheduler, browser adapter and reply collector against
// isolated local pages. Count real DOM submissions independently of task state.
function fixture() {
  const input = document.querySelector('textarea');
  const button = document.querySelector('#send');
  const log = document.querySelector('[role=log]');
  const usage = document.createElement('button');
  usage.dataset.testid='hatch-dock-more';
  usage.textContent='设置';
  usage.onclick=()=>{
    const d=document.createElement('div');
    d.setAttribute('role','dialog');
    d.innerHTML='用量<br>已使用 27%<br>额外的使用额度<br>剩余 32 亿个词元';
    document.body.append(d);
  };
  document.body.append(usage);
  const sent = JSON.parse(localStorage.getItem('submitted') || '[]');
  function row(role, text, id) {
    const node = document.createElement('div');
    Object.assign(node.dataset, { messageItem:'true', messageId:id, messageRole:role, messageGroupPosition:'single' });
    node.textContent = text;
    log.append(node);
    return node;
  }
  if (location.pathname!=='/' || localStorage.getItem('fixtureHistory')) row('assistant', '旧消息不应当作为本轮回答', 'previous');
  input.addEventListener('input', () => {
    if (input.value === '草稿竞态测试') setTimeout(() => { input.value = '人工替换的新草稿'; }, 140);
  });
  button.onclick = () => {
    const text = input.value, from = location.pathname;
    if (from === '/') history.pushState({}, '', '/chat/' + crypto.randomUUID());
    sent.push({ text, from, conversation:location.pathname });
    localStorage.setItem('submitted', JSON.stringify(sent));
    input.value = '';
    const question = row('user', text, 'user-' + sent.length);
    if (text.includes('\n')) {
      question.replaceChildren();
      text.split('\n').forEach(line => {
        const p = document.createElement('p');
        p.textContent = line;
        question.append(p);
      });
    }
    const reply = row('assistant', '正在处理，请稍候', 'reply-' + sent.length);
    const progress = document.createElement('span');
    progress.setAttribute('aria-busy', 'true');
    reply.append(progress);
    setTimeout(() => {
      reply.textContent = document.title + ' 已完成回复 · ' + text;
      const copy = document.createElement('button');
      copy.setAttribute('aria-label', '复制回复');
      reply.append(copy);
    }, 1400);
  };
}

function launcher(temp) {
  const file = path.join(temp, 'chat-fixture.js');
  const html = '<!doctype html><meta charset="utf-8"><title>PROFILE</title>' +
    '<div role="log" data-hatch-chat-column></div><textarea aria-label="消息"></textarea>' +
    '<button id="send" aria-label="发送">发送</button><script>(' + fixture.toString() + ')()</script>';
  fs.writeFileSync(file, `
    const { app } = require('electron');
    const path = require('node:path');
    if (app.isPackaged || process.env.MUSE_TEST_DATA !== ${JSON.stringify(path.join(temp, 'profiles-test'))}) throw Error('Missing test profile');
    global.fetch = async () => { throw Error('Offline chat test'); };
    app.on('session-created', ses => {
      for (const scheme of ['http','https']) ses.protocol.handle(scheme, request => {
        if (new URL(request.url).origin !== 'https://muse.ai') return new Response('', {status: 403});
        const profile = path.basename(ses.storagePath || '');
        return new Response(${JSON.stringify(html)}.replace('PROFILE', profile), {
          headers:{'Content-Type':'text/html;charset=utf-8'}
        });
      });
    });
    require(${JSON.stringify(require.resolve('../src/main'))});
  `);
  return file;
}

(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-chat-test-'));
  const root = path.join(temp, 'profiles-test');
  let app;
  try {
    fs.mkdirSync(root);
    const store = new Store(root);
    const memberIds = ['离线主控', '离线成员'].map(name => store.add({name}).id);
    for (const id of memberIds) store.update(id, {confirmed:true});
    store.settings({automation:{enabled:false,port:17462,allowSubmit:true,autoApprove:false}});
    const env = {...process.env, MUSE_TEST_DATA:root};
    for (const k of ['ELECTRON_RUN_AS_NODE', 'MUSE_TEST_URL', 'MUSE_TASKS_READ_TOKEN']) delete env[k];
    app = await electron.launch({args:[launcher(temp), '--host-resolver-rules=MAP * ~NOTFOUND'], env});
    const page = await app.firstWindow();
    await expect(page.locator('#active-name')).toHaveText('离线成员');
    const ipc = async (action, data) => {
      const r = await page.evaluate(({action,data}) => window.muse.call(action,data), {action,data});
      assert.ok(r.ok, action + ' ' + r.error);
      return r.data;
    };
    const state = () => ipc('state');
    assert.equal((await state()).dataPath, root);
    // Only the temporary, offline Electron profiles get these synthetic markers.
    await app.evaluate(async ({session}, paths) => {
      for (const folder of paths) {
        await session.fromPath(folder).cookies.set({url:'https://muse.ai/',name:'hatch_sess',value:'fixture',secure:true});
      }
    }, memberIds.map(id => path.join(root,'profiles',id)));
    const submissions = id => app.evaluate(async ({BrowserWindow}, id) => {
      const worker = BrowserWindow.getAllWindows().find(w => w.museWorkerAccount === id);
      if (!worker || !worker.webContents.session.storagePath.endsWith(id)) throw Error('Worker mismatch ' + id);
      return worker.webContents.executeJavaScript("JSON.parse(localStorage.getItem('submitted') || '[]')");
    }, id);
    async function finished(ids, prompt) {
      let tasks;
      await expect.poll(async () => {
        tasks = (await state()).tasks.filter(t => ids.includes(t.id));
        return tasks.length === ids.length && tasks.every(t => t.status === 'completed') ? 'ok'
          : tasks.map(t => [t.status,t.message]);
      }, {timeout:30000}).toBe('ok');
      for (const t of tasks) {
        assert.equal(t.result, t.accountId + ' 已完成回复 · ' + prompt);
        assert.equal(t.prompt, prompt);
      }
      return tasks;
    }
    const [host, peer] = memberIds;
    const direct = async prompt => {
      const {taskId} = await ipc('manager-chat', {requestId:randomUUID(), accountId:host, prompt});
      const [job] = await finished([taskId], prompt);
      assert.ok(!job.chatRoomId);
    };
    const room = await ipc('chat-room-save', {name:'离线评审', memberIds});
    assert.ok(room.id);
    assert.equal((await state()).tasks.length, 0);
    await direct('仅主控可见的私聊');
    const round = {roomId:room.id, roomUpdatedAt:room.updatedAt, recipients:memberIds, requestId:randomUUID(), prompt:'请分别评价本轮提案', memberIds};
    // Stale drafts or missing target selections must not fan out.
    const denied = async data=>page.evaluate(data=>window.muse.call('chat-room-send',data),data);
    assert.equal((await denied({...round,roomUpdatedAt:'stale'})).ok,false);
    assert.equal((await denied({...round,recipients:undefined})).ok,false);
    assert.equal((await state()).tasks.length,1);
    const first = await ipc('chat-room-send', round);
    assert.equal(first.taskIds.length, 2);
    const jobs = await finished(first.taskIds, round.prompt);
    assert.deepEqual(jobs.map(t => t.accountId).sort(), [...memberIds].sort());
    assert.ok(jobs.every(t => t.chatRoomId === room.id && t.chatRoundId === round.requestId));
    await page.locator('#workbench-button').click();
    await expect(page.locator('#workbench')).toBeVisible();
    const select=page.locator('#workbench select[aria-label="选择汇总人"]');
    await select.selectOption(host);
    await page.getByRole('button',{name:'预览草稿',exact:true}).click();
    await page.getByRole('button',{name:'放入聊天草稿',exact:true}).click();
    await expect(page.locator('#chat-input')).toHaveValue(/请对以下讨论做汇总/);
    const stored=()=>ipc('chat-draft-read',{id:room.id});
    await expect.poll(async()=>(await stored())?.recipients).toEqual([host]);
    assert.equal((await state()).tasks.length,3,'Preview must not dispatch');
    await page.locator('#chat-close').click();
    await page.reload();
    await expect(page.locator('#active-name')).toHaveText('离线成员');
    await page.evaluate(roomId=>window.teamChat.open(roomId),room.id);
    await expect(page.locator('#chat-input')).toHaveValue(/请对以下讨论做汇总/);
    assert.deepEqual((await stored()).recipients,[host]);
    await page.locator('#chat-input').fill('');
    await page.locator('#chat-close').click();
    const duplicate = await ipc('chat-room-send', round);
    assert.equal(duplicate.alreadyCreated, true);
    assert.deepEqual(duplicate.taskIds, first.taskIds);
    await direct('继续刚才的私聊');
    const targeted = {...round, requestId:randomUUID(), prompt:'只请成员补充意见\n第二行内容', recipients:[peer]};
    const second = await ipc('chat-room-send', targeted);
    assert.equal(second.taskIds.length, 1);
    assert.equal((await finished(second.taskIds, targeted.prompt))[0].accountId, peer);

    const a = await submissions(host), b = await submissions(peer);
    assert.deepEqual(a.map(x => x.text), ['仅主控可见的私聊', round.prompt, '继续刚才的私聊']);
    assert.deepEqual(b.map(x => x.text), [round.prompt, targeted.prompt]);
    assert.equal(a[1].from, '/', '群聊不应继续私聊地址');
    assert.equal(a[2].from, a[0].conversation, '私聊应回到原对话');
    assert.equal(b[1].from, '/', '下一轮群聊应独立发送');
    const current = await state();
    assert.equal(current.tasks.length, 5, 'No automatic follow-up or duplicate jobs');
    assert.equal(current.activeId, peer, 'Sending in the background must not switch the visible account');
    assert.ok(current.accounts.every(a=>a.loginMonitor?.verifiedAt), 'Fresh authenticated response is recorded');
    const test = await ipc('manager-chat',{accountId:host,requestId:randomUUID(),prompt:'草稿竞态测试'});
    await expect.poll(async ()=>(await state()).tasks.find(t=>t.id===test.taskId)?.status,{timeout:15000}).toBe('needs_attention');
    assert.deepEqual(await submissions(host), a, 'Changed draft must never be submitted');
    // A logged-out screen with a stale local marker must block only that account.
    await app.evaluate(async ({BrowserWindow}) => {
      const shell = BrowserWindow.getAllWindows().find(w=>!w.museWorkerAccount);
      const web = shell.contentView.children.find(v=>v.webContents?.getURL().startsWith('https://muse.ai'));
      await web.webContents.executeJavaScript("document.body.innerHTML='<h1>登录 Muse</h1><form><input type=email><button>登录</button></form>';true");
      web.webContents.emit('did-stop-loading');
    });
    await expect.poll(async ()=>(await state()).accounts.find(a=>a.id===peer).loginMonitor?.state,{timeout:8000}).toBe('expired');
    const blocked = await page.evaluate(data=>window.muse.call('manager-chat',data),{accountId:peer,prompt:'不要发送',requestId:randomUUID()});
    assert.equal(blocked.ok,false);
    assert.deepEqual(await submissions(peer),b);
    // Renew the session in this offline test profile. The app must re-read
    // authenticated usage, without waiting for the previous ten-minute TTL.
    await app.evaluate(async ({session,BrowserWindow}, folder)=>{
      const main=BrowserWindow.getAllWindows().find(w=>!w.museWorkerAccount);
      const page=main.contentView.children.find(v=>v.webContents?.getURL().startsWith('https://muse.ai')).webContents;
      await page.executeJavaScript("document.body.innerHTML='<textarea></textarea>';true");
      await session.fromPath(folder).cookies.set({url:'https://muse.ai/',name:'hatch_sess',value:'fresh-session',secure:true});
    },path.join(root,'profiles',peer));
    await expect.poll(async()=>(await state()).accounts.find(a=>a.id===peer).quota?.weekly_used_pct,{timeout:24000}).toBe(27);
    assert.equal((await state()).accounts.find(a=>a.id===peer).loginMonitor.state,'verified');
    // When the group landing page silently restores existing history, block
    // before touching its input or passing anything to the remote send button.
    await app.evaluate(({BrowserWindow},id)=>BrowserWindow.getAllWindows().find(w=>w.museWorkerAccount===id)
      .webContents.executeJavaScript("localStorage.setItem('fixtureHistory','yes');true"),peer);
    const unsafe=await ipc('chat-room-send',{...targeted,requestId:randomUUID(),prompt:'不允许串入旧私聊'});
    await expect.poll(async()=>(await state()).tasks.find(t=>t.id===unsafe.taskIds[0])?.errorCode,{timeout:12000}).toBe('CHAT_NOT_EMPTY');
    assert.deepEqual(await submissions(peer),b);
    await ipc('task-clear',{statuses:['completed']});
    const archived=await ipc('chat-history',{id:room.id,limit:10});
    assert.equal(archived.tasks.length,3);
    assert.equal((await ipc('workbench-list')).recentChats.length,5);
    assert.ok((await ipc('chat-room-send',round)).alreadyCreated);
    console.log('PASS: protected drafts, original recipients, login revalidation, old-session block, archive and idempotent replay');
    console.log('PASS: independent Electron single/group chat, isolated replies, original conversation restored, targeted round, 5 submissions, no duplicates.');
  } finally {
    try { if (app) await app.close(); }
    finally { fs.rmSync(temp, {recursive:true, force:true, maxRetries:5, retryDelay:250}); }
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
