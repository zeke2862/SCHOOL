# 每日排程呼叫這支：執行本機備份，失敗時跳出訊息通知（雲端已不備份，失敗一定要讓人知道）。
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if ($node) {
  & $node (Join-Path $PSScriptRoot 'backup.mjs')
  $code = $LASTEXITCODE
} else {
  $code = 1
}
if ($code -ne 0) {
  msg.exe $env:USERNAME "校務系統備份失敗！請打開 F:\校務系統備份\備份紀錄.log 查看原因。"
}
exit $code
