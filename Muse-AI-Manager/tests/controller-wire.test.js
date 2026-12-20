'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {controllerJob,exactRef}=require('../relay/managed-claims');
const {wirePrompt,collectResult,resultMarkers}=require('../src/response-adapter');
const {prepareTask}=require('../src/adapters');

test('主控用专属三行回执，保留任务路径、账号要求、完成边界与 SHA 校验',()=>{
  const binding={task:'tasks/回归测试.md',controller:'主控',member:'执行',repository:'org/repo'};
  const job={...controllerJob(binding,'完成测试'),id:'dispatch',instructions:'使用中文',claimController:binding};
  const wire=wirePrompt(job,{natural:true});
  assert.match(wire,/使用中文/);
  assert.doesNotMatch(wire,/完整任务结果|完整正文或代码|直接给出完整结果/);
  const {begin,end,receipt}=resultMarkers(job.id);
  assert.ok(wire.includes(receipt));
  const [start,json,finish]=wire.split('\n').slice(-3);
  assert.equal(start,begin);
  assert.equal(finish,end);
  assert.equal(JSON.parse(json).task,binding.task);
  const ref='b'.repeat(40);
  const reply=[start,JSON.stringify({...JSON.parse(json),ref}),finish].join('\n');
  const result=collectResult(job,{messages:[
    {id:'u1',role:'user',text:wire},{id:'a1',role:'assistant',text:reply}
  ]});
  assert.equal(result.complete,true);
  assert.equal(result.fallback,false);
  assert.equal(exactRef(result.text,binding.task),ref);
});

test('派单回收缺少核验信息、消息 ID、网址或完整内容不符时不使用前缀匹配',()=>{
  const sentPrompt='a'.repeat(165)+'1',url='https://muse.ai/';
  const task={id:'job',mode:'execute',source:'github-claim-notice',prompt:sentPrompt};
  const messages=[{role:'user',id:'m1',text:sentPrompt},{role:'assistant',id:'a1',text:'不应收集',finalState:true}];
  for (const execution of [
    {sentPrompt},
    {sentPrompt,verifiedNotice:{url,messageId:'m2'}},
    {sentPrompt,verifiedNotice:{url:url+'other',messageId:'m1'}},
    {sentPrompt:'a'.repeat(165)+'2',verifiedNotice:{url,messageId:'m1'}}
  ]) {
    const result=collectResult({...task,execution},{url,messages});
    assert.equal(result.complete,false);
    assert.equal(result.text,'');
    assert.deepEqual(result.messageIds,[]);
  }
});

test('通知缺少原生回车通道时停止，不能退回按钮发送',async()=>{
  const task={source:'github-claim-notice',mode:'execute',prompt:'通知'};
  const adapter={composerSelector:'textarea',get submitSelector(){assert.fail('不能查询按钮')}};
  const result=await prepareTask(null,task,adapter);
  assert.equal(result.status,'needs_attention');
});

test('普通任务继续沿用正文要求和网站的发送按钮，且只点击一次',async()=>{
  const task={id:'ordinary',mode:'execute',prompt:'写一份报告'};
  let clicks=0;
  const input={isContentEditable:true,getClientRects:()=>[{}],focus(){},dispatchEvent(){}};
  const button={getClientRects:()=>[{}],getAttribute:()=>null,click(){clicks++}};
  const document={
    querySelectorAll:sel=>sel==='textarea'?[input]:[button],
    createRange:()=>({selectNodeContents(){}}),
    execCommand:(_op,_ui,value)=>{input.innerText=value;return true}
  };
  const window={getSelection:()=>({removeAllRanges(){},addRange(){}})};
  const contents={isDestroyed:()=>false,isLoading:()=>false,executeJavaScript:code=>
    vm.runInNewContext(code,{window,document,Event,InputEvent:Event,setTimeout:callback=>callback()})};
  const result=await prepareTask(contents,task,{composerSelector:'textarea',submitSelector:'button'});
  assert.equal(result.status,'submitted');
  assert.equal(input.innerText,wirePrompt(task));
  assert.match(input.innerText,/完整正文或代码/);
  assert.equal(clicks,1);
});
