'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createElectronGithubFetch,networkFailure,httpFailure}=require('../relay/github-transport');
const {githubReader}=require('../relay/claim-notice');
const {issueReader}=require('../relay/issue-watcher');
test('production readers all explicitly share the isolated Electron system proxy transport',()=>{
 const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8');
 assert.match(main,/const githubFetch=createElectronGithubFetch\(session\)/);
 for(const fn of ['createClaims','createGitWatcher','createIssueWatcher'])assert.match(main,new RegExp(fn+'\\(\\{root,[^\\n]*fetcher:githubFetch'));
});
test('Electron session is isolated and requests never use cookies, redirect or arbitrary headers',async()=>{
 let call;
 const fn=createElectronGithubFetch({fromPartition:(partition,opts)=>{
   assert.ok(partition&&!partition.startsWith('persist:'));
   assert.deepEqual(opts,{cache:false});
   return {fetch:async(url,init)=>(call={url,init},{ok:true})};
 }});
 await fn('https://api.github.com/repos/user/repo',{headers:{Authorization:'Bearer test_read_only',Cookie:'no',Referer:'https://example.org',Foo:'bar'}});
 assert.deepEqual(call.init.headers,{Accept:'application/vnd.github+json',Authorization:'Bearer test_read_only'});
 assert.equal(call.init.credentials,'omit');assert.equal(call.init.method,'GET');assert.equal(call.init.redirect,'error');
 for(const url of ['http://api.github.com/repos/u/r','https://api.github.com.evil.test/repos/u/r','https://user@api.github.com/repos/u/r','https://api.github.com:444/repos/u/r','https://api.github.com/user','https://api.github.com/repos/u/r#secret'])
   await assert.rejects(fn(url),{code:'GITHUB_TRANSPORT_GUARD'});
 await assert.rejects(fn('https://api.github.com/repos/user/repo',{method:'POST'}),{code:'GITHUB_TRANSPORT_GUARD'});
 await assert.rejects(fn('https://api.github.com/repos/user/repo',{headers:{Authorization:'Basic test'}}),{code:'GITHUB_TRANSPORT_GUARD'});
});
test('reports fixed diagnostic labels and approved cause codes, never raw credentials',()=>{
 const cases=[
 ['DNS',Object.assign(Error('private.example with token123'),{cause:{code:'ENOTFOUND'}})],
 ['系统代理',Error('net::ERR_PROXY_CONNECTION_FAILED (https://user:secret@example.org)')],
 ['TLS',Error('net::ERR_CERT_AUTHORITY_INVALID extra private token123')],
 ['超时',Object.assign(Error('token123'),{name:'TimeoutError'})],
 ['未返回',Error('token123 private.example')]
 ];
 for(const [label,cause] of cases){const err=networkFailure(cause);assert.match(err.message,new RegExp(label));assert.doesNotMatch(err.message,/token123|secret|example\.org|private\.example/);}
 assert.match(httpFailure({status:401}).message,/令牌无效/);
 assert.match(httpFailure({status:403}).message,/读取权限/);
 assert.match(httpFailure({status:404}).message,/不可见/);
 assert.match(httpFailure({status:407}).message,/代理需要认证/);
 const rate=httpFailure({status:429,headers:new Headers({'retry-after':'45'})});
 assert.equal(rate.delay,45000);assert.equal(rate.transient,true);
});
test('GitHub Contents and Issue adapters both sanitize transport failures',async()=>{
 const fail=async()=>{throw Error('net::ERR_TUNNEL_CONNECTION_FAILED secret-token')};
 for(const job of [githubReader({},fail)('u/r','tasks/test.md'),issueReader({},fail)(17)]){
   await assert.rejects(job,e=>e.code==='ERR_TUNNEL_CONNECTION_FAILED'&&!e.message.includes('secret-token'));
 }
});
