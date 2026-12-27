'use strict';
const http = require('node:http');
const {randomUUID} = require('node:crypto');
const {UUID} = require('../relay/claim-notice');

// A narrowly scoped client for the user's optional local Diehao MCP server.
// No login profile exchange, proxy, redirects, arbitrary RPC, or automatic re-send.
function rpc(port, token, method, params, timeout = 6000) {
  const id = randomUUID();
  const body = Buffer.from(JSON.stringify({jsonrpc:'2.0',id,method,params}));
  return new Promise((resolve,reject)=>{
    const fail = reason=> reject(new Error(reason || '本机连接失败，请检查叠号 MCP 服务及端口'));
    const req = http.request({
      hostname:'127.0.0.1', port, path:'/mcp', method:'POST', agent:false,
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':body.length}
    }, response=>{
      const parts = [];
      let bytes=0;
      response.on('error',()=>fail());
      if(response.statusCode!==200) {
        response.destroy();
        return fail(response.statusCode===401?'本机 MCP 令牌无效':'本机服务无法响应');
      }
      response.on('data',chunk=>{
        bytes+=chunk.length;
        if(bytes>1024*1024){fail('本机回复过大，请在叠号内查看'); response.destroy();}
        else parts.push(chunk);
      });
      response.on('end',()=>{
        try {
          const payload=JSON.parse(Buffer.concat(parts).toString('utf8'));
          if(payload.jsonrpc!=='2.0'||payload.id!==id||payload.error||!payload.result)throw Error();
          if(method==='initialize')return resolve(payload.result);
          const msg=payload.result.content?.[0];
          if(payload.result.isError||msg?.type!=='text')throw Error();
          resolve(JSON.parse(msg.text));
        } catch { fail('无法确认叠号响应，请在原会话核对'); }
      });
    });
    const timer=setTimeout(()=>{fail('本机连接超时，请核对叠号状态');req.destroy();},timeout);
    req.on('close',()=>clearTimeout(timer));
    req.on('error',()=>fail());
    req.end(body);
  });
}

function createDirectBridge(){
  let current, connecting=false;
  function session(id) {
    if(!current || current.id!==id)throw Error('连接已断开，请重新连接叠号');
    return current;
  }
  const tool=(s,name,args,timeout)=>rpc(s.port,s.token,'tools/call',{name,arguments:args},timeout);
  async function list(s){
    const value=await tool(s,'diehao_list_accounts',{provider_id:'muse',only_online:true});
    if(!Array.isArray(value?.accounts))throw Error('未获得有效的本机账号列表');
    return value.accounts.filter(a=>a?.provider_id==='muse'&&a.auth_state==='logged_in'&&
      a.supports_direct_chat===true&&typeof a.account_uuid==='string'&&UUID.test(a.account_uuid)).map(a=>({
      id:a.account_uuid, name:String(a.alias||'Muse').replaceAll(s.token,'[已隐藏]').slice(0,80),
      remaining:Number.isFinite(a.quota_percent)&&a.quota_percent>=0&&a.quota_percent<=100?a.quota_percent:null
    }));
  }
  async function connect({port,token}){
    if(!Number.isInteger(port)||port<1024||port>65535||typeof token!=='string'||!/^[!-~]{1,2048}$/.test(token))throw Error('请填写叠号本机 MCP 端口和令牌');
    if(connecting||current)throw Error('请先断开已连接的服务');
    connecting=true;
    try{
      const init=await rpc(port,token,'initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'muse-ai-manager',version:require('../package.json').version}});
      if(init.serverInfo?.name!=='diehao-desktop')throw Error('目标不是叠号本机 MCP 服务');
      const s={port,token,id:randomUUID(),jobs:new Map()};
      s.accounts=await list(s);
      current=s;
      return {id:s.id,accounts:s.accounts};
    } finally{connecting=false;}
  }
  function validate(r,job){
    if(!r||r.account?.account_uuid!==job.accountId||r.account?.provider_id!=='muse'||
       typeof r.task_id!=='string'||!/^mcp_[a-f0-9]{32}$/i.test(r.task_id))throw Error('回复账号或任务编号不匹配');
  }
  async function send({id,requestId,accountId,prompt}){
    const s=session(id), account=s.accounts.find(a=>a.id===accountId);
    if(!account||typeof requestId!=='string'||!UUID.test(requestId)||typeof prompt!=='string'||!prompt.trim()||prompt.length>10000)throw Error('请选择在线 Muse 并输入消息');
    if(s.jobs.has(requestId))throw Error('该消息已请求过，请核对原任务');
    if(s.jobs.size>=100)throw Error('本次会话记录已满，请核对任务后重新连接');
    const job={accountId};
    if([...s.jobs.values()].some(j=>j.accountId===accountId&&!j.done))throw Error('该账号仍有消息待核对');
    s.jobs.set(requestId,job);
    try{
      const live=await list(s);
      session(id);
      if(!live.some(a=>a.id===accountId&&a.name===account.name))throw Error();
    } catch {s.jobs.delete(requestId);throw Error('无法确认所选账号仍在线，未提交');}
    try{
      const result=await tool(s,'diehao_start_task',{account_uuid:accountId,provider_id:'muse',prompt:prompt.trim()},30000);
      validate(result,job);
      if(result.status!=='submitted')throw Error();
      job.taskId=result.task_id;
      return {taskId:job.taskId};
    }catch{throw Error('提交结果不明。该账号已暂停发送，请先在叠号核对原会话，未自动重发。');}
  }
  async function check({id,requestId}){
    const s=session(id), job=s.jobs.get(requestId);
    if(!job?.taskId)throw Error('未取得任务编号，请直接在叠号核对');
    const r=await tool(s,'diehao_get_task',{task_id:job.taskId});
    validate(r,job);
    if(r.kind!=='direct'||r.task_id!==job.taskId||!['queued','pending','sending','streaming','waiting_approval','done','needs_auth','error'].includes(r.status))throw Error('无法匹配本次对话');
    job.done=r.done===true&&['done','error','needs_auth'].includes(r.status);
    return {done:job.done,status:r.status,content:typeof r.content==='string'?r.content.replaceAll(s.token,'[已隐藏]').slice(0,50000):''};
  }
  return {connect,send,check,disconnect(id){session(id);current=null;}};
}
module.exports={createDirectBridge};
