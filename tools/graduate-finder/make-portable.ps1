# 組出免安裝版：dist\畢業生查詢-win32-x64\畢業生查詢.exe（整個資料夾複製到教務處電腦即可；資料放在旁邊的 data 資料夾）
$r = $PSScriptRoot
$o = "$r\dist\畢業生查詢-win32-x64"
Remove-Item $o -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$o\resources\app", "$o\data" | Out-Null
Copy-Item "$r\node_modules\electron\dist\*" $o -Recurse -Force
Remove-Item "$o\resources\default_app.asar" -ErrorAction SilentlyContinue
Rename-Item "$o\electron.exe" "畢業生查詢.exe"
foreach ($f in "main.js", "preload.js", "index.html", "package.json") { Copy-Item "$r\$f" "$o\resources\app\$f" }
Copy-Item "$r\data\*.json" "$o\data" -ErrorAction SilentlyContinue
Write-Host "完成：$o"
