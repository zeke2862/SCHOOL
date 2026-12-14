-- ============================================================
-- 174. 整天請假：當天沒有課的教職員（行政人員等）
-- ------------------------------------------------------------
-- 原本的請假（substitute_assignments）是按「節次」登記，沒排課的人送不出去。
-- * 新增 staff_leaves：按日期區間登記整天假。當天有課的人仍要用「請假與代課」安排代課。
-- * 自己送出 → 待核准（教務主任核定；教務主任本人的假由校長／管理員S核定；不能核定自己的）。
--   教務處代為輸入 → 直接已核准。
-- * 只能透過函式寫入（沒有開放直接 insert／update／delete）。
-- * clock_leaves 一併納入已核准的整天假（periods = 0 表示整天假）。
-- 需在 173 之後執行；可重複執行。
-- ============================================================

create table if not exists public.staff_leaves (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  leave_type text not null check (leave_type in ('事假','病假','公假','公出','喪假','婚假','產假／陪產假','其他')),
  reason text,
  status text not null default '待核准' check (status in ('待核准','已核准','已取消')),
  requested_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  approved_by uuid references public.app_users(id) on delete set null,
  approved_at timestamptz,
  approval_note text,
  cancelled_at timestamptz,
  check (end_date >= start_date and end_date - start_date < 100)
);
create index if not exists idx_staff_leaves_teacher on public.staff_leaves (teacher_id, start_date);
create index if not exists idx_staff_leaves_status on public.staff_leaves (status, start_date);

alter table public.staff_leaves enable row level security;

drop policy if exists staff_leaves_read on public.staff_leaves;
create policy staff_leaves_read on public.staff_leaves for select to authenticated
  using (is_system_admin() or has_department('academic') or teacher_id in (select t.id from teachers t where t.app_user_id = auth.uid()));

drop policy if exists comp_guest_block on public.staff_leaves;
create policy comp_guest_block on public.staff_leaves as restrictive for all to authenticated
  using ((select not comp_is_guest())) with check ((select not comp_is_guest()));

drop trigger if exists zz_audit_row_change on public.staff_leaves;
create trigger zz_audit_row_change after insert or update or delete on public.staff_leaves
  for each row execute function audit_row_change('id');

