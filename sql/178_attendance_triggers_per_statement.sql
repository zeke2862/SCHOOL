-- ============================================================
-- 178. 點名儲存加速：出缺席的兩個觸發器改成「整批一次處理」
-- ------------------------------------------------------------
-- 問題：存一節課 40 位學生的點名，原本兩個觸發器都是「每一筆」各跑一次：
--       * trg_record_roll_call：每筆都查一次目前教師（含代理判斷）、查一次學生所屬班級，
--         再對「同一個班級／日期／節次」重複寫 40 次 attendance_roll_calls 與 attendance_roll_call_savers；
--       * trg_log_attendance_change：每筆狀態有變都各查一次目前教師。
--       實測平均每次儲存約 260 毫秒，大部分花在這些重複動作。
-- 作法：改成陳述式層級（FOR EACH STATEMENT）觸發器，用轉換表（transition table）
--       一次拿到這批寫入的所有資料列：目前教師只查一次、班級依「學生＋日期」去重後查、
--       點名紀錄依「班級／日期／節次」彙總成一列再寫入。寫入結果與原本相同。
--   * PostgreSQL 規定有轉換表的觸發器只能對應單一事件，所以 INSERT 與 UPDATE 各一個；
--     upsert（insert ... on conflict do update）兩個都會觸發，各自只處理自己那一部分的資料列。
--   * 原本 UPDATE 觸發條件限定 status／record_date／period_no 欄位（有轉換表時不能指定欄位），
--     attendance 其餘欄位只有 recorded_by／updated_at，系統內所有更新都會一併寫 status，結果一樣。
--   * 刪除時的稽核（zz_audit_row_change）不變。
-- 可重複執行。
-- ============================================================

-- ---------- 點名紀錄（哪一節點過名、誰按過儲存） ----------
create or replace function public.trg_record_roll_call_stmt()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_teacher uuid := current_teacher_id();
  v_uid uuid := auth.uid();
begin
  -- 一個陳述式內完成：批次資料 → 點名紀錄（依班級／日期／節次彙總）＋ 存檔紀錄
  with b as (
    select c.class_id, r.record_date, r.period_no, r.recorded_by
      from (select distinct student_no, record_date, period_no, recorded_by from new_rows) r
      join (select s.student_no, s.record_date, class_of_student_on(s.student_no, s.record_date) class_id
              from (select distinct student_no, record_date from new_rows) s) c
        on c.student_no = r.student_no and c.record_date = r.record_date
     where c.class_id is not null
  ), rc as (
    insert into attendance_roll_calls(class_id, record_date, period_no, recorded_by)
    select class_id, record_date, period_no, coalesce(max(recorded_by::text)::uuid, v_teacher)
      from b
     group by class_id, record_date, period_no
    on conflict (class_id, record_date, period_no)
    do update set last_recorded_at = now(),
                  recorded_by = coalesce(excluded.recorded_by, attendance_roll_calls.recorded_by)
    returning 1
  )
  -- 存檔紀錄：實際按儲存的人（網頁登入者）；沒有登入者（SQL／批次作業）就不記
  insert into attendance_roll_call_savers(class_id, record_date, period_no, teacher_id, saved_by_user)
  select distinct class_id, record_date, period_no, v_teacher, v_uid
    from b
   where v_teacher is not null
  on conflict (class_id, record_date, period_no, teacher_id)
  do update set last_saved_at = now();
  return null;
end; $$;

-- ---------- 出缺席稽核紀錄（規則同 176：第一次寫入就是「出席」不記，其餘照記） ----------
create or replace function public.log_attendance_change_ins_stmt()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_teacher uuid;
begin
  if exists (select 1 from new_rows where status is distinct from '出席') then
    v_teacher := current_teacher_id();
    insert into attendance_audit_log (attendance_id, changed_by, old_value, new_value)
    select n.id, v_teacher, null, n.status
      from new_rows n
     where n.status is distinct from '出席';
  end if;
  return null;
end; $$;

create or replace function public.log_attendance_change_upd_stmt()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_teacher uuid;
begin
  if exists (select 1 from new_rows n join old_rows o on o.id = n.id where o.status is distinct from n.status) then
    v_teacher := current_teacher_id();
    insert into attendance_audit_log (attendance_id, changed_by, old_value, new_value)
    select n.id, v_teacher, o.status, n.status
      from new_rows n join old_rows o on o.id = n.id
     where o.status is distinct from n.status;
  end if;
  return null;
end; $$;

-- ---------- 換掉原本的逐筆觸發器 ----------
drop trigger if exists trg_record_roll_call on public.attendance;
drop trigger if exists trg_log_attendance_change on public.attendance;

drop trigger if exists trg_record_roll_call_ins on public.attendance;
create trigger trg_record_roll_call_ins after insert on public.attendance
  referencing new table as new_rows
  for each statement execute function public.trg_record_roll_call_stmt();

drop trigger if exists trg_record_roll_call_upd on public.attendance;
create trigger trg_record_roll_call_upd after update on public.attendance
  referencing new table as new_rows
  for each statement execute function public.trg_record_roll_call_stmt();

drop trigger if exists trg_log_attendance_change_ins on public.attendance;
create trigger trg_log_attendance_change_ins after insert on public.attendance
  referencing new table as new_rows
  for each statement execute function public.log_attendance_change_ins_stmt();

drop trigger if exists trg_log_attendance_change_upd on public.attendance;
create trigger trg_log_attendance_change_upd after update on public.attendance
  referencing old table as old_rows new table as new_rows
  for each statement execute function public.log_attendance_change_upd_stmt();
