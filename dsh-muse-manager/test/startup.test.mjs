import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { MuseClient, BridgeError } from '../lib/core.js';

async function fixture(t, handler, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'muse-startup-test-'));
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  await fs.writeFile(path.join(root, 'accounts.json'), JSON.stringify({ automation: { enabled: true, port } }));
  const client = new MuseClient({ museDataPath: root, credentialFile: path.join(root, 'unused'), pollIntervalMs: 30, startupTimeoutMs: 1000, ...options });
  client.credentials.read = async () => ({ token: 'a'.repeat(64) });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    assert.equal(path.dirname(root), os.tmpdir());
    assert.match(path.basename(root), /^muse-startup-test-/);
    await fs.rm(root, { recursive: true, force: true });
  });
  return { client, server, port };
}

test('查询账号与概览也能自动冷启动，并发调用只启动一次', async t => {
  let launches = 0;
  const { client, server, port } = await fixture(t, (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ ok: true, data: request.url.endsWith('status') ? { version: '1.3.0' } : { accounts: [{ id: 'test-account' }] } }));
  });
  client.launchManager = async () => { launches++; setTimeout(() => server.listen(port, '127.0.0.1'), 150); };
  const values = await Promise.all([client.connectedRequest('GET', 'accounts'), client.connectedRequest('GET', 'overview'), client.ensureRunning()]);
  assert.equal(launches, 1);
  assert.equal(values[0].accounts.length, 1);
  assert.equal(values[1].accounts.length, 1);
});

test('已在线时不启动；修改请求断线后不自动重放', async t => {
  let launches = 0, mutations = 0;
  const { client, server, port } = await fixture(t, (request, response) => {
    if (request.method === 'POST') { mutations++; request.socket.destroy(); return; }
    response.end(JSON.stringify({ ok: true, data: { version: '1.3.0' } }));
  });
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  client.launchManager = async () => { launches++; };
  await assert.rejects(client.connectedRequest('POST', 'tasks/batch', { requestId: 'test' }), error => error.code === 'MANAGER_OFFLINE');
  assert.equal(launches, 0);
  assert.equal(mutations, 1);
});

test('认证或配置错误不反复启动，冷启动等待有期限', async t => {
  let launches = 0;
  const { client, server, port } = await fixture(t, (_request, response) => { response.writeHead(401); response.end(); }, { startupTimeoutMs: 120 });
  client.launchManager = async () => { launches++; };
  await assert.rejects(client.ensureRunning(), error => error.code === 'MANAGER_OFFLINE');
  assert.equal(launches, 1);
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  await assert.rejects(client.ensureRunning(), error => error.code === 'TOKEN_EXPIRED');
  assert.equal(launches, 1);
  client.credentials.read = async () => { throw new BridgeError('TOKEN_REQUIRED', 'test'); };
  await assert.rejects(client.ensureRunning(), error => error.code === 'TOKEN_REQUIRED');
  assert.equal(launches, 1);
});
