'use strict';
const assert = require('node:assert/strict');
const { _electron: electron, expect } = require('playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/store');

// Only loopback and a disposable userData directory. No login or submission.
(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-quota-'));
  const root = path.join(temp,'profile');
  fs.mkdirSync(root);
  let app, visits = 0, used = 42, fail = false;
  const server = http.createServer((req, res) => {
    if (req.url !== '/') return res.writeHead(404).end();
    visits++;
    if (fail) return req.socket.destroy();
    res.writeHead(200, {'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'});
    res.end('<button data-testid="hatch-dock-more">设置</button><textarea>保留的草稿</textarea>' +
      '<script>document.querySelector("button").onclick=()=>setTimeout(()=>{const d=document.createElement("div");' +
      'd.setAttribute("role","dialog");d.innerHTML="用量<br>已使用 ' + used + '%<br>额外的使用额度<br>剩余 32 亿个词元";' +
      'document.body.append(d)},350)</script>');
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    const store = new Store(root);
    store.settings({website:url});
    const ids = ['needs_attention','ready','submitted','free'].map(status => {
      const a = store.add({name:status});
      store.update(a.id, {confirmed:true, quota:{found:true,weekly_used_pct:12,extra_left:'剩余 40 亿个词元',checked_at:'2026-01-01T00:00:00.000Z'}});
      if (status !== 'free') {
        const t = store.addTask({accountId:a.id,mode:'execute',prompt:'离线保留记录'});
        store.updateTask(t.id,{status,execution:{stage:'not_sent'}});
      }
      return a.id;
    });
    store.commit({...store.get(),activeId:null});
    const env = {...process.env, MUSE_TEST_DATA:root};
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.MUSE_TASKS_READ_TOKEN;
    app = await electron.launch({args:[path.resolve(__dirname,'..'),'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],env});
    const page = await app.firstWindow();
    await page.waitForLoadState('load');
    await expect(page.locator('#add-account')).toBeEnabled();
    const call = (key,data) => page.evaluate(([k,d])=>window.muse.call(k,d),[key,data]);
    const state = async () => (await call('state')).data;
    const initial = await state();
    assert.equal(initial.dataPath,root);
    const refresh = (accountId,background=true) => call('check-quota',{accountId,force:true,background});
    const first = await refresh(ids[0]);
    assert.ok(first.ok,first.error);
    console.log('needs_attention refresh', {cached:first.data.quota.cached,busy:!!first.data.quota.busy,used:first.data.quota.weekly_used_pct,visits});
    assert.equal(first.data.quota.cached,false,'Unsent reminders should not block an independent quota read');
    assert.equal(first.data.quota.weekly_used_pct,42);
    assert.equal(first.data.quota.extra_left,'剩余 32 亿个词元');
    const baseline = visits;
    used = 53;
    const replies = await Promise.all([refresh(ids[1]),refresh(ids[1],false),refresh(ids[2]),refresh(ids[3])]);
    for (const reply of replies) {
      assert.ok(reply.ok,reply.error);
      assert.equal(reply.data.quota.weekly_used_pct,53);
    }
    assert.equal(visits-baseline,3,'One request per account even with two callers');
    used = 61;
    const opened = await call('open-worker',ids[0]);
    assert.ok(opened.ok,opened.error);
    const held = app.windows().find(w => w !== page && !w.isClosed()) || await app.waitForEvent('window');
    await held.locator('textarea').fill('这个草稿不能丢');
    const second = await refresh(ids[0],true);
    assert.equal(await held.locator('textarea').inputValue(),'这个草稿不能丢');
    assert.equal(await held.locator('[role=dialog]').count(),0);
    assert.ok(!held.isClosed());
    assert.ok(second.ok,second.error);
    assert.equal(second.data.quota.weekly_used_pct,61,'Forced refresh must re-read the page');
    assert.deepEqual((await state()).tasks,initial.tasks);
    const probes = () => app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().filter(w=>!w.isDestroyed() && w.webContents.getURL().startsWith('http:')).length);
    await expect.poll(probes).toBe(1); // Only the original worker is still open.
    fail = true;
    const error = await refresh(ids[0]);
    assert.equal(error.ok,false);
    assert.match(error.error,/额度页面加载失败/);
    const cached = (await state()).accounts.find(a=>a.id===ids[0]).quota;
    assert.equal(cached.checked_at,second.data.quota.checked_at,'An error cannot make the cache look fresh');
    assert.equal(cached.weekly_used_pct,61);
    assert.equal(cached.extra_left,'剩余 32 亿个词元');
    assert.deepEqual((await state()).tasks,initial.tasks);
    console.log('PASS: independent reads with held tasks, deduplication, fresh settings, cleanup and last good cache');
  } finally {
    if (app) await app.close();
    server.close();
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:300});
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
