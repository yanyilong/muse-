'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { atomicWrite, normalizeURL } = require('./store');

class AccountSecrets {
  constructor(root, encryption) {
    this.file = path.join(root, 'account-links.bin'); this.encryption = encryption; this.links = {};
    if (fs.existsSync(this.file)) {
      try {
        const data = JSON.parse(encryption.decryptString(fs.readFileSync(this.file)));
        if (data.version !== 1 || !data.links || typeof data.links !== 'object') throw new Error();
        this.links = data.links;
      } catch { throw new Error('验证码链接的加密文件无法读取，原文件已保留。请使用原 Windows 用户环境启动。'); }
    }
  }
  has(id) { return Boolean(this.links[id]); }
  get(id) { if (!this.has(id)) throw new Error('该账号尚未配置验证码链接'); return this.links[id]; }
  setMany(values) {
    const next = { ...this.links };
    for (const [id, value] of Object.entries(values)) { if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('账号标识无效'); if (value === null) delete next[id]; else next[id] = normalizeURL(value); }
    if (!this.encryption.isEncryptionAvailable()) throw new Error('Windows 加密服务不可用，验证码链接未保存');
    atomicWrite(this.file, this.encryption.encryptString(JSON.stringify({ version: 1, links: next })));
    this.links = next;
  }
  set(id, value) { this.setMany({ [id]: value }); }
  remove(id) { if (this.has(id)) this.setMany({ [id]: null }); }
}
module.exports = { AccountSecrets };
