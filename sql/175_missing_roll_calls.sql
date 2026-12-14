-- ============================================================
-- 175. 漏點名查詢：教師看自己要補的節次，管理者看全校
-- ------------------------------------------------------------
-- 應點名的節次＝本學期課表（開學日～昨天；今天的課可能還沒上完，不算）。
--   * 放假日不算：clock_holidays 登記的日期，以及「全校整天沒有任何一筆點名」的日子。
--   * 已登記請假／代課（未取消）的節次，原任課教師不算；有代課教師的，算在代課教師身上。
--   * 有點名紀錄（attendance_roll_calls）就算完成，不限是誰按的儲存。
-- 權限：系統管理員S／開發人員／管理員A／訓導／教務看全部（p_only_me = true 時只看自己）；
--       其他教師一律只回自己的資料。
-- 課表只保留現行版本，學期中調過課的話，調課前的節次會以現行課表推算。
-- 可重複執行。
-- ============================================================

create or replace function public.missing_roll_calls(p_only_me boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := current_teacher_id();
  v_all boolean;
  t academic_terms;
  v_from date;
  v_to date;
  v_list jsonb;
begin
  if auth.uid() is null or comp_is_guest() then
    raise exception '這個帳號不能查詢點名紀錄';
  end if;
  v_all := not coalesce(p_only_me, false)
       and (is_admin_sa() or has_department('discipline'::admin_department) or has_department('academic'::admin_department));

  select * into t from academic_terms where is_current limit 1;
  v_from := t.term_start_date;
  v_to := least((now() at time zone 'Asia/Bangkok')::date - 1, t.term_end_date); -- least 會忽略空值
  if v_from is null or v_to < v_from then
    return jsonb_build_object('from', v_from, 'to', v_to, 'all', v_all, 'me', v_me, 'teachers', '[]'::jsonb);
  end if;

  with days as (
    select g::date as day
      from generate_series(v_from, v_to, interval '1 day') g
     where not exists (select 1 from clock_holidays h where h.holiday_date = g::date)
       and exists (select 1 from attendance_roll_calls r where r.record_date = g::date)
  ),
  leaves as (
    select s.class_id, s.substitute_date as day, s.period_no, s.original_teacher_id, s.substitute_teacher_id, s.subject
      from substitute_assignments s
     where s.substitute_date between v_from and v_to and s.status <> '已取消'
  ),
  slots as (
    select s.teacher_id, d.day, s.period_no, s.class_id, s.subject, false as is_sub
      from days d
      join class_schedule s on s.weekday = extract(isodow from d.day)::int
     where s.academic_year = t.academic_year and s.term = t.term and s.teacher_id is not null
       and not exists (select 1 from leaves l where l.class_id = s.class_id and l.day = d.day
                        and l.period_no = s.period_no and l.original_teacher_id = s.teacher_id)
    union
    select l.substitute_teacher_id, l.day, l.period_no, l.class_id, l.subject, true
      from leaves l
      join days d on d.day = l.day
     where l.substitute_teacher_id is not null
  ),
  checked as (
    select x.*, c.grade_level || c.class_name as class_name,
           exists (select 1 from attendance_roll_calls r
                    where r.class_id = x.class_id and r.record_date = x.day and r.period_no = x.period_no) as done
      from slots x
      join classes c on c.id = x.class_id
     where v_all or x.teacher_id = v_me
  ),
  per_teacher as (
    select k.teacher_id, tc.name,
           count(*) as expected,
           count(*) filter (where not k.done) as missing_count,
           coalesce(jsonb_agg(jsonb_build_object(
               'date', k.day, 'period', k.period_no, 'class_id', k.class_id,
               'class_name', k.class_name, 'subject', k.subject, 'is_sub', k.is_sub)
             order by k.day, k.period_no) filter (where not k.done), '[]'::jsonb) as missing
      from checked k
      join teachers tc on tc.id = k.teacher_id
     group by k.teacher_id, tc.name
  )
  select coalesce(jsonb_agg(jsonb_build_object(
             'teacher_id', p.teacher_id, 'name', p.name, 'expected', p.expected,
             'missing_count', p.missing_count, 'missing', p.missing)
           order by p.missing_count desc, p.name), '[]'::jsonb)
    into v_list
    from per_teacher p;

  return jsonb_build_object('from', v_from, 'to', v_to, 'all', v_all, 'me', v_me, 'teachers', v_list);
end;
$$;

revoke all on function public.missing_roll_calls(boolean) from public, anon;
grant execute on function public.missing_roll_calls(boolean) to authenticated;

notify pgrst, 'reload schema';
