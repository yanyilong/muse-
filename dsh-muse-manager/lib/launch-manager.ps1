$ErrorActionPreference = 'Stop'
try {
  $desktopPath = [Environment]::GetFolderPath('Desktop')
  $shortcutPath = Join-Path $desktopPath 'Muse AI 账号管理器.lnk'
  if (-not (Test-Path -LiteralPath $shortcutPath -PathType Leaf)) { exit 2 }
  $shortcutShell = New-Object -ComObject WScript.Shell
  $shortcut = $shortcutShell.CreateShortcut($shortcutPath)
  if (-not (Test-Path -LiteralPath $shortcut.TargetPath -PathType Leaf)) { exit 2 }
  $startOptions = @{ FilePath = $shortcut.TargetPath; WindowStyle = 'Normal' }
  if ($shortcut.WorkingDirectory) { $startOptions.WorkingDirectory = $shortcut.WorkingDirectory }
  # The plugin runs inside Harness's Electron Node runtime; the GUI must not inherit ELECTRON_RUN_AS_NODE.
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  Start-Process @startOptions | Out-Null
  exit 0
} catch { exit 1 }
