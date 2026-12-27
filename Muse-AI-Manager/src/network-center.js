'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {atomicWrite, isMuse} = require('./store');

const NETWORK_HOME = 'https://muse.ai/network';
function networkURL(raw) {
  if (raw == null || raw === '') return NETWORK_HOME;
  const error = new Error('请粘贴完整的 https://muse.ai/ 互联或共享空间链接');
  if (typeof raw !== 'string' || raw.length > 4096 || !/^https:\/\//i.test(raw) || /[\\\s\u0000-\u001f]/.test(raw)) throw error;
  let parsed;
  try { parsed = new URL(raw); } catch { throw error; }
  if (parsed.protocol !== 'https:' || !isMuse(parsed.href) || parsed.port ||
      parsed.username || parsed.password || parsed.pathname === '/') throw error;
  return parsed.href;
}

// Contacts are local annotations. An opened invitation is never proof of a connection.
function networkBook(root, store) {
  const file = path.join(root, 'network-contacts.json');
  const accounts = () => new Set(store.get().accounts.filter(a => a.platformId === 'muse').map(a => a.id));
  function read() {
    if (!fs.existsSync(file)) return [];
    let rows;
    try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    if (!Array.isArray(rows)) throw Error('互联记录读取失败，已保留原文件');
    const ids = accounts();
    return rows.filter(r => r && ids.has(r.a) && ids.has(r.b) && r.a !== r.b &&
      ['opened','confirmed'].includes(r.status) && Number.isFinite(r.at))
      .map(({a,b,status,at})=>({a,b,status,at}));
  }
  function check(a,b) {
    const ids = accounts();
    if (!ids.has(a) || !ids.has(b) || a === b) throw Error('请选择两个不同的 Muse 账号');
  }
  function update(a,b,status) {
    check(a,b);
    if (!['opened','confirmed','remove'].includes(status)) throw Error('未知互联操作');
    const rows = read();
    const current = rows.find(r => (r.a === a && r.b === b) || (r.a === b && r.b === a));
    if (status === 'opened' && current?.status === 'confirmed') return rows;
    if (current) rows.splice(rows.indexOf(current), 1);
    if (status !== 'remove') rows.push({a,b,status,at:Date.now()});
    atomicWrite(file, JSON.stringify(rows));
    return rows;
  }
  return {read,check,update};
}

module.exports = {networkBook, networkURL, NETWORK_HOME};
