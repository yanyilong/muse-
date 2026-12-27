'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path=require('node:path'), os=require('node:os');
const {networkBook,networkURL,NETWORK_HOME}=require('../src/network-center');
const {skipNotice}=require('../src/notice-queue');
test('invitations must be HTTPS Muse links, without credentials or custom ports',()=>{
  assert.equal(networkURL(),NETWORK_HOME);
  assert.equal(networkURL('https://muse.ai/network/join?code=abc'),'https://muse.ai/network/join?code=abc');
  for(const url of ['javascript:alert(0)','http://muse.ai/link','https://muse.ai.other.org/path',
    'https://example.net@muse.ai/invite','https://muse.ai:7080/network','https://muse.ai/','https://muse.ai\\@fake/path',123])
    assert.throws(()=>networkURL(url));
});
test('opening is not confirmation, manual labels are symmetric, never transferable by alias',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'network-center-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const accounts=['a','b','c'].map(id=>({id,name:'same',platformId:'muse'}));
  const book=networkBook(root,{get:()=>({accounts})});
  assert.throws(()=>book.update('a','a','confirmed'));
  assert.equal(book.update('a','b','opened')[0].status,'opened');
  assert.equal(book.update('b','a','confirmed').length,1);
  assert.equal(book.update('a','b','opened')[0].status,'confirmed');
  assert.deepEqual(book.update('a','b','remove'),[]);
  book.update('a','b','confirmed');
  accounts.splice(1,1);
  assert.deepEqual(book.read(),[]);
  assert.throws(()=>book.update('a','b','confirmed'));
});
test('a network-routed pending job cannot be mislabeled as accepted or make a sent job sendable',()=>{
  const task={source:'github-claim-notice',mode:'execute',title:'claim-demo',status:'running',claimAssignment:{},execution:{stage:'not_sent'}};
  const info={noticeId:task.title,state:'network-routed',taskStatus:'未领'};
  const skipped=skipNotice(task,info);
  assert.equal(skipped.execution.stage,'not_sent');
  assert.match(skipped.message,/互联/);
  assert.equal(skipped.claimReceipt,undefined);
  assert.equal(skipNotice({...task,execution:{stage:'sending'}},info),null);
});
