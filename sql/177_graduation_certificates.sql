-- ============================================================
-- 177. 畢業／結業證書：學生證書欄位＋證書字號登記簿
-- ------------------------------------------------------------
-- 1. students 補 4 個證書要印的欄位：籍貫（省）、籍貫（縣市）、民族、英文姓名。
-- 2. graduation_settings：每學年的「發證日期」（每年三月底決定）與「校長姓名」（當年校長）。
-- 3. graduation_certificates：證書字號登記簿（取代紙本「證書管制登記簿」）。
--      字號格式：小學字／初中字／高中字 ＋ 第（補發一律「補字第」＋當學年＋3碼流水，證書與成績單共用）＋ 第 ＋ 發證西元年 ＋ 3 碼流水號 ＋ 號
--      例如「高中字第2023012號」。流水號每個「發證年＋學段」從 1 開始，不重複、不跳號。
--      證書類別由升級成績決定：升級成績 >= 60 → 畢業；未滿 60 → 結業。
--      （升級成績＝學年學業平均＋獎懲調整，算法同 lib/promotion.ts，由前端算好傳入，
--       資料庫只負責依分數判定類別並留存分數當佐證。）
--      登記時把姓名、性別、民族、籍貫、年齡、校長、日期「拍照」存起來，
--      之後學生資料再改，已發證書的登記內容不變；補發＝作廢舊的＋新發一張並指向舊的。
-- 4. 只能透過函式寫入（沒有開放直接 insert／update／delete）；
--    只有教務處、管理員A（系統管理員S）看得到與操作。可重複執行。
-- 需在 176 之後執行。
-- ============================================================

-- ---------- 1. students 補欄位 ----------
alter table public.students add column if not exists native_province text;   -- 籍貫（省），例：雲南省
alter table public.students add column if not exists native_county text;     -- 籍貫（縣市），例：瀾滄縣
alter table public.students add column if not exists ethnicity text;          -- 民族，例：漢族、回族
alter table public.students add column if not exists english_name text;       -- 英文姓名

comment on column public.students.native_province is '籍貫（省）。證書印「祖籍○○省○○縣」';
comment on column public.students.native_county   is '籍貫（縣市）';
comment on column public.students.ethnicity        is '民族，只寫「○族」。證書印「，回族，」';
comment on column public.students.english_name     is '英文姓名（名在前姓在後，與身分證／護照一致）';

