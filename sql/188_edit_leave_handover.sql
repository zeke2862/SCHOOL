-- ============================================================
-- 188. 請假送出後可補填／修改「教學進度移交」
-- ------------------------------------------------------------
--   * set_leave_handover：只能改自己的請假，且限今天以後、未取消／未完成的節次。
--     （老師沒有直接改 substitute_assignments 的權限，所以走這支函式，只動 handover_note。）
--   * 內容有變、且已排定代課老師時，通知代課老師（待核准的在核准時才通知，187 已附上內容）。
-- 需在 187 之後執行；可重複執行。
-- ============================================================

create or replace function public.set_leave_handover(p_ids uuid[], p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := current_teacher_id();
  v_note text := nullif(btrim(p_note), '');
  v_changed uuid[];
begin
  if v_me is null then raise exception '您的帳號沒有對應到教師資料'; end if;
  if char_length(v_note) > 500 then raise exception '教學進度移交最多 500 字'; end if;
  if exists (
    select 1 from unnest(p_ids) as i(id)
      left join substitute_assignments s on s.id = i.id
     where s.id is null or s.original_teacher_id <> v_me
        or s.status not in ('待核准', '待安排', '已排定') or s.substitute_date < current_date
  ) then
    raise exception '只能修改自己尚未上課、未取消的請假節次';
  end if;

  with changed as (
    update substitute_assignments set handover_note = v_note
     where id = any(p_ids) and handover_note is distinct from v_note
    returning id
  )
  select array_agg(id) into v_changed from changed;

  insert into staff_notifications (teacher_id, category, message)
  select s.substitute_teacher_id, '代課通知',
         t.name || ' 老師更新了教學進度移交（' ||
         string_agg(s.substitute_date || ' 第' || s.period_no || '節 ' || s.subject, '、' order by s.substitute_date, s.period_no) || '）：' ||
         E'\n' || coalesce(v_note, '（內容已清除）') || E'\n（仍請與原任課教師當面交接一次）'
    from substitute_assignments s join teachers t on t.id = s.original_teacher_id
   where s.id = any(v_changed) and s.status = '已排定' and s.substitute_teacher_id is not null
   group by s.substitute_teacher_id, t.name;
end;
$$;
revoke all on function public.set_leave_handover(uuid[], text) from public, anon;
grant execute on function public.set_leave_handover(uuid[], text) to authenticated;

notify pgrst, 'reload schema';
