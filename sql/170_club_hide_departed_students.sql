-- ============================================================
-- 170. 社團名單：休學／轉學／退學學生自動隱藏；新學期移除
-- ------------------------------------------------------------
-- 規則（以學生「最新一筆」學籍狀態判斷，沿用 student_is_hidden()：休學／轉學／退學／畢業／肄業）：
--   * 學期中異動（生效日在該學期開學日當天或之後）：只隱藏，社團紀錄保留「在社」，復學後自動回到名單。
--   * 學期末離校（生效日早於新學期開學日）：新學期的社團名單改為「退社」。觸發時機有兩個：
--       1. 學年學期設為「目前生效」時，整批處理該學期的社團。
--       2. 之後才補登異動、但生效日早於本學期開學日時，立即處理該生。
--     舊學期的社團紀錄、點名與成績都不動。
-- 名額與已報名人數同時改為不計入被隱藏的學生。
-- 需在 146 之後執行；可重複執行。
-- ============================================================

-- ---------- 1. 畫面用：一批學號裡哪些要隱藏（不受呼叫者能否讀 student_status_changes 影響） ----------
create or replace function public.hidden_student_nos(p_student_nos text[])
returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(n), '{}') from unnest(p_student_nos) as n where student_is_hidden(n);
$$;
revoke all on function public.hidden_student_nos(text[]) from public, anon;
grant execute on function public.hidden_student_nos(text[]) to authenticated;

-- ---------- 2. 名額／已報名人數不計入被隱藏的學生 ----------
create or replace function public.club_active_count(p_club_id uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from club_members m
  where m.club_id = p_club_id and m.status = '在社'
    and exists (select 1 from enrollments e where e.student_no = m.student_no and e.is_current)
    and not student_is_hidden(m.student_no);
$$;

create or replace function public.club_member_counts(p_academic_year int, p_term text)
returns table(club_id uuid, current_count bigint)
language sql stable security definer set search_path = public as $$
  select c.id, count(m.id)
  from clubs c
  left join club_members m on m.club_id = c.id and m.status = '在社'
    and exists (select 1 from enrollments e where e.student_no = m.student_no and e.is_current)
    and not student_is_hidden(m.student_no)
  where c.academic_year = p_academic_year and c.term = p_term
  group by c.id;
$$;

-- ---------- 3. 開學前就已離校的學生，從該學期社團改為退社 ----------
create or replace function public.club_drop_departed(p_academic_year int, p_term text, p_student_no text default null)
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_start date;
  v_count int;
begin
  select term_start_date into v_start from academic_terms where academic_year = p_academic_year and term = p_term;
  -- 沒填開學日時用與前端 estimateTermStart() 相同的估計值
  v_start := coalesce(v_start, make_date(p_academic_year, case when p_term = '下學期' then 10 else 5 end,
                                         case when p_term = '下學期' then 20 else 1 end));

  update club_members m set status = '退社'
    from clubs c
   where c.id = m.club_id and c.academic_year = p_academic_year and c.term = p_term
     and m.status = '在社'
     and (p_student_no is null or m.student_no = p_student_no)
     and student_is_hidden(m.student_no)
     and (select s.effective_date from student_status_changes s
           where s.student_no = m.student_no
           order by s.effective_date desc, s.created_at desc limit 1) < v_start;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
-- 只給下面的觸發器使用，不開放前端直接呼叫
revoke all on function public.club_drop_departed(int, text, text) from public, anon, authenticated;

create or replace function public.trg_club_term_activated() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_current then
    perform club_drop_departed(new.academic_year, new.term);
  end if;
  return new;
end $$;
revoke all on function public.trg_club_term_activated() from public, anon, authenticated;

drop trigger if exists club_term_activated on public.academic_terms;
create trigger club_term_activated
  after insert or update of is_current on public.academic_terms
  for each row execute function public.trg_club_term_activated();

create or replace function public.trg_club_status_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare t record;
begin
  select academic_year, term into t from academic_terms where is_current limit 1;
  if found then
    perform club_drop_departed(t.academic_year, t.term, new.student_no);
  end if;
  return new;
end $$;
revoke all on function public.trg_club_status_changed() from public, anon, authenticated;

drop trigger if exists club_status_changed on public.student_status_changes;
create trigger club_status_changed
  after insert or update on public.student_status_changes
  for each row execute function public.trg_club_status_changed();

-- ---------- 4. 目前學期套用一次 ----------
select public.club_drop_departed(academic_year, term) from public.academic_terms where is_current;

notify pgrst, 'reload schema';
