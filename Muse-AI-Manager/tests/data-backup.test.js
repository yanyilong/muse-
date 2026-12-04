'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { protectUpgrade } = require('../src/data-backup');
test('升级前完整备份，程序版本变化不会覆盖浏览器登录数据', t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-upgrade-test-')); t.after(() => fs.rmSync(parent, { recursive: true, force: true })); const root = path.join(parent, 'manager'); fs.mkdirSync(path.join(root, 'profiles/fixed-uuid/IndexedDB'), { recursive: true });
  fs.writeFileSync(path.join(root, 'accounts.json'), '{"fixture":true}'); fs.writeFileSync(path.join(root, 'profiles/fixed-uuid/IndexedDB/token.ldb'), 'fixture-login-data'); fs.writeFileSync(path.join(root, 'account-links.bin'), 'encrypted-fixture');
  const backup = protectUpgrade(root, '1.0.1');
  assert.equal(fs.readFileSync(path.join(backup, 'profiles/fixed-uuid/IndexedDB/token.ldb'), 'utf8'), 'fixture-login-data');
  assert.equal(fs.readFileSync(path.join(backup, 'account-links.bin'), 'utf8'), 'encrypted-fixture');
  assert.equal(fs.readFileSync(path.join(root, 'profiles/fixed-uuid/IndexedDB/token.ldb'), 'utf8'), 'fixture-login-data');
  assert.equal(protectUpgrade(root, '1.0.1'), null);
  assert.ok(protectUpgrade(root, '1.0.2')); assert.equal(fs.readdirSync(root + '-Backups').length, 2);
});
