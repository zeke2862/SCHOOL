-- ============================================================
-- 169. 點名「存檔紀錄」：記下每一節是誰按過儲存（不管有沒有改動學生狀態）
-- ------------------------------------------------------------
-- 問題：出缺席稽核紀錄只在狀態「有變動」時才留下。導師先填好、任課老師之後只按存檔
--       沒改任何人，系統查不到任課老師做過，統計會被算成「導師代填」。
-- 作法：attendance 每次被寫入（含 upsert 值沒變）都會觸發 trg_record_roll_call，
--       這裡讓它順便在 attendance_roll_call_savers 記一筆「班級／日期／節次／教師」，
--       同一人同一節只留一列，更新 last_saved_at。
--   * saved_by_user：實際登入的帳號；teacher_id：對應的教師（代理他人時為被代理人）。
--   * 歷史資料：用稽核紀錄回填（只有當時有改動的人查得到，沒改動的存檔無從補起）。
-- 需在 168 之後執行；可重複執行。
-- ============================================================

create table if not exists public.attendance_roll_call_savers (
  class_id uuid not null references public.classes(id) on delete cascade,
  record_date date not null,
  period_no integer not null,
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  saved_by_user uuid,
  first_saved_at timestamptz not null default now(),
  last_saved_at timestamptz not null default now(),
  primary key (class_id, record_date, period_no, teacher_id)
);
create index if not exists attendance_roll_call_savers_date_idx on public.attendance_roll_call_savers(record_date);
create index if not exists attendance_roll_call_savers_teacher_idx on public.attendance_roll_call_savers(teacher_id, record_date);

alter table public.attendance_roll_call_savers enable row level security;
drop policy if exists roll_call_savers_read on public.attendance_roll_call_savers;
create policy roll_call_savers_read on public.attendance_roll_call_savers for select to authenticated using (
  public.is_system_admin()
  or public.has_department('discipline'::public.admin_department)
  or public.has_department('academic'::public.admin_department)
  or teacher_id = public.current_teacher_id()
  or exists (select 1 from public.classes c where c.id = class_id and c.homeroom_teacher_id = public.current_teacher_id())
);
-- 寫入只走下面的觸發器（security definer）；S／開發人員可手動整理
drop policy if exists roll_call_savers_admin_write on public.attendance_roll_call_savers;
create policy roll_call_savers_admin_write on public.attendance_roll_call_savers for all to authenticated
  using (public.is_system_admin()) with check (public.is_system_admin());

create or replace function public.trg_record_roll_call()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_class uuid := class_of_student_on(new.student_no, new.record_date);
  v_teacher uuid := current_teacher_id();
begin
  if v_class is null then return null; end if;

  insert into attendance_roll_calls(class_id, record_date, period_no, recorded_by)
  values (v_class, new.record_date, new.period_no, coalesce(new.recorded_by, v_teacher))
  on conflict (class_id, record_date, period_no)
  do update set last_recorded_at = now(),
                recorded_by = coalesce(excluded.recorded_by, attendance_roll_calls.recorded_by);

  -- 存檔紀錄：實際按儲存的人（網頁登入者）；沒有登入者（SQL／批次作業）就不記
  if v_teacher is not null then
    insert into attendance_roll_call_savers(class_id, record_date, period_no, teacher_id, saved_by_user)
    values (v_class, new.record_date, new.period_no, v_teacher, auth.uid())
    on conflict (class_id, record_date, period_no, teacher_id)
    do update set last_saved_at = now();
  end if;
  return null;
end; $$;

-- 歷史回填（稽核紀錄裡有改動的人）
insert into public.attendance_roll_call_savers(class_id, record_date, period_no, teacher_id, saved_by_user, first_saved_at, last_saved_at)
select x.class_id, x.record_date, x.period_no, x.changed_by, null, min(x.changed_at), max(x.changed_at)
from (
  select public.class_of_student_on(a.student_no, a.record_date) class_id, a.record_date, a.period_no, l.changed_by, l.changed_at
    from public.attendance a join public.attendance_audit_log l on l.attendance_id = a.id
   where l.changed_by is not null
) x
where x.class_id is not null and exists (select 1 from public.teachers t where t.id = x.changed_by)
group by x.class_id, x.record_date, x.period_no, x.changed_by
on conflict (class_id, record_date, period_no, teacher_id) do nothing;

notify pgrst, 'reload schema';
