'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { parseMessages } = require('../relay/message-parser');
const file = '诸葛/2026-12-21.md';
test('留言按原文行号拆分，保留不精确时间、跨箱引用和个人记录', () => {
  const [mail, note] = parseMessages(file, [
    '\uFEFF# 诸葛 2026-12-21', '',
    '## [MSG-20261221-MAX-02] 皮匠Max → 诸葛 18:2x 回信',
    '> 引用上次：MSG-20261221-ZG-02 和 GB-20261221-11，GB-11 以及 MSG-20261221-ZG-02',
    '第一行', '', '- 第三行。另提及 MSG-20261221-ZG-99',
    '状态：待回复', '',
    '## [MSG-20261221-ZG-04] 诸葛记录 19:01 备忘', '已保存', '状态:已办结',
  ].join('\r\n'));
  assert.deepEqual(mail, {
    file, line: 3, kind: 'mail', id: 'MSG-20261221-MAX-02', date: '2026-12-21', time: '18:2x',
    from: '皮匠Max', to: '诸葛', title: '回信', state: '待回复',
    quote: 'MSG-20261221-ZG-02 和 GB-20261221-11，GB-11 以及 MSG-20261221-ZG-02',
    refs: ['MSG-20261221-ZG-02', 'GB-20261221-11'], body: '第一行\n\n- 第三行。另提及 MSG-20261221-ZG-99',
  });
  assert.equal(note.kind, 'note');
  assert.equal(note.from, '诸葛');
  assert.equal(note.to, '');
  assert.equal(note.line, 10);
  assert.equal(note.state, '已办结');
});
test('广播独立，空收件箱不生成假消息，索引按原编号匹配而非正文状态', () => {
  const [item] = parseMessages('_广播/2026-12-21.md', '## [GB-20261221-11] 诸葛 → 全员 17:52 公告\n请查阅附件');
  assert.equal(item.kind, 'broadcast');
  assert.equal(item.to, '全员');
  assert.equal(item.id, 'GB-20261221-11');
  assert.equal(item.state, '');
  assert.deepEqual(parseMessages(file, '# 诸葛 2026-12-21\n'), []);
  assert.deepEqual(parseMessages('_索引.md', '# 未回清单\n- 暂无待回复消息。'), []);
  assert.deepEqual(parseMessages('README.md', '## [MSG-20261221-A-02] A → B 18:00 演示'), []);
  const index = parseMessages('_索引.md', '# 未回\n- MSG-20261221-ZG-07 诸葛回复Dot GB-11 — 待Dot回复\n- [GB-20261221-11] 待确认');
  assert.deepEqual(index.map(m => m.id), ['MSG-20261221-ZG-07', 'GB-20261221-11']);
  assert.equal(index[0].kind, 'index');
  assert.equal(index[0].body, 'MSG-20261221-ZG-07 诸葛回复Dot GB-11 — 待Dot回复');
});
test('旧板识别两种日期顺序、缺时间、多人提及、专题回复和多行正文', () => {
  const old = parseMessages('留言板.md', [
    '# 团队留言板', '- 规则和示例', '## 留言',
    '- 2026-12-20 16:3x [诸葛巡检] @皮匠Max @皮匠2 测试',
    '- [小乔] 2026-12-21 12:00 @诸葛 收到',
    '- 2026-12-21 [皮匠3] 没有时间',
    '## 【Dot 回复｜测试｜GB-20261221-09】',
    '- 第一项', '- 第二项', '', 'Dot',
    '- [周瑜] @小乔 未附日期',
  ].join('\n'));
  assert.equal(old.length, 5);
  assert.ok(old.every(m => m.kind === 'archive'));
  assert.equal(old[0].line, 4);
  assert.equal(old[0].from, '诸葛');
  assert.equal(old[0].to, '皮匠Max、皮匠2');
  assert.equal(old[0].time, '16:3x');
  assert.equal(old[1].from, '小乔');
  assert.equal(old[1].time, '12:00');
  assert.equal(old[2].time, '');
  assert.equal(old[3].from, 'Dot');
  assert.equal(old[3].id, 'GB-20261221-09');
  assert.match(old[3].body, /第一项\n- 第二项/);
  assert.equal(old[4].date, '');
  assert.equal(old[4].from, '周瑜');
  const [topic] = parseMessages('留言板.md', '## 留言\n- 【给 Dot｜测试｜GB-20261220-01】[诸葛] 2026-12-20 19:00 讨论');
  assert.equal(topic.from, '诸葛');
  assert.equal(topic.to, 'Dot');
  assert.equal(topic.date, '2026-12-20');
  assert.equal(parseMessages('留言板.md', '## 留言\n一条无格式的旧留言')[0].body, '一条无格式的旧留言');
});
test('缓存前逐行遮蔽凭据，正常用量说明和公开文档原文可搜', () => {
  const sample = [
    '## [MSG-20261221-X-02] 研究员_A → 诸葛 12:00 口令：MASKED1',
    '> 引用上次：密码=MASKED2', 'Authorization: Bearer MASKED3', 'Cookie: session=MASKED4',
    'https://example.org/?token=MASKED5', 'ghp_MASKED6abcdef123456789',
    'API_KEY = MASKED7', '验证码 123456', '请核对 token 用量和 Cookie 是否过期。', 'https://example.org/help',
    '-----BEGIN PRIVATE KEY-----', 'MASKED8', '-----END PRIVATE KEY-----', '状态：已回复',
  ].join('\n');
  for (const [path, text] of [[file, sample], ['留言板.md', '## 留言\n- 2026-12-21 [甲] 通知\n' + sample], ['_索引.md', '- MSG-20261221-X-02 \n' + sample]]) {
    const result = JSON.stringify(parseMessages(path, text));
    assert.doesNotMatch(result, /MASKED|123456/);
    assert.match(result, /核对 token 用量和 Cookie 是否过期/);
    assert.match(result, /example.org\/help/);
  }
});
