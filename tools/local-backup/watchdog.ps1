# 備份檢查（看門狗）：開機登入時、每天下午 4 點各檢查一次，備份漏做或停在一半就跳出提醒。
# 這支不做備份，只檢查。用 install-task.ps1 安裝排程。
#  * 「進行中.txt」超過 1 小時還在 → 備份做到一半就停了
#  * 「最後狀態.txt」超過 26 小時沒更新、或內容不是「成功」→ 漏做或失敗
$dest = if ($env:LOCAL_BACKUP_DIR) { $env:LOCAL_BACKUP_DIR } else { 'F:\校務系統備份' }
$problems = @()

if (-not (Test-Path $dest)) {
  $problems += "找不到備份資料夾 $dest（F 槽是否有接上？）"
} else {
  $marker = Join-Path $dest '進行中.txt'
  if ((Test-Path $marker) -and ((Get-Date) - (Get-Item $marker).LastWriteTime).TotalHours -ge 1) {
    $problems += '上一次備份做到一半就停了（可能是電腦睡眠或關機），請執行一次「立即備份」'
  }
  $status = Join-Path $dest '最後狀態.txt'
  if (-not (Test-Path $status)) {
    $problems += '還沒有任何一次備份紀錄'
  } else {
    $hours = ((Get-Date) - (Get-Item $status).LastWriteTime).TotalHours
    $text = (Get-Content $status -Raw -ErrorAction SilentlyContinue)
    if ($hours -gt 26) { $problems += "已經 $([math]::Round($hours)) 小時沒有新的備份" }
    elseif ($text -notmatch '成功') { $problems += "最近一次備份沒有成功：$($text.Trim())" }
  }
}

if ($problems.Count -gt 0) {
  $msg = "校務系統備份需要處理：`n" + ($problems -join "`n")
  try { Add-Content -Path (Join-Path ([Environment]::GetFolderPath('Desktop')) '校務系統備份失敗.txt') -Encoding utf8 -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm') $($problems -join '；')" } catch {}
  try { msg.exe $env:USERNAME $msg } catch {}
  exit 1
}
exit 0
