'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { createDirectBridge } = require('../src/direct-bridge');

// A private loopback fixture speaking the public Diehao MCP shapes. Never use
// an installed service, actual account, environment variable or user profile.
async function fixture(t) {
  const token = randomUUID(), accountId = randomUUID(), other = randomUUID();
  const taskId = 'mcp_' + randomUUID().replaceAll('-', '');
  const account = { account_uuid:accountId, provider_id:'muse', alias:'同名账号' };
  const online = { ...account, auth_state:'logged_in', supports_direct_chat:true, quota_percent:0 };
  const state = {
    serverName:'diehao-desktop', calls:[], accountId, other, taskId, token,
    accounts:[
      { ...online, account_uuid:other, quota_percent:96 },
      { ...online, ignored_private_metadata:token },
      { ...online, account_uuid:randomUUID(), provider_id:'other' },
      { ...online, account_uuid:randomUUID(), auth_state:'logged_out' },
      { ...online, account_uuid:randomUUID(), supports_direct_chat:false },
      { ...online, account_uuid:'invalid' }
    ],
    start:{ task_id:taskId, status:'submitted', account },
    poll:{ task_id:taskId, status:'pending', done:false, kind:'direct', account, content:'' }
  };
  const server = http.createServer(async (request, response) => {
    let raw = '';
    for await (const bytes of request) raw += bytes.toString('utf8');
    const { id, method, params } = JSON.parse(raw);
    const name = method === 'tools/call' ? params.name : method;
    state.calls.push({
      name, args:params.arguments, path:request.url, method:request.method,
      authorized:request.headers.authorization === 'Bearer ' + token, leaked:raw.includes(token)
    });
    if (state.intercept?.(name, response, id)) return;
    let result;
    if (name === 'initialize') result = {serverInfo:{name:state.serverName}};
    else {
      const payload = {
        diehao_list_accounts:{accounts:state.accounts},
        diehao_start_task:state.start, diehao_get_task:state.poll
      }[name];
      result = {content:[{type:'text', text:JSON.stringify(payload)}], isError:false};
    }
    response.setHeader('Content-Type','application/json');
    response.end(JSON.stringify({jsonrpc:'2.0', id, result}));
  });
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    for (const c of state.calls) {
      assert.equal(c.method,'POST');
      assert.equal(c.path,'/mcp');
      assert.equal(c.authorized,true);
      assert.equal(c.leaked,false);
    }
  });
  state.bridge = createDirectBridge();
  state.connect = () => state.bridge.connect({ port:server.address().port, token });
  state.job = id => ({id, accountId, requestId:randomUUID(), prompt:'  只读测试  '});
  state.starts = () => state.calls.filter(c => c.name === 'diehao_start_task');
  return state;
}

test('same-name accounts use exact UUID once, poll the original job, and do not expose private metadata', async t => {
  const s = await fixture(t);
  const connection = await s.connect();
  const job = s.job(connection.id);
  assert.deepEqual(connection.accounts, [
    {id:s.other, name:'同名账号', remaining:96}, {id:s.accountId, name:'同名账号', remaining:0}
  ]);
  assert.deepEqual(s.calls[1].args,{provider_id:'muse',only_online:true});
  const started = s.bridge.send(job);
  await assert.rejects(s.bridge.send(job), /已请求过/);
  assert.deepEqual(await started,{taskId:s.taskId});
  assert.deepEqual(s.starts().map(c => c.args), [{account_uuid:s.accountId, provider_id:'muse', prompt:'只读测试'}]);
  for (const status of ['pending','streaming','waiting_approval','done']) {
    s.poll = {...s.poll,status,done:status==='done',content:status,media:[{ignored:s.token}]};
    const out = await s.bridge.check(job);
    assert.deepEqual(out,{status,done:status==='done',content:status});
    assert.ok(!JSON.stringify([connection,await started,out]).includes(s.token));
    assert.deepEqual(s.calls.at(-1).args, {task_id:s.taskId});
    if (!out.done) await assert.rejects(s.bridge.send(s.job(connection.id)),/待核对/);
  }
  await assert.rejects(s.bridge.send(job),/已请求过/);
  s.bridge.disconnect(connection.id);
  await assert.rejects(s.bridge.check(job),/断开/);
  assert.equal(s.starts().length,1);
});

test('a stale or renamed selection never falls back to the other account', async t => {
  const s = await fixture(t);
  const job = s.job((await s.connect()).id);
  await assert.rejects(s.bridge.send({...job,accountId:randomUUID()}),/在线/);
  s.accounts[1].alias = '已被重命名';
  await assert.rejects(s.bridge.send(job),/未提交/);
  s.accounts.splice(1);
  await assert.rejects(s.bridge.send(job),/未提交/);
  assert.equal(s.starts().length,0);
});

test('a timed-out or ambiguous submission cannot be retried automatically or under a new request ID', async t => {
  // Let the real request reach the socket, then fire its actual 30 s deadline
  // immediately. Keep the normal timeout as a backstop for fixture failures.
  const set = globalThis.setTimeout;
  let expire;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if (ms === 30000) expire = fn;
    return set(fn,ms,...args);
  });
  for (const fault of ['timeout','wrong-account','rpc-error']) {
    const s = await fixture(t);
    const job = s.job((await s.connect()).id);
    if (fault === 'wrong-account') s.start.account = {...s.start.account, account_uuid:s.other};
    else s.intercept = (name,res,id) => {
      if (name !== 'diehao_start_task') return false;
      if (fault === 'timeout') expire();
      else res.end(JSON.stringify({jsonrpc:'2.0',id,error:{message:s.token}}));
      return true;
    };
    await assert.rejects(s.bridge.send(job),err => /不明/.test(err.message) && !err.message.includes(s.token));
    await assert.rejects(s.bridge.send(job), /已请求过/);
    await assert.rejects(s.bridge.send(s.job(job.id)), /待核对/);
    await assert.rejects(s.bridge.check(job), /未取得任务编号/);
    assert.equal(s.starts().length,1);
    assert.equal(s.calls.at(-1).name,'diehao_start_task');
  }
});

test('a mismatched account, service, task or group reply never completes a direct request', async t => {
  const s = await fixture(t);
  const job = s.job((await s.connect()).id);
  await s.bridge.send(job);
  const done = {...s.poll, status:'done', done:true, content:s.token};
  for (const mismatch of [
    {account:{...done.account,account_uuid:s.other}},
    {account:{...done.account,provider_id:'other'}},
    {task_id:'mcp_'+'f'.repeat(32)}, {kind:'group'}, {status:'surprise'}
  ]) {
    s.poll = {...done, ...mismatch};
    await assert.rejects(s.bridge.check(job),err => /匹配/.test(err.message) && !err.message.includes(s.token));
    await assert.rejects(s.bridge.send(s.job(job.id)), /待核对/);
  }
  assert.equal(s.starts().length,1);
});

test('wrong service, redirects and HTTP auth errors stop at initialization without leaking the token', async t => {
  const s = await fixture(t);
  s.serverName = 'unrelated-mcp';
  await assert.rejects(s.connect(), /不是叠号/);
  for (const code of [307,401]) {
    s.intercept = (_,res) => {
      res.writeHead(code,{Location:'/must-not-follow'}).end(s.token);
      return true;
    };
    await assert.rejects(s.connect(),err => /无效|无法响应/.test(err.message) && !err.message.includes(s.token));
  }
  assert.deepEqual(s.calls.map(c=>c.name),['initialize','initialize','initialize']);
});
