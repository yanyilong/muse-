import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

export class BridgeError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export function defaultMuseDataPath() { return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Muse-AI-Manager'); }
export function defaultCredentialFile(dshHome = path.join(os.homedir(), '.dsh')) { return path.join(dshHome, 'dsh-muse-manager', 'connection.dpapi'); }
export function validToken(token) { return typeof token === 'string' && /^[a-f0-9]{64}$/i.test(token.trim()); }

export async function launchDesktopManager() {
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = fileURLToPath(new URL('./launch-manager.ps1', import.meta.url));
  await new Promise((resolve, reject) => {
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true, stdio: 'ignore' });
    let settled = false;
    const finish = error => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(); };
    const timer = setTimeout(() => { child.kill(); finish(new BridgeError('LAUNCH_FAILED', '启动管理器超时，请双击桌面 Muse AI 账号管理器。')); }, 10000);
    child.once('error', () => finish(new BridgeError('LAUNCH_FAILED', '无法启动 Muse 管理器，请检查桌面快捷方式。')));
    child.once('close', code => finish(code === 0 ? null : new BridgeError(code === 2 ? 'SHORTCUT_MISSING' : 'LAUNCH_FAILED', code === 2 ? '未找到有效的 Muse 桌面快捷方式，请恢复快捷方式。' : '无法启动 Muse 管理器，请检查桌面快捷方式。')));
  });
}

export async function protectBytes(mode, bytes) {
  if (process.platform !== 'win32') throw new BridgeError('WINDOWS_REQUIRED', '此版本使用 Windows 用户加密，请在安装 Harness 的 Windows 电脑上连接。');
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = fileURLToPath(new URL('./protect-settings.ps1', import.meta.url));
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Mode', mode], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = []; let size = 0, settled = false;
    const finish = (error, result) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(result); };
    const timer = setTimeout(() => { child.kill(); finish(new BridgeError('CREDENTIAL_TIMEOUT', 'Windows 加密服务响应超时，请重试。')); }, 12000);
    child.stdout.on('data', b => { size += b.length; if (size > 65536) { child.kill(); finish(new BridgeError('CREDENTIAL_INVALID', '连接资料无法读取，请重新保存 API 令牌。')); } else chunks.push(b); });
    child.stderr.on('data', () => {});
    child.on('error', () => finish(new BridgeError('CREDENTIAL_SERVICE', 'Windows 加密服务无法启动，请重试。')));
    child.on('close', code => {
      if (code !== 0) return finish(new BridgeError('CREDENTIAL_INVALID', '连接资料无法解密，请在原 Windows 用户中重新保存 API 令牌。'));
      finish(null, Buffer.from(Buffer.concat(chunks).toString().trim(), 'base64'));
    });
    child.stdin.on('error', () => {}); child.stdin.end(bytes.toString('base64'));
  });
}

export class CredentialStore {
  constructor(file) { this.file = path.resolve(file); this.cache = null; this.stamp = null; }
  async read() {
    let stat;
    try { stat = await fs.stat(this.file); } catch { throw new BridgeError('TOKEN_REQUIRED', '尚未配置连接。在 Muse 管理器复制 API 令牌，然后在插件「更新连接令牌」中保存。'); }
    if (stat.size > 65536) throw new BridgeError('CREDENTIAL_INVALID', '连接资料无效，请重新保存令牌。');
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    if (stamp === this.stamp && this.cache) return this.cache;
    let value;
    try { value = JSON.parse((await protectBytes('Unprotect', await fs.readFile(this.file))).toString('utf8')); }
    catch (error) { if (error instanceof BridgeError) throw error; throw new BridgeError('CREDENTIAL_INVALID', '连接资料无效，请重新保存令牌。'); }
    if (value.version !== 1 || !validToken(value.token)) throw new BridgeError('CREDENTIAL_INVALID', '连接资料无效，请重新保存令牌。');
    this.cache = { token: value.token }; this.stamp = stamp; return this.cache;
  }
  async write(token) {
    if (!validToken(token)) throw new BridgeError('TOKEN_FORMAT', '请粘贴 Muse 设置中复制的 64 位 API 令牌，不是账号密码或 MCP 配置。');
    const protectedValue = await protectBytes('Protect', Buffer.from(JSON.stringify({ version: 1, token: token.trim() })));
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, protectedValue, { flag: 'wx', mode: 0o600 });
    try { await fs.rename(tmp, this.file); } catch (error) { await fs.unlink(tmp).catch(() => {}); throw error; }
    this.cache = null; this.stamp = null;
  }
}

