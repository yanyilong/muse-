'use strict';
const {networkFailure,httpFailure}=require('./github-transport');
const fs=require('node:fs'),path=require('node:path');
const {NAME,SHA,TASK}=require('./claim-notice');
const {atomicWrite}=require('../src/store');
const {loadConfig}=require('./managed-claims');
const REPO='yanyilong/zhuge-team-tasks', PREFIX='MUSE-DISPATCH-V1', PACE=30000;
const safe=n=>Number.isSafeInteger(n)&&n>0;
function config(root){
 const file=path.join(root,'claim-issue.json');
 if(!fs.existsSync(file))return {enabled:false};
 const cfg=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
 if(cfg.enabled!==true)return {enabled:false};
 if(!safe(cfg.issue)||!cfg.authors||Object.getPrototypeOf(cfg.authors)!==Object.prototype)throw Error('请设置专用 Issue 编号和 GitHub 数字身份');
 const a=Object.entries(cfg.authors);
 if(!a.length||a.length>100||a.some(([role,id])=>!NAME.test(role)||!safe(id))||new Set(a.map(([,id])=>id)).size!==a.length)throw Error('主控角色与 GitHub 数字用户 ID 必须一对一');
 return {enabled:true,issue:cfg.issue,authors:cfg.authors};
}
function envelope(comment,cfg){
 if(typeof comment?.body!=='string'||comment.body.length>1200||!comment.created_at||comment.created_at!==comment.updated_at)return null;
 const body=comment.body.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
 if(!body.startsWith(PREFIX+'\n'))return null;
 let p;
 try{p=JSON.parse(body.slice(PREFIX.length+1));}catch{return null;}
 if(!p||Object.keys(p).sort().join(',')!=='controller,member,ref,task'||
   ['controller','member','task','ref'].some(k=>typeof p[k]!=='string')||
   !NAME.test(p.controller)||!NAME.test(p.member)||p.controller===p.member||!TASK.test(p.task)||!SHA.test(p.ref)||
   !Object.hasOwn(cfg.authors,p.controller)||comment.user?.id!==cfg.authors[p.controller]||comment.user?.type!=='User')return null;
 return p;
}
function issueReader(env,fetcher=fetch){
 return async(issue,{since,page=1,baseline=false}={})=>{
   const u=new URL('https://api.github.com/repos/'+REPO+'/issues/'+issue+'/comments');
   u.searchParams.set('per_page',baseline?'1':'100');
   u.searchParams.set('page',String(page));
   if(since)u.searchParams.set('since',new Date(since).toISOString().replace(/\.\d{3}Z$/,'Z'));
   const token=env.MUSE_TASKS_READ_TOKEN;
   const signal=AbortSignal.timeout(12000);
   let r;
   try{r=await fetcher(u.href,{headers:{Accept:'application/vnd.github+json',...(token?{Authorization:'Bearer '+token}:{})},redirect:'error',cache:'no-store',signal});}
   catch(err){throw networkFailure(err,signal);}
   if(!r.ok)throw httpFailure(r);
   const clock=Date.parse(r.headers.get('date')),list=await r.json();
   if(!Number.isFinite(clock)||!Array.isArray(list))throw Error('GitHub Issue 回复格式或时间不可用');
   return {clock,list,next:String(r.headers.get('link')||'').split(',').some(s=>/;\s*rel="next"\s*$/.test(s))};
 };
}
function createIssueWatcher({root,claims,env=process.env,fetcher=fetch,now=Date.now,pause=()=>false}){
 const readPage=issueReader(env,fetcher);
 let refreshPending=false,busy=false,notBefore=0,failures=0,status={state:'idle'};
 const filename=issue=>path.join(root,'claim-issue-state-'+issue+'.json');
 const save=db=>atomicWrite(filename(db.issue),JSON.stringify(db));
 function read(issue){
   const file=filename(issue);
   if(!fs.existsSync(file))return null;
   const db=JSON.parse(fs.readFileSync(file,'utf8'));
   if(db.version!==1||db.repo!==REPO||db.issue!==issue||!Number.isFinite(db.baseline)||!Number.isFinite(db.cursor)||!db.records||typeof db.records!=='object')throw Error('Issue 自动派单账本无法验证，未读取或发送历史任务');
   return db;
 }
 async function tick(){
  if(busy)return status;
  if(pause())return status={state:'paused'};
  if(now()<notBefore)return status;
  busy=true;
  try{
   const cfg=config(root);
   if(!cfg.enabled)return status={state:'disabled'};
   let db=read(cfg.issue);
   if(!db){
     const {clock}=await readPage(cfg.issue,{baseline:true});
     save({version:1,repo:REPO,issue:cfg.issue,baseline:clock,cursor:clock,records:{}});
     return status={state:'baseline',issue:cfg.issue,baseline:new Date(clock).toISOString()};
   }
   const since=Math.max(db.baseline,db.cursor-120000)-1000;
   let firstClock;
   for(let page=1;;page++){
     const r=await readPage(cfg.issue,{since,page});
     firstClock??=r.clock;
     for(const c of r.list){
       const created=Date.parse(c.created_at);
       if(!safe(c.id)||!Number.isFinite(created)||created<=db.baseline||Object.hasOwn(db.records,c.id))continue;
       const input=envelope(c,cfg);
       if(input){
         const {accounts}=loadConfig(root);
         const valid=Object.hasOwn(accounts,input.controller)&&Object.hasOwn(accounts,input.member);
         db.records[c.id]={created,author:c.user.id,input,controllerId:valid?accounts[input.controller]:null,memberId:valid?accounts[input.member]:null,state:valid?'pending':'blocked',error:valid?null:'尚未绑定主控或负责人的 Manager 账号，请绑定后重新发新评论',tries:0,after:0};
       }
     }
     save(db);
     if(!r.next)break;
     if(page>=1000)throw Error('Issue 评论太多，游标未推进；请使用专用派单 Issue');
   }
   db.cursor=Math.max(db.cursor,firstClock);save(db);
   for(const rec of Object.values(db.records).filter(v=>v.state==='pending'&&v.after<=now()).slice(0,20)){
     const live=config(root);
     if(!live.enabled||live.issue!==cfg.issue||pause())break;
     if(!Object.hasOwn(live.authors,rec.input.controller)||live.authors[rec.input.controller]!==rec.author){rec.state='rejected';save(db);continue;}
     try{
       const binding=claims.binding(rec.input);
       if(binding.controllerId!==rec.controllerId||binding.memberId!==rec.memberId)throw Error('角色绑定在等待期间改变，未自动转给其他账号');
       const out=await claims.submit(binding,rec.input.ref);
       rec.state=out.state;rec.result=out;
     }catch(e){
       rec.tries++;rec.error=String(e.message).slice(0,300);
       if(!e.transient||rec.tries>=5)rec.state='blocked';
       else rec.after=now()+Math.min(900000,PACE*2**(rec.tries-1));
     }
     save(db);
   }
   failures=0;notBefore=0;
   const records=Object.values(db.records);
   return status={state:'watching',issue:cfg.issue,lastScan:new Date(firstClock).toISOString(),pending:records.filter(r=>r.state==='pending').length,
     recent:records.sort((a,b)=>b.created-a.created).slice(0,8).map(r=>({task:r.input.task,member:r.input.member,state:r.state,error:r.error||null}))};
  }catch(e){
   failures++;notBefore=now()+(e.delay||Math.min(900000,PACE*2**Math.min(failures-1,5)));
   return status={state:'error',error:String(e.message).slice(0,300),retryAt:new Date(notBefore).toISOString()};
  }finally{busy=false;if(refreshPending){refreshPending=false;refresh();}}
 }
 function refresh(){
  notBefore=0;
  if(busy){refreshPending=true;return;}
  setImmediate(()=>void tick());
 }
 return {tick,refresh,status:()=>status};
}
module.exports={createIssueWatcher,issueReader,envelope,config,PACE};
