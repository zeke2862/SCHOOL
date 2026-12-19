-- 補發成績單改用自己的字號「補成字第○○○○○○○號」，跟補發證書（補字第…號）各自從 001 編號。
--   * next_reissue_seq(年)：只算補發證書（graduation_certificates 的補字）
--   * next_transcript_reissue_seq(年)：只算補發成績單（transcript_reissues）
--   * 兩者各用自己的 advisory lock，不互相等待
-- 既有的補發成績單（2026 學年 3 筆，原本也用補字號）改成補成字，免得跟之後的補發證書撞號。

create or replace function public.next_reissue_seq(p_year integer) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select max(seq) from graduation_certificates where cert_year = p_year and prefix = '補字'), 0) + 1;
$$;

create or replace function public.next_transcript_reissue_seq(p_year integer) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select max(seq) from transcript_reissues where cert_year = p_year), 0) + 1;
$$;
revoke all on function public.next_transcript_reissue_seq(integer) from public;
grant execute on function public.next_transcript_reissue_seq(integer) to authenticated;

update public.transcript_reissues
   set reissue_no = '補成字第' || cert_year || lpad(seq::text, 3, '0') || '號'
 where reissue_no like '補字第%';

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
  perform pg_advisory_xact_lock(hashtext('transcript_reissue_no:' || v_year));
  v_seq := next_transcript_reissue_seq(v_year);

  insert into transcript_reissues (cert_year, seq, reissue_no, student_no, name_snapshot, level, graduation_year, class_name, seat_no,
                                   certificate_id, reason, issue_date, issued_by)
  values (v_year, v_seq, '補成字第' || v_year || lpad(v_seq::text, 3, '0') || '號',
          coalesce(v_c.student_no, p_student_no), coalesce(v_c.name_snapshot, p_name), coalesce(v_c.level, p_level),
          coalesce(case when v_c.kind = '補發' then v_c.academic_year + 1 else coalesce(v_c.cert_year, v_c.academic_year + 1) end, p_graduation_year), coalesce(v_c.class_name, p_class_name), coalesce(v_c.seat_no, p_seat_no),
          p_certificate_id, p_reason, p_issue_date, auth.uid())
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function public.issue_transcript_reissue(uuid, text, date, text, text, text, integer, text, integer) from public;
grant execute on function public.issue_transcript_reissue(uuid, text, date, text, text, text, integer, text, integer) to authenticated;