-- 送出請假。p_teacher 空白或是自己 → 自己請假（待核准）；別人 → 教務處代為輸入（已核准）
create or replace function public.request_staff_leave(p_teacher uuid, p_from date, p_to date, p_type text, p_reason text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid;
  v_teacher uuid;
  v_self boolean;
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_to date := coalesce(p_to, p_from);
  v_name text;
  v_clash date;
  v_range text;
  v_id uuid;
  v_lead uuid;
begin
  if auth.uid() is null or comp_is_guest() or is_dev_readonly() then
    raise exception '這個帳號不能登記請假';
  end if;
  select id into v_me from teachers where app_user_id = auth.uid() limit 1;
  v_teacher := coalesce(p_teacher, v_me);
  if v_teacher is null then raise exception '您的帳號沒有對應到教職員資料，請洽教務處'; end if;
  v_self := v_teacher is not distinct from v_me;
  if not v_self and not (is_system_admin() or has_department('academic')) then
    raise exception '只有教務處可以替別人輸入請假';
  end if;
  if p_from is null then raise exception '請選擇請假日期'; end if;
  if v_to < p_from then raise exception '迄日不能早於起日'; end if;
  if v_to - p_from >= 100 then raise exception '一次請假不能超過 100 天'; end if;
  if v_self and p_from < v_today then
    raise exception '請假日期不能早於今天；已經過去的日期請洽教務處代為輸入';
  end if;

  -- 同一個人的送出動作排隊，避免重複按造成兩筆
  perform pg_advisory_xact_lock(hashtext('staff_leave:' || v_teacher::text));

  if exists (select 1 from staff_leaves l where l.teacher_id = v_teacher and l.status <> '已取消'
              and l.start_date <= v_to and l.end_date >= p_from) then
    raise exception '這段期間已經登記過請假';
  end if;

  -- 當天有課（放假日除外）就要走「請假與代課」安排代課
  select g::date into v_clash
    from generate_series(p_from, v_to, interval '1 day') g
   where not exists (select 1 from clock_holidays h where h.holiday_date = g::date)
     and exists (select 1 from class_schedule s
                   join academic_terms a on a.academic_year = s.academic_year and a.term = s.term and a.is_current
                  where s.teacher_id = v_teacher and s.weekday = extract(isodow from g)::int
                    and (a.term_start_date is null or g::date >= a.term_start_date)
                    and (a.term_end_date is null or g::date <= a.term_end_date))
   order by 1 limit 1;
  if v_clash is not null then
    raise exception '% 有排課，請改用「請假與代課」勾選節次（才能安排代課老師）', v_clash;
  end if;

  insert into staff_leaves (teacher_id, start_date, end_date, leave_type, reason, status, requested_by, approved_by, approved_at)
  values (v_teacher, p_from, v_to, p_type, nullif(btrim(p_reason), ''),
          case when v_self then '待核准' else '已核准' end, auth.uid(),
          case when v_self then null else auth.uid() end, case when v_self then null else now() end)
  returning id into v_id;

  select name into v_name from teachers where id = v_teacher;
  v_range := case when p_from = v_to then p_from::text else p_from || '～' || v_to end;
  if v_self then
    for v_lead in select leave_approver_teacher_ids(v_teacher) loop
      insert into staff_notifications (teacher_id, category, message)
      values (v_lead, '請假待核准', coalesce(v_name, '') || ' 申請整天請假（' || p_type || '）：' || v_range ||
        coalesce('，事由：' || nullif(btrim(p_reason), ''), '') || '。請到「請假與代課」管理頁的「待核准的請假」按同意或退回' ||
        case when leave_is_by_academic_lead(v_teacher) then '（教務主任的請假由校長／管理員S核定）。' else '。' end);
    end loop;
  else
    insert into staff_notifications (teacher_id, category, message)
    values (v_teacher, '請假結果', '教務處已為您登記整天請假（' || p_type || '）：' || v_range || '。');
  end if;
  return v_id;
end;
$$;

create or replace function public.decide_staff_leave(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare r staff_leaves;
begin
  select * into r from staff_leaves where id = p_id for update;
  if not found or r.status <> '待核准' then raise exception '這筆請假已經處理過了'; end if;
  if auth.uid() is null or is_dev_readonly() then raise exception '這個帳號不能核定請假'; end if;
  if exists (select 1 from teachers t where t.id = r.teacher_id and t.app_user_id = auth.uid()) then
    raise exception '不能核准或退回自己的請假，請由另一位核定人處理';
  end if;
  if leave_is_by_academic_lead(r.teacher_id) then
    if not coalesce((select u.role = 'system_admin_s' from app_users u where u.id = auth.uid()), false) then
      raise exception '教務主任的請假須由校長（系統管理員S）核准或退回';
    end if;
  elsif not (is_system_admin() or is_department_lead('academic')) then
    raise exception '只有教務主任（教務處主管）或系統管理員可以核准或退回請假';
  end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then raise exception '退回請假請填寫原因'; end if;

  update staff_leaves
     set status = case when p_approve then '已核准' else '已取消' end,
         approved_by = auth.uid(), approved_at = now(), approval_note = nullif(btrim(p_note), ''),
         cancelled_at = case when p_approve then null else now() end
   where id = p_id;

  insert into staff_notifications (teacher_id, category, message)
  values (r.teacher_id, '請假結果',
    r.start_date || case when r.end_date > r.start_date then '～' || r.end_date else '' end || ' 的整天請假' ||
    case when p_approve then '已核准。' else '未獲核准，原因：' || btrim(p_note) || '。如仍需請假請洽教務處。' end);
end;
$$;

-- 取消：本人只能取消還沒開始的；教務處／系統管理員都可以取消
create or replace function public.cancel_staff_leave(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare r staff_leaves;
begin
  select * into r from staff_leaves where id = p_id for update;
  if not found or r.status = '已取消' then raise exception '這筆請假已經取消了'; end if;
  if auth.uid() is null or is_dev_readonly() then raise exception '這個帳號不能取消請假'; end if;
  if not (is_system_admin() or has_department('academic')) then
    if not exists (select 1 from teachers t where t.id = r.teacher_id and t.app_user_id = auth.uid()) then
      raise exception '只能取消自己的請假';
    end if;
    if r.start_date < (now() at time zone 'Asia/Bangkok')::date then
      raise exception '已經開始的請假請洽教務處取消';
    end if;
  end if;
  update staff_leaves set status = '已取消', cancelled_at = now() where id = p_id;
end;
$$;

revoke all on function public.request_staff_leave(uuid, date, date, text, text) from public, anon;
revoke all on function public.decide_staff_leave(uuid, boolean, text) from public, anon;
revoke all on function public.cancel_staff_leave(uuid) from public, anon;
grant execute on function public.request_staff_leave(uuid, date, date, text, text) to authenticated;
grant execute on function public.decide_staff_leave(uuid, boolean, text) to authenticated;
grant execute on function public.cancel_staff_leave(uuid) to authenticated;

-- 打卡判定用的請假清單：節次假＋整天假
create or replace function public.clock_leaves(p_from date, p_to date)
returns table(teacher_id uuid, day date, leave_type text, periods int)
language sql
stable
security definer
set search_path = public
as $$
  with x as (
    select s.original_teacher_id as tid, s.substitute_date as d, coalesce(nullif(s.leave_type, ''), '請假') as lt, 1 as n
      from substitute_assignments s
     where s.substitute_date between p_from and p_to and s.status in ('待安排', '已排定', '已完成')
    union all
    select l.teacher_id, g::date, l.leave_type, 0
      from staff_leaves l,
           generate_series(greatest(l.start_date, p_from), least(l.end_date, p_to), interval '1 day') g
     where l.status = '已核准' and l.start_date <= p_to and l.end_date >= p_from
  )
  select tid, d, string_agg(distinct lt, '、'), sum(n)::int
    from x
   where can_manage_staff_clock() or tid in (select t.id from teachers t where t.app_user_id = auth.uid())
   group by tid, d
   order by d, tid;
$$;

notify pgrst, 'reload schema';