export class MuseClient {
  constructor({ museDataPath = defaultMuseDataPath(), credentialFile = defaultCredentialFile(), timeoutMs = 25000, launchManager = launchDesktopManager, startupTimeoutMs = 30000, pollIntervalMs = 700 } = {}) {
    this.dataPath = path.resolve(museDataPath);
    this.credentials = new CredentialStore(credentialFile);
    this.timeoutMs = timeoutMs;
    this.launchManager = launchManager;
    this.startupTimeoutMs = startupTimeoutMs;
    this.pollIntervalMs = pollIntervalMs;
    this.starting = null;
    this.connCache = null;
    this.connStamp = '';
    this.onlineUntil = 0;
    this.lastStatus = null;
  }
  async ensureRunning({ force = false } = {}) {
    if (!force && this.lastStatus && Date.now() < this.onlineUntil) return this.lastStatus;
    if (this.starting) return this.starting;
    const pending = this.checkAndLaunch();
    this.starting = pending;
    try { return await pending; } finally { if (this.starting === pending) this.starting = null; }
  }
  async checkAndLaunch() {
    try {
      const status = await this.request('GET', 'status', undefined, { timeoutMs: 4000 });
      this.lastStatus = status; this.onlineUntil = Date.now() + 2500;
      return status;
    } catch (error) {
      this.onlineUntil = 0; this.lastStatus = null;
      if (error.code !== 'MANAGER_OFFLINE') throw error;
      await this.launchManager();
      const deadline = Date.now() + this.startupTimeoutMs;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, Math.min(this.pollIntervalMs, Math.max(1, deadline - Date.now()))));
        try {
          const status = await this.request('GET', 'status', undefined, { timeoutMs: Math.max(1, Math.min(1500, deadline - Date.now())) });
          this.lastStatus = status; this.onlineUntil = Date.now() + 2500;
          return status;
        } catch (next) {
          if (next.code !== 'MANAGER_OFFLINE' && next.code !== 'TIMEOUT') throw next;
        }
      }
      throw new BridgeError('MANAGER_OFFLINE', 'Muse 管理器启动后仍未连接，请检查软件启动提示。');
    }
  }
  async connectedRequest(method, route, data, options = {}) {
    // Verify or cold-start before the request; never replay a mutation after a network error.
    await this.ensureRunning();
    return this.request(method, route, data, options);
  }
  async connection() {
    const file = path.join(this.dataPath, 'accounts.json');
    let stat;
    try { stat = await fs.stat(file); if (stat.size > 64 * 1024 * 1024) throw new Error('oversized'); }
    catch { this.connCache = null; this.connStamp = ''; throw new BridgeError('MANAGER_NOT_FOUND', '未找到 Muse 管理器资料。请先打开管理器，或在插件设置中修改资料目录。'); }
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    let automation = this.connCache;
    if (stamp !== this.connStamp || !automation) {
      let data;
      try { data = JSON.parse(await fs.readFile(file, 'utf8')); }
      catch { throw new BridgeError('MANAGER_NOT_FOUND', '未找到 Muse 管理器资料。请先打开管理器，或在插件设置中修改资料目录。'); }
      automation = data.automation || null;
      this.connCache = automation; this.connStamp = stamp;
    }
    if (!automation?.enabled) throw new BridgeError('API_DISABLED', 'Muse 本地接口未开启。请在管理器「设置 → 外部 AI 接入」中启用并保存。');
    const port = automation.port;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BridgeError('PORT_INVALID', 'Muse 本地端口配置无效，请在管理器设置中修正。');
    const { token } = await this.credentials.read();
    return { base: new URL(`http://127.0.0.1:${port}/v1/`), token };
  }
  async request(method, route, data, { timeoutMs = this.timeoutMs, signal } = {}) {
    const { base, token } = await this.connection();
    const url = new URL(route, base);
    if (url.origin !== base.origin || !url.pathname.startsWith('/v1/')) throw new BridgeError('LOCAL_ONLY', '仅可访问 Muse 本机接口。');
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    let response;
    try {
      response = await fetch(url, {
        method,
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
        signal: combinedSignal
      });
    } catch (error) {
      if (signal?.aborted) throw new BridgeError('ABORTED', '操作已取消。');
      this.onlineUntil = 0; this.lastStatus = null;
      throw new BridgeError(error.name === 'TimeoutError' ? 'TIMEOUT' : 'MANAGER_OFFLINE', error.name === 'TimeoutError' ? 'Muse 接口等待超时。请检查管理器是否卡住后重试；创建批次重试必须复用原 requestId。' : '无法连接 Muse 管理器。请打开管理器并确认本地接口已开启，再点击检测连接。');
    }
    if (response.status === 401) {
      this.onlineUntil = 0; this.lastStatus = null;
      throw new BridgeError('TOKEN_EXPIRED', '连接令牌已更换。请在 Muse 设置复制新的 API 令牌，在插件中更新后重新检测。');
    }
    if (Number(response.headers.get('content-length')) > 64 * 1024 * 1024) throw new BridgeError('REPLY_TOO_LARGE', '返回内容过大，请按账号筛选任务再查询。');
    let body;
    try { body = await response.json(); } catch { throw new BridgeError('INVALID_REPLY', '本地接口返回格式不正确，请确认连接的是 Muse 管理器。'); }
    if (!response.ok || body.ok !== true) {
      const message = typeof body.error === 'string' ? body.error.split(token).join('[hidden]').slice(0, 500) : `请求失败（HTTP ${response.status}）`;
      throw new BridgeError('API_ERROR', message);
    }
    return body.data;
  }
  async requestBinary(route, { timeoutMs = 120000, signal } = {}) {
    await this.ensureRunning();
    const { base, token } = await this.connection();
    const url = new URL(route, base);
    if (url.origin !== base.origin || !url.pathname.startsWith('/v1/')) throw new BridgeError('LOCAL_ONLY', '仅可访问 Muse 本机接口。');
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'error',
      headers: { Authorization: `Bearer ${token}` },
      signal: combinedSignal
    });
    if (!response.ok) throw new BridgeError('API_ERROR', `媒体下载失败（HTTP ${response.status}）`);
    return Buffer.from(await response.arrayBuffer());
  }
}
