'use strict';
const {_electron:electron,expect}=require('playwright/test');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),net=require('node:net');
const {spawn}=require('node:child_process'),readline=require('node:readline');
const project=path.resolve(__dirname,'..'),root=path.resolve(project,'../../work/results-test',String(Date.now()));const APP_VERSION=require(project+'/package.json').version;
let app,page,base,token,client;const checks=[];
const check=(label,ok)=>{if(!ok)throw new Error(label);checks.push(label);};
const html=`<!doctype html><meta charset="utf-8"><title>自动交付本地验证</title><div role="log"></div><textarea aria-label="消息"></textarea><button aria-label="发送">发送</button><script>
let state=JSON.parse(localStorage.getItem('chat-state')||'{"messages":[{"id":"old","role":"assistant","text":"旧答案：不应返回这个结果"}],"sent":0}');
const log=document.querySelector('[role="log"]');
function save(){localStorage.setItem('chat-state',JSON.stringify(state));}
function render(){log.replaceChildren();for(const m of state.messages){const e=document.createElement('div');e.dataset.messageItem='true';e.dataset.messageId=m.id;e.dataset.messageRole=m.role;e.dataset.messageGroupPosition='single';e.textContent=m.text;const content=document.createElement('span');content.setAttribute('aria-busy',m.busy?'true':'false');e.append(content);if(m.role==='assistant'&&!m.busy){const copy=document.createElement('button');copy.setAttribute('aria-label','复制回复');e.append(copy);}log.append(e);}}
function finish(){if(state.pending&&Date.now()>=state.pending.until){const id=state.pending.id,original=state.pending.original;state.messages.push({id:'reply-'+id,role:'assistant',text:original.includes('模拟拒绝')?'这个做不了。网站拒绝了测试请求。':original.includes('无标记')?'已完成自动任务：'+original:'[[MUSE_RESULT '+id+' BEGIN]]\\n已完成自动任务：'+original+'\\n[[MUSE_RESULT '+id+' END]]'});for(const m of state.messages)m.busy=false;state.pending=null;save();}render();}
document.querySelector('button').onclick=()=>{const t=document.querySelector('textarea'),text=t.value,id=(text.match(/MUSE_TASK:([a-f0-9-]+)/)||[])[1];state.sent++;state.messages.push({id:'user-'+id,role:'user',text});state.messages.push({id:'progress-'+id,role:'assistant',text:'正在处理，请稍候',busy:true});state.pending={id,original:text.split('\\n\\n[本次交付要求')[0],until:Date.now()+3500};t.value='';save();render();};
setInterval(finish,200);finish();</script>`;
const server=http.createServer((_q,r)=>{r.setHeader('Content-Type','text/html;charset=utf-8');r.end(html);});
const ipc=async(action,data)=>{const r=await page.evaluate(async({action,data})=>window.muse.call(action,data),{action,data});if(!r.ok)throw Error(r.error);return r.data;};
const api=async(method,route,data)=>{const r=await fetch(base+route,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});const j=await r.json();if(!j.ok)throw Error(j.error);return j.data;};
const remote=(id,code)=>app.evaluate(async({webContents},{id,code})=>{const w=webContents.getAllWebContents().find(w=>w.session.storagePath?.endsWith(id));return w.executeJavaScript(code);},{id,code});
async function launch(url){const env={...process.env,MUSE_TEST_DATA:root,MUSE_TEST_URL:url};delete env.ELECTRON_RUN_AS_NODE;app=await electron.launch({args:[project],env});page=await app.firstWindow();await expect(page.locator('#add-account')).toBeEnabled();}
function mcp(){const pending=new Map();let id=0;const child=spawn(process.execPath,[path.join(project,'bridge/muse-manager-mcp.mjs')],{env:{...process.env,MUSE_MANAGER_URL:base+'/',MUSE_MANAGER_TOKEN:token},stdio:['pipe','pipe','pipe'],windowsHide:true});readline.createInterface({input:child.stdout}).on('line',s=>{const m=JSON.parse(s);pending.get(m.id)?.(m);pending.delete(m.id);});return{child,call(method,params){return new Promise((resolve,reject)=>{const n=++id,clock=setTimeout(()=>reject(Error('MCP timeout')),45000);pending.set(n,m=>{clearTimeout(clock);resolve(m);});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:n,method,params})+'\n');});}};}
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port+'/';const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));base='http://127.0.0.1:'+port+'/v1';
try{await launch(url);const a=(await ipc('add',{name:'调研账号',profile:{role:'调研',skills:['调研']}})).activeId;const b=(await ipc('add',{name:'写作账号',profile:{role:'写作',skills:['写作']}})).activeId;
await ipc('update',{id:a,confirmed:true});await ipc('update',{id:b,confirmed:true});await ipc('settings',{adapter:{composerSelector:'textarea',submitSelector:'button[aria-label="发送"]'},automation:{enabled:true,port,allowSubmit:true}});await ipc('copy-api-key');token=await app.evaluate(({clipboard})=>clipboard.readText());
client=mcp();await client.call('initialize',{protocolVersion:'2025-11-25'});const tools=(await client.call('tools/list',{})).result.tools;check('自动运行、等待结果、读取结果三个 MCP 工具可用',['run_tasks','wait_for_results','get_results'].every(n=>tools.some(t=>t.name===n)));
const batchArgs={requestId:'result-batch-unique',maxWaitSeconds:0,tasks:[{prompt:'调研任务 A',taskType:'调研'},{prompt:'写作任务 B（无标记）',taskType:'写作'},{prompt:'同账号后续任务 C',accountId:a}]};
const run=(await client.call('tools/call',{name:'run_tasks',arguments:batchArgs})).result;if(run.isError)throw Error(run.content[0].text);const ids=run.structuredContent.data.taskIds;check('一次自动创建不同职责和同账号后续任务',ids.length===3&&!run.structuredContent.data.allFinished);
const started=Date.now();await api('GET','/status');check('网页执行不阻塞状态接口',Date.now()-started<1500);
await expect.poll(async()=>(await api('GET','/tasks/'+ids[0])).status,{timeout:20000}).toBe('waiting_response');check('进度消息不能冒充最终结果',(await api('GET','/tasks/'+ids[0])).result==='');
const waited=(await client.call('tools/call',{name:'wait_for_results',arguments:{taskIds:ids,maxWaitSeconds:30}})).result;if(waited.isError)throw Error(waited.content[0].text);const result=waited.structuredContent.data;
check('自动发送、等待回答并返回三份完整结果，无人工确认',result.allFinished&&result.successfulCount===3&&result.tasks.every(t=>t.result.includes('已完成自动任务')&&!t.result.includes('旧答案')));
check('同账号任务自动衔接，两个账号发送次数准确',await remote(a,'JSON.parse(localStorage.getItem("chat-state")).sent')===2&&await remote(b,'JSON.parse(localStorage.getItem("chat-state")).sent')===1);
const repeated=(await client.call('tools/call',{name:'run_tasks',arguments:batchArgs})).result.structuredContent.data;check('相同 requestId 重试返回原结果，不重复发送',repeated.alreadyCreated&&repeated.successfulCount===3&&(await api('GET','/tasks')).length===3);
await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('file:'));w.minimize();const original=w.getContentSize.bind(w);w.getContentSize=()=>w.isMinimized()?[0,0]:original();});
const c=(await ipc('add',{name:'最小化后台账号'})).activeId;await ipc('update',{id:c,confirmed:true});
const background=await api('POST','/tasks',{accountId:c,prompt:'最小化后台交付',mode:'execute'});await expect.poll(async()=>(await api('GET','/tasks/'+background.id)).status,{timeout:20000}).toBe('completed');
check('最小化后后台执行网页保持有效尺寸',await app.evaluate(async({BrowserWindow},id)=>{const worker=BrowserWindow.getAllWindows().find(w=>w.museWorkerAccount===id);return await worker.webContents.executeJavaScript('innerWidth')>300;},c));
check('后台执行不需要弹出或还原主窗口',await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('file:')).isMinimized()));
check('最小化状态也能打开新账号并自动返回结果',(await api('GET','/tasks/'+background.id)).result.includes('最小化后台交付')&&await remote(c,'JSON.parse(localStorage.getItem("chat-state")).sent')===1);
const resumed=await api('POST','/tasks',{accountId:a,prompt:'重启期间继续收集',mode:'execute'});await expect.poll(async()=>(await api('GET','/tasks/'+resumed.id)).status,{timeout:15000}).toBe('waiting_response');
client.child.stdin.end();client=null;await app.close();app=null;await launch(url);await expect.poll(async()=>{try{return(await api('GET','/status')).version;}catch{return'';}},{timeout:20000}).toBe(APP_VERSION);await expect.poll(async()=>(await api('GET','/tasks/'+resumed.id)).status,{timeout:20000}).toBe('completed');
check('收集期间重启，继续取得结果但不重复发送',await remote(a,'JSON.parse(localStorage.getItem("chat-state")).sent')===3);
check('结果和账号 ID 跨重启保存',(await api('GET','/tasks')).every(t=>t.status==='completed'&&t.result)&&[a,b].every(id=>(fs.existsSync(path.join(root,'profiles',id)))));
check('网页未遵循标记格式仍依据真实结束状态取得结果',result.tasks.find(t=>t.accountId===b).result.includes('无标记'));
const refused=await api('POST','/tasks',{accountId:a,prompt:'模拟拒绝',mode:'execute'});
await expect.poll(async()=>(await api('GET','/tasks/'+refused.id)).status,{timeout:20000}).toBe('failed');
const rejection=await api('GET','/tasks/'+refused.id);check('网站拒绝时自动返回失败原文，不停在收集进程',rejection.errorCode==='WEBSITE_DECLINED'&&rejection.result.includes('网站拒绝'));
const workerScript=(id,code)=>app.evaluate(async({BrowserWindow},{id,code})=>BrowserWindow.getAllWindows().find(w=>w.museWorkerAccount===id).webContents.executeJavaScript(code),{id,code});
await workerScript(a,'document.querySelector("button[aria-label=发送]").disabled=true');
const unsent=await api('POST','/tasks',{accountId:a,prompt:'取消未发送的后台草稿',mode:'execute'});await expect.poll(async()=>(await api('GET','/tasks/'+unsent.id)).status,{timeout:20000}).toBe('needs_attention');
await api('DELETE','/tasks/'+unsent.id);check('取消未发送的自动任务会清理其后台草稿，不残留堵住后续任务',await workerScript(a,'document.querySelector("textarea").value')==='');
await workerScript(a,'document.querySelector("button[aria-label=发送]").disabled=false');
const afterCancel=await api('POST','/tasks',{accountId:a,prompt:'取消之后继续自动交付',mode:'execute'});await expect.poll(async()=>(await api('GET','/tasks/'+afterCancel.id)).status,{timeout:20000}).toBe('completed');
check('取消后同账号无需手动操作即可执行下一项任务',(await api('GET','/tasks/'+afterCancel.id)).result.includes('取消之后继续'));
const closed=app.waitForEvent('close',{timeout:20000});await page.evaluate(()=>window.close());await closed;app=null;
check('关闭主窗口后保存资料并退出全部后台窗口与接口',await fetch(base+'/status').then(()=>false,()=>true));
const report={passed:true,version:APP_VERSION,checks,note:'使用本地模拟网页验证自动交付，未向真实 Muse 发送任务。'};fs.writeFileSync(path.resolve(project,'../verification/results-test-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{client?.child.kill();if(app)await app.close().catch(()=>{});server.close();}})().catch(e=>{console.error(e);process.exitCode=1});
