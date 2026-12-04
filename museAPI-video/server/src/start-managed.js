import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function readMusePort() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const file = path.join(appData, 'Muse-AI-Manager', 'accounts.json');
  if (!fs.existsSync(file)) {
    throw new Error(`未找到 Muse AI 账号管理器配置：${file}`);
  }
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!cfg?.automation?.enabled) {
    throw new Error('Muse 本地 API 未启用，请在 Muse AI 账号管理器「设置 → 外部 AI 接入」中启用并保存。');
  }
  const port = Number(cfg.automation.port);
  return Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 17462;
}

function readEnvMuseKey() {
  if (process.env.MUSE_KEY && /^[a-f0-9]{64}$/i.test(process.env.MUSE_KEY.trim())) {
    return process.env.MUSE_KEY.trim();
  }
  const envFile = path.resolve(import.meta.dirname, '..', '.env');
  if (fs.existsSync(envFile)) {
    const line = fs.readFileSync(envFile, 'utf8').split(/\r?\n/).find(l => /^\s*MUSE_KEY\s*=/.test(l));
    if (line) {
      const val = line.replace(/^\s*MUSE_KEY\s*=\s*/, '').replace(/^['"]|['"]$/g, '').trim();
      if (/^[a-f0-9]{64}$/i.test(val)) return val;
    }
  }
  return '';
}

function readMuseToken() {
  const fromEnv = readEnvMuseKey();
  if (fromEnv) return fromEnv;
  const credFile = path.join(os.homedir(), '.dsh', 'dsh-muse-manager', 'connection.dpapi');
  if (!fs.existsSync(credFile)) {
    throw new Error(
      `未找到 Muse API 凭据：请在 museAPI-video/server/.env 中配置 MUSE_KEY=<在 Muse 管理器设置中复制的 API 令牌>，或安装 dsh-muse-manager 插件共享本机加密凭据（${credFile}）。`
    );
  }
  const pwsh = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const psScript = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$b = [IO.File]::ReadAllBytes($env:MUSE_CRED_FILE)',
    "$e = [Text.Encoding]::UTF8.GetBytes('dsh-muse-manager-credentials-v1')",
    '$d = [Security.Cryptography.ProtectedData]::Unprotect($b, $e, [Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Text.Encoding]::UTF8.GetString($d))'
  ].join('; ');
  const out = execFileSync(pwsh, ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    env: { ...process.env, MUSE_CRED_FILE: credFile },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 12000
  });
  const parsed = JSON.parse(out.trim());
  if (!parsed?.token || !/^[a-f0-9]{64}$/i.test(String(parsed.token).trim())) {
    throw new Error('解密后的 Muse API 令牌格式无效');
  }
  return String(parsed.token).trim();
}

const port = readMusePort();
const token = readMuseToken();
process.env.HOST = '127.0.0.1';
process.env.AUTO_LOGIN_LOCAL = '1';
process.env.MUSE_BASE = `http://127.0.0.1:${port}/compat/muse2api`;
process.env.MUSE_KEY = token;

await import('./index.js');
