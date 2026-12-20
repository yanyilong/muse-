'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseQuotaText } = require('../src/quota-adapter');

test('Muse 简体用量页分别读取周限额和从不过期的额外用量', () => {
  const cached = '周限额重置时间:12月23日\n已使用 100%\n额外的使用额度\n从不过期\n已使用 1%(剩余 39 亿个词元)';
  const q = parseQuotaText(cached);
  assert.equal(q.found, true);
  assert.equal(q.weekly_reset, '12月23日');
  assert.equal(q.weekly_used_pct, 100);
  assert.equal(q.extra_used_pct, 1);
  assert.equal(q.extra_left, '剩余 39 亿个词元');
  assert.equal(q.extra_expires, 'never');
  assert.equal(q.raw, cached);
  assert.ok(Number.isFinite(Date.parse(q.checked_at)));
});

test('缺少周用量时额外额度不可替代周额度', () => {
  const q = parseQuotaText('使用量\n周限额重置时间：12月24日\n额外的使用额度\n从不过期\n已使用 0%\n（剩余 40 亿个词元）');
  assert.equal(q.found, false);
  assert.equal(q.weekly_used_pct, undefined);
  assert.equal(q.extra_used_pct, 0);
  assert.equal(q.extra_left, '剩余 40 亿个词元');
});

test('繁体分行、零余额、已过期及全角符号', () => {
  const q = parseQuotaText('使用量\n週限額重設時間：12月25日\n已使用 ０％\n額外的使用額度\n已過期\n已使用\n100%\n剩餘\n0 個詞元\n語言\n繁體中文');
  assert.equal(q.weekly_used_pct, 0);
  assert.equal(q.weekly_reset, '12月25日');
  assert.equal(q.extra_used_pct, 100);
  assert.equal(q.extra_left, '剩餘 0 個詞元');
  assert.equal(q.extra_expires, 'expired');
});

test('英文额外额度分行、到期日期和独立余额', () => {
  const q = parseQuotaText('Usage\nWeekly limit resets on Dec 25\n3.5% used\nAdditional usage\nExpires on Jan 1, 2027\n4% used\n(3.9 billion tokens left)\nLanguage\nEnglish');
  assert.equal(q.weekly_used_pct, 3.5);
  assert.equal(q.extra_used_pct, 4);
  assert.equal(q.extra_left, '3.9 billion tokens left');
  assert.equal(q.extra_expires, 'Jan 1, 2027');
  const remaining = parseQuotaText('Extra tokens\nNever expires\n1,024 tokens remaining');
  assert.equal(remaining.found, false);
  assert.equal(remaining.extra_left, '1,024 tokens remaining');
  assert.equal(remaining.extra_expires, 'never');
  assert.equal(remaining.extra_used_pct, undefined);
});

test('weekly exhausted with fixed tokens, including fractional, expired and depleted balances', () => {
  const { evaluateAccountQuota } = require('../src/dispatch');
  const depleted = (extra_left, extra_expires = 'never') =>
    evaluateAccountQuota({ quota: { weekly_used_pct: 100, extra_left, extra_expires } }).depleted;
  assert.equal(depleted('剩余 0.5 亿个词元'), false);
  assert.equal(depleted('剩余 0 亿个词元'), true);
  assert.equal(depleted('39 tokens left', 'expired'), true);
  assert.equal(depleted('0 tokens left'), true);
});
