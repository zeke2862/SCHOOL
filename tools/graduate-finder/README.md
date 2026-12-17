# 華雲學校 歷年畢業生查詢（離線桌面程式）

- 開發執行：`npm install` → `npm start`
- 資料：`npm run data:legacy`（舊證書 CSV → data/graduates.json）；`npm run data:export`（從資料庫匯出證書登記簿＋電子成績，需 .env.local 的服務金鑰）
- 免安裝版：`npm run pack` → `dist/畢業生查詢-win32-x64/畢業生查詢.exe`，整個資料夾複製即可；資料放 exe 旁的 data 資料夾
- data/ 內含學生個資，已在 .gitignore，不要上傳
- 成績單資料必須「學號＋姓名」都對得上才顯示（舊學號曾被不同人重複使用）
