'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {BASENAME,createGithubTokenVault}=require('../src/github-token-vault');
const {protectUpgrade}=require('../src/data-backup');
const {createElectronGithubFetch}=require('../relay/github-transport');
const token='github_pat_'+ 'A1b_'.repeat(22),other='ghp_'+ 'abc12'.repeat(8);
const KEY='MUSE_TASKS_READ_TOKEN';
function fixture(t){
 const top=fs.mkdtempSync(path.join(os.tmpdir(),'muse-gh-vault-')),root=path.join(top,'Manager');fs.mkdirSync(root);
 t.after(()=>fs.rmSync(top,{recursive:true,force:true}));
 const enc={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('mock-profile:'+Buffer.from(s).toString('base64')),
   decryptString:b=>{
    if(!b.toString().startsWith('mock-profile:'))throw Error('private details '+token);
    return Buffer.from(b.toString().slice(13),'base64').toString();
   }};
 return {root,enc,file:path.join(root,BASENAME),newVault:(env={},platform='win32')=>createGithubTokenVault(root,enc,{platform,env})};
}
test('explicit save encrypts at rest and survives fresh initialization; status never returns the token',t=>{
 const {newVault,file}=fixture(t), app=newVault({[KEY]:other});
 assert.deepEqual(app.status(),{state:'launch',canSave:true,hasSaved:false});
 assert.equal(fs.existsSync(file),false);
 assert.deepEqual(app.save('  '+token+'  '),{state:'saved',canSave:true,hasSaved:true});
 assert.equal(fs.readFileSync(file).includes(Buffer.from(token)),false);
 assert.equal(app.env[KEY],token);
 const restarted=newVault();
 assert.equal(restarted.env[KEY],token);
 assert.equal(JSON.stringify(restarted.status()).includes(token),false);
});
test('clear removes stored token and ignores launch environment for this process only',t=>{
 const f=fixture(t),launch={[KEY]:other},app=f.newVault(launch);
 app.save(token);assert.equal(app.env[KEY],token);
 assert.deepEqual(app.clear(),{state:'none',canSave:true,hasSaved:false});assert.equal(app.env[KEY],undefined);
 assert.equal(fs.existsSync(f.file),false);
 assert.equal(launch[KEY],other);assert.equal(f.newVault(launch).env[KEY],other);
 assert.equal(f.newVault().env[KEY],undefined);
});
test('non-Windows or unavailable DPAPI never saves; corruption never falls through to another token',t=>{
 const f=fixture(t),linux=f.newVault({},'linux');
 assert.throws(()=>linux.save(token),/未保存/);assert.equal(fs.existsSync(f.file),false);
 f.enc.isEncryptionAvailable=()=>false;
 const unavailable=f.newVault();
 assert.throws(()=>unavailable.save(token),/未保存/);
 f.enc.isEncryptionAvailable=()=>true;
 fs.writeFileSync(f.file,'broken encrypted bytes');
 const corrupted=f.newVault({[KEY]:other});
 assert.equal(corrupted.status().state,'unreadable');
 assert.throws(()=>corrupted.env[KEY],e=>/无法读取/.test(e.message)&&!e.message.includes(token)&&!e.message.includes(other));
});
test('invalid inputs, encryption error or plaintext result do not expose or persist secrets, or overwrite old ciphertext',t=>{
 const f=fixture(t),app=f.newVault();app.save(other);
 const prior=fs.readFileSync(f.file);
 for(const raw of ['Bearer '+token,'"\$env:MUSE_TASKS_READ_TOKEN='+token,'\"'+token+'\"',token+'\nabc'])assert.throws(()=>app.save(raw),/格式不正确/);
 f.enc.encryptString=()=>{throw Error('provider message '+token);};
 assert.throws(()=>app.save(token),e=>/未以明文保存/.test(e.message)&&!e.message.includes(token));
 f.enc.encryptString=s=>Buffer.from(s);
 assert.throws(()=>app.save(token),/未以明文保存/);
 assert.deepEqual(fs.readFileSync(f.file),prior);
});
test('upgrade backup preserves accounts but omits GitHub credentials and temporary copy',t=>{
 const f=fixture(t);f.newVault().save(token);
 fs.writeFileSync(f.file+'.tmp',Buffer.from('unused ciphertext'));
 fs.writeFileSync(path.join(f.root,'accounts.json'),JSON.stringify({accounts:[{id:'stable-account-id'}]}));
 const backup=protectUpgrade(f.root,'1.5.6');
 assert.match(fs.readFileSync(path.join(backup,'accounts.json'),'utf8'),/stable-account-id/);
 assert.equal(fs.existsSync(path.join(backup,BASENAME)),false);
 assert.equal(fs.existsSync(path.join(backup,BASENAME+'.tmp')),false);
 assert.equal(f.newVault().env[KEY],token);
});
test('replacement token changes shared GitHub read transport auth without loosening API origin or method',async t=>{
 const f=fixture(t),vault=f.newVault();vault.save(token);const used=[];
 const request=createElectronGithubFetch({fromPartition:()=>({fetch:async(url,init)=>{used.push({url,init});return {ok:true};}})});
 const send=(url,method='GET')=>request(url,{method,headers:{Authorization:'Bearer '+vault.env[KEY]}});
 const url='https://api.github.com/repos/yanyilong/zhuge-team-tasks/contents/tasks/test.md';
 await send(url);vault.save(other);await send(url);
 assert.equal(used[0].init.headers.Authorization,'Bearer '+token);
 assert.equal(used[1].init.headers.Authorization,'Bearer '+other);
 await assert.rejects(send(url,'POST'),{code:'GITHUB_TRANSPORT_GUARD'});
 await assert.rejects(send('https://elsewhere.test/repos/something'),{code:'GITHUB_TRANSPORT_GUARD'});
 assert.equal(used.length,2);
});
