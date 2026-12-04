[CmdletBinding()]
param([string]$HarnessShortcut = "$env:USERPROFILE\Desktop\DeepSeek Harness.lnk")
$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$pluginDir = Join-Path $repoRoot 'dsh-muse-manager'
if (-not (Test-Path -LiteralPath (Join-Path $pluginDir 'package.json'))) {
  throw "未找到插件源码目录：$pluginDir"
}

Push-Location $pluginDir
try {
  $tgzName = (& npm pack --silent | Select-Object -Last 1).Trim()
  $taskPackage = Join-Path $pluginDir $tgzName
} finally {
  Pop-Location
}

if (-not (Test-Path -LiteralPath $HarnessShortcut)) {
  throw "未找到 DeepSeek Harness 快捷方式，请使用 -HarnessShortcut 指定完整路径：$HarnessShortcut"
}
$sh = New-Object -ComObject WScript.Shell
$targetExe = $sh.CreateShortcut($HarnessShortcut).TargetPath
$harnessRoot = Split-Path -Parent $targetExe
$pnpmCjs = Join-Path $harnessRoot 'resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.cjs'

$dshRoot = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
$desktopProfile = Join-Path $dshRoot 'profiles\desktop'
$backupDir = Join-Path $dshRoot ('dsh-muse-manager\backups\install-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
foreach ($f in @('package.json', 'pnpm-lock.yaml', 'cordis.patch.yml', 'cordis.yml')) {
  $src = Join-Path $desktopProfile $f
  if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $backupDir $f) }
}

if (Test-Path -LiteralPath $pnpmCjs) {
  Push-Location $desktopProfile
  try {
    & node $pnpmCjs add $taskPackage
    if ($LASTEXITCODE -ne 0) { throw "pnpm 安装插件失败 (exit $LASTEXITCODE)" }
  } finally {
    Pop-Location
  }
} else {
  $dshCli = Join-Path $harnessRoot 'resources\runtime\cli\bin\dsh.cmd'
  if (-not (Test-Path -LiteralPath $dshCli)) { throw "未找到 Harness 内置 pnpm 或 CLI，请在 Harness 插件页手动添加：$taskPackage" }
  & $dshCli plugin --profile desktop add $taskPackage
  if ($LASTEXITCODE -ne 0) { throw "dsh CLI 安装插件失败 (exit $LASTEXITCODE)" }
}

Remove-Item -LiteralPath $taskPackage -Force -ErrorAction SilentlyContinue
Write-Host '安装完成！重启或刷新 DeepSeek Harness 后，左下角即可看到「Muse 实时状态」。' -ForegroundColor Green
