'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { parseCard, createTeamBoard } = require('../relay/team-board');
const name = '项目.md';
test('交付件从主控最新记录区分用户确认和未指明的审核，暂停、完成、改口不带出旧待办', () => {
  const log = '\n## 记录区\n- [诸葛] 整卡维持待审核：首批稿与第二篇一并待报yilong确认再发；第三篇已由诸葛定点修订，本轮不重复审，仍待审核不发布。';
  const a = parseCard(name, '状态：待审核' + log);
  assert.deepEqual(a.delivery.rows.map(r => [r.name, r.status]), [['首批稿','等我确认'],['第二篇','等我确认'],['第三篇','待审核']]);
  for (const state of ['已暂停', '已完成', '待核对', '已取消', '常驻']) assert.equal(parseCard(name, '状态：' + state + log).delivery, undefined);
  for (const change of ['[诸葛] 已确认', '[诸葛] 不再待用户确认', '[诸葛] 稿件待确认', '[执行人] 稿件待用户确认']) {
    assert.equal(parseCard(name,'状态：进行中' + log + '\n- ' + change).delivery.rows.length, 0);
  }
  const carry = '\n- 2026-12-27 19:14 [诸葛巡检验收] 分镜已过，甲整套+乙/丙样张等批不变。';
  const image = '状态：进行中\n## 记录区';
  assert.equal(parseCard(name, image + carry).delivery.rows.length, 0);
  const b = parseCard(name,image + '\n- [诸葛] 甲整套+乙丙样张仍等yilong过目。' + carry);
  assert.deepEqual(b.delivery.rows.map(r => r.name), ['甲整套','乙样张','丙样张']);
});
test('明确交付清单优先，重复标记待核对，排除引用、代码块、越界路径与敏感字段', () => {
  const log = '状态：进行中\n## 交付清单\n- 甲 | 等我确认 | deliverables/文章/甲.md\n- 乙｜已交付\n- 乙｜等我确认\n- 丙 | 待审核 | deliverables/../private.md\n- 密码 | 等我确认\n> - 旧稿 | 等我确认\n~~~\n- 误报 | 等我确认\n~~~\n## 记录区\n- [诸葛] 旧稿待用户确认。';
  const {delivery} = parseCard(name, log);
  assert.deepEqual(delivery.files, ['deliverables/文章/甲.md']);
  assert.deepEqual(delivery.rows.map(r => r.status), ['等我确认', '待核对', '待审核']);
});
test('只允许当前快照任务引用的普通文稿，拒绝链接和任意路径，预览不落盘', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-board-preview-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const ref = 'a'.repeat(40), rootSha = 'b'.repeat(40), folder = 'c'.repeat(40), sha = 'd'.repeat(40);
  const artifact = 'deliverables/稿件.md';
  const card = parseCard(name, '状态：待审核\n## 记录区\n- [诸葛] '+artifact+'。');
  const file = path.join(root, 'team-board-v1.json');
  fs.writeFileSync(file, JSON.stringify({ref,rootSha,items:[{sha, card}],checkedAt:new Date().toISOString()}));
  const body = '文稿测试内容';
  let mode = '100644';
  const board = createTeamBoard({root, env:{MUSE_TASKS_READ_TOKEN:'test'},fetcher:async (url, options)=>{
    const id = url.split('/').at(-1);
    assert.equal(options.method,'GET');
    const entry = id === rootSha ? {type:'tree',path:'deliverables',sha:folder} :
      {type:'blob',path:'稿件.md',mode,sha,size:Buffer.byteLength(body)};
    return {ok:true, json:async()=> id === sha ? {sha,encoding:'base64',content:Buffer.from(body).toString('base64')} :
      {sha:id,truncated:false,tree:[entry]}};
  }});
  const args = {ref,file:name,artifact};
  assert.deepEqual(await board.preview(args), {sha, content:body});
  assert.equal(fs.readFileSync(file,'utf8').includes(body),false);
  for (const bad of [{file:'另一个.md'},{ref:'f'.repeat(40)},{artifact:'deliverables/其他.md'},{artifact:'deliverables/../a.md'}])
    await assert.rejects(board.preview({...args,...bad}), /文件不存在/);
  mode = '120000';
  await assert.rejects(board.preview(args), /原件/);
});
