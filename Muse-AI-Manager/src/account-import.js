'use strict';
const { randomUUID } = require('node:crypto');
const { normalizeURL } = require('./store');

function parseAccountImport(value) {
  if (typeof value !== 'string' || value.length > 1000000) throw new Error('导入内容为空或过长');
  const lines = value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length || lines.length > 1000) throw new Error('请填写 1 到 1000 行账号');
  const entries = [], seen = new Set();
  for (let index = 0; index < lines.length; index++) {
    const split = lines[index].indexOf('----');
    const email = (split < 0 ? lines[index] : lines[index].slice(0, split)).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 100) throw new Error(`第 ${index + 1} 行的邮箱格式不正确`);
    let verificationURL = split < 0 ? '' : lines[index].slice(split + 4).trim();
    if (verificationURL) { try { if (verificationURL.length > 4096) throw new Error(); verificationURL = normalizeURL(verificationURL); } catch { throw new Error(`第 ${index + 1} 行的验证码链接格式不正确，请使用 HTTPS`); } }
    const key = email.toLowerCase(); if (seen.has(key)) throw new Error(`第 ${index + 1} 行重复，请保留一条`); seen.add(key);
    const receivingEmail = verificationURL ? new URL(verificationURL).searchParams.get('email') || '' : '';
    entries.push({ email, verificationURL, receivingEmail });
  }
  return entries;
}
function importAccounts(store, secrets, entries) {
  const next = store.get(), links = {}, ids = [];
  let added = 0, updated = 0;
  for (const entry of entries) {
    let account = next.accounts.find(a => a.platformId === 'muse' && (a.email || a.name).toLowerCase() === entry.email.toLowerCase());
    if (!account) {
      account = { id: randomUUID(), platformId: 'muse', name: entry.email, email: entry.email, note: '', confirmed: false, createdAt: new Date().toISOString(), lastUsedAt: null, savedAt: null };
      next.accounts.push(account); added++;
    } else { account.email = entry.email; updated++; }
    if (entry.receivingEmail) account.verificationEmail = entry.receivingEmail;
    if (entry.verificationURL) links[account.id] = entry.verificationURL;
    ids.push(account.id);
  }
  store.platform('muse');
  if (!next.activeId) next.activeId = ids[0];
  // Persist secrets before publishing any new account references.
  secrets.setMany(links); store.commit(next);
  return { added, updated, total: next.accounts.length, imported: ids.length };
}
module.exports = { parseAccountImport, importAccounts };
