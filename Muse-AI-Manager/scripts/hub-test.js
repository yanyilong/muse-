'use strict';
const { _electron: electron, expect } = require('playwright/test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { Store } = require('../src/store');

// All account sessions are temporary. Serve every HTTPS page in-process
// before the first window is created, including popups in isolated profiles.
function launcher(temp) {
  const main = require.resolve('../src/main');
  const file = path.join(temp, 'hub-fixture.js');
  fs.writeFileSync(file, `
    const { app } = require('electron');
    app.on('session-created', ses => {
      ses.protocol.handle('https', () => new Response('<p id="offline">offline fixture</p>', {
        headers: { 'Content-Type': 'text/html;charset=utf-8' }
      }));
    });
    require(${JSON.stringify(main)});
  `);
  return file;
}

function mockBridge() {
  const token = randomUUID(), calls = [];
  const account = { account_uuid: randomUUID(), provider_id: 'muse', auth_state: 'logged_in',
    supports_direct_chat: true, alias: '离线直聊', quota_percent: 64 };
  const task = { task_id: 'mcp_' + 'a'.repeat(32), kind: 'direct', account };
  const server = http.createServer(async (req, res) => {
    if (req.url !== '/mcp' || req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    let result = { serverInfo: { name: 'diehao-desktop' } };
    if (method === 'tools/call') {
      calls.push(params);
      const output = {
        diehao_list_accounts: { accounts: [account, { ...account, account_uuid: randomUUID(), auth_state: 'logged_out' }] },
        diehao_start_task: { ...task, status: 'submitted' },
        diehao_get_task: { ...task, status: 'done', done: true, content: '本机模拟回复' }
      }[params.name];
      result = { content: [{type:'text', text:JSON.stringify(output)}] };
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  return { server, token, calls, account, task };
}

(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-hub-'));
  const root = path.join(temp, 'data');
  const bridge = mockBridge();
  let app;
  try {
    fs.mkdirSync(root);
    const store = new Store(root);
    store.settings({ automation: { enabled:false, port:17462, allowSubmit:true, autoApprove:false } });
    const host = store.add({ name:'诸葛' }).id, peer = store.add({ name:'测试成员' }).id;
    store.update(host, { confirmed:true, quota:{ found:true, weekly_used_pct:12, checked_at:new Date().toISOString() } });
    store.update(peer, { confirmed:true });
    // A pre-existing unsent draft holds the worker queue for the chosen peer.
    const held = store.addTask({ accountId:peer, prompt:'保留的离线草稿', mode:'prepare' });
    store.updateTask(held.id, { status:'ready' });
    store.commit({ ...store.get(), activeId:host });
    const env = { ...process.env, MUSE_TEST_DATA:root };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.MUSE_TASKS_READ_TOKEN;
    await new Promise(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
    app = await electron.launch({ args:[launcher(temp), '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const ui = s => page.locator(s);
    const state = () => page.evaluate(async () => (await window.muse.call('state')).data);
    await expect(ui('#active-name')).toHaveText('诸葛');
    assert.equal((await state()).dataPath, root);

    await ui('#quick-chat').click();
    await expect(ui('#chat-space[open]')).toBeVisible();
    await expect(ui('#chat-title')).toContainText('诸葛');
    await expect(ui('#network-hub')).toBeHidden();
    await ui('#chat-back').click();
    await ui('#network-button').click();
    await ui('#hub-chat-tab').click();
    await expect(ui('#hub-chat')).toBeVisible();
    await expect(ui('#hub-recipient')).toHaveValue(host);
    await expect(ui('#hub-mode')).toHaveValue('local');
    await ui('#hub-close').click();
    await ui('#health-button').click();
    await expect(ui('.ah-row')).toHaveCount(2);
    await expect(ui('#sync-sessions')).toBeEnabled();
    await ui('[data-alert]').click();
    await expect(ui('.ah-row')).toHaveCount(1);
    await expect(ui('.ah-row')).toContainText('测试成员');
    await ui('#dialog-close').click();

    await ui('#network-button').click();
    await expect(ui('#hub-host')).toHaveValue(host);
    await expect(ui('.hub-invite')).toBeDisabled();
    await ui('#hub-link').fill('https://muse.ai.invalid/network/invalid');
    await ui('.hub-invite').click();
    await expect(ui('#hub-feedback')).toContainText('请粘贴完整');
    assert.equal(await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows().length), 1);
    const invite = 'https://muse.ai/network/invite?test=offline-only';
    await ui('#hub-link').fill(invite);
    const [popup] = await Promise.all([app.waitForEvent('window', { timeout:7000 }), ui('.hub-invite').click()]);
    await expect(popup.locator('#offline')).toContainText('offline fixture');
    assert.equal(popup.url(), invite);
    const same = await app.evaluate(({ BrowserWindow, session }, [url, peerPath, hostPath]) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === url);
      return win && win.webContents.session === session.fromPath(peerPath) &&
        win.webContents.session !== session.fromPath(hostPath);
    }, [invite, path.join(root,'profiles',peer), path.join(root,'profiles',host)]);
    assert.equal(same, true);
    await expect(ui('#hub-peers')).toContainText('待确认');
    await expect(ui('#hub-summary')).toContainText('0 / 1');
    await ui('#hub-peers').getByText('标记已互联', { exact:true }).click();
    await expect(ui('#hub-summary')).toContainText('1 / 1');
    const record = fs.readFileSync(path.join(root,'network-contacts.json'), 'utf8');
    assert.equal(record.includes('offline-only'), false);
    assert.equal(JSON.parse(record)[0].status, 'confirmed');
    await ui('#hub-close').click();
    await ui('#network-button').click();
    await expect(ui('#hub-link')).toHaveValue('');
    await expect(ui('#hub-peers')).toContainText('手动确认');
    await ui('#hub-peers').getByText('清除标记', {exact:true}).click();
    await expect(ui('#hub-summary')).toContainText('0 / 1');

    await ui('#hub-peers').getByText('对话', {exact:true}).click();
    await expect(ui('#hub-recipient')).toHaveValue(peer);
    await ui('#hub-prompt').fill('离线消息');
    await ui('#hub-recipient').selectOption(host);
    await expect(ui('#hub-prompt')).toHaveValue('');
    await ui('#hub-recipient').selectOption(peer);
    await expect(ui('#hub-prompt')).toHaveValue('离线消息');
    await ui('#hub-send').click();
    await expect(ui('#hub-thread')).toContainText('离线消息');
    const after = await state();
    assert.equal(after.activeId, host);
    assert.equal(after.tasks.find(t => t.id === held.id).status, 'ready');
    assert.deepEqual(after.tasks.filter(t => t.source === 'manager-chat').map(t => [t.accountId, t.status, t.prompt]),
      [[peer,'pending','离线消息']]);
    await ui('#hub-prompt').fill('不应重复发送');
    await expect(ui('#hub-send')).toBeDisabled();
    await expect(ui('#hub-destination')).toContainText('执行记录');
    await ui('#hub-execution-log').click();
    await expect(ui('#network-hub')).toBeHidden();
    await expect(ui('#task-panel')).toBeVisible();
    await expect(ui('#task-filter')).toHaveValue(peer);
    await expect(ui('#task-list')).toContainText('离线消息');
    await ui('#task-back').click();
    await expect(ui('#task-panel')).toBeHidden();
    await expect(ui('#active-name')).toHaveText('诸葛');
    await ui('#network-button').click();
    await ui('#hub-chat-tab').click();
    await expect(ui('#hub-recipient')).toHaveValue(peer);
    await expect(ui('#hub-prompt')).toHaveValue('不应重复发送');
    await expect(ui('#hub-send')).toBeDisabled();
    assert.deepEqual((await state()).tasks, after.tasks);

    await ui('#hub-mode').selectOption('direct');
    await expect(ui('#hub-execution-log')).toBeHidden();
    await ui('#hub-port').fill(String(bridge.server.address().port));
    await ui('#hub-token').fill(bridge.token);
    await ui('#hub-connect').click();
    await expect(ui('#hub-recipient option')).toHaveCount(1);
    await expect(ui('#hub-recipient')).toHaveValue(bridge.account.account_uuid);
    await expect(ui('#hub-token')).toHaveValue('');
    await ui('#hub-prompt').fill('协议测试');
    await ui('#hub-send').click();
    await expect(ui('#hub-thread')).toContainText('本机模拟回复');
    assert.deepEqual(bridge.calls.filter(c => c.name === 'diehao_start_task').map(c => c.arguments),
      [{account_uuid:bridge.account.account_uuid, provider_id:'muse', prompt:'协议测试'}]);
    assert.equal(bridge.calls.find(c => c.name === 'diehao_get_task').arguments.task_id, bridge.task.task_id);
    await ui('#hub-disconnect').click();
    await expect(ui('#hub-thread')).not.toContainText('本机模拟回复');
    assert.deepEqual((await state()).tasks, after.tasks);
    await ui('#hub-close').click();
    await ui('#quick-chat').click();
    await expect(ui('#chat-title')).toContainText('诸葛');
    await expect(ui('#chat-input')).toHaveValue('');
    await expect(ui('#chat-timeline')).not.toContainText('本机模拟回复');
    await expect(ui('#chat-timeline')).not.toContainText('离线消息');
    await expect(ui('#network-hub')).toBeHidden();
    await ui('#chat-back').click();
    await ui('#health-button').click();
    await ui('#sync-sessions').click();
    await expect(ui('.ah-summary')).toContainText('本机检测到登录记录');
    await expect(ui('#sync-sessions')).toBeEnabled();
    assert.deepEqual((await state()).tasks, after.tasks);
    assert.deepEqual(errors, []);
    console.log('PASS: isolated health, invitations, per-account session, manual records, queued chat, execution log, preserved drafts and loopback MCP.');
  } finally {
    try { if (app) await app.close(); }
    finally {
      bridge.server.close();
      fs.rmSync(temp, {recursive:true, force:true, maxRetries:5, retryDelay:250});
    }
  }
})().catch(error => { console.error(error); process.exitCode=1; });
