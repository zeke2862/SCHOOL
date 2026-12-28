# 安裝（或更新）備份電腦上的兩個工作排程。用「系統管理員身分」開 PowerShell，執行：
#   powershell -ExecutionPolicy Bypass -File tools\local-backup\install-task.ps1
# 會建立／覆蓋：
#   1. 校務系統每日本機備份：每天 12:30 跑 run.ps1；錯過時間（沒開機）開機後補做；
#      可以喚醒電腦；用電池也照跑；失敗 10 分鐘後重試，最多 3 次；最長 1 小時。
#   2. 校務系統備份檢查：每次登入、每天 16:00 跑 watchdog.ps1，漏做或停在一半就跳出提醒。
# 兩個排程都用「目前登入的這個帳號、登入時才執行」，這樣跳出訊息和桌面檔案才看得到。
$here = $PSScriptRoot
$user = "$env:USERDOMAIN\$env:USERNAME"
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$ps = 'powershell.exe'

$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10) -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew
$action = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$here\run.ps1`""
$trigger = New-ScheduledTaskTrigger -Daily -At 12:30
Register-ScheduledTask -TaskName '校務系統每日本機備份' -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null

$wSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
$wAction = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$here\watchdog.ps1`""
$wTriggers = @((New-ScheduledTaskTrigger -AtLogOn -User $user), (New-ScheduledTaskTrigger -Daily -At 16:00))
Register-ScheduledTask -TaskName '校務系統備份檢查' -Action $wAction -Trigger $wTriggers -Settings $wSettings -Principal $principal -Force | Out-Null

Write-Host '已安裝：校務系統每日本機備份（每天 12:30）、校務系統備份檢查（登入時與每天 16:00）'
Write-Host '提醒：Windows「電源選項 → 允許喚醒計時器」要是「啟用」，排程才能把睡眠中的電腦叫醒。'