-- ---------- 2. 每學年發證設定 ----------
create table if not exists public.graduation_settings (
  academic_year integer primary key,              -- 學年度（西元）。2022 學年度 → 2023 年 3 月發證
  issue_date date not null,                       -- 證書上的日期（每年三月底決定）
  principal_name text not null,                   -- 證書校長姓名（先用當年校長名字；簽名字體另議）
  note text,
  updated_by uuid references public.app_users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.graduation_settings enable row level security;

drop policy if exists graduation_settings_read on public.graduation_settings;
create policy graduation_settings_read on public.graduation_settings for select to authenticated
  using (is_system_admin() or has_department('academic'));

drop policy if exists graduation_settings_write on public.graduation_settings;
create policy graduation_settings_write on public.graduation_settings for all to authenticated
  using (is_system_admin() or has_department('academic'))
  with check (is_system_admin() or has_department('academic'));

drop policy if exists comp_guest_block on public.graduation_settings;
create policy comp_guest_block on public.graduation_settings as restrictive for all to authenticated
  using ((select not comp_is_guest())) with check ((select not comp_is_guest()));

drop trigger if exists zz_audit_row_change on public.graduation_settings;
create trigger zz_audit_row_change after insert or update or delete on public.graduation_settings
  for each row execute function audit_row_change('academic_year');

-- ---------- 3. 證書字號登記簿（也收舊證書：is_legacy = true，欄位可空，字號日後補） ----------
create table if not exists public.graduation_certificates (
  id uuid primary key default gen_random_uuid(),
  academic_year integer,                          -- 學年度（西元）。舊證書可能不知道
  level text not null check (level in ('小學','初中','高中')),
  prefix text,                                    -- 字號前綴：小學字／初中字／高中字／補字（補發一律用「補」）
  kind text not null default '正式' check (kind in ('正式','補發')),
  reissue_date date,                              -- 補發日期（補發證書才有）
  reissue_reason text,
  original_issue_date date,                       -- 補發時，原證書的發證日
  cert_year integer,                              -- 字號裡的西元年（＝發證日期的年）
  seq integer check (seq > 0),                    -- 流水號（每個發證年＋學段從 1 起）
  cert_no text unique,                            -- 完整字號，例：高中字第2023012號（舊證書沒查到字號時為空）
  cert_type text check (cert_type in ('畢業','結業')),
  promotion_score numeric(6,2),                   -- 畢業前的升級成績（>= 60 畢業，否則結業）
  student_no text,
  -- 發證當下的資料快照
  name_snapshot text not null,
  gender_snapshot text,
  ethnicity_snapshot text,
  origin_snapshot text,                           -- 祖籍：省＋縣市
  age_snapshot integer,                           -- 發證日當天的年齡
  years integer,                                  -- 修業年數（小學 6、初中 3、高中 3）
  issue_date date,
  principal_name text,
  status text not null default '正常' check (status in ('正常','作廢')),
  replaces_id uuid references public.graduation_certificates(id) on delete set null,  -- 補發時指向被作廢的舊證書
  void_reason text,
  voided_at timestamptz,
  voided_by uuid references public.app_users(id) on delete set null,
  issued_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  printed_at timestamptz,                         -- 最近一次列印時間
  -- 舊證書（新系統上線前已發的）：只補登記錄，不重新編號
  is_legacy boolean not null default false,
  round_no integer,                               -- 屆別（舊證書用）
  class_name text,                                -- 班級（忠班／孝班、或新系統的班名）
  seat_no integer,                                -- 座號（同名同姓時用「畢業年＋班級＋座號」區分）
  note text,
  unique (cert_year, prefix, seq),
  -- 新發的證書所有欄位都必填；舊證書只要有學段與姓名
  constraint grad_cert_new_complete check (
    is_legacy
    or (kind = '補發' and cert_year is not null and seq is not null and cert_no is not null and cert_type is not null
        and years is not null and issue_date is not null and principal_name is not null and replaces_id is not null)
    or (academic_year is not null and cert_year is not null and seq is not null and prefix is not null
        and cert_no is not null and cert_type is not null and promotion_score is not null
        and student_no is not null and years is not null and issue_date is not null and principal_name is not null)
  )
);
create index if not exists idx_grad_cert_student on public.graduation_certificates (student_no);
create index if not exists idx_grad_cert_year on public.graduation_certificates (academic_year, level);
-- 新發證書：同一位學生在同一學段只能有一張「正常」證書（要重發必須先作廢）
-- 舊證書不套用（早期學號曾被不同人重複使用）
create unique index if not exists uq_grad_cert_active
  on public.graduation_certificates (student_no, level) where status = '正常' and not is_legacy and kind = '正式';
-- 舊證書匯入防重複：同學段、同屆、同學號、同姓名只能一筆
create unique index if not exists uq_grad_cert_legacy
  on public.graduation_certificates (level, round_no, coalesce(student_no, ''), name_snapshot) where is_legacy;

alter table public.graduation_certificates enable row level security;

drop policy if exists graduation_certificates_read on public.graduation_certificates;
create policy graduation_certificates_read on public.graduation_certificates for select to authenticated
  using (is_system_admin() or has_department('academic'));

drop policy if exists comp_guest_block on public.graduation_certificates;
create policy comp_guest_block on public.graduation_certificates as restrictive for all to authenticated
  using ((select not comp_is_guest())) with check ((select not comp_is_guest()));

drop trigger if exists zz_audit_row_change on public.graduation_certificates;
create trigger zz_audit_row_change after insert or update or delete on public.graduation_certificates
  for each row execute function audit_row_change('id');

-- ---------- 4. 登記一位學生的證書 ----------
-- p_score：該生畢業前的升級成績（由前端依 lib/promotion.ts 算好傳入）。
-- 類別由資料庫依分數判定：>= 60 畢業、否則結業。
-- p_replaces：補發時，被作廢的舊證書 id（舊證書必須已作廢）。
create or replace function public.issue_graduation_certificate(
  p_student_no text, p_academic_year integer, p_level text, p_score numeric, p_replaces uuid default null
) returns public.graduation_certificates
language plpgsql
security definer
set search_path = public
as $$
declare
  v_set public.graduation_settings;
  v_stu public.students;
  v_prefix text;
  v_years integer;
  v_cert_year integer;
  v_seq integer;
  v_type text;
  v_row public.graduation_certificates;
  v_class text;
  v_seat integer;
begin
  if auth.uid() is null or comp_is_guest() or is_dev_readonly()
     or not (is_system_admin() or has_department('academic')) then
    raise exception '只有教務處可以登記證書';
  end if;
  if p_score is null then raise exception '缺少升級成績，無法判定畢業或結業'; end if;

  v_prefix := case p_level when '小學' then '小學字' when '初中' then '初中字' when '高中' then '高中字' end;
  v_years  := case p_level when '小學' then 6 when '初中' then 3 when '高中' then 3 end;
  if v_prefix is null then raise exception '學段只能是 小學／初中／高中'; end if;

  select * into v_set from graduation_settings where academic_year = p_academic_year;
  if not found then raise exception '請先設定 % 學年度的發證日期與校長姓名', p_academic_year; end if;

  select * into v_stu from students where student_no = p_student_no;
  if not found then raise exception '查無學號 %', p_student_no; end if;

  if p_replaces is not null and not exists (
       select 1 from graduation_certificates where id = p_replaces and status = '作廢' and student_no = p_student_no) then
    raise exception '補發必須指向同一位學生、已作廢的舊證書';
  end if;
  if exists (select 1 from graduation_certificates where student_no = p_student_no and level = p_level and status = '正常' and not is_legacy and kind = '正式') then
    raise exception '學號 % 的%證書已登記過；要重發請先作廢舊證書', p_student_no, p_level;
  end if;

  -- 畢業前最後一筆學籍的班級與座號
  select c.class_name, e.seat_no into v_class, v_seat
    from enrollments e join classes c on c.id = e.class_id
   where e.student_no = p_student_no
   order by c.academic_year desc, e.term desc, e.created_at desc limit 1;

  v_cert_year := extract(year from v_set.issue_date)::integer;
  v_type := case when p_score >= 60 then '畢業' else '結業' end;

  -- 同一「發證年＋學段」一次只有一個人在領號，避免流水號重複或跳號
  perform pg_advisory_xact_lock(hashtext('grad_cert:' || v_cert_year || ':' || v_prefix));
  select coalesce(max(seq), 0) + 1 into v_seq
    from graduation_certificates where cert_year = v_cert_year and prefix = v_prefix;

  insert into graduation_certificates (
    academic_year, level, prefix, cert_year, seq, cert_no, class_name, seat_no, cert_type, promotion_score, student_no,
    name_snapshot, gender_snapshot, ethnicity_snapshot, origin_snapshot, age_snapshot, years,
    issue_date, principal_name, replaces_id, issued_by
  ) values (
    p_academic_year, p_level, v_prefix, v_cert_year, v_seq,
    v_prefix || '第' || v_cert_year || lpad(v_seq::text, 3, '0') || '號', v_class, v_seat,
    v_type, round(p_score, 2), p_student_no,
    v_stu.name, v_stu.gender, v_stu.ethnicity,
    nullif(coalesce(v_stu.native_province, '') || coalesce(v_stu.native_county, ''), ''),
    case when v_stu.dob is null then null else extract(year from age(v_set.issue_date, v_stu.dob))::integer end,
    v_years, v_set.issue_date, v_set.principal_name, p_replaces, auth.uid()
  ) returning * into v_row;
  return v_row;
end;
$$;

-- ---------- 5. 批次登記（一次一整班／一整屆） ----------
-- p_items 格式：[{"student_no":"1478","score":72.5}, ...]
-- 已經有正常證書的學生會略過（不報錯），回傳新登記的張數與略過的學號。
create or replace function public.issue_graduation_certificates(
  p_academic_year integer, p_level text, p_items jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_no text;
  v_made integer := 0;
  v_skipped text[] := '{}';
begin
  if auth.uid() is null or comp_is_guest() or is_dev_readonly()
     or not (is_system_admin() or has_department('academic')) then
    raise exception '只有教務處可以登記證書';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_no := v_item->>'student_no';
    if exists (select 1 from graduation_certificates where student_no = v_no and level = p_level and status = '正常' and not is_legacy and kind = '正式') then
      v_skipped := v_skipped || v_no;
    else
      perform issue_graduation_certificate(v_no, p_academic_year, p_level, (v_item->>'score')::numeric);
      v_made := v_made + 1;
    end if;
  end loop;
  return jsonb_build_object('issued', v_made, 'skipped', to_jsonb(v_skipped));
end;
$$;

-- ---------- 6. 作廢（遺失、印錯、補發前） ----------
create or replace function public.void_graduation_certificate(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or comp_is_guest() or is_dev_readonly()
     or not (is_system_admin() or has_department('academic')) then
    raise exception '只有教務處可以作廢證書';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception '請填寫作廢原因'; end if;
  update graduation_certificates
     set status = '作廢', void_reason = p_reason, voided_at = now(), voided_by = auth.uid()
   where id = p_id and status = '正常';
  if not found then raise exception '找不到這張證書，或它已經作廢'; end if;
end;
$$;

-- ---------- 6a-0. 補字號：證書與成績單共用同一組流水號 ----------
-- 格式：補字第＋「當學年」西元年＋3 碼流水號，例如 2026 學年度第 1 張 → 補字第2026001號。
-- 補發證書、補發成績單共用同一個流水（每學年從 1 起，不重複、不跳號）。
-- 「當學年」＝補發日期落在哪個學期（academic_terms），找不到時用目前學期，再找不到才用日期的西元年。
create or replace function public.reissue_academic_year(p_date date) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select academic_year from academic_terms where p_date between term_start_date and term_end_date order by term_start_date desc limit 1),
    (select academic_year from academic_terms where is_current limit 1),
    extract(year from p_date)::integer);
$$;

-- 補發成績單登記（原與補發證書共用「補字」流水號；sql/183 起改用自己的「補成字」流水號）
create table if not exists public.transcript_reissues (
  id uuid primary key default gen_random_uuid(),
  cert_year integer not null,                    -- 補字號裡的學年
  seq integer not null check (seq > 0),
  reissue_no text not null unique,               -- 例：補字第2026002號
  student_no text,
  name_snapshot text not null,
  level text check (level in ('小學','初中','高中')),
  graduation_year integer,
  class_name text,
  seat_no integer,
  certificate_id uuid references public.graduation_certificates(id) on delete set null,  -- 對應的畢業／結業證書（可空）
  reason text not null,
  issue_date date not null,
  status text not null default '正常' check (status in ('正常','作廢')),
  void_reason text,
  voided_at timestamptz,
  issued_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (cert_year, seq)
);
create index if not exists idx_transcript_reissues_name on public.transcript_reissues (name_snapshot);
alter table public.transcript_reissues enable row level security;
drop policy if exists transcript_reissues_read on public.transcript_reissues;
create policy transcript_reissues_read on public.transcript_reissues for select to authenticated
  using (is_system_admin() or has_department('academic'));
drop policy if exists comp_guest_block on public.transcript_reissues;
create policy comp_guest_block on public.transcript_reissues as restrictive for all to authenticated
  using ((select not comp_is_guest())) with check ((select not comp_is_guest()));
drop trigger if exists zz_audit_row_change on public.transcript_reissues;
create trigger zz_audit_row_change after insert or update or delete on public.transcript_reissues
  for each row execute function audit_row_change('id');

-- 下一個補字流水號（呼叫前必須已取得同一把 advisory lock）
create or replace function public.next_reissue_seq(p_year integer) returns integer
language sql stable security definer set search_path = public as $$
  select greatest(
    coalesce((select max(seq) from graduation_certificates where cert_year = p_year and prefix = '補字'), 0),
    coalesce((select max(seq) from transcript_reissues where cert_year = p_year), 0)) + 1;
$$;

-- ---------- 6a. 補發證書（遺失、損毀）：字號一律用「補字第○○○○○○○號」 ----------
-- 舊證書作廢（原因記為「補發：…」），新增一張補發證書：
--   * 字號＝補字第＋當學年西元年＋3 碼流水號（所有學段、證書與成績單共用同一個流水，每學年從 1 起）
--   * 姓名、性別、民族、祖籍、年齡（畢業當時的年齡）、修業年數、班級座號沿用原證書；證書日期＝補發日期，並記下原發證日
-- 舊證書若沒記錄畢業／結業類別，補發時要用 p_cert_type 補上。
create or replace function public.reissue_graduation_certificate(
  p_old_id uuid, p_reason text, p_reissue_date date, p_principal_name text, p_cert_type text default null
) returns public.graduation_certificates
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old public.graduation_certificates;
  v_year integer;
  v_seq integer;
  v_type text;
  v_row public.graduation_certificates;
begin
  if auth.uid() is null or comp_is_guest() or is_dev_readonly()
     or not (is_system_admin() or has_department('academic')) then
    raise exception '只有教務處可以補發證書';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception '請填寫補發原因（例如遺失、損毀）'; end if;
  if p_reissue_date is null or coalesce(trim(p_principal_name), '') = '' then raise exception '請填補發日期與校長姓名'; end if;

  select * into v_old from graduation_certificates where id = p_old_id for update;
  if not found then raise exception '找不到原證書'; end if;
  if v_old.status <> '正常' then raise exception '原證書已作廢，不能再補發；請從最新那張補發'; end if;
  v_type := coalesce(v_old.cert_type, p_cert_type);
  if v_type is null then raise exception '原證書沒有畢業／結業類別，請指定 p_cert_type'; end if;

  v_year := reissue_academic_year(p_reissue_date);
  perform pg_advisory_xact_lock(hashtext('reissue_no:' || v_year));
  v_seq := next_reissue_seq(v_year);

  update graduation_certificates
     set status = '作廢', void_reason = '補發：' || p_reason, voided_at = now(), voided_by = auth.uid()
   where id = p_old_id;

  insert into graduation_certificates (
    academic_year, level, prefix, kind, cert_year, seq, cert_no, cert_type, promotion_score, student_no,
    name_snapshot, gender_snapshot, ethnicity_snapshot, origin_snapshot, age_snapshot, years,
    issue_date, principal_name, replaces_id, issued_by, class_name, seat_no, round_no,
    reissue_date, reissue_reason, original_issue_date
  ) values (
    v_old.academic_year, v_old.level, '補字', '補發', v_year, v_seq,
    '補字第' || v_year || lpad(v_seq::text, 3, '0') || '號', v_type, v_old.promotion_score, v_old.student_no,
    v_old.name_snapshot, v_old.gender_snapshot, v_old.ethnicity_snapshot, v_old.origin_snapshot, v_old.age_snapshot, v_old.years,
    p_reissue_date, p_principal_name, v_old.id, auth.uid(), v_old.class_name, v_old.seat_no, v_old.round_no,
    p_reissue_date, p_reason, v_old.issue_date
  ) returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.reissue_graduation_certificate(uuid, text, date, text, text) from public;
grant execute on function public.reissue_graduation_certificate(uuid, text, date, text, text) to authenticated;


-- ---------- 6a-2. 補發成績單：同樣用補字號 ----------
-- p_certificate_id 可空（找不到證書時仍可補發成績單，改填姓名等資料）。
create or replace function public.issue_transcript_reissue(
  p_certificate_id uuid, p_reason text, p_issue_date date,
  p_student_no text default null, p_name text default null, p_level text default null,
  p_graduation_year integer default null, p_class_name text default null, p_seat_no integer default null
) returns public.transcript_reissues
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c public.graduation_certificates;
  v_year integer;
  v_seq integer;
  v_row public.transcript_reissues;
begin
  if auth.uid() is null or comp_is_guest() or is_dev_readonly()
     or not (is_system_admin() or has_department('academic')) then
    raise exception '只有教務處可以補發成績單';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception '請填寫補發原因'; end if;
  if p_issue_date is null then raise exception '請填補發日期'; end if;
  if p_certificate_id is not null then
    select * into v_c from graduation_certificates where id = p_certificate_id;
    if not found then raise exception '找不到對應的證書'; end if;
  elsif coalesce(trim(p_name), '') = '' then
    raise exception '沒有指定證書時，至少要填姓名';
  end if;

  v_year := reissue_academic_year(p_issue_date);
  perform pg_advisory_xact_lock(hashtext('reissue_no:' || v_year));
  v_seq := next_reissue_seq(v_year);

  insert into transcript_reissues (cert_year, seq, reissue_no, student_no, name_snapshot, level, graduation_year, class_name, seat_no,
                                   certificate_id, reason, issue_date, issued_by)
  values (v_year, v_seq, '補字第' || v_year || lpad(v_seq::text, 3, '0') || '號',
          coalesce(v_c.student_no, p_student_no), coalesce(v_c.name_snapshot, p_name), coalesce(v_c.level, p_level),
          coalesce(case when v_c.kind = '補發' then v_c.academic_year + 1 else coalesce(v_c.cert_year, v_c.academic_year + 1) end, p_graduation_year), coalesce(v_c.class_name, p_class_name), coalesce(v_c.seat_no, p_seat_no),
          p_certificate_id, p_reason, p_issue_date, auth.uid())
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.issue_transcript_reissue(uuid, text, date, text, text, text, integer, text, integer) from public;
grant execute on function public.issue_transcript_reissue(uuid, text, date, text, text, text, integer, text, integer) to authenticated;

-- ---------- 6c. 查找用檢視：依姓名排序，並顯示畢業年／班級／座號 ----------
-- 同名同姓的人用「畢業年＋學段＋班級＋座號」區分（舊學號曾被不同人重複使用，所以不用學號當唯一依據）。
drop view if exists public.graduation_certificate_directory;
create view public.graduation_certificate_directory with (security_invoker = true) as
select
  gc.id,
  gc.name_snapshot as name,
  case when gc.kind = '補發' then coalesce(gc.academic_year + 1, extract(year from gc.original_issue_date)::integer)
       else coalesce(gc.cert_year, gc.academic_year + 1) end as graduation_year,
  gc.level,
  gc.round_no,
  gc.class_name,
  gc.seat_no,
  gc.student_no,
  gc.gender_snapshot as gender,
  gc.origin_snapshot as origin,
  gc.cert_no,
  gc.cert_type,
  gc.kind,
  gc.status,
  gc.is_legacy,
  gc.issue_date,
  gc.replaces_id,
  gc.id as certificate_id
from public.graduation_certificates gc;
create index if not exists idx_grad_cert_name on public.graduation_certificates (name_snapshot);

-- ---------- 6b. 補填舊證書的字號（之後從紙本登記簿查到再補） ----------
create or replace function public.set_legacy_certificate_no(p_id uuid, p_cert_no text, p_cert_type text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or comp_is_guest() or is_dev_readonly()
     or not (is_system_admin() or has_department('academic')) then
    raise exception '只有教務處可以修改證書字號';
  end if;
  if p_cert_type is not null and p_cert_type not in ('畢業','結業') then raise exception '類別只能是 畢業／結業'; end if;
  update graduation_certificates
     set cert_no = nullif(trim(p_cert_no), ''), cert_type = coalesce(p_cert_type, cert_type)
   where id = p_id and is_legacy;
  if not found then raise exception '找不到這張舊證書'; end if;
end;
$$;
revoke all on function public.set_legacy_certificate_no(uuid, text, text) from public;
grant execute on function public.set_legacy_certificate_no(uuid, text, text) to authenticated;

-- ---------- 7. 記錄列印時間 ----------
create or replace function public.mark_graduation_certificates_printed(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_n integer;
begin
  if auth.uid() is null or comp_is_guest() or is_dev_readonly()
     or not (is_system_admin() or has_department('academic')) then
    raise exception '只有教務處可以列印證書';
  end if;
  update graduation_certificates set printed_at = now() where id = any(p_ids) and status = '正常';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.issue_graduation_certificate(text, integer, text, numeric, uuid) from public;
revoke all on function public.issue_graduation_certificates(integer, text, jsonb) from public;
revoke all on function public.void_graduation_certificate(uuid, text) from public;
revoke all on function public.mark_graduation_certificates_printed(uuid[]) from public;
grant execute on function public.issue_graduation_certificate(text, integer, text, numeric, uuid) to authenticated;
grant execute on function public.issue_graduation_certificates(integer, text, jsonb) to authenticated;
grant execute on function public.void_graduation_certificate(uuid, text) to authenticated;
grant execute on function public.mark_graduation_certificates_printed(uuid[]) to authenticated;

-- ---------- 8. 列印紀錄（誰、什麼時候、印了哪張證書／成績單） ----------
-- 只由伺服器（API）寫入；教務處可查。證書加上校印之後，這份紀錄是追查「誰印過」的依據。
create table if not exists public.graduation_print_log (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null check (doc_type in ('證書','補發成績單')),
  certificate_id uuid references public.graduation_certificates(id) on delete set null,
  transcript_reissue_id uuid references public.transcript_reissues(id) on delete set null,
  printed_by uuid references public.app_users(id) on delete set null,
  printed_at timestamptz not null default now(),
  note text
);
create index if not exists idx_grad_print_log_cert on public.graduation_print_log (certificate_id, printed_at desc);
alter table public.graduation_print_log enable row level security;
drop policy if exists graduation_print_log_read on public.graduation_print_log;
create policy graduation_print_log_read on public.graduation_print_log for select to authenticated
  using (is_system_admin() or has_department('academic'));
