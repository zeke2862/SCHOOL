-- ============================================================
-- 189. 本機備份回報紀錄 backup_runs
-- ------------------------------------------------------------
--   學校備份電腦上的 tools/local-backup/backup.mjs 每次「開始」寫一列 status='running'，
--   「結束」改成 'ok' 或 'failed'。雲端的每日健康檢查（lib/health.ts readLocalBackupStatus）
--   看這張表判斷：
--     * 停在 running 超過 1 小時 → 做到一半就停了（電腦睡眠、關機、斷網）
--     * 最新一筆 failed → 備份失敗
--     * 超過 26 小時沒有 ok → 漏做
--   以前本機備份只有「程式出錯結束」才會在那台電腦上跳通知，電腦睡著或關機時沒人知道。
--   只有管理員金鑰（service role）能讀寫；一般登入的老師、家長完全看不到。
--   每天約 1 列，量很小，不必清理。
-- 可重複執行。
-- ============================================================

create table if not exists public.backup_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'local' check (source in ('local', 'cloud')),
  host text,
  status text not null default 'running' check (status in ('running', 'ok', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  table_count int,
  row_count bigint,
  size_mb numeric(10, 1),
  message text
);

create index if not exists backup_runs_source_started_idx on public.backup_runs (source, started_at desc);

alter table public.backup_runs enable row level security;
-- 不建立任何 policy：只有 service role（會略過 RLS）能讀寫
revoke all on public.backup_runs from anon, authenticated;
