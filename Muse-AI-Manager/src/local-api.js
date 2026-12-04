'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { atomicWrite } = require('./store');

class LocalAPI {
  constructor({ root, encryption, dispatch, rawDispatch = null }) {
    this.root = root;
    this.encryption = encryption;
    this.dispatch = dispatch;
    this.rawDispatch = rawDispatch;
    this.server = null;
    this.key = null;
  }
  getKey() {
    if (this.key) return this.key;
    if (!this.encryption.isEncryptionAvailable()) throw new Error('Windows 加密服务不可用，无法启用 AI 接口');
    const file = path.join(this.root, 'api-key.bin');
    this.key = fs.existsSync(file) ? this.encryption.decryptString(fs.readFileSync(file)) : randomBytes(32).toString('hex');
    if (!fs.existsSync(file)) atomicWrite(file, this.encryption.encryptString(this.key));
    return this.key;
  }
  rotateKey() { this.key = randomBytes(32).toString('hex'); atomicWrite(path.join(this.root, 'api-key.bin'), this.encryption.encryptString(this.key)); return this.key; }
  async stop() { if (this.server) { const s = this.server; this.server = null; s.closeAllConnections(); await new Promise(resolve => s.close(resolve)); } }
  async start(port) {
    if (this.server?.address()?.port === port) return;
    await this.stop(); this.getKey();
    const server = http.createServer(async (req, res) => {
      const reply = (status, data) => {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(JSON.stringify(data));
      };
      const expectedHost = `127.0.0.1:${port}`;
      if (req.headers.origin || ![expectedHost, `localhost:${port}`].includes(req.headers.host)) return reply(403, { error: 'Only local non-browser clients are allowed' });
      const token = (req.headers.authorization || '').replace(/^Bearer /i, ''); const actual = Buffer.from(token), expected = Buffer.from(this.getKey());
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return reply(401, { error: 'Bearer token required' });
      try {
        const url = new URL(req.url, `http://${expectedHost}`);
        const isCompat = url.pathname.startsWith('/compat/muse2api');
        const isRawMedia = req.method === 'GET' && url.pathname.startsWith('/v1/media/file/');
        const largeUpload = isCompat && req.method === 'POST' && /\/v1\/(videos|images)/i.test(url.pathname);
        const maxBodyBytes = largeUpload ? 120 * 1024 * 1024 : 1024 * 1024;
        const bodyTimeoutMs = largeUpload ? 60000 : 15000;

        if ((isCompat || isRawMedia) && typeof this.rawDispatch === 'function') {
          let body = {};
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            const chunks = []; let size = 0;
            const bodyDeadline = Date.now() + bodyTimeoutMs;
            for await (const chunk of req) {
              chunks.push(chunk); size += chunk.length;
              if (size > maxBodyBytes) return reply(413, { error: 'Request body too large' });
              if (Date.now() > bodyDeadline) return reply(408, { error: 'Request body timeout' });
            }
            if (size) body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          }
          await this.rawDispatch(req, res, url, body);
          return;
        }

        // Standard /v1/* JSON API (1 MiB limit, { ok, data } envelope).
        const chunks = []; let size = 0;
        const bodyDeadline = Date.now() + 15000;
        for await (const chunk of req) {
          chunks.push(chunk); size += chunk.length;
          if (size > maxBodyBytes) return reply(413, { error: 'Request body too large' });
          if (Date.now() > bodyDeadline) return reply(408, { error: 'Request body timeout' });
        }
        const data = size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        const result = await this.dispatch(req.method, url.pathname, data, url.searchParams);
        reply(200, { ok: true, data: result });
      } catch (err) {
        if (!res.headersSent) reply(err.status || 400, { ok: false, error: err.message });
      }
    });
    server.requestTimeout = 0; server.headersTimeout = 15000;
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    server.on('error', () => {}); this.server = server;
  }
}
module.exports = { LocalAPI };
