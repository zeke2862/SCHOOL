-- ============================================================
-- 173. 教職員打卡：核准的請假自動帶進出勤判定
-- ------------------------------------------------------------
-- 打卡頁面讀這支函式取得「哪位老師哪一天請了什麼假」（來源：請假與代課 substitute_assignments）。
-- * 只算已生效的假：待安排、已排定、已完成（待核准、已取消不算）。
-- * 只回傳老師、日期、假別、節數，不含事由與代課老師。
-- * 可管理打卡的人看得到全部；其他人只看得到自己的。
--   （管理員A 可以管理打卡，但沒有請假資料表的讀取權限，所以要用函式。）
-- 可重複執行。
-- ============================================================

create or replace function public.clock_leaves(p_from date, p_to date)
returns table(teacher_id uuid, day date, leave_type text, periods int)
language sql
stable
security definer
set search_path = public
as $$
  select s.original_teacher_id,
         s.substitute_date,
         string_agg(distinct coalesce(nullif(s.leave_type, ''), '請假'), '、'),
         count(*)::int
  from substitute_assignments s
  where s.substitute_date between p_from and p_to
    and s.status in ('待安排', '已排定', '已完成')
    and (
      can_manage_staff_clock()
      or s.original_teacher_id in (select t.id from teachers t where t.app_user_id = auth.uid())
    )
  group by s.original_teacher_id, s.substitute_date
  order by 2, 1;
$$;

revoke all on function public.clock_leaves(date, date) from public, anon;
grant execute on function public.clock_leaves(date, date) to authenticated;
