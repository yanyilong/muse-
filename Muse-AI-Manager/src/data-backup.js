'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { atomicWrite } = require('./store');

// Run before creating any account sessions. Never migrate by replacing a profile.
function protectUpgrade(root, appVersion) {
  const marker = path.join(root, 'data-version.json');
  let previousVersion = 'unversioned';
  if (fs.existsSync(marker)) {
    try { previousVersion = JSON.parse(fs.readFileSync(marker, 'utf8')).appVersion; }
    catch { throw new Error('数据版本文件无法读取，账号原数据已保留。请检查 data-version.json。'); }
  }
  if (previousVersion === appVersion) return null;
  const backupRoot = path.join(path.dirname(root), path.basename(root) + '-Backups');
  let backupPath = null;
  if (fs.existsSync(path.join(root, 'accounts.json'))) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeVersion = String(previousVersion).replace(/[^a-zA-Z0-9.-]/g, '_');
    backupPath = path.join(backupRoot, `${stamp}_from-${safeVersion}_to-${appVersion}`);
    const excluded = new Set([
      'LOCK', 'SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile', 'DevToolsActivePort',
      'Cache', 'Code Cache', 'GPUCache', 'GrShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GPUPersistentCache', 'ShaderCache',
      'tmp-refs', 'generated-media', 'github-read-token.bin', 'github-read-token.bin.tmp'
    ]);
    try {
      fs.cpSync(root, backupPath, { recursive: true, errorOnExist: true, force: false,
        filter: source => !excluded.has(path.basename(source)) && !fs.lstatSync(source).isSymbolicLink() });
      if (!fs.existsSync(path.join(backupPath, 'accounts.json'))) throw new Error('missing accounts');
      atomicWrite(path.join(backupPath, 'backup-info.json'), JSON.stringify({ fromVersion: previousVersion, toVersion: appVersion, createdAt: new Date().toISOString(), root, complete: true }, null, 2));
    } catch { throw new Error('升级前的登录态备份未完成，账号原数据已保留。请检查备份目录的可用空间或其他程序是否占用文件。'); }
  }
  atomicWrite(marker, JSON.stringify({ appVersion, storageSchema: 1, updatedAt: new Date().toISOString(), lastUpgradeBackup: backupPath }, null, 2));
  return backupPath;
}
module.exports = { protectUpgrade };
