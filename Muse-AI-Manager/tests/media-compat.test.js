'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/store');
const { LocalAPI } = require('../src/local-api');
const {
  buildVideoPrompt,
  buildImagePrompt,
  sniffMime,
  prepareReferenceFiles,
  cleanupTempDir,
  pickMatchingAttachment,
  mediaStatusPending,
  mediaRefusalText,
  serveMediaFile
} = require('../src/media-adapter');
const { parseQuotaText } = require('../src/quota-adapter');
const { createMuse2ApiCompat } = require('../src/muse2api-compat');
const { wirePrompt } = require('../src/response-adapter');
const { inspectMuseSessionCookies } = require('../src/session-check');

test('inspectMuseSessionCookies detects valid, expired, and missing hatch_sess without leaking values', () => {
  const now = 1_800_000_000;
  const valid = inspectMuseSessionCookies([
    { name: 'hatch_sess', value: 'secret-jwt-token', domain: '.muse.ai', expirationDate: now + 3600 },
    { name: 'hatch_vml', value: 'v1:xxx', domain: 'muse.ai', expirationDate: now + 7200 }
  ], now);
  assert.equal(valid.loggedIn, true);
  assert.equal(valid.hasHatchSess, true);
  assert.equal(valid.expired, false);
  assert.equal(JSON.stringify(valid).includes('secret-jwt-token'), false);

  const expired = inspectMuseSessionCookies([
    { name: 'hatch_sess', value: 'old', domain: '.muse.ai', expirationDate: now - 10 }
  ], now);
  assert.equal(expired.loggedIn, false);
  assert.equal(expired.expired, true);

  const missing = inspectMuseSessionCookies([
    { name: 'datr', value: '123', domain: '.muse.ai' }
  ], now);
  assert.equal(missing.loggedIn, false);
  assert.equal(missing.hasHatchSess, false);
});

const fakeEncryption = {
  isEncryptionAvailable: () => true,
  encryptString: s => Buffer.from(s, 'utf8'),
  decryptString: b => b.toString('utf8')
};

test('buildVideoPrompt & buildImagePrompt format aspect ratios and references cleanly', () => {
  const v916 = buildVideoPrompt({ prompt: 'a cat running on neon street', duration: 8, aspectRatio: '9:16' });
  assert.match(v916, /9:16/);
  assert.match(v916, /8 秒/);
  assert.match(v916, /a cat running on neon street/);

  const vRef = buildVideoPrompt({ prompt: 'animate @图1', duration: 6, size: '16:9', refKinds: ['image', 'video'] });
  assert.match(vRef, /1 个图片、1 个视频/);
  assert.match(vRef, /\[图1\]、\[视频1\]/);

  const img = buildImagePrompt({ prompt: 'cyberpunk owl', size: '1:1' });
  assert.match(img, /1:1/);
  assert.match(img, /cyberpunk owl/);

  assert.equal(wirePrompt({ id: '1', kind: 'video', mode: 'execute', prompt: v916 }), v916);
});

test('pickMatchingAttachment rejects cover img when video expected', () => {
  const onlyCover = [{ tid: 'hatch-chat-attachment-presentation-video', hasVideo: false, hasImg: true, src: 'https://muse.ai/cover.webp', vSrc: '', iSrc: 'https://muse.ai/cover.webp', w: 640, h: 360 }];
  assert.equal(pickMatchingAttachment(onlyCover, { expect: 'video' }), null);

  const realVideo = [{ tid: 'hatch-chat-attachment-presentation-video', hasVideo: true, hasImg: true, src: 'https://muse.ai/cover.webp', vSrc: 'blob:https://muse.ai/clip-1', iSrc: 'https://muse.ai/cover.webp', w: 1280, h: 720 }];
  const hit = pickMatchingAttachment(realVideo, { expect: 'video' });
  assert.equal(hit.selectedSrc, 'blob:https://muse.ai/clip-1');
  assert.equal(pickMatchingAttachment(realVideo, { expect: 'video', baselineSources: new Set(['blob:https://muse.ai/clip-1']) }), null);
});

test('mediaStatusPending and mediaRefusalText classify responses accurately', () => {
  assert.equal(mediaStatusPending('视频已生成，请查收'), true);
  assert.equal(mediaStatusPending('视频生成失败，地区不支持'), false);
  assert.match(mediaRefusalText('视频没生成成功，当前地区不支持视频功能', 'video'), /地区不支持/);
  assert.equal(mediaRefusalText('一切正常，正在渲染中', 'video'), '');
});

test('parseQuotaText parses English and Chinese usage dialogs', () => {
  const zh = parseQuotaText('设置\n用量\n免费计划\n每周限额将于 11月18日 重置\n已使用 40%\n额外词元\n已使用 5% (剩余 309 亿个词元)\n永不过期\n语言\n中文');
  assert.equal(zh.found, true);
  assert.equal(zh.weekly_used_pct, 40);
  assert.equal(zh.weekly_reset, '11月18日');
  assert.equal(zh.extra_used_pct, 5);
  assert.equal(zh.extra_left, '剩余 309 亿个词元');
  assert.equal(zh.extra_expires, 'never');

  const en = parseQuotaText('Usage\nFree plan\nWeekly limit resets on Nov 25\n25% used\nLanguage');
  assert.equal(en.found, true);
  assert.equal(en.weekly_used_pct, 25);
  assert.equal(en.weekly_reset, 'Nov 25');

  const empty = parseQuotaText('Free plan');
  assert.equal(empty.found, false);
});

