-- 社團課納入請假／代課：
-- 1. 社團課沒有班級時也能登記請假（class_id 可空，改記 club_id）
-- 2. 空堂老師查詢：星期六社團時段，帶社團的老師不算空堂
-- 3. 空堂老師查詢恢復排除停用教師（141 的條件在後來改版時遺失）

alter table public.substitute_assignments alter column class_id drop not null;
alter table public.substitute_assignments add column if not exists club_id uuid references public.clubs(id) on delete set null;

create unique index if not exists uq_substitute_active_club_slot
  on public.substitute_assignments (club_id, substitute_date, period_no)
  where status <> '已取消';

create or replace function public.available_substitute_teachers(
  p_academic_year integer, p_term text, p_weekday integer, p_period_no integer, p_date date
) returns table (teacher_id uuid, teacher_name text)
language sql stable security definer set search_path to 'public'
as $$
  select t.id, t.name
  from teachers t
  where t.active
  and not exists (
    select 1 from class_schedule cs
    where cs.teacher_id = t.id and cs.academic_year = p_academic_year and cs.term = p_term
      and cs.weekday = p_weekday and cs.period_no = p_period_no
  )
  and not exists (
    select 1 from clubs c
    where p_weekday = 6 and c.teacher_id = t.id and c.is_active
      and c.academic_year = p_academic_year and c.term = p_term
      and coalesce(c.period_no, 5) = p_period_no
  )
  and not exists (
    select 1 from substitute_assignments sa
    where sa.substitute_teacher_id = t.id and sa.substitute_date = p_date
      and sa.period_no = p_period_no and sa.status in ('待核准', '已排定', '已完成')
  )
  and not exists (
    select 1 from substitute_assignments sa
    where sa.original_teacher_id = t.id and sa.substitute_date = p_date
      and sa.period_no = p_period_no and sa.status <> '已取消'
  )
  and (select current_teacher_id() is not null or is_system_admin() or has_department('academic'))
  order by t.name;
$$;
