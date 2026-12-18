# 每日排程呼叫這支：執行本機備份，失敗時跳出訊息通知（雲端已不備份，失敗一定要讓人知道）。
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if ($node) {
  & $node (Join-Path $PSScriptRoot 'backup.mjs')
  $code = $LASTEXITCODE
} else {
  $code = 1
}
if ($code -ne 0) {
  # 桌面也留一個檔案：跳出訊息容易漏看
  Set-Content -Path (Join-Path ([Environment]::GetFolderPath('Desktop')) '校務系統備份失敗.txt') -Encoding utf8 -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm') 備份失敗，請打開 F:\校務系統備份\備份紀錄.log 查看原因。"
  msg.exe $env:USERNAME "校務系統備份失敗！請打開 F:\校務系統備份\備份紀錄.log 查看原因。"
}
exit $code
