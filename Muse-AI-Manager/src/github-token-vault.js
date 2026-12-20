'use strict';
const fs=require('node:fs'),path=require('node:path');
const {atomicWrite}=require('./store');

const BASENAME='github-read-token.bin';
const KEY='MUSE_TASKS_READ_TOKEN';
const tokenRE=/^(?:github_pat_[A-Za-z0-9_]{20,384}|ghp_[A-Za-z0-9]{30,192})$/;
function parsed(raw){return typeof raw==='string'&&raw.length<=432&&tokenRE.test(raw.trim())?raw.trim():null;}
function createGithubTokenVault(root,encryption,{platform=process.platform,env=process.env}={}){
 const filename=path.join(root,BASENAME);
 let cached=null, envAllowed=true;
 function available(){
  if(platform!=='win32')return false;
  try{return encryption.isEncryptionAvailable()===true;}catch{return false;}
 }
 function current(){
  if(fs.existsSync(filename)){
   if(!available())return {state:'unavailable'};
   try{
    const st=fs.lstatSync(filename);
    if(!st.isFile()||st.isSymbolicLink()||st.size<=0||st.size>16384)return {state:'unreadable'};
    const token=cached||parsed(encryption.decryptString(fs.readFileSync(filename)));
    if(!token)return {state:'unreadable'};
    cached=token;return {state:'saved',token};
   }catch{return {state:'unreadable'};}
  }
  cached=null;
  const launch=envAllowed?parsed(env[KEY]):null;
  return launch?{state:'launch',token:launch}:{state:envAllowed&&env[KEY]?'invalid-launch':'none'};
 }
 function status(){
  const cur=current();
  return {state:cur.state,canSave:available(),hasSaved:fs.existsSync(filename)};
 }
 function save(raw){
  const token=parsed(raw);
  if(!token)throw Error('令牌格式不正确。请粘贴 GitHub PAT，不包含引号、Bearer 或命令。');
  if(!available())throw Error('此电脑未提供可用的 Windows 安全存储，令牌未保存。');
  try{
   const encrypted=encryption.encryptString(token);
   if(!Buffer.isBuffer(encrypted)||!encrypted.length||encrypted.length>16384||
      encrypted.includes(Buffer.from(token,'utf8'))||encrypted.includes(Buffer.from(token,'utf16le')))throw Error('unusable encrypted data');
   atomicWrite(filename,encrypted);
  }catch{throw Error('令牌无法加密或写入；未以明文保存。');}
  cached=token;
  return status();
 }
 return {
  status, save,
  clear(){
   try{fs.rmSync(filename,{force:true});fs.rmSync(filename+'.tmp',{force:true});}
   catch{throw Error('无法清除本机令牌，请检查数据目录访问权限。');}
   cached=null;envAllowed=false;
   return status();
  },
  env:{
   get [KEY](){
    const {state,token}=current();
    if(state==='unavailable'||state==='unreadable')throw Error('无法读取本机安全存储的 GitHub 令牌，请重新保存或清除旧令牌。');
    if(state==='invalid-launch')throw Error('启动时的 GitHub PAT 格式不正确，请在设置中保存有效令牌。');
    return token;
   }
  }
 };
}
module.exports={BASENAME,createGithubTokenVault};
