'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.MUSE_TEST_CHROMIUM ? {executablePath:process.env.MUSE_TEST_CHROMIUM} : {}),args:['--no-sandbox']});
  try{
    const page=await browser.newPage();
    const calls=[], errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const state={accounts:[],tasks:[],prompts:[],platforms:[],automation:{enabled:false,allowSubmit:true,port:17462}};
    await page.exposeFunction('fixtureMuseCall',(action,data)=>{
      calls.push({action,data});
      if(action==='state')return {ok:true,data:state};
      if(action==='claim-options')return {ok:true,data:{repository:'yanyilong/zhuge-team-tasks',roles:[{role:'诸葛',account:'主账号'},{role:'皮匠1',account:'成员一'}],mappings:[{role:'诸葛',name:'主账号',id:'a'},{role:'皮匠1',name:'成员一',id:'b'}]}};
      if(action==='claim-start')return {ok:true,data:{taskId:'controller-test-id'}};
      if(action==='claim-submit')return {ok:true,data:{state:'claimed',label:'GitHub 已确认领单'}};
      return {ok:true,data:true};
    });
    await page.addInitScript(()=>{window.muse={call:(...args)=>window.fixtureMuseCall(...args),onState:()=>{},onPage:()=>{},onNotice:()=>{}};});
    await page.goto(require('node:url').pathToFileURL(path.join(__dirname,'../src/index.html')).href);
    await page.locator('#tasks-button').click();
    await page.locator('#github-claim').click();
    await page.getByRole('button',{name:'设置角色与账号'}).click();
    await page.locator('#claim-role-1').fill('皮匠1');
    await page.getByRole('button',{name:'保存',exact:true}).click();
    assert.deepEqual(calls.find(c=>c.action==='claim-configure')?.data,[{id:'a',role:'诸葛'},{id:'b',role:'皮匠1'}]);
    await page.locator('#github-claim').click();
    await page.locator('#claim-controller').selectOption('诸葛');
    await page.locator('#claim-member').selectOption('皮匠1');
    await page.locator('#claim-task').fill('tasks/流程.md');
    await page.locator('#claim-brief').fill('创建测试报告');
    await page.getByRole('button',{name:'启动主控',exact:true}).click();
    assert.deepEqual(calls.find(c=>c.action==='claim-start')?.data,{controller:'诸葛',member:'皮匠1',task:'tasks/流程.md',brief:'创建测试报告'});
    await page.locator('#github-claim').click();
    await page.locator('#claim-mode').selectOption('status');
    await page.locator('#claim-controller').selectOption('皮匠1');
    await page.locator('#claim-member').selectOption('诸葛');
    await page.locator('#claim-task').fill('tasks/下一项.md');
    await page.locator('#claim-ref').fill('a'.repeat(40));
    await page.getByRole('button',{name:'查询',exact:true}).click();
    await page.getByText('GitHub 已确认领单',{exact:true}).waitFor();
    assert.deepEqual(calls.find(c=>c.action==='claim-submit')?.data,{controller:'皮匠1',member:'诸葛',task:'tasks/下一项.md',ref:'a'.repeat(40),operation:'status'});
    assert.deepEqual(errors,[]);
    console.log('PASS: desktop HTML role binding, dispatch and switched-controller status, through renderer and mocked IPC.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
