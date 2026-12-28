# 每日排程呼叫這支：執行本機備份，失敗或上次停在一半時跳出訊息通知。
# 【2026-12-26】
#  * 備份進行中讓電腦不要進入睡眠（12/21 那次很可能是電腦睡著，備份停在第 12 張表、沒有任何提醒）。
#  * 開始前先看「進行中.txt」：還在的話代表上一次做到一半就停了，先提醒再重新備份。
#  * 提醒同時用三種方式：跳出訊息、桌面留檔案、寫進 備份紀錄.log（雲端健康檢查也會另外發站內警告）。
$dest = if ($env:LOCAL_BACKUP_DIR) { $env:LOCAL_BACKUP_DIR } else { 'F:\校務系統備份' }

function Send-BackupAlert([string]$text) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm') $text"
  try { Add-Content -Path (Join-Path ([Environment]::GetFolderPath('Desktop')) '校務系統備份失敗.txt') -Encoding utf8 -Value $line } catch {}
  try { msg.exe $env:USERNAME $text } catch {}
}

$marker = Join-Path $dest '進行中.txt'
if (Test-Path $marker) {
  $was = (Get-Content $marker -Raw -ErrorAction SilentlyContinue)
  Send-BackupAlert "校務系統上一次備份做到一半就停了（$($was.Trim())），可能是電腦睡眠或關機。現在重新備份。"
}

# 備份期間不讓電腦睡眠（ES_CONTINUOUS | ES_SYSTEM_REQUIRED），結束後恢復
Add-Type -Namespace Win32 -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);' -ErrorAction SilentlyContinue
try { [void][Win32.Power]::SetThreadExecutionState([uint32]'0x80000001') } catch {}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if ($node) {
  & $node (Join-Path $PSScriptRoot 'backup.mjs')
  $code = $LASTEXITCODE
} else {
  $code = 1
}

try { [void][Win32.Power]::SetThreadExecutionState([uint32]'0x80000000') } catch {}

if ($code -ne 0) {
  if (-not $node) { Send-BackupAlert '校務系統備份失敗！這台電腦找不到 node（Node.js），請重新安裝。' }
  else { Send-BackupAlert "校務系統備份失敗！請打開 $dest\備份紀錄.log 查看原因。" }
}
exit $code
