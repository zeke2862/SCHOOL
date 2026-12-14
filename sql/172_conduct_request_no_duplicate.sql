-- 敘獎／懲處：同一學生、同一天、同一項目視為同一筆。
--   1. 已經有審核中的申請，或已生效的紀錄，就不能再送（被駁回的可以重送）。
--   2. 任何一位審核主管都還沒處理前，送出的人可以直接修改類別／次數／原因。
--   3. 核准時如果同一筆紀錄已經存在，擋下來，不再覆蓋掉原本那筆。

create unique index if not exists conduct_event_requests_one_pending
  on public.conduct_event_requests (student_no, event_date, event_type)
  where status in ('待B審核', '待A審核', '待S審核');

create or replace function public.block_duplicate_conduct_request()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_name text;
  v_why text;
begin
  -- 系統作業（備份還原、排程）沒有登入者，不檢查
  if auth.uid() is null then return new; end if;

  if exists (select 1 from conduct_events
              where student_no = new.student_no and event_date = new.event_date and event_type = new.event_type) then
    v_why := '已經有一筆生效的紀錄';
  elsif exists (select 1 from conduct_event_requests
                 where student_no = new.student_no and event_date = new.event_date and event_type = new.event_type
                   and status <> '已駁回' and status <> '已核准') then
    v_why := '已經有一筆審核中的申請（審核前可以直接修改那一筆）';
  else
    return new;
  end if;

  select name into v_name from students where student_no = new.student_no;
  raise exception '% % 的「%」%，不能重複送出', coalesce(v_name, new.student_no), new.event_date, new.event_type, v_why;
end;
$function$;

drop trigger if exists trg_block_duplicate_conduct_request on public.conduct_event_requests;
create trigger trg_block_duplicate_conduct_request before insert on public.conduct_event_requests
  for each row execute function public.block_duplicate_conduct_request();

-- 送出的人在審核前修改自己的申請。分數一律由資料庫依現行標準重算，不採用畫面傳來的值。
create or replace function public.update_conduct_event_request(p_id uuid, p_event_type text, p_count int, p_reason text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row conduct_event_requests;
  v_unit numeric;
begin
  if is_dev_readonly() or comp_is_guest() then raise exception '目前的身分只能查看，不能修改'; end if;

  select * into v_row from conduct_event_requests where id = p_id for update;
  if v_row.id is null or v_row.requested_by is distinct from auth.uid() then raise exception '只能修改自己送出的申請'; end if;
  if v_row.status not in ('待B審核', '待A審核') or v_row.b_by is not null or v_row.a_by is not null or v_row.s_by is not null then
    raise exception '審核主管已經處理過這筆申請，不能再修改';
  end if;
  if p_reason is null or btrim(p_reason) = '' then raise exception '一定要填寫原因'; end if;
  if p_count is null or p_count < 1 or p_count > 5 then raise exception '次數必須是 1 到 5'; end if;
  -- 敘獎只能改成敘獎、懲處只能改成懲處
  if (v_row.event_type in ('嘉獎', '小功', '大功')) <> (p_event_type in ('嘉獎', '小功', '大功')) then
    raise exception '不能在敘獎和懲處之間互換';
  end if;

  select points into v_unit from conduct_point_defaults where item = p_event_type;
  if v_unit is null then raise exception '找不到「%」的分數設定', p_event_type; end if;

  if exists (select 1 from conduct_events
              where student_no = v_row.student_no and event_date = v_row.event_date and event_type = p_event_type) then
    raise exception '這位學生當天的「%」已經有一筆生效的紀錄', p_event_type;
  end if;

  update conduct_event_requests
     set event_type = p_event_type, count = p_count, points = v_unit * p_count, reason = btrim(p_reason)
   where id = p_id;
exception
  when unique_violation then
    raise exception '這位學生當天的「%」已經有一筆審核中的申請', p_event_type;
end;
$function$;

revoke all on function public.update_conduct_event_request(uuid, text, int, text) from public, anon;
grant execute on function public.update_conduct_event_request(uuid, text, int, text) to authenticated;
revoke all on function public.block_duplicate_conduct_request() from public, anon, authenticated;

-- 核准時不再覆蓋已存在的紀錄
do $migrate$
declare
  d text := pg_get_functiondef('public.decide_conduct_event_request(uuid,text)'::regprocedure);
  old_clause text := 'do update set points = excluded.points, count = excluded.count, reason = excluded.reason, recorded_by = excluded.recorded_by';
  old_return text := 'returning id into v_new_id;';
begin
  if position(old_clause in d) = 0 then
    if position('do nothing' in d) > 0 then return; end if;  -- 已經改過
    raise exception 'decide_conduct_event_request 的內容和預期不同，沒有修改';
  end if;
  d := replace(d, old_clause, 'do nothing');
  d := replace(d, old_return, old_return ||
    E'\n    if v_new_id is null then raise exception ''這位學生當天的同一項目已經有生效紀錄，請改按「不同意」''; end if;');
  execute d;
end;
$migrate$;
