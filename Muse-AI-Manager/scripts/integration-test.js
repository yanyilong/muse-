'use strict';
const { _electron: electron, expect } = require('playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const project = path.resolve(__dirname, '..');
const testRoot = path.resolve(project, '../../work/integration-profile');
const shots = path.resolve(project, '../verification');
fs.mkdirSync(testRoot, { recursive: true }); fs.mkdirSync(shots, { recursive: true });
// Each run receives a new isolated profile; never use a real user account.
const dataRoot = path.join(testRoot, String(Date.now()));
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html><head><title>登录态验证页</title></head><body style="background:#171a1d;color:#e2e9e6;font:16px Segoe UI;padding:48px"><h1>登录态验证页（本地测试）</h1><p>此页面仅用于验证隔离与恢复，并非 Muse 官网。</p><button onclick="window.open(\'/popup\',\'auth-test\')">打开验证窗口</button></body></html>');
});
let app;
async function launch(url) {
  const env = { ...process.env, MUSE_TEST_DATA: dataRoot, MUSE_TEST_URL: url };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ args: [project], env });
  const page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('#add-account')).toBeEnabled(); return page;
}
async function api(page, action, data) { const r = await page.evaluate(async ({ action, data }) => window.muse.call(action, data), { action, data }); assertOK(r); return r.data; }
function assertOK(r) { if (!r.ok) throw new Error(r.error); }
async function remote(code) {
  return app.evaluate(async ({ webContents }, code) => {
    const wc = webContents.getAllWebContents().find(w => w.getURL().startsWith('http://127.0.0.1:') && !w.getURL().includes('/popup') && w.isFocused());
    const fallback = webContents.getAllWebContents().find(w => w.getURL().startsWith('http://127.0.0.1:') && !w.getURL().includes('/popup'));
    if (!wc && !fallback) throw new Error('Missing test browser');
    return (wc || fallback).executeJavaScript(code);
  }, code);
}
async function byAccount(id, code) {
  await expect.poll(() => app.evaluate(({ webContents }, id) => webContents.getAllWebContents().some(w => w.session.storagePath?.endsWith(id) && w.getURL().startsWith('http://127.0.0.1:')), id), { timeout: 15000 }).toBe(true);
  return app.evaluate(async ({ webContents }, { id, code }) => {
    const wc = webContents.getAllWebContents().find(w => w.session.storagePath?.endsWith(id) && w.getURL().startsWith('http://127.0.0.1:') && !w.getURL().includes('/popup'));
    if (!wc) throw new Error('Missing account view');
    if (wc.isLoading()) await new Promise(resolve => wc.once('did-stop-loading', resolve));
    return wc.executeJavaScript(code);
  }, { id, code });
}
async function shutdown() {
  const process = app.process(); await app.evaluate(({ app }) => app.quit());
  await new Promise((resolve, reject) => { if (process.exitCode !== null) return resolve(); const timer = setTimeout(() => reject(new Error('Shutdown timed out')), 30000); process.once('exit', () => { clearTimeout(timer); resolve(); }); });
  app = null;
}
async function createAccount(page, name) {
  await page.locator('#add-account').click(); await page.locator('#account-name-input').fill(name); await page.locator('#confirm').click();
  await expect(page.locator('#dialog')).not.toBeVisible(); await expect(page.locator('#active-name')).toHaveText(name);
  return (await api(page, 'state')).activeId;
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    let page = await launch(url);
    await page.screenshot({ path: path.join(shots, '01-welcome.png') });
    const first = await createAccount(page, '主账号');
    await byAccount(first, `document.cookie='session_marker=first-account; Path=/; SameSite=Lax'; document.cookie='durable_marker=first-durable; Max-Age=86400; Path=/'; localStorage.setItem('identity','first-account'); window.sessionStorage.setItem('tabOnly','not-a-login-test'); 'ready';`);
    await byAccount(first, `new Promise((resolve,reject)=>{const r=indexedDB.open('login-test',1);r.onupgradeneeded=()=>r.result.createObjectStore('tokens');r.onsuccess=()=>{const db=r.result,t=db.transaction('tokens','readwrite');t.objectStore('tokens').put('first-idb','identity');t.oncomplete=()=>{db.close();resolve(true)};t.onerror=reject};r.onerror=reject})`);
    await app.evaluate(async ({ session }, profile) => session.fromPath(profile).cookies.set({ url: 'https://auth.muse-test.example/', name: '__Host-test-auth', value: 'secure-httpOnly-fixture', path: '/', secure: true, httpOnly: true, sameSite: 'no_restriction' }), path.join(dataRoot, 'profiles', first));
    await api(page, 'save');
    const second = await createAccount(page, '创作账号');
    const clean = await byAccount(second, `({cookies:document.cookie, identity:localStorage.getItem('identity')})`);
    if (clean.cookies || clean.identity) throw new Error('Second account inherited first account data');
    await byAccount(second, `document.cookie='session_marker=second-account; Path=/; SameSite=Lax'; localStorage.setItem('identity','second-account'); true`);
    await api(page, 'save');
    await api(page, 'select', first);
    const isolation = await byAccount(first, `({cookies:document.cookie,identity:localStorage.getItem('identity'),bridge:typeof window.muse,node:typeof require})`);
    if (!isolation.cookies.includes('first-account') || isolation.identity !== 'first-account' || isolation.bridge !== 'undefined' || isolation.node !== 'undefined') throw new Error('Account isolation or remote privilege check failed');
    await page.locator('.account-row.active .account-edit').click();
    await page.locator('#account-name-input').fill('主账号 · 已保存'); await page.locator('#account-confirmed').check(); await page.locator('#confirm').click();
    await expect(page.locator('#active-name')).toHaveText('主账号 · 已保存');
    await page.locator('#tools-button').click(); await page.locator('#add-prompt').click(); await page.locator('#prompt-title').fill('整理方案'); await page.locator('#prompt-body').fill('请给出三个创意方案'); await page.locator('#confirm').click();
    await page.locator('#tools-button').click(); await expect(page.locator('.prompt-copy')).toHaveText('整理方案'); await page.locator('.prompt-copy').click();
    const clipboard = await app.evaluate(({ clipboard }) => clipboard.readText()); if (clipboard !== '请给出三个创意方案') throw new Error('Prompt copying failed');
    await page.locator('#search').fill('不存在的账号'); await expect(page.locator('.list-empty')).toContainText('没有匹配'); await page.locator('#search').fill('');
    await page.locator('#settings').click(); await page.locator('#website-input').fill('javascript:alert(1)'); await page.locator('#confirm').click(); await expect(page.locator('#dialog-error')).toBeVisible(); await page.locator('#cancel').click();
    await expect(page.locator('#dialog')).not.toBeVisible();
    await page.screenshot({ path: path.join(shots, '02-accounts-desktop.png') });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(940, 700));
    await page.screenshot({ path: path.join(shots, '03-accounts-compact.png') });
    // OAuth-style popup inherits exactly the parent account session.
    const newWindow = app.waitForEvent('window', { timeout: 10000 });
    await byAccount(first, `window.open('/popup','auth-test'); true`);
    const popup = await newWindow;
    await popup.waitForLoadState('domcontentloaded');
    const popupSession = await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find(w => w.getURL().includes('/popup'));
      return wc ? wc.session.storagePath : null;
    });
    if (!popupSession?.endsWith(first)) throw new Error('Login popup did not inherit account session');
    if (popup) await popup.close();
    const vault = fs.readFileSync(path.join(dataRoot, 'vault', first + '.bin'));
    if (vault.includes(Buffer.from('first-account'))) throw new Error('Cookie vault contains plaintext login data');
    await shutdown();
    page = await launch(url);
    await expect(page.locator('#active-name')).toHaveText('主账号 · 已保存');
    const restored = await byAccount(first, `({cookies:document.cookie,identity:localStorage.getItem('identity')})`);
    if (!restored.cookies.includes('session_marker=first-account') || !restored.cookies.includes('first-durable') || restored.identity !== 'first-account') throw new Error('Cookie/localStorage restart recovery failed');
    const idb = await byAccount(first, `new Promise((resolve,reject)=>{const r=indexedDB.open('login-test',1);r.onsuccess=()=>{const db=r.result,t=db.transaction('tokens');const g=t.objectStore('tokens').get('identity');g.onsuccess=()=>{resolve(g.result);db.close()};g.onerror=reject};r.onerror=reject})`);
    if (idb !== 'first-idb') throw new Error('IndexedDB did not persist');
    const secureCookies = await app.evaluate(async ({ session }, profile) => session.fromPath(profile).cookies.get({ domain: 'auth.muse-test.example' }), path.join(dataRoot, 'profiles', first));
    if (!secureCookies.some(c => c.name === '__Host-test-auth' && c.value === 'secure-httpOnly-fixture' && c.secure && c.httpOnly && c.sameSite === 'no_restriction')) throw new Error('Secure HttpOnly authentication cookie did not recover');
    await api(page, 'select', second);
    const restoredSecond = await byAccount(second, `({cookies:document.cookie,identity:localStorage.getItem('identity')})`);
    if (!restoredSecond.cookies.includes('second-account') || restoredSecond.identity !== 'second-account') throw new Error('Second account restart recovery failed');
    await byAccount(second, `document.cookie='session_marker=; Max-Age=0; Path=/'; true`);
    await api(page, 'save'); await shutdown(); page = await launch(url);
    const afterLogout = await byAccount(second, `document.cookie`);
    if (afterLogout.includes('session_marker')) throw new Error('Logged-out cookie was resurrected from vault');
    // Verify nested UI dialog deletion: Edit Account -> Delete Account must keep WebContentsView hidden and complete cleanly.
    await api(page, 'select', first);
    await page.locator('.account-row.active .account-edit').click();
    await expect(page.locator('#dialog')).toBeVisible();
    await page.locator('#dialog .danger-link').click();
    await expect(page.locator('#dialog-title')).toHaveText('删除账号');
    await new Promise(r => setTimeout(r, 200));
    const anyViewVisibleDuringDeleteDialog = await app.evaluate(({ BrowserWindow }) => {
      const mainWin = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('file:'));
      return mainWin.contentView.children.some(v => typeof v.getVisible === 'function' && v.getVisible());
    });
    if (anyViewVisibleDuringDeleteDialog) throw new Error('WebContentsView covered the delete confirmation dialog');
    await page.locator('#confirm').click();
    await expect(page.locator('#dialog')).not.toBeVisible({ timeout: 15000 });
    if (fs.existsSync(path.join(dataRoot, 'vault', first + '.bin'))) throw new Error('Deleted account vault still exists');
    const deletion = await app.evaluate(async ({ session }, profile) => { const s = session.fromPath(profile); return (await s.cookies.get({})).length; }, path.join(dataRoot, 'profiles', first));
    if (deletion !== 0) throw new Error('Deleted account cookies remain');
    if ((await api(page, 'state')).accounts.length !== 1) throw new Error('Account deletion failed');
    await shutdown();
    const report = { passed: true, date: new Date().toISOString(), tests: ['独立 Cookie / LocalStorage', 'IndexedDB 持久化', '会话 Cookie 跨重启恢复', '持久 Cookie 跨重启恢复', 'Secure / HttpOnly / SameSite=None Cookie 恢复', '退出登录后不复活旧 Cookie', '两个账号独立恢复', '账号重命名与手动标记', '搜索', '指令复制', '危险网址拒绝', '登录弹窗隔离', 'Cookie 备份无明文', '网页无 Node / 管理器权限', '账号删除清理', '正常退出写入'], limitation: '本地登录态测试，不包含用户真实 Muse 登录。', screenshots: ['01-welcome.png', '02-accounts-desktop.png', '03-accounts-compact.png'] };
    fs.writeFileSync(path.join(shots, 'test-report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  } finally { if (app) await app.close().catch(() => {}); server.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
