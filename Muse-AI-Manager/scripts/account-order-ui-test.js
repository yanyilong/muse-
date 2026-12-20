'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { Store } = require('../src/store');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-account-order-ui-'));
  let browser;
  try {
    let store = new Store(root);
    const a = store.add({ name: '账号甲', profile: { role: '诸葛' } });
    const b = store.add({ name: '账号乙', profile: { role: '皮匠1' } });
    const c = store.add({ name: '账号丙', profile: { role: '皮匠2' } });
    store.select(b.id);
    const initial = store.get();
    const calls = [], errors = [];
    browser = await chromium.launch({headless:true,...(process.env.MUSE_TEST_CHROMIUM ? { executablePath: process.env.MUSE_TEST_CHROMIUM } : {}),args:['--no-sandbox']});
    const page = await browser.newPage();
    page.on('pageerror', err => errors.push(err.message));
    await page.exposeFunction('mockMuseCall', (action, data) => {
      calls.push({ action, data });
      if (action === 'account-display-reorder') store.reorderAccountDisplay(data);
      return { ok:true, data:store.get() };
    });
    await page.addInitScript(() => {
      window.muse = { call:(...args)=>window.mockMuseCall(...args), onState:()=>{}, onPage:()=>{}, onNotice:()=>{} };
    });
    await page.goto(pathToFileURL(path.join(__dirname, '../src/index.html')).href);
    const row = id => page.locator(`.account-row[data-id="${id}"]`);
    const order = async ids => {
      await page.waitForFunction(x => Array.from(document.querySelectorAll('.account-row'), el => el.dataset.id).join(',') === x.join(','), ids);
      assert.equal(await page.locator('.account-row.active').getAttribute('data-id'), b.id);
    };
    await order([a.id, b.id, c.id]);
    const bounds = await row(c.id).boundingBox();
    await row(a.id).locator('.account-order').dragTo(row(c.id), { targetPosition: { x: Math.floor(bounds.width / 2), y: bounds.height - 8 } });
    await order([b.id, c.id, a.id]);
    assert.deepEqual(calls.find(x => x.action === 'account-display-reorder')?.data, [b.id, c.id, a.id]);
    await row(a.id).locator('.account-order').press('ArrowUp');
    await order([b.id, a.id, c.id]);
    assert.equal(await page.locator(':focus').getAttribute('aria-label'), '排序 账号甲：按上键或下键移动');
    await page.locator('#search').fill('账号甲');
    assert.equal(await page.locator('.account-order').count(), 0);
    assert.deepEqual(await page.locator('.account-name').allTextContents(), ['账号甲']);
    await page.locator('#search').clear();
    await order([b.id, a.id, c.id]);
    store = new Store(root);
    await page.reload();
    await order([b.id, a.id, c.id]);
    assert.deepEqual(store.get().accounts, initial.accounts);
    assert.equal(store.get().activeId, initial.activeId);
    assert.equal(calls.filter(x => x.action === 'account-display-reorder').length, 2);
    assert.equal(calls.filter(x => x.action === 'select').length, 0);
    assert.deepEqual(errors, []);
    console.log('PASS: real Chromium drag, keyboard, search guard, active account, file-backed restart (mock Electron IPC).');
  } finally { if (browser) await browser.close(); fs.rmSync(root, { recursive:true, force:true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
