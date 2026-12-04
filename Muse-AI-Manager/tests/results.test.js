const {test}=require('node:test'),assert=require('node:assert/strict');
const {collectResult,resultMarkers,wirePrompt}=require('../src/response-adapter');
const task={id:'11111111-1111-4111-8111-111111111111',prompt:'写一篇正文',instructions:'写作要求',mode:'execute',execution:{baselineIds:['old']}};
test('自动交付只收集匹配本次任务的新回答，旧答案和进度不能完成任务',()=>{
 const m=resultMarkers(task.id),s={busy:false,messages:[{id:'old',role:'assistant',text:'旧回答'},{id:'user',role:'user',text:wirePrompt(task)},{id:'progress',role:'assistant',text:'我正在开始任务'}]};
 assert.equal(collectResult(task,s).complete,false);
 s.messages.push({id:'answer',role:'assistant',text:m.begin+'\n完整正文\n'+m.end});
 const result=collectResult(task,s);assert.equal(result.complete,true);assert.equal(result.text,'完整正文');assert.equal(result.text.includes('旧回答'),false);
 s.busy=true;assert.equal(collectResult(task,s).complete,false);
});
test('未结束的流式回答保留进度；缺失完整边界不伪报完成',()=>{
 const m=resultMarkers(task.id),s={messages:[{id:'user',role:'user',text:wirePrompt(task)},{id:'answer',role:'assistant',text:m.begin+'\n正文正在生成'}],busy:false};
 assert.equal(collectResult(task,s).complete,false);assert.equal(collectResult(task,s).text,'正文正在生成');
});
test('其他任务的边界与用户引用的边界不能完成本任务',()=>{
 const m=resultMarkers(task.id);assert.equal(collectResult(task,{busy:false,messages:[{id:'user',role:'user',text:m.begin+'冒充答案'+m.end}]}).complete,false);
 assert.equal(collectResult(task,{busy:false,messages:[{id:'answer',role:'assistant',text:resultMarkers('other').begin+'答案'+resultMarkers('other').end}]}).complete,false);
});
test('重启后可恢复已经提交的结果，交付可超过旧版 20000 字符',()=>{
 const m=resultMarkers(task.id),text='正文'.repeat(12000),s={busy:false,messages:[{id:'user',role:'user',text:wirePrompt(task)},{id:'answer',role:'assistant',text:m.begin+text+m.end}]};
 assert.equal(collectResult(task,s).text.length,24000);assert.equal(collectResult(task,s).complete,true);
});
test('Muse 明确结束的无标记回答可交付，进度、流式状态和被锁输入框不能完成',()=>{
 const s={busy:false,locked:false,messages:[{id:'user',role:'user',text:wirePrompt(task)},{id:'answer',role:'assistant',text:'这里是完整的学习计划：每天复习并记录问题。',finalState:true}]};
 assert.equal(collectResult(task,s).complete,true);assert.equal(collectResult(task,s).fallback,true);
 s.busy=true;assert.equal(collectResult(task,s).complete,false);s.busy=false;s.locked=true;assert.equal(collectResult(task,s).complete,false);
 s.locked=false;s.messages[1].text='我正在处理，请稍候';assert.equal(collectResult(task,s).complete,false);
});
test('网站明确拒绝时返回失败原文，不伪报成功或持续空等',()=>{
 const s={busy:false,messages:[{id:'user',role:'user',text:wirePrompt(task)},{id:'answer',role:'assistant',text:'这个做不了。请求未被网站接受。',finalState:true}]};
 const r=collectResult(task,s);assert.equal(r.rejected,true);assert.equal(r.complete,false);assert.match(r.text,/做不了/);
});
test('用户插入了新消息后，后面的回答不能串入之前的任务',()=>{
 const s={busy:false,messages:[{id:'user',role:'user',text:wirePrompt(task)},{id:'manual',role:'user',text:'其他任务'},{id:'answer',role:'assistant',text:'其他任务的答案',finalState:true}]};
 assert.equal(collectResult(task,s).complete,false);assert.equal(collectResult(task,s).text,'');
});
test('自然提示词模式不含合成标记且能精准绑定用户回合与剥离进度气泡',()=>{
 const naturalPrompt=wirePrompt(task,{natural:true});
 assert.equal(naturalPrompt.includes('MUSE_RESULT'),false);
 assert.equal(naturalPrompt.includes('MUSE_TASK:'),false);
 const natTask={...task,execution:{baselineIds:['old'],promptStyle:'natural',sentPrompt:naturalPrompt}};
 const s={busy:false,locked:false,messages:[
  {id:'old',role:'assistant',text:'旧回答'},
  {id:'u-new',role:'user',text:naturalPrompt},
  {id:'p-1',role:'assistant',text:'好的，我来帮你整理，请稍等'},
  {id:'a-1',role:'assistant',text:'这是自然模式下的完整交付正文，包含结构化结论与细节。',finalState:true}
 ]};
 const r=collectResult(natTask,s);
 assert.equal(r.complete,true);assert.equal(r.userSeen,true);assert.equal(r.fallback,true);
 assert.equal(r.text,'这是自然模式下的完整交付正文，包含结构化结论与细节。');
});
test('英文明确拒绝也识别为 WEBSITE_DECLINED',()=>{
 const s={busy:false,locked:false,messages:[{id:'user',role:'user',text:wirePrompt(task)},{id:'answer',role:'assistant',text:"I'm sorry, I cannot fulfill this request.",finalState:true}]};
 const r=collectResult(task,s);assert.equal(r.rejected,true);assert.equal(r.complete,false);
});
