'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {createDesk}=require('../src/desk-store');
const {verifyChat}=require('../src/chat-recheck');
const stub={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
function directory(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'manager-desk-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('local acceptance rechecks pinned artifact and revision, keeps immutable previous text after closure',async t=>{
  const dir=directory(t),desk=createDesk(dir,stub),file='第一集.md',artifact='deliverables/第一集.md';
  let ref='1'.repeat(40),sha='2'.repeat(40),cardSha='3'.repeat(40),stale=false,content='原文';
  const board={read:async()=>({ref,stale,cards:[{file,cardSha,title:'第一集',member:'主控',cat:'视频',delivery:{files:[artifact]}}]}),
    preview:async()=>({sha,content})};
  const accept=(patch={})=>desk.accept({ref,sha,file,artifact,content:'伪造',...patch},()=>board);
  await assert.rejects(accept({artifact:'../其他文件'}));
  await assert.rejects(accept({ref:'b'.repeat(40)}));
  await assert.rejects(accept({sha:'0'.repeat(40)}));
  stale=true;await assert.rejects(accept());stale=false;
  const r=await accept();
  assert.equal(desk.read(r).content,'原文');
  assert.equal((await accept()).id,r.id);
  ref='a'.repeat(40);
  assert.equal((await accept()).id,r.id);
  sha='9'.repeat(40);content='新版';
  const changed=await accept();
  assert.notEqual(r.id,changed.id);
  cardSha='e'.repeat(40);
  const rerouted=await accept();
  assert.notEqual(rerouted.id,changed.id);
  const again=createDesk(dir,stub);
  assert.equal(again.list().records.length,3);
  assert.equal(again.read(r).content,'原文');
  assert.equal(again.read(changed).content,'新版');
  assert.throws(()=>again.read({id:'../../file'}));
  await assert.rejects(desk.accept({ref,sha,file,artifact},()=>({...board})));
});
test('draft targets and decisions persist without accepting arbitrary files or mismatched recipients',t=>{
  const dir=directory(t),desk=createDesk(dir,stub);
  const id=randomUUID(),member=randomUUID(),roundId=randomUUID();
  const draft={id,memberIds:[member,randomUUID()],recipients:[member],text:'发给一人',roomUpdatedAt:'1',requestId:randomUUID()};
  desk.saveDraft(draft);
  desk.decide({roundId});desk.decide({roundId});
  const again=createDesk(dir,stub);
  assert.deepEqual(again.list().decisions,[roundId]);
  assert.throws(()=>again.saveDraft({...draft,recipients:[randomUUID()]}));
  assert.throws(()=>again.saveDraft({...draft,id:'../draft'}));
  assert.throws(()=>createDesk(dir,{isEncryptionAvailable:()=>false}).saveDraft(draft));
  assert.deepEqual(again.readDraft({id}),draft);
  again.saveDraft({id,clear:true});
  assert.equal(desk.readDraft({id}),null);
});
test('read-only recovery needs the same stable answer on the matching page, never resubmits',async()=>{
  const home='https://muse.ai/',url=home+'chat/approved';
  const task={id:randomUUID(),accountId:randomUUID(),source:'manager-chat',status:'failed',prompt:'核对',
    execution:{conversationURL:url,stage:'awaiting_response',sentPrompt:'核对',baselineIds:['old'],chatProof:{id:'u',url}}};
  const messages=[{role:'user',id:'u',text:'核对'},{role:'assistant',id:'a',text:'最终回答已确认',finalState:true}];
  let wrote;
  const check=(observe,patch={})=>verifyChat({task,home,observe,readTask:()=>task,pause:async()=>{},update:(id,value)=>{assert.equal(id,task.id);wrote=value},...patch});
  await assert.rejects(check(()=>({url:home,messages})));
  await assert.rejects(check(()=>({url,messages:[{...messages[0],delivery:'unconfirmed'},messages[1]]})));
  await assert.rejects(check(()=>({url,messages}),{readTask:()=>({...task,status:'cancelled'})}));
  await assert.rejects(check(()=>({url,messages}),{task:{...task,execution:{...task.execution,stage:'not_sent'}}}));
  assert.equal(wrote,undefined);
  await check(()=>({url,messages}));
  assert.equal(wrote.status,'completed');
  assert.equal(wrote.result,messages[1].text);
});
test('acceptance only links explicitly selected original replies from the stated round',async t=>{
  const roundId=randomUUID(),taskId=randomUUID(),other=randomUUID();
  const job={id:taskId,source:'manager-chat',chatRoomId:randomUUID(),chatRoomName:'评审',chatMemberName:'甲',prompt:'讨论项',chatRoundId:roundId,status:'completed',result:'意见'};
  const desk=createDesk(directory(t),stub,{tasks:()=>[],archivedTask:id=>id===taskId?job:null});
  const ref='a'.repeat(40),sha='b'.repeat(40),file='作品.md',artifact='deliverables/讨论.md';
  const board={read:async()=>({ref,cards:[{file,cardSha:sha,delivery:{files:[artifact]}}]}),preview:async()=>({sha,content:'原件'})};
  const accept=patch=>desk.accept({ref,file,artifact,sha,roundId,taskIds:[taskId],note:'意见采纳',...patch},()=>board);
  await assert.rejects(accept({roundId:other}));
  await assert.rejects(accept({taskIds:[taskId,other]}));
  await assert.rejects(accept({note:'x'.repeat(1001)}));
  const r=desk.read(await accept());
  assert.equal(r.note,'意见采纳');
  assert.deepEqual(r.discussion.replies,[{taskId,member:'甲',text:'意见'}]);
});
