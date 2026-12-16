-- 歷年成績查詢：快速取得某位學生各學期的班排名。
-- 原本查 class_rankings 檢視表，每查一次都要把全校 7800 多筆學籍重新算一遍排名（約 5 秒），
-- 查 6 個學期就是 30 秒以上，甚至逾時而顯示「-」。
-- 這支函式只算該生所在班級、該學期的同學（約 56 毫秒），權限與鎖定規則與 class_rankings 相同：
--   只有系統管理員／教務部門／該班導師／該生家長看得到，且期中、期末、平時三項都鎖定才有值。
create or replace function public.history_ranks(p_student_no text)
returns table(enrollment_id uuid, total_score numeric, class_rank bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  ids uuid[];
begin
  -- 已休學／轉學／退學等隱藏名單的學生，維持原本規則：只有可看隱藏名單的身分查得到
  if public.student_is_hidden(p_student_no) and not public.can_view_hidden_students() then
    return;
  end if;

  select array_agg(e2.id) into ids
  from enrollments e2
  join enrollments m on m.class_id = e2.class_id and m.term = e2.term
  where m.student_no = p_student_no;

  return query
  select x.enrollment_id,
         case when public.exam_type_locked(x.class_id, x.academic_year, x.term, '期中考')
                and public.exam_type_locked(x.class_id, x.academic_year, x.term, '期末考')
                and public.exam_type_locked(x.class_id, x.academic_year, x.term, '平時分')
              then x.total_score end,
         case when public.exam_type_locked(x.class_id, x.academic_year, x.term, '期中考')
                and public.exam_type_locked(x.class_id, x.academic_year, x.term, '期末考')
                and public.exam_type_locked(x.class_id, x.academic_year, x.term, '平時分')
              then x.rk end
  from (
    select t.enrollment_id, t.total_score, e.class_id, e.term, c.academic_year, c.homeroom_teacher_id, e.student_no,
           rank() over (partition by e.class_id, e.term order by t.total_score desc) as rk
    from student_total_scores t
    join enrollments e on e.id = t.enrollment_id
    join classes c on c.id = e.class_id
    where t.enrollment_id = any(ids)
  ) x
  where x.student_no = p_student_no
    and (public.is_system_admin()
         or public.has_department('academic'::admin_department)
         or x.homeroom_teacher_id = public.current_teacher_id()
         or public.is_linked_parent(p_student_no));
end;
$$;

revoke all on function public.history_ranks(text) from public, anon;
grant execute on function public.history_ranks(text) to authenticated;