test('prepareReferenceFiles sniffs magic bytes and cleans temp directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-ref-test-'));
  try {
    const pngHeader = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D]);
    assert.equal(sniffMime(pngHeader), 'image/png');
    const dataUrl = `data:image/png;base64,${pngHeader.toString('base64')}`;
    const prepared = prepareReferenceFiles([dataUrl], { tempRoot: dir });
    assert.equal(prepared.paths.length, 1);
    assert.equal(prepared.kinds[0], 'image');
    assert.equal(fs.existsSync(prepared.paths[0]), true);
    cleanupTempDir(prepared.tempDir);
    assert.equal(fs.existsSync(prepared.tempDir), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('muse2api compat API mirrors accounts safely, protects delete, and streams Range media', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-compat-test-'));
  const mediaDir = path.join(dir, 'generated-media');
  fs.mkdirSync(mediaDir, { recursive: true });
  const sampleMp4 = path.join(mediaDir, 'sample-clip.mp4');
  fs.writeFileSync(sampleMp4, Buffer.from('0123456789abcdef'));

  const store = new Store(dir);
  const acc = store.add({ name: '老号 01', note: '主账号' });
  store.update(acc.id, { confirmed: true, quota: { found: true, weekly_used_pct: 30, weekly_reset: '11月30日' } });

  const compat = createMuse2ApiCompat({
    getState: () => store.get(),
    getVersion: () => '1.4.0',
    mediaDir,
    createMediaTask: opts => {
      const t = store.addTask({
        accountId: acc.id,
        title: '视频任务',
        prompt: opts.prompt,
        kind: opts.kind,
        source: opts.source,
        mode: 'execute'
      });
      store.updateTask(t.id, { status: 'completed', progress: 100, mediaResult: { filename: 'sample-clip.mp4', bytes: 16, kind: 'video' } });
      return store.task(t.id);
    },
    getTask: id => store.task(id),
    observeAccount: async () => ({ state: 'ready', composerAvailable: true, title: 'Muse' }),
    keepaliveAccount: async id => ({ accountId: id }),
    checkQuota: async () => ({ found: true, weekly_used_pct: 30, weekly_reset: '11月30日' }),
    waitTaskCompletion: async id => store.task(id)
  });

  const api = new LocalAPI({
    root: dir,
    encryption: fakeEncryption,
    dispatch: async (_m, route) => {
      if (route === '/v1/status') return { ok: true, version: '1.4.0' };
      throw Object.assign(new Error('not found'), { status: 404 });
    },
    rawDispatch: async (req, res, url, body) => {
      if (url.pathname.startsWith('/compat/muse2api')) return compat(req, res, url.pathname, body);
      const m = url.pathname.match(/^\/v1\/media\/file\/([^/?#]+)$/i);
      if (m) return serveMediaFile(req, res, mediaDir, decodeURIComponent(m[1]));
    }
  });

  const port = 19000 + Math.floor(Math.random() * 5000);
  await api.start(port);
  const key = api.getKey();
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  try {
    // Health
    const h = await fetch(`http://127.0.0.1:${port}/compat/muse2api/healthz`, { headers });
    assert.equal(h.status, 200);
    assert.equal((await h.json()).engine, 'muse-ai-manager');

    // Accounts mirror (no cookies!)
    const aRes = await fetch(`http://127.0.0.1:${port}/compat/muse2api/admin/accounts`, { headers });
    assert.equal(aRes.status, 200);
    const aBody = await aRes.json();
    assert.equal(aBody.accounts.length, 1);
    assert.equal(aBody.accounts[0].id, acc.id);
    assert.equal('cookies' in aBody.accounts[0], false);
    assert.equal(JSON.stringify(aBody).includes('hatch_sess'), false);

    // Account add & delete strictly blocked (protect 10 real accounts)
    const addRes = await fetch(`http://127.0.0.1:${port}/compat/muse2api/admin/accounts`, { method: 'POST', headers, body: JSON.stringify({ label: 'x', cookie_header: 'hatch_sess=123' }) });
    assert.equal(addRes.status, 403);
    const delRes = await fetch(`http://127.0.0.1:${port}/compat/muse2api/admin/accounts/${acc.id}`, { method: 'DELETE', headers });
    assert.equal(delRes.status, 403);
    assert.equal(store.get().accounts.length, 1);

    // Create & get video task
    const vRes = await fetch(`http://127.0.0.1:${port}/compat/muse2api/v1/videos`, { method: 'POST', headers, body: JSON.stringify({ prompt: 'ocean waves', duration: 6, size: '16:9' }) });
    assert.equal(vRes.status, 200);
    const vTask = await vRes.json();
    assert.equal(vTask.status, 'completed');
    assert.equal(vTask.url, '/v1/media/sample-clip.mp4');

    // Range media download
    const rRes = await fetch(`http://127.0.0.1:${port}/compat/muse2api${vTask.url}`, { headers: { Authorization: `Bearer ${key}`, Range: 'bytes=2-5' } });
    assert.equal(rRes.status, 206);
    assert.equal(await rRes.text(), '2345');

    // Path traversal blocked
    const badRes = await fetch(`http://127.0.0.1:${port}/compat/muse2api/v1/media/..%2Faccounts.json`, { headers });
    assert.equal(badRes.status, 400);

    // Standard /v1/status envelope intact
    const stdRes = await fetch(`http://127.0.0.1:${port}/v1/status`, { headers });
    assert.equal(stdRes.status, 200);
    const stdBody = await stdRes.json();
    assert.equal(stdBody.ok, true);
    assert.equal(stdBody.data.version, '1.4.0');
  } finally {
    await api.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
