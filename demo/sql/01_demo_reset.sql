-- =====================================================================
-- 體驗版專用：資料快照與每日重置
-- ---------------------------------------------------------------------
-- ⚠️ 只能在「體驗站」的 Supabase 專案執行，絕對不要在正式站執行！
--    （demo_reset() 會清空 public 底下所有資料表，再還原成快照內容。）
--
-- 用法：
--   1. 體驗站資料庫裝好（sql/01～04、105～158）、跑完 demo/seed.mjs 之後，
--      執行一次：  select public.demo_take_snapshot();   -- 把現在的資料拍成「初始狀態」
--   2. 之後每天由 /api/cron/daily-backup（體驗站啟用 NEXT_PUBLIC_DEMO_MODE=1 時）
--      呼叫 demo_reset()，把資料庫還原成快照。
--   3. 想更新示範資料（例如換學期）：重跑 seed，再重新 demo_take_snapshot()。
--
-- 不會動到 auth.users（登入帳號）與 Storage；示範帳號的密碼本來就是公開的、且體驗版封鎖改密碼。
-- 這份檔案可重複執行。
-- =====================================================================

create schema if not exists demo_snapshot;

-- 拍快照：把 public 每張資料表（含資料）複製一份到 demo_snapshot
create or replace function public.demo_take_snapshot()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  n integer := 0;
begin
  for r in select tablename from pg_tables where schemaname = 'demo_snapshot' loop
    execute format('drop table demo_snapshot.%I', r.tablename);
  end loop;

  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('create table demo_snapshot.%I as table public.%I', r.tablename, r.tablename);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 還原：清空 public 各表，再從快照倒回去
create or replace function public.demo_reset()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  tbls text;
  cols text;
  n integer := 0;
begin
  if not exists (select 1 from pg_tables where schemaname = 'demo_snapshot') then
    raise exception '還沒有快照，請先執行 select public.demo_take_snapshot();';
  end if;

  -- 還原期間關掉觸發器與外鍵檢查（資料本來就是一份完整、一致的快照），倒回去才不會被觸發器改掉資料
  perform set_config('session_replication_role', 'replica', true);

  select string_agg(format('public.%I', s.tablename), ', ')
    into tbls
    from pg_tables s
   where s.schemaname = 'demo_snapshot'
     and exists (select 1 from pg_tables p where p.schemaname = 'public' and p.tablename = s.tablename);

  execute 'truncate table ' || tbls;

  for r in
    select s.tablename
      from pg_tables s
     where s.schemaname = 'demo_snapshot'
       and exists (select 1 from pg_tables p where p.schemaname = 'public' and p.tablename = s.tablename)
  loop
    -- 只倒回「一般欄位」（跳過 GENERATED ALWAYS 的計算欄位）
    select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position)
      into cols
      from information_schema.columns c
     where c.table_schema = 'public'
       and c.table_name = r.tablename
       and c.is_generated = 'NEVER'
       and exists (
         select 1 from information_schema.columns s2
          where s2.table_schema = 'demo_snapshot' and s2.table_name = r.tablename and s2.column_name = c.column_name
       );
    execute format('insert into public.%I (%s) overriding system value select %s from demo_snapshot.%I', r.tablename, cols, cols, r.tablename);
    n := n + 1;
  end loop;

  return n;
end;
$$;

-- 只有 service_role（伺服器端）能呼叫；網頁登入者與未登入者都不行
revoke all on function public.demo_take_snapshot() from public, anon, authenticated;
revoke all on function public.demo_reset() from public, anon, authenticated;
grant execute on function public.demo_take_snapshot() to service_role;
grant execute on function public.demo_reset() to service_role;

-- 快照表只給伺服器端讀寫（demo_snapshot 不在對外 API 暴露的 schema，這裡再收一層）
revoke all on schema demo_snapshot from public, anon, authenticated;
