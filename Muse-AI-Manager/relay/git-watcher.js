'use strict';
const {networkFailure,httpFailure}=require('./github-transport');
const fs=require('node:fs'),path=require('node:path');
const {UUID,SHA,TASK,NAME}=require('./claim-notice');
const {loadConfig}=require('./managed-claims');
const {atomicWrite}=require('../src/store');
const {config:issueConfig,PACE}=require('./issue-watcher');
const COMMAND=/^dispatch\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\.json$/;
function config(root){
 const file=path.join(root,'claim-git.json');
 if(!fs.existsSync(file))return {enabled:false};
 const cfg=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
 if(cfg.enabled!==true)return {enabled:false};
 if(typeof cfg.repository!=='string'||!/^yanyilong\/[a-z\d][a-z\d_.-]{0,79}$/i.test(cfg.repository)||
    ['yanyilong/zhuge-team-tasks','yanyilong/muse-'].includes(cfg.repository.toLowerCase())||cfg.branch!=='main'||
    typeof cfg.controller!=='string'||!NAME.test(cfg.controller))throw Error('请配置独立的 yanyilong 私有派单仓、main 分支和唯一主控；不能使用原任务仓或软件源代码仓');
 if(issueConfig(root).enabled)throw Error('Git 派单与旧 Issue 自动派单不能同时开启，请先关闭 Issue');
 return {enabled:true,repository:cfg.repository.toLowerCase(),branch:cfg.branch,controller:cfg.controller};
}
function fileCommand(blob,controller){
 if(!blob||blob.encoding!=='base64'||typeof blob.content!=='string'||!Number.isInteger(blob.size)||blob.size<2||blob.size>2048||blob.content.length>3200)throw Error('派单文件过大或格式无效');
 const buf=Buffer.from(blob.content,'base64');
 if(buf.length!==blob.size)throw Error('派单文件字节数不一致');
 let payload;
 try{payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf));}catch{throw Error('派单文件须为 UTF-8 JSON');}
 if(!payload||Object.keys(payload).sort().join(',')!=='controller,member,ref,task'||
    ['controller','member','ref','task'].some(k=>typeof payload[k]!=='string')||payload.controller!==controller||!NAME.test(payload.member)||
    payload.member===controller||!SHA.test(payload.ref)||!TASK.test(payload.task))throw Error('派单字段、主控身份、任务路径或提交 SHA 无效');
 return payload;
}
function github(env,fetcher){
 return async(repo,route)=>{
  const token=env.MUSE_TASKS_READ_TOKEN;
  if(!token)throw Error('Git 自动派单需要配置私有仓的只读 MUSE_TASKS_READ_TOKEN');
  let response;
  const signal=AbortSignal.timeout(12000);
  try{response=await fetcher('https://api.github.com/repos/'+repo+route,{
    cache:'no-store',headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token},redirect:'error',signal
  });}catch(err){throw networkFailure(err,signal);}
  if(!response.ok)throw httpFailure(response);
  return response.json();
 };
}
function checkedTree(tree,sha){
 if(!tree||tree.sha!==sha||tree.truncated!==false||!Array.isArray(tree.tree))throw Error('GitHub 文件树不完整，未移动派单游标');
 const result=new Map();
 for(const item of tree.tree){
  if(typeof item.path!=='string')throw Error('GitHub 文件树返回无效路径');
  if(!item.path.startsWith('dispatch/'))continue;
  const match=COMMAND.exec(item.path);
  if(!match||!UUID.test(match[1])||item.type!=='blob'||item.mode!=='100644'||!SHA.test(item.sha||'')||result.has(item.path))
    throw Error('dispatch/ 只允许普通小型 UUID.json 文件，不允许目录、软链接或其他文件');
  result.set(item.path,item.sha);
 }
 return result;
}
function createGitWatcher({root,claims,env=process.env,fetcher=fetch,now=Date.now}){
 const api=github(env,fetcher);
 let refreshPending=false,busy=false,notBefore=0,failures=0,status={state:'idle'};
 const ledger=path.join(root,'claim-git-state.json');
 const save=db=>atomicWrite(ledger,JSON.stringify(db));
 async function tick(){
  if(busy)return status;
  busy=true;
  try{
   const cfg=config(root);
   if(!cfg.enabled){notBefore=0;return status={state:'disabled'};}
   if(now()<notBefore)return status;
   const req=route=>api(cfg.repository,route);
   const meta=await req('');
   if(meta.private!==true||meta.visibility!=='private'||meta.default_branch!==cfg.branch||String(meta.full_name).toLowerCase()!==cfg.repository||
      !Number.isSafeInteger(meta.id)||meta.id<=0||meta.archived===true)throw Error('派单仓须为已配置的私有仓，且默认分支为 main');
   const ref=await req('/git/ref/heads/'+cfg.branch);
   if(ref.ref!=='refs/heads/'+cfg.branch||ref.object?.type!=='commit'||!SHA.test(ref.object?.sha||''))throw Error('派单仓未初始化或分支无效');
   const head=ref.object.sha;
   const stored=fs.existsSync(ledger);
   let db=stored?JSON.parse(fs.readFileSync(ledger,'utf8')):null;
   if(stored&&(!db||db.repo!==cfg.repository||db.repoId!==meta.id||db.branch!==cfg.branch||db.controller!==cfg.controller||
      db.version!==1||!SHA.test(db.cursor||'')||!db.files||typeof db.files!=='object'||!db.records||typeof db.records!=='object'))throw Error('派单仓、主控或本地账本与原基线不符，未重新建立基线');
   const consumeCommit=async sha=>{
     const c=await req('/git/commits/'+sha);
     if(c.sha!==sha||!SHA.test(c.tree?.sha||'')||!Array.isArray(c.parents)||c.parents.some(p=>!SHA.test(p.sha||'')))throw Error('GitHub 返回的提交无法验证');
     return c;
   };
   const consumeTree=async c=>checkedTree(await req('/git/trees/'+c.tree.sha+'?recursive=1'),c.tree.sha);
   if(!db){
    const files=await consumeTree(await consumeCommit(head));
    db={version:1,repo:cfg.repository,repoId:meta.id,branch:cfg.branch,controller:cfg.controller,cursor:head,files:Object.fromEntries(files),records:{}};
    save(db);failures=0;
    return status={state:'ready',repository:cfg.repository,baseline:head,pending:0,recent:[]};
   }
   const chain=[];
   let next=head;
   while(next!==db.cursor){
    if(chain.length>=200)throw Error('未能连续追溯原基线（待处理提交异常多或分支被重写）；未发送任何新任务');
    const c=await consumeCommit(next);
    if(c.parents.length!==1)throw Error('派单仓分支不连续、含合并或被强推；未发送任何新任务');
    chain.push(c);
    next=c.parents[0].sha;
   }
   for(const commit of chain.reverse()){
    const files=await consumeTree(commit);
    for(const [name,sha] of Object.entries(db.files))if(files.get(name)!==sha)throw Error('发现派单文件被编辑或删除：'+name+'；未处理该批指令');
    for(const [name,sha] of files){
      if(Object.hasOwn(db.files,name))continue;
      const record={created:now(),state:'pending',tries:0,after:0};
      const blob=await req('/git/blobs/'+sha);
      if(blob.sha!==sha)throw Error('派单文件 SHA 与文件树不一致');
      try{
       record.input=fileCommand(blob,cfg.controller);
       const {accounts}=loadConfig(root),{controller,member}=record.input;
       if(!Object.hasOwn(accounts,controller)||!Object.hasOwn(accounts,member))throw Error('主控或成员未绑定 Manager 账号');
       record.controllerId=accounts[controller];record.memberId=accounts[member];
      }catch(e){record.state='blocked';record.error=e.message;}
      db.records[name]=record;
      db.files[name]=sha;
    }
   }
   // Advance only after checking every unchanged path and every immutable new command in this complete chain.
   if(chain.length){db.cursor=head;save(db);}
   for(const record of Object.values(db.records).filter(r=>r.state==='pending'&&r.after<=now()).slice(0,20)){
    const live=config(root);
    if(!live.enabled||live.repository!==cfg.repository||live.controller!==cfg.controller)break;
    try{
     const bind=claims.binding(record.input);
     if(bind.controllerId!==record.controllerId||bind.memberId!==record.memberId)throw Error('角色绑定已变化，未自动转给其他账号');
     const result=await claims.submit(bind,record.input.ref);
     record.state=result.state;record.result=result;delete record.error;
    }catch(e){
     record.tries++;record.error=String(e.message).slice(0,300);
     if(!e.transient||record.tries>=5)record.state='blocked';
     else record.after=now()+(e.delay||Math.min(900000,PACE*2**(record.tries-1)));
    }
    save(db);
   }
   failures=0;notBefore=0;
   const all=Object.entries(db.records);
   return status={state:'ready',repository:cfg.repository,lastScan:new Date(now()).toISOString(),pending:all.filter(([,r])=>r.state==='pending').length,
    recent:all.reverse().slice(0,8).map(([name,r])=>({task:r.input?.task||name,member:r.input?.member||'未投递',state:r.state,managerTaskId:r.result?.managerTaskId,error:r.error||null}))};
  }catch(e){
   failures++;notBefore=now()+(e.delay||Math.min(900000,PACE*2**Math.min(failures-1,5)));
   return status={state:'error',error:String(e.message).slice(0,400),retryAt:new Date(notBefore).toISOString()};
  }finally{busy=false;if(refreshPending){refreshPending=false;refresh();}}
 }
 function refresh(){
  notBefore=0;
  if(busy){refreshPending=true;return;}
  setImmediate(()=>void tick());
 }
 // Reuse the original immutable assignment and the existing two-revision
 // status check. Never enter the path that queues a new notification.
 async function receipt(job){
  // New jobs persist their verified assignment at enqueue, including
  // single manual dispatches and dispatches created by the controller.
  if(job.claimAssignment){
   const a=job.claimAssignment,bind=claims.binding(a);
   if(a.memberId!==job.accountId||bind.controllerId!==a.controllerId||bind.memberId!==a.memberId)return null;
   const result=await claims.submit(bind,a.ref,'status');
   return result.state==='claimed'&&result.noticeId===job.title&&result.taskStatus ? result : null;
  }
  const cfg=config(root);
  if(!cfg.enabled||!fs.existsSync(ledger))return null;
  const db=JSON.parse(fs.readFileSync(ledger,'utf8'));
  if(db.repo!==cfg.repository||db.controller!==cfg.controller||db.branch!==cfg.branch)return null;
  const row=Object.values(db.records).find(r=>r.result?.managerTaskId===job.id&&r.result.noticeId===job.title);
  if(!row||row.memberId!==job.accountId)return null;
  const bind=claims.binding(row.input);
  if(bind.controllerId!==row.controllerId||bind.memberId!==row.memberId)return null;
  const result=await claims.submit(bind,row.input.ref,'status');
  return result.state==='claimed'&&result.noticeId===job.title ? result : null;
 }
 return {tick,refresh,receipt,status:()=>status};
}
module.exports={config,fileCommand,checkedTree,createGitWatcher};
