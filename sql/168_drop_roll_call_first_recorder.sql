-- ============================================================
-- 168. 移除 167 加的 first_recorded_by（最先點名者）
-- ------------------------------------------------------------
-- 評估點名狀況看的是「任課教師有沒有填、導師有沒有修正」，不是誰先填，
-- 這個欄位用不到，移除並把觸發器還原成 108 的版本。可重複執行。
-- ============================================================

create or replace function public.trg_record_roll_call()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into attendance_roll_calls(class_id, record_date, period_no, recorded_by)
  select v.class_id, new.record_date, new.period_no, coalesce(new.recorded_by, current_teacher_id())
    from (select class_of_student_on(new.student_no, new.record_date) as class_id) v
   where v.class_id is not null
  on conflict (class_id, record_date, period_no)
  do update set last_recorded_at = now(),
                recorded_by = coalesce(excluded.recorded_by, attendance_roll_calls.recorded_by);
  return null;
end; $$;

alter table public.attendance_roll_calls drop column if exists first_recorded_by;

notify pgrst, 'reload schema';
