import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { CredentialStore, MuseClient } from '../lib/core.js';
import { toolNames } from '../lib/tool-names.js';
import { createRequire } from 'node:module';
const pkgVersion = createRequire(import.meta.url)('../package.json').version;

test('encrypted credentials, dynamic ports, loopback errors and native MCP wire', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-muse-test-'));
  t.after(() => { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^dsh-muse-test-/); return fs.rm(root, { recursive: true, force: true }); });
  const credentialFile = path.join(root, 'private', 'connection.dpapi');
  const token = 'a'.repeat(64), secondToken = 'b'.repeat(64);
  const store = new CredentialStore(credentialFile);
  await assert.rejects(store.read(), e => e.code === 'TOKEN_REQUIRED');
  await assert.rejects(store.write('wrong'), e => e.code === 'TOKEN_FORMAT');
  await store.write(token);
  assert.equal((await store.read()).token, token);
  assert.equal((await fs.readFile(credentialFile)).includes(Buffer.from(token)), false);
  const observed = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const b of req) raw += b;
    observed.push({ path: req.url, method: req.method, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : undefined });
    if (req.url.endsWith('redirect')) { res.writeHead(302, { Location: 'https://example.com/' }); res.end(); return; }
    if (req.url.endsWith('unauthorized')) { res.writeHead(401); res.end(); return; }
    if (req.url.endsWith('bad-error')) { res.writeHead(400); res.end(JSON.stringify({ ok: false, error: `bad ${secondToken}` })); return; }
    if (req.url.endsWith('invalid')) { res.end('html'); return; }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, data: { version: 'test', accounts: [{ id: '11111111-1111-4111-8111-111111111111', profile: { role: '调研' } }], taskCounts: {} } }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => server.close(r)));
  const writeConfig = enabled => fs.writeFile(path.join(root, 'accounts.json'), JSON.stringify({ automation: { enabled, port: server.address().port } }));
  await writeConfig(true);
  const client = new MuseClient({ museDataPath: root, credentialFile });
  assert.equal((await client.request('GET', 'status')).version, 'test');
  assert.equal(observed.at(-1).auth, `Bearer ${token}`);
  await new CredentialStore(credentialFile).write(secondToken);
  await client.request('GET', 'status');
  assert.equal(observed.at(-1).auth, `Bearer ${secondToken}`);
  await assert.rejects(client.request('GET', 'https://example.com/v1/status'), e => e.code === 'LOCAL_ONLY');
  await assert.rejects(client.request('GET', '../status'), e => e.code === 'LOCAL_ONLY');
  await assert.rejects(client.request('GET', 'redirect'), e => e.code === 'MANAGER_OFFLINE');
  await assert.rejects(client.request('GET', 'unauthorized'), e => e.code === 'TOKEN_EXPIRED');
  await assert.rejects(client.request('GET', 'invalid'), e => e.code === 'INVALID_REPLY');
  await assert.rejects(client.request('GET', 'bad-error'), e => !e.message.includes(secondToken));
  await writeConfig(false);
  await assert.rejects(client.request('GET', 'status'), e => e.code === 'API_DISABLED');
  await writeConfig(true);

  const child = spawn(process.execPath, [fileURLToPath(new URL('../lib/mcp-server.mjs', import.meta.url))], { env: { ...process.env, MUSE_MANAGER_DATA_PATH: root, MUSE_MANAGER_CREDENTIAL_FILE: credentialFile }, stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  let seq = 0; const pending = new Map();
  readline.createInterface({ input: child.stdout }).on('line', line => { const m = JSON.parse(line); pending.get(m.id)?.(m); pending.delete(m.id); });
  const call = (method, params) => new Promise((resolve, reject) => { const id = ++seq; const timeout = setTimeout(() => reject(new Error('MCP timeout')), 15000); pending.set(id, m => { clearTimeout(timeout); resolve(m); }); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  assert.equal((await call('tools/list')).error.code, -32002);
  const init = (await call('initialize', { protocolVersion: '2025-11-25' })).result;
  assert.equal(init.serverInfo.version, pkgVersion); assert.match(init.instructions, /run_tasks/); assert.match(init.instructions, /ask_muse/);
  assert.deepEqual((await call('tools/list')).result.tools.map(t => t.name), toolNames);
  assert.equal((await call('tools/call', { name: 'manager_overview', arguments: {} })).result.structuredContent.data.accounts.length, 1);
  const before = observed.length;
  assert.equal((await call('tools/call', { name: 'update_account', arguments: { accountId: 'bad' } })).result.isError, true);
  assert.equal((await call('tools/call', { name: 'assign_tasks', arguments: { requestId: 'batch', tasks: [{ prompt: 'test', mode: 'invalid' }] } })).result.isError, true);
  assert.equal(observed.length, before);
  const tasks = [{ prompt: 'research', taskType: '调研', mode: 'prepare' }, { prompt: 'write', taskType: '写作' }];
  await call('tools/call', { name: 'plan_tasks', arguments: { tasks } });
  assert.equal(observed.at(-1).path, '/v1/tasks/plan'); assert.deepEqual(observed.at(-1).body, { tasks });
  await call('tools/call', { name: 'assign_tasks', arguments: { requestId: 'batch-unique', tasks } });
  assert.equal(observed.at(-1).path, '/v1/tasks/batch'); assert.equal(observed.at(-1).body.requestId, 'batch-unique');
  await call('tools/call', { name: 'clear_tasks', arguments: { statuses: ['failed'] } });
  assert.equal(observed.at(-1).path, '/v1/tasks/clear'); assert.deepEqual(observed.at(-1).body, { statuses: ['failed'] });
  const clearCount = observed.length;
  assert.equal((await call('tools/call', { name: 'clear_tasks', arguments: { statuses: ['waiting_response'] } })).result.isError, true);
  assert.equal(observed.length, clearCount);
  await new Promise(r => server.close(r));
  await new Promise(r => server.listen(0, '127.0.0.1', r)); await writeConfig(true);
  assert.equal((await client.request('GET', 'status')).version, 'test');
});
