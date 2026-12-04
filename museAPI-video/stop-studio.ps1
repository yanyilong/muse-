# 仅停止 museAPI-video 创作台 (端口 8787)，不影响 Muse AI 账号管理器与 DeepSeek Harness
$conns = Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue
if (-not $conns) {
  Write-Host "视频创作台 (8787) 当前未运行。" -ForegroundColor DarkGray
  exit 0
}
foreach ($c in $conns) {
  if ($c.OwningProcess -gt 0) {
    Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    Write-Host "已停止视频创作台进程 PID=$($c.OwningProcess)" -ForegroundColor Green
  }
}
