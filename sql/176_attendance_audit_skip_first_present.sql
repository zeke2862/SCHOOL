-- ============================================================
-- 176. 出缺席稽核紀錄：第一次點名就是「出席」的不再記
-- ------------------------------------------------------------
-- 問題：log_attendance_change() 每新增一筆出缺席都記一筆稽核紀錄，
--       全校每天點名約 1,500 筆，其中 86% 只是「第一次點名記成出席」，
--       讓 attendance_audit_log 成為最大的資料表、每份備份約一半都是它。
--       「這一節是誰點名的」已經記在 attendance_roll_calls（first_recorded_by／recorded_by），
--       所以這類紀錄是重複的。
-- 作法：
--   * 第一次寫入（INSERT）且狀態是「出席」：不記。
--   * 第一次寫入就是請假／曠課／遲到等：照記。
--   * 任何修改（UPDATE 且狀態有變）：照記。
--   * 既有的稽核紀錄不動。
-- 可重複執行。
-- ============================================================

create or replace function public.log_attendance_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and old.status is distinct from new.status then
    insert into attendance_audit_log (attendance_id, changed_by, old_value, new_value)
    values (new.id, current_teacher_id(), old.status, new.status);
  elsif tg_op = 'INSERT' and new.status is distinct from '出席' then
    insert into attendance_audit_log (attendance_id, changed_by, old_value, new_value)
    values (new.id, current_teacher_id(), null, new.status);
  end if;
  return new;
end;
$$;
