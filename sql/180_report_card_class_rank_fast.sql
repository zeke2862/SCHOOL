-- 成績單「班排名」加速：report_card_class_rank 原本把 student_total_scores（檢視表）整個全校算一遍再挑出同班，
-- 單一學生就要約 7～8 秒，貼近 8 秒的逾時上限。印成績單、載入畢業班名單時一次算很多人，
-- 會把資料庫塞滿，連帶讓其他操作（例如補發證書）逾時失敗。
-- 改法同 history_ranks：先找出同班同學期、未隱藏（休學／轉學／退學／畢業／肄業）的學籍 id，
-- 只對這些 id 查總分再排名。結果與舊版相同（已抽查多個班級比對），整班約 0.2 秒。
create or replace function public.report_card_class_rank(p_enrollment_id uuid)
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  ids uuid[];
  v_rank bigint;
begin
  select array_agg(e.id) into ids
    from enrollments e
    join enrollments tg on tg.class_id = e.class_id and tg.term = e.term
   where tg.id = p_enrollment_id
     and not student_is_hidden(e.student_no);
  if ids is null then return null; end if;

  select x.rk into v_rank
    from (
      select t.enrollment_id, rank() over (order by t.total_score desc) as rk
        from student_total_scores t
       where t.enrollment_id = any(ids)
    ) x
   where x.enrollment_id = p_enrollment_id;
  return v_rank;
end;
$$;
