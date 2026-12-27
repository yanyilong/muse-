'use strict';
const { _electron: electron, expect } = require('playwright/test');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const project = path.resolve(__dirname, '..');
const root = path.resolve(project, '../../work/automation-test', String(Date.now()));
const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><html><body><textarea id="prompt"></textarea><button id="send" onclick="localStorage.setItem(\'sent\',String(Number(localStorage.getItem(\'sent\')||0)+1));localStorage.setItem(\'lastPrompt\',document.querySelector(\'#prompt\').value)">发送本地测试</button></body></html>'); });
let app, page, client, base, token;
async function ipc(action, data) { const r = await page.evaluate(async ({ action, data }) => window.muse.call(action, data), { action, data }); if (!r.ok) throw new Error(r.error); return r.data; }
async function api(method, route, data) { const r = await fetch(base + route, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) }); const body = await r.json(); if (!r.ok || !body.ok) throw new Error(body.error); return body.data; }
async function launch(url) { const env = { ...process.env, MUSE_TEST_DATA: root, MUSE_TEST_URL: url }; delete env.ELECTRON_RUN_AS_NODE; app = await electron.launch({ args: [project], env }); page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded'); await expect(page.locator('#add-account')).toBeEnabled(); }
async function getRemote(id, code) { return app.evaluate(async ({ webContents }, { id, code }) => { const wc = webContents.getAllWebContents().find(w => w.session.storagePath?.endsWith(id)); if (!wc) throw new Error('missing view'); return wc.executeJavaScript(code); }, { id, code }); }
async function waitTask(id, status) { await expect.poll(async () => (await api('GET', '/tasks/' + id)).status, { timeout: 25000 }).toBe(status); }
async function freePort() { const s = net.createServer(); await new Promise(resolve => s.listen(0, '127.0.0.1', resolve)); const port = s.address().port; await new Promise(resolve => s.close(resolve)); return port; }
function mcpClient() {
  const pending = new Map(); let nextId = 1;
  const process = spawn(global.process.execPath, [path.join(project, 'bridge/muse-manager-mcp.mjs')], { env: { ...global.process.env, MUSE_MANAGER_URL: base + '/', MUSE_MANAGER_TOKEN: token }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  readline.createInterface({ input: process.stdout }).on('line', line => { const m = JSON.parse(line), waiter = pending.get(m.id); if (waiter) { clearTimeout(waiter.timer); pending.delete(m.id); waiter.resolve(m); } });
  return { process, send(method, params) { const id = nextId++; return new Promise((resolve, reject) => { const timer = setTimeout(() => { pending.delete(id); reject(new Error('MCP response timeout')); }, 10000); pending.set(id, { resolve, timer }); process.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); }); } };
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const url = `http://127.0.0.1:${server.address().port}/`; const port = await freePort(); base = `http://127.0.0.1:${port}/v1`;
  try {
    await launch(url); const first = (await ipc('add', { name: '自动化验证账号' })).activeId;
    await ipc('settings', { automation: { enabled: true, port, allowSubmit: false } }); await ipc('copy-api-key'); token = await app.evaluate(({ clipboard }) => clipboard.readText());
    const unauthorized = await fetch(base + '/accounts'); if (unauthorized.status !== 401) throw new Error('Missing-token client was accepted');
    const forbidden = await fetch(base + '/accounts', { headers: { Authorization: 'Bearer ' + token, Origin: 'https://evil.example' } }); if (forbidden.status !== 403) throw new Error('Browser-origin client was accepted');
    if ((await api('GET', '/accounts')).length !== 1) throw new Error('API account listing failed');
    const prepare = await api('POST', '/tasks', { accountId: first, prompt: '本地准备任务' }); await waitTask(prepare.id, 'needs_attention');
    await api('PATCH', '/platforms/muse', { adapter: { composerSelector: '#prompt', submitSelector: '#send' } }); await api('POST', '/tasks/' + prepare.id + '/retry', {}); await waitTask(prepare.id, 'ready');
    if ((await getRemote(first, `document.querySelector('#prompt').value`)) !== '本地准备任务') throw new Error('Preparation did not fill prompt');
    if ((await getRemote(first, `localStorage.getItem('sent')`)) !== null) throw new Error('Preparation sent a task');
    await api('POST', '/tasks/' + prepare.id + '/complete', { result: '本地草稿已确认' });
    const denied = await api('POST', '/tasks', { accountId: first, prompt: '不应发送', mode: 'submit' }); await waitTask(denied.id, 'needs_attention');
    if ((await getRemote(first, `localStorage.getItem('sent')`)) !== null) throw new Error('Disabled auto-submit was bypassed');
    await api('POST', '/tasks/' + denied.id + '/complete', { result: '已核对自动提交开关拦截' });
    await ipc('settings', { automation: { enabled: true, port, allowSubmit: true } });
    const submit = await api('POST', '/tasks', { accountId: first, prompt: '本地自动提交任务', mode: 'submit' }); await waitTask(submit.id, 'submitted');
    if ((await getRemote(first, `localStorage.getItem('sent')`)) !== '1') throw new Error('Auto-submit did not send exactly once');
    if ((await api('GET', '/tasks/' + submit.id)).status === 'completed') throw new Error('Submission was falsely marked completed');
    await api('POST', '/tasks/' + submit.id + '/complete', { result: '已在本地测试页验证发送' });
    const later = await api('POST', '/tasks', { accountId: first, title: '未来任务', prompt: '稍后执行', scheduledAt: new Date(Date.now() + 3600000).toISOString() }); if (later.status !== 'pending') throw new Error('Scheduled task did not queue');
    const cancelled = await api('POST', '/tasks', { accountId: first, prompt: '取消验证', scheduledAt: new Date(Date.now() + 7200000).toISOString() }); await api('DELETE', '/tasks/' + cancelled.id); if ((await api('GET', '/tasks/' + cancelled.id)).status !== 'cancelled') throw new Error('Cancellation failed');
    const platform = await api('POST', '/platforms', { name: '可扩展测试网站', url }); const extra = await api('POST', '/accounts', { name: '第二网站账号', platformId: platform.id });
    await api('PATCH', '/platforms/' + platform.id, { adapter: { composerSelector: '#prompt', submitSelector: '#send' } });
    const extraTask = await api('POST', '/tasks', { accountId: extra.id, prompt: '扩展网站准备任务' }); await waitTask(extraTask.id, 'ready');
    if ((await getRemote(extra.id, `localStorage.getItem('sent')`)) !== null) throw new Error('Additional website account inherited data');
    client = mcpClient(); const init = await client.send('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'integration-test', version: '1' } }); if (!init.result?.capabilities?.tools) throw new Error('MCP initialization failed');
    const listed = await client.send('tools/list', {}); if (listed.result.tools.length < 10) throw new Error('MCP tools missing');
    const accounts = await client.send('tools/call', { name: 'list_accounts', arguments: {} }); if (accounts.result.isError || accounts.result.structuredContent.data.length !== 2) throw new Error('MCP account tool failed');
    const mcpTask = await client.send('tools/call', { name: 'create_task', arguments: { accountId: first, prompt: 'MCP 安排任务', scheduledAt: new Date(Date.now() + 10800000).toISOString() } }); if (mcpTask.result.isError || mcpTask.result.structuredContent.data.status !== 'pending') throw new Error('MCP task dispatch failed');
    client.process.stdin.end(); client = null;
    await page.locator('#tools-button').click(); await page.locator('#tasks-button').click(); await expect(page.locator('#task-panel')).toBeVisible(); await expect(page.locator('.task-row')).toHaveCount(7);
    await page.screenshot({ path: path.resolve(project, '../verification/06-task-queue.png') });
    await app.close(); app = null; await launch(url);
    await expect.poll(async () => { try { return (await api('GET', '/tasks/' + later.id)).status; } catch { return 'starting'; } }, { timeout: 15000 }).toBe('pending');
    const config = await ipc('state'); if (config.platforms.length !== 2 || config.tasks.length !== 7) throw new Error('Platform/queue persistence failed');
    if (config.tasks.find(t => t.id === submit.id).status !== 'completed') throw new Error('Task confirmation did not persist');
    await api('POST', '/accounts/' + first + '/open', {});
    await expect.poll(() => app.evaluate(({ webContents }, id) => webContents.getAllWebContents().some(w => w.session.storagePath?.endsWith(id) && !w.isLoading()), first)).toBe(true);
    if ((await getRemote(first, `localStorage.getItem('sent')`)) !== '1') throw new Error('Restart duplicated submission');
    const report = { passed: true, tests: ['本地API令牌鉴权', '拒绝网页Origin', '账号查询与创建', '网站配置可扩展', '准备任务不自动发送', '未配置适配器提示处理', '自动发送开关有效', '提交与完成状态分离', '定时排队', '取消任务', '任务/网站跨重启保存', '重启不重复提交', 'MCP初始化与工具列表', 'MCP列出账号', 'MCP分配定时任务'], limitation: '所有发送测试仅在本地测试网页中执行，未向 Muse 提交真实任务。' };
    fs.writeFileSync(path.resolve(project, '../verification/automation-test-report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  } finally { if (client) client.process.kill(); if (app) await app.close().catch(() => {}); server.close(); }
})().catch(err => { console.error(err); global.process.exitCode = 1; });
