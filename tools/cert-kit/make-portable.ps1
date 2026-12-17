# 組出兩個免安裝版：dist\畢業證書列印、dist\畢業證書與成績單列印（整個資料夾複製即可使用）
$r = $PSScriptRoot
$electron = "$r\..\graduate-finder\node_modules\electron\dist"
if (-not (Test-Path "$electron\electron.exe")) { $electron = "$r\node_modules\electron\dist" }
foreach ($v in @(@{n = "畢業證書列印"; c = "cert-only"}, @{n = "畢業證書與成績單列印"; c = "cert-transcript"})) {
  $o = "$r\dist\$($v.n)"
  Remove-Item $o -Recurse -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force "$o\resources\app\variants", "$o\data", "$o\sample" | Out-Null
  Copy-Item "$electron\*" $o -Recurse -Force
  Remove-Item "$o\resources\default_app.asar" -ErrorAction SilentlyContinue
  Rename-Item "$o\electron.exe" "$($v.n).exe"
  foreach ($f in "main.js", "preload.js", "index.html", "package.json") { Copy-Item "$r\$f" "$o\resources\app\$f" }
  Copy-Item "$r\variants\$($v.c).json" "$o\resources\app\app.config.json"
  Copy-Item "$r\node_modules" "$o\resources\app\node_modules" -Recurse
  Copy-Item "$r\sample\*" "$o\sample" -ErrorAction SilentlyContinue
  Copy-Item "$r\README.md" "$o\使用說明.md"
  Write-Host "完成：$o"
}
