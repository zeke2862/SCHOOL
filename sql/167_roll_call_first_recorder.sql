-- ============================================================
-- 167. 點名完成紀錄：同時記「最先點名的人」與「最後修改的人」
-- ------------------------------------------------------------
-- 問題：attendance_roll_calls 一節只存一個 recorded_by，導師事後進去修改或補登時
--       會把任課教師覆蓋掉，任課教師明明有點名卻「算不到」。
-- 作法：
--   * first_recorded_by：最先點名的人（只在第一次寫入時設定，之後不再變）
--   * recorded_by：維持原意，是「最後一次修改的人」
--   * 歷史資料：用出缺席稽核紀錄（attendance_audit_log）裡該節最早的異動者回填；
--               找不到稽核紀錄的，退回用現有的 recorded_by。
-- 需在 108 之後執行；可重複執行。
-- ============================================================

alter table public.attendance_roll_calls
  add column if not exists first_recorded_by uuid references public.teachers(id) on delete set null;

create or replace function public.trg_record_roll_call()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_who uuid := coalesce(new.recorded_by, current_teacher_id());
begin
  insert into attendance_roll_calls(class_id, record_date, period_no, recorded_by, first_recorded_by)
  select v.class_id, new.record_date, new.period_no, v_who, v_who
    from (select class_of_student_on(new.student_no, new.record_date) as class_id) v
   where v.class_id is not null
  on conflict (class_id, record_date, period_no)
  do update set last_recorded_at = now(),
                recorded_by = coalesce(excluded.recorded_by, attendance_roll_calls.recorded_by),
                first_recorded_by = coalesce(attendance_roll_calls.first_recorded_by, excluded.first_recorded_by);
  return null;
end; $$;

-- 歷史回填：該節最早的稽核異動者
with sd as (
  select distinct a.student_no, a.record_date, a.period_no, a.id
    from public.attendance a
   where a.record_date >= date '2026-10-01'
), first_log as (
  select distinct on (sc.class_id, sd.record_date, sd.period_no)
         sc.class_id, sd.record_date, sd.period_no, l.changed_by
    from sd
    join lateral (select public.class_of_student_on(sd.student_no, sd.record_date) as class_id) sc on sc.class_id is not null
    join public.attendance_audit_log l on l.attendance_id = sd.id and l.changed_by is not null
   order by sc.class_id, sd.record_date, sd.period_no, l.changed_at
)
update public.attendance_roll_calls rc
   set first_recorded_by = f.changed_by
  from first_log f
 where rc.class_id = f.class_id and rc.record_date = f.record_date and rc.period_no = f.period_no
   and rc.first_recorded_by is null;

update public.attendance_roll_calls set first_recorded_by = recorded_by where first_recorded_by is null;

notify pgrst, 'reload schema';
