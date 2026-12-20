'use strict';
const codes={
  TIMEOUT:['ERR_TIMED_OUT','ERR_CONNECTION_TIMED_OUT','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'],
  DNS:['ERR_NAME_NOT_RESOLVED','ERR_DNS_TIMED_OUT','ERR_NAME_RESOLUTION_FAILED','ENOTFOUND','EAI_AGAIN'],
  PROXY:['ERR_PROXY_CONNECTION_FAILED','ERR_NO_SUPPORTED_PROXIES','ERR_TUNNEL_CONNECTION_FAILED','ERR_PROXY_AUTH_UNSUPPORTED','ERR_MANDATORY_PROXY_CONFIGURATION_FAILED','ERR_PROXY_AUTH_REQUESTED'],
  TLS:['ERR_CERT_AUTHORITY_INVALID','ERR_CERT_COMMON_NAME_INVALID','ERR_CERT_DATE_INVALID','ERR_CERT_INVALID','ERR_SSL_PROTOCOL_ERROR','ERR_CERT_REVOKED','ERR_SSL_VERSION_OR_CIPHER_MISMATCH','UNABLE_TO_VERIFY_LEAF_SIGNATURE','SELF_SIGNED_CERT_IN_CHAIN','CERT_HAS_EXPIRED','CERT_NOT_YET_VALID'],
  REDIRECT:['ERR_TOO_MANY_REDIRECTS','ERR_UNSAFE_REDIRECT'],
  CONNECT:['ERR_CONNECTION_REFUSED','ERR_ADDRESS_UNREACHABLE','ERR_INTERNET_DISCONNECTED','ERR_CONNECTION_RESET','ERR_CONNECTION_CLOSED','ERR_NETWORK_CHANGED','ECONNREFUSED','ECONNRESET','ENETUNREACH','EHOSTUNREACH','EPIPE']
};
const hints={TIMEOUT:'连接超时',DNS:'DNS 无法解析',PROXY:'系统代理或代理认证连接失败',TLS:'TLS 证书或安全连接校验失败',REDIRECT:'拒绝重定向请求',CONNECT:'网络不可达或连接中断',UNKNOWN:'网络请求失败'};
function networkFailure(error,signal){
 if(error?.name==='TimeoutError'||signal?.reason?.name==='TimeoutError')
   return Object.assign(Error('GitHub 网络：连接超时（TIMEOUT）'),{transient:true,code:'TIMEOUT'});
 if(error?.code==='GITHUB_TRANSPORT_GUARD')
   return Object.assign(Error('GitHub 只读请求被本地安全规则拒绝'),{transient:false,code:'GITHUB_TRANSPORT_GUARD'});
 const haystack=[error?.code,error?.cause?.code,error?.message,error?.cause?.message].filter(v=>typeof v==='string').join(' ').slice(0,1500);
 for(const [kind,known] of Object.entries(codes)){
  const match=known.find(c=>new RegExp('(?:^|[^A-Z0-9_])'+c+'(?:[^A-Z0-9_]|$)').test(haystack));
  if(match)return Object.assign(Error('GitHub 网络：'+hints[kind]+'（'+match+'）'),{transient:!['TLS','REDIRECT'].includes(kind),code:match});
 }
 // Never pass through source exception text (can include proxy credentials or headers).
 return Object.assign(Error('GitHub 网络请求失败（未返回可识别的连接错误码）'),{transient:true,code:'UNKNOWN'});
}
function httpFailure(response,now=Date.now()){
 const s=response.status,hs=response.headers;
 const rate=s===429||s===403&&(hs?.get('x-ratelimit-remaining')==='0'||hs?.get('retry-after'));
 let hint;
 if(s>=300&&s<400)hint='拒绝重定向';
 else if(s===401)hint='令牌无效或已过期';
 else if(s===403&&!rate)hint='访问被拒绝，请检查令牌的仓库和读取权限';
 else if(s===404)hint='仓库、分支或文件不存在，或令牌不可见';
 else if(s===407)hint='系统代理需要认证';
 else if(rate)hint='请求受限，请等待 GitHub 解除限流';
 else if(s>=500)hint='GitHub 服务暂不可用';
 else hint='请求未成功';
 const e=Object.assign(Error('GitHub：'+hint+'（HTTP '+s+'）'),{transient:Boolean(rate)||s>=500||s===408,code:'HTTP_'+s});
 if(rate){
  const ra=hs?.get('retry-after'), wait=Number(ra)*1000||Date.parse(ra)-now||0, reset=Number(hs?.get('x-ratelimit-reset'))*1000-now||0;
  e.delay=Math.min(3600000,Math.max(30000,wait,reset));
 }
 return e;
}
function createElectronGithubFetch(electronSession){
 const isolated=electronSession.fromPartition('muse-dispatch-github-readonly',{cache:false});
 function refuse(){throw Object.assign(Error('Rejected GitHub transport request'),{code:'GITHUB_TRANSPORT_GUARD'});}
 return async (input,init={})=>{
  let u;try{u=new URL(input);}catch{refuse();}
  if(u.origin!=='https://api.github.com'||u.username||u.password||u.hash||!u.pathname.startsWith('/repos/')||
     (init.method!==undefined&&init.method!=='GET')||init.body!=null)refuse();
  const supplied=new Headers(init.headers);
  const auth=supplied.get('Authorization');
  if(auth&&!/^Bearer [a-zA-Z0-9_-]+$/.test(auth))refuse();
  const headers={Accept:'application/vnd.github+json',...(auth?{Authorization:auth}:{})};
  return isolated.fetch(u.href,{method:'GET',headers,signal:init.signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',bypassCustomProtocolHandlers:true});
 };
}
module.exports={createElectronGithubFetch,networkFailure,httpFailure};
