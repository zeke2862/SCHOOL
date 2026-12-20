# 體驗版（Demo）建置說明

體驗版 = **另外一套**獨立的 Vercel 專案 + Supabase 專案，只放虛構的假資料，跟正式站完全分開。
程式碼與正式站是同一份；只有在體驗站設了 `NEXT_PUBLIC_DEMO_MODE=1` 才會啟用體驗版行為。

## 體驗版會做什麼（只有 DEMO_MODE=1 時）

| 項目 | 行為 |
| --- | --- |
| 橫幅 | 每頁最上方顯示「體驗版：資料虛構、每天重置」 |
| 登入頁 | 教職員：6 個身分一鍵登入（系統管理員、教務、訓導、總務、導師、任課老師），不顯示帳密欄與「忘記密碼」；家長：一鍵填入示範代碼與手機 |
| 封鎖的功能 | 改密碼、改信箱、建／刪帳號、重設密碼、改角色、備份建立／下載／還原、清除學期資料、臨時帳號、家長申請帳號、寄通知信、打卡匯入（API 回 403「體驗版不開放…」） |
| 每日重置 | 每天 18:00 UTC（台灣凌晨 2:00）呼叫 `/api/cron/daily-backup`，在體驗版改成執行 `demo_reset()`，把資料庫還原成初始假資料 |

正式站不設 `NEXT_PUBLIC_DEMO_MODE`，以上全部不會出現，行為與之前完全相同。

## 假資料內容

1 個學期、4 個班（初一甲、初一乙、初二甲、高一甲）共 48 位學生與監護人、5 位任課／導師、課表（週一～五每天 6 節）、
期中考與平時分成績（期中考已鎖定，所以排名看得到；期末考空白，可自己登錄）、最近 15 個上課日的出缺勤例外、3 則公佈欄、學校名稱「示範學校」。

示範帳號（密碼都是 `Demo2026trial`，登入頁有一鍵登入）：

| 身分 | 帳號 |
| --- | --- |
| 系統管理員 | demo-admin@example.com |
| 教務處主任 | demo-academic@example.com |
| 訓導處主任 | demo-discipline@example.com |
| 總務處主任 | demo-general@example.com |
| 導師（初一甲） | demo-homeroom@example.com |
| 任課老師（國文） | demo-teacher@example.com |
| 家長（王小明） | 登入代碼 `HY131001`，手機 `0812340001` |

## 建置步驟

### 1. 建立體驗站的 Supabase 專案
Supabase 新建一個專案（建議叫 `school-demo`）。記下：Project URL、`service_role` key、資料庫密碼。
> 免費方案同時只能有 2 個啟用中的專案；已有 2 個時需先暫停別的專案，或升級方案。

### 2. 安裝資料庫與假資料
```powershell
Copy-Item demo/.env.demo.example demo/.env.demo   # 填入體驗站的 URL、service_role key、DATABASE_URL
npm i --no-save pg
node --env-file=demo/.env.demo demo/install-db.mjs   # 依序執行 sql/01~04、105~158、demo/sql（空資料庫才能跑）
node --env-file=demo/.env.demo demo/seed.mjs         # 產生示範帳號與假資料
```
然後到 Supabase SQL Editor 執行一次：
```sql
select public.demo_take_snapshot();   -- 把現在的資料拍成「每日重置」的初始狀態
```
`seed.mjs` 有保險：資料庫裡只要有非 `@example.com` 的登入帳號、或非示範的學生，就會中止，避免誤打到正式站。

### 3. 建立體驗站的 Vercel 專案
- 同一個 GitHub 儲存庫、同一個 `main` 分支，**另開一個** Vercel 專案（例如 `school-demo`）。
- 環境變數（全部填體驗站的，不要用正式站的值）：

| 名稱 | 值 |
| --- | --- |
| `NEXT_PUBLIC_DEMO_MODE` | `1` |
| `NEXT_PUBLIC_SUPABASE_URL` | 體驗站 Supabase URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 體驗站 anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | 體驗站 service_role key |
| `CRON_SECRET` | 自訂一串亂數（排程驗證用） |

- **不要設** `SMTP_*`、`RESEND_API_KEY`、`CLOCK_SYNC_TOKEN`（體驗站不寄信、不收打卡資料）。
- `NEXT_PUBLIC_DEMO_MODE` 是建置時寫進程式的，改了要重新部署。

### 4. 驗證
- 打開體驗站首頁 → 看到橫幅 → 選「教職員」→ 一鍵登入各身分。
- 家長：選「家長/學生登入口」→「填入示範帳號」→ 登入。
- 試著改密碼（應顯示不開放）。
- 手動呼叫重置：`curl -H "Authorization: Bearer <CRON_SECRET>" https://<體驗站網址>/api/cron/daily-backup`，回 `{"demoReset":true}`。

## 日後維護
- 換學期（日期變舊）：重跑 `seed.mjs`，再執行 `select public.demo_take_snapshot();`。
- 新增資料表／欄位後：體驗站也要套用新的 `sql/1xx_*.sql`，再重新拍快照。
- Supabase 免費方案閒置約 7 天會自動暫停；友校體驗前先到後台喚醒（Restore），或靠每日重置排程維持活躍（暫停期間排程會失敗）。
- 想讓特定友校用自己的帳號：在體驗站用系統管理員建臨時帳號會被封鎖，需要時改在 `seed.mjs` 的 `DEMO_ACCOUNTS` 加帳號後重跑。

## 安全提醒
- 體驗站的 `service_role` key 與正式站不同，外洩也碰不到正式資料；仍請勿提交到 git（`demo/.env.demo` 已被 `.gitignore` 排除）。
- 示範帳號與密碼是公開的，所以體驗站裡不能放任何真實資料。
