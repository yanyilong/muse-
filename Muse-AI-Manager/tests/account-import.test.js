'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../src/store');
const { AccountSecrets } = require('../src/account-secrets');
const { parseAccountImport, importAccounts } = require('../src/account-import');
const fixtureEncryption = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(text), decryptString: data => data.toString() };
test('保留 + 别名、空格规范化、基础收件邮箱，重复导入保留账号 ID', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-import-test-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const entries = parseAccountImport('  test+alias@example.com----https://mail.example/latest?email=test%40example.com&token=fixture-token\n\nsecond@example.com  ');
  assert.equal(entries[0].email, 'test+alias@example.com'); assert.equal(entries[0].receivingEmail, 'test@example.com');
  const store = new Store(root), secrets = new AccountSecrets(root, fixtureEncryption);
  assert.equal(importAccounts(store, secrets, entries).added, 2); const id = store.get().accounts[0].id;
  store.update(id, { confirmed: true, name: '我的账号' });
  assert.equal(importAccounts(store, secrets, entries).added, 0); assert.equal(store.get().accounts[0].id, id); assert.equal(store.account(id).confirmed, true);
  assert.ok(secrets.get(id).includes('fixture-token'));
  assert.ok(!fs.readFileSync(store.file, 'utf8').includes('fixture-token'));
});
test('拒绝重复、无效邮箱和非 HTTPS 外部链接，错误不暴露收码令牌', () => {
  assert.throws(() => parseAccountImport('a@example.com\na@example.com'), /重复/);
  assert.throws(() => parseAccountImport('wrong----https://mail.example/'), /邮箱格式/);
  assert.throws(() => parseAccountImport('a@example.com----http://mail.example/?token=private-fixture'), e => !e.message.includes('private-fixture') && e.message.includes('HTTPS'));
});
