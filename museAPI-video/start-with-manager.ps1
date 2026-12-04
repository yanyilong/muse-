# MuseAPI-Video Studio 一键启动（直连 Muse AI 账号管理器模式）
# 使用 WMI Win32_Process.Create 完全脱离父进程树与 Windows Job Object，
# 确保关终端、退出脚本或从 Electron 管理器唤起后 8787 服务持续稳定存活。
param(
  [switch]$NoBrowser,
  [switch]$RebuildWeb
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverDir = Join-Path $root 'server'
$webDir = Join-Path $root 'web'
$logFile = Join-Path $serverDir 'server.log'

function Test-PortListen($port) {
  return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

function Wait-HttpDirect($url, $seconds = 25, $headers = @{}) {
  for ($i = 0; $i -lt $seconds; $i++) {
    try {
      $req = [System.Net.HttpWebRequest]::Create($url)
      $req.Proxy = $null
      $req.Timeout = 2000
      foreach ($k in $headers.Keys) { $req.Headers.Add($k, $headers[$k]) }
      $resp = $req.GetResponse()
      $code = [int]$resp.StatusCode
      $resp.Close()
      if ($code -ge 200 -and $code -lt 500) { return $true }
    } catch [System.Net.WebException] {
      if ($_.Exception.Response) {
        $code = [int]$_.Exception.Response.StatusCode
        $_.Exception.Response.Close()
        if ($code -ge 200 -and $code -lt 500) { return $true }
      }
    } catch { }
    Start-Sleep -Seconds 1
  }
  return $false
}

function Resolve-NodeExe {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and (Test-Path $cmd.Source)) { return $cmd.Source }
  foreach ($candidate in @(
    'C:\Program Files\nodejs\node.exe',
    "$env:LOCALAPPDATA\Programs\nodejs\node.exe",
    "$env:USERPROFILE\scoop\shims\node.exe"
  )) {
    if (Test-Path $candidate) { return $candidate }
  }
  throw '未找到 node.exe，请先安装 Node.js 20+'
}

function Start-DetachedWmi($exe, $argLine, $workDir, $outLog) {
  $cmd = "$env:ComSpec /c cd /d `"$workDir`" && `"$exe`" $argLine >> `"$outLog`" 2>&1"
  $startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()
  $startup.ShowWindow = 0
  $res = ([wmiclass]'Win32_Process').Create($cmd, $workDir, $startup)
  return $res.ReturnValue -eq 0
}

# 1. 读取 Muse-AI-Manager 本地配置
$museDataDir = Join-Path $env:APPDATA 'Muse-AI-Manager'
$accountsFile = Join-Path $museDataDir 'accounts.json'
if (-not (Test-Path $accountsFile)) {
  throw "未找到 Muse AI 账号管理器配置：$accountsFile。请先打开桌面 Muse AI 账号管理器并启用本地 API。"
}
$museCfg = Get-Content -Raw -Encoding UTF8 $accountsFile | ConvertFrom-Json
if (-not $museCfg.automation.enabled) {
  throw 'Muse 本地 API 未启用，请在 Muse AI 账号管理器「设置 → 外部 AI 接入」中勾选启用并保存。'
}
$musePort = [int]($museCfg.automation.port)
if ($musePort -lt 1024 -or $musePort -gt 65535) { $musePort = 17462 }
$compatBase = "http://127.0.0.1:$musePort/compat/muse2api"

# 2. 确保 Muse-AI-Manager 已启动
if (-not (Test-PortListen $musePort)) {
  Write-Host '[1/3] 正在唤起 Muse AI 账号管理器…' -ForegroundColor Yellow
  $desktop = [Environment]::GetFolderPath('Desktop')
  $lnk = Join-Path $desktop 'Muse AI 账号管理器.lnk'
  if (-not (Test-Path $lnk)) { throw "未找到桌面快捷方式：$lnk" }
  $oldRunAsNode = $env:ELECTRON_RUN_AS_NODE
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  try {
    Start-Process -FilePath $lnk | Out-Null
  } finally {
    if ($null -ne $oldRunAsNode) { $env:ELECTRON_RUN_AS_NODE = $oldRunAsNode }
  }
  $deadline = (Get-Date).AddSeconds(30)
  while ((Get-Date) -lt $deadline) {
    if (Test-PortListen $musePort) { break }
    Start-Sleep -Milliseconds 500
  }
  if (-not (Test-PortListen $musePort)) {
    throw 'Muse AI 账号管理器启动超时，请手动打开桌面快捷方式后重试。'
  }
}

# 3. 确保前端产物已构建，且 .env 存在（不含明文 MUSE_KEY）
if ($RebuildWeb -or -not (Test-Path (Join-Path $webDir 'dist\index.html'))) {
  Write-Host '[2/3] 构建创作台前端…' -ForegroundColor Yellow
  Push-Location $webDir
  npm run build
  Pop-Location
}

$envFile = Join-Path $serverDir '.env'
if (-not (Test-Path $envFile)) {
  $rng = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($rng)
  $jwtSecret = [BitConverter]::ToString($rng).Replace('-', '').ToLowerInvariant()
  @(
    'HOST=127.0.0.1'
    'PORT=8787'
    "MUSE_BASE=$compatBase"
    "JWT_SECRET=$jwtSecret"
    'JWT_DAYS=30'
    'ADMIN_EMAIL=admin@muse.local'
    'ADMIN_PASSWORD=admin123456'
    'PRICE_VIDEO_BASE=0'
    'PRICE_VIDEO_PER_SEC=0'
    'PRICE_IMAGE=0'
    'SIGNUP_CREDITS=10000'
    'ALLOW_REGISTER=0'
  ) | Set-Content -Path $envFile -Encoding UTF8
}

# 4. 用 WMI 完全脱离进程树启动 node src/start-managed.js（内存中通过 DPAPI 解密令牌）
if (Test-PortListen 8787) {
  Write-Host '[3/3] 视频创作台已在运行：http://127.0.0.1:8787' -ForegroundColor Green
} else {
  Write-Host "[3/3] 启动视频创作台（直连 Muse-AI-Manager :$musePort）…" -ForegroundColor Yellow
  $nodeExe = Resolve-NodeExe
  $ok = Start-DetachedWmi $nodeExe 'src/start-managed.js' $serverDir $logFile
  if (-not $ok -or -not (Wait-HttpDirect 'http://127.0.0.1:8787/api/health' 25)) {
    throw "视频创作台启动失败，请查看日志：$logFile"
  }
  Write-Host '视频创作台已就绪：http://127.0.0.1:8787' -ForegroundColor Green
}

Write-Host '默认登录：admin@muse.local / admin123456（仅本机 127.0.0.1 可访问）' -ForegroundColor DarkGray
if (-not $NoBrowser) {
  Start-Process 'http://127.0.0.1:8787' | Out-Null
}
