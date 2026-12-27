'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {collectResult, wirePrompt} = require('../src/response-adapter');

const job = {id:'private',mode:'execute',source:'manager-chat',prompt:'你会什么？',
  execution:{sentPrompt:'你会什么？', baselineIds:['old']}};
const page = {url:'https://muse.ai/chat/a',messages:[
  {id:'old',role:'user',text:job.prompt},
  {id:'new',role:'user',text:job.prompt},
  {id:'reply',role:'assistant',text:'我会下中国象棋。',finalState:true}
]};
test('local chat sends plain text and accepts short answers, not a typing indicator',()=>{
  assert.equal(wirePrompt(job),job.prompt);
  const first = collectResult(job,page);
  assert.ok(first.complete && first.userSeen);
  assert.deepEqual(first.chatProof,{id:'new',url:page.url});
  const pending=structuredClone(page);
  pending.messages[2].text='正在回复…';
  assert.equal(collectResult(job,pending).complete,false);
});
test('chat preview requires its own new user row and exact normalized message',()=>{
  const stale=structuredClone(page);
  stale.messages[1].text='其他提问 '+job.prompt;
  assert.equal(collectResult(job,stale).text,'');
  stale.messages.splice(1,1);
  assert.equal(collectResult(job,stale).text,'');
});
test('chat will not attach unrelated replies after a navigation or explicit delivery failure',()=>{
  const bound=structuredClone(job);
  bound.execution.chatProof=collectResult(job,page).chatProof;
  const moved=collectResult(bound,{...page,url:'https://muse.ai/chat/b'});
  assert.ok(moved.chatIssue && !moved.complete && !moved.text);
  const changed=structuredClone(page);
  changed.messages[1].id='other';
  assert.equal(collectResult(bound,changed).text,'');
  const failed=structuredClone(page);
  failed.messages[1].delivery='unconfirmed';
  assert.ok(collectResult(bound,failed).chatIssue);
});
