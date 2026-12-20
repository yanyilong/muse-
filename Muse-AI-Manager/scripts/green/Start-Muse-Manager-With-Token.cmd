@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "Muse-AI-Manager.exe" (
  echo Put this file beside Muse-AI-Manager.exe before starting.
  pause
  exit /b 1
)
powershell.exe -NoLogo -NoProfile -Command "$ErrorActionPreference='Stop'; $s=Read-Host 'GitHub read-only token' -AsSecureString; if (-not $s.Length) {throw 'Token is empty'}; $env:MUSE_TASKS_READ_TOKEN=[System.Net.NetworkCredential]::new('', $s).Password; try { Start-Process -FilePath '.\Muse-AI-Manager.exe' } finally { Remove-Item Env:MUSE_TASKS_READ_TOKEN; Remove-Variable s }"
if errorlevel 1 pause
popd
