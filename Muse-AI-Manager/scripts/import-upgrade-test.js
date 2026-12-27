'use strict';
const { _electron: electron, expect } = require('playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const project = path.resolve(__dirname, '..');
const root = path.resolve(project, '../../work/import-upgrade-test', String(Date.now()));
const version = require('../package.json').version;
let app, page, child, stage = 'start';
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html><body><h1>本地导入升级验证页</h1><p>验证码测试页面</p></body></html>');
});
async function ipc(action, data) {
  const r = await page.evaluate(({ action, data }) => window.muse.call(action, data), { action, data });
  if (!r.ok) throw new Error(r.error); return r.data;
}
async function launch(url) {
  const env = { ...process.env, MUSE_TEST_DATA: root, MUSE_TEST_URL: url }; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ args: [project], env }); child = app.process(); page = await app.firstWindow();
  await expect(page.locator('#add-account')).toBeEnabled();
}
async function shutdown() {
  if (child.exitCode !== null) { app = null; return; }
  await app.evaluate(({ app }) => app.quit());
  await new Promise((resolve, reject) => {
    if (child.exitCode !== null) return resolve(); const t = setTimeout(() => reject(new Error('Shutdown timed out')), 30000);
    child.once('exit', () => { clearTimeout(t); resolve(); });
  }); app = null;
}
async function remote(id, code) {
  await expect.poll(() => app.evaluate(({ webContents }, id) => webContents.getAllWebContents().some(w => w.session.storagePath?.endsWith(id) && !w.isLoading()), id)).toBe(true);
  return app.evaluate(({ webContents }, { id, code }) => webContents.getAllWebContents().find(w => w.session.storagePath?.endsWith(id)).executeJavaScript(code), { id, code });
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const fixture = `alias+one@example.com----${url}otp?email=alias%40example.com&token=fixture-one\nother@example.com----${url}otp?email=other%40example.com&token=fixture-two`;
  try {
    stage = 'initial launch'; await launch(url);
    await page.locator('#tools-button').click(); await page.locator('#import-accounts').click(); await page.locator('#account-import-text').fill(fixture); await page.locator('#confirm').click();
    await expect(page.locator('#dialog')).not.toBeVisible();
    let s = await ipc('state'); const first = s.accounts[0].id, second = s.accounts[1].id;
    if (s.accounts[0].email !== 'alias+one@example.com' || s.accounts[0].verificationEmail !== 'alias@example.com' || !s.accounts.every(a => a.verificationConfigured)) throw new Error('Alias or link metadata missing');
    if (JSON.stringify(s).includes('fixture-one') || fs.readFileSync(path.join(root, 'accounts.json'), 'utf8').includes('fixture-one') || fs.readFileSync(path.join(root, 'account-links.bin')).includes(Buffer.from('fixture-one'))) throw new Error('Secret stored or exposed in plaintext');
    await ipc('select', first);
    await remote(first, "document.cookie='upgrade_session=account-one; Path=/'; localStorage.setItem('upgrade_identity','account-one'); true");
    await remote(first, "new Promise((resolve,reject)=>{const r=indexedDB.open('upgrade-fixture',1);r.onupgradeneeded=()=>r.result.createObjectStore('tokens');r.onsuccess=()=>{const db=r.result,t=db.transaction('tokens','readwrite');t.objectStore('tokens').put('idb-account-one','identity');t.oncomplete=()=>{db.close();resolve(true)};t.onerror=reject};r.onerror=reject})");
    await app.evaluate(({ session }, profile) => session.fromPath(profile).cookies.set({ url: 'https://upgrade-test.example/', name: 'httpOnly', value: 'fixture-httpOnly', secure: true, httpOnly: true, path: '/' }), path.join(root, 'profiles', first));
    await ipc('save');
    await ipc('update', { id: first, name: '重命名账号', note: '', confirmed: true, verificationURL: '' });
    const reimport = await ipc('import-accounts', fixture);
    s = await ipc('state');
    if (reimport.added !== 0 || reimport.updated !== 2 || s.accounts[0].id !== first || s.accounts[1].id !== second || s.accounts[0].name !== '重命名账号' || !s.accounts[0].confirmed) throw new Error('Duplicate import replaced an account or metadata');
    if (!(await remote(first, 'document.cookie')).includes('account-one')) throw new Error('Duplicate import lost session');
    await expect(page.locator('#verification')).toBeVisible();
    const pending = app.waitForEvent('window'); await page.locator('#verification').click(); const popup = await pending;
    await popup.waitForLoadState('domcontentloaded');
    if (!popup.url().includes('fixture-one')) throw new Error('Wrong verification link opened');
    const isolated = await popup.evaluate(() => ({ cookie: document.cookie, identity: localStorage.getItem('upgrade_identity'), bridge: typeof window.muse, node: typeof require }));
    if (isolated.cookie || isolated.identity || isolated.bridge !== 'undefined' || isolated.node !== 'undefined') throw new Error('Verification window inherited account data or privileges');
    await popup.evaluate(() => window.close());
    stage = 'initial shutdown'; await shutdown();
    const linksBefore = fs.readFileSync(path.join(root, 'account-links.bin'));
    const cookiesBefore = fs.readFileSync(path.join(root, 'vault', first + '.bin'));
    fs.writeFileSync(path.join(root, 'data-version.json'), JSON.stringify({ appVersion: '0.9.0', storageSchema: 1 }));
    stage = 'upgrade launch'; await launch(url); s = await ipc('state');
    const marker = JSON.parse(fs.readFileSync(path.join(root, 'data-version.json'), 'utf8'));
    const backup = marker.lastUpgradeBackup;
    if (marker.appVersion !== version || !backup || !JSON.parse(fs.readFileSync(path.join(backup, 'backup-info.json'), 'utf8')).complete) throw new Error('Upgrade backup missing');
    if (!linksBefore.equals(fs.readFileSync(path.join(backup, 'account-links.bin'))) || !cookiesBefore.equals(fs.readFileSync(path.join(backup, 'vault', first + '.bin'))) || !fs.existsSync(path.join(backup, 'profiles', first, 'Local Storage'))) throw new Error('Upgrade backup did not preserve profile and ciphertext');
    if (s.accounts[0].id !== first || s.accounts[1].id !== second || !s.accounts.every(a => a.verificationConfigured)) throw new Error('Upgrade changed account IDs or lost links');
    await ipc('select', first);
    const restored = await remote(first, '({ cookie:document.cookie, identity:localStorage.getItem("upgrade_identity") })');
    const restoredIDB = await remote(first, "new Promise((resolve,reject)=>{const r=indexedDB.open('upgrade-fixture',1);r.onsuccess=()=>{const db=r.result,t=db.transaction('tokens'),q=t.objectStore('tokens').get('identity');q.onsuccess=()=>{db.close();resolve(q.result)};q.onerror=reject};r.onerror=reject})");
    const protectedCookie = await app.evaluate(async ({ session }, profile) => (await session.fromPath(profile).cookies.get({ name: 'httpOnly' }))[0], path.join(root, 'profiles', first));
    if (!restored.cookie.includes('account-one') || restored.identity !== 'account-one' || restoredIDB !== 'idb-account-one' || protectedCookie?.value !== 'fixture-httpOnly' || !protectedCookie.httpOnly) throw new Error('Upgrade did not restore the same login state');
    stage = 'upgraded shutdown'; await shutdown(); stage = 'same-version restart'; await launch(url); await ipc('state');
    if (JSON.parse(fs.readFileSync(path.join(root, 'data-version.json'), 'utf8')).lastUpgradeBackup !== backup) throw new Error('Same version unnecessarily re-backed up');
    const report = { passed: true, version, aliasesPreserved: true, duplicateImportRetainsIdAndSession: true, encryptedLinksPersistAfterRestart: true, verificationWindowIsolated: true, completeUpgradeBackup: true, stableIdsAndCookiesAcrossUpgrade: true, localStorageAcrossUpgrade: true, indexedDBAcrossUpgrade: true, secureHttpOnlySessionCookieAcrossUpgrade: true };
    fs.writeFileSync(path.resolve(project, '../verification/import-upgrade-report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { if (app) { try { await shutdown(); } catch (err) { console.error('Cleanup:', err.message); } } server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(err => { console.error('Stage:', stage, err); process.exitCode = 1; });
