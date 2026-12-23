-- ============================================================
-- 187. 請假時填「教學進度移交」
-- ------------------------------------------------------------
--   * substitute_assignments 新增 handover_note（請假老師或教務處代填，選填）。
--   * 代課老師收到的站內通知附上移交內容，並提醒仍要當面交接一次。
-- 需在 166 之後執行；可重複執行。
-- ============================================================

alter table public.substitute_assignments add column if not exists handover_note text;

-- 通知：在 166 的版本上，給代課老師的訊息加上進度移交
create or replace function notify_teachers_on_substitute_assignment() returns trigger as $$
declare
  v_class_label text;
  v_text text;
  v_orig text;
  v_sub text;
  v_old text;
  v_hand text;
  v_first boolean;
  v_n int;
  v_dmin date;
  v_dmax date;
  v_lead uuid;
begin
  v_hand := coalesce(E'\n【教學進度移交】' || nullif(btrim(new.handover_note), ''), '') || E'\n（仍請與原任課教師當面交接一次）';
  select name into v_orig from teachers where id = new.original_teacher_id;

  if tg_op = 'INSERT' and new.status = '待核准' then
    if new.leave_group is null then
      v_first := true;
    else
      v_first := new.id = (select s.id from substitute_assignments s where s.leave_group = new.leave_group order by s.id limit 1);
    end if;
    if v_first then
      select count(*), min(substitute_date), max(substitute_date) into v_n, v_dmin, v_dmax
        from substitute_assignments s where (new.leave_group is not null and s.leave_group = new.leave_group) or s.id = new.id;
      for v_lead in select leave_approver_teacher_ids(new.original_teacher_id)
      loop
        insert into staff_notifications (teacher_id, category, message)
        values (v_lead, '請假待核准',
          coalesce(v_orig, '') || ' 老師申請請假（' || coalesce(new.leave_type, '請假') || '）：' ||
          case when v_dmin = v_dmax then v_dmin::text else v_dmin || '～' || v_dmax end || '，共 ' || v_n || ' 節' ||
          coalesce('，事由：' || new.reason, '') || '。請到「代課安排」頁的「待核准的請假」按同意或退回' ||
          case when leave_is_by_academic_lead(new.original_teacher_id) then '（教務主任的請假由校長／管理員S核定）。' else '。' end);
      end loop;
    end if;
    return new;
  end if;

  select coalesce(c.grade_level, '') || coalesce(c.class_name, '') into v_class_label from classes c where c.id = new.class_id;
  select name into v_sub from teachers where id = new.substitute_teacher_id;
  v_text := new.substitute_date || ' 第' || new.period_no || '節（' || coalesce(v_class_label, '') || '／' || new.subject || '）';

  if tg_op = 'UPDATE' then
    if old.status = '待核准' and new.status = '已取消' and new.approved_by is not null then
      insert into staff_notifications (teacher_id, category, message)
      values (new.original_teacher_id, '請假結果', v_text || '的請假未獲核准' || coalesce('，原因：' || new.approval_note, '') || '。如仍需請假請洽教務處。');
      return new;
    end if;
    if old.status = '待核准' and new.status in ('已排定', '待安排') then
      if new.substitute_teacher_id is null then
        insert into staff_notifications (teacher_id, category, message)
        values (new.original_teacher_id, '請假結果', v_text || '的請假已核准，尚未安排代課教師，教務處會再安排。');
      else
        insert into staff_notifications (teacher_id, category, message)
        values (new.original_teacher_id, '請假結果', v_text || '的請假已核准，代課教師：' || coalesce(v_sub, '') || '。請務必先與代課教師溝通，完成課程進度與教材的交接。');
        insert into staff_notifications (teacher_id, category, message)
        values (new.substitute_teacher_id, '代課通知', v_text || '已安排由您代課，原任課教師：' || coalesce(v_orig, '') || coalesce('，事由：' || new.reason, '') || '。請與原任課教師確認課程進度與教材的交接。' || v_hand);
      end if;
      return new;
    end if;
    -- (f) 已排定的代課教師被更換
    if old.status = '已排定' and new.status = '已排定' and old.substitute_teacher_id is not null
       and new.substitute_teacher_id is not null and old.substitute_teacher_id <> new.substitute_teacher_id then
      select name into v_old from teachers where id = old.substitute_teacher_id;
      insert into staff_notifications (teacher_id, category, message)
      values (new.original_teacher_id, '代課通知', v_text || '的代課教師已更正為：' || coalesce(v_sub, '') || '（原為 ' || coalesce(v_old, '') || '）。請先與代課教師溝通，完成課程交接。');
      insert into staff_notifications (teacher_id, category, message)
      values (new.substitute_teacher_id, '代課通知', v_text || '已安排由您代課，原任課教師：' || coalesce(v_orig, '') || coalesce('，事由：' || new.reason, '') || '。請與原任課教師確認課程交接。' || v_hand);
      insert into staff_notifications (teacher_id, category, message)
      values (old.substitute_teacher_id, '代課通知', v_text || '的代課已更換為 ' || coalesce(v_sub, '') || '，您不需代課。');
      return new;
    end if;
    if not (old.substitute_teacher_id is null and new.substitute_teacher_id is not null and new.status = '已排定') then
      return new;
    end if;
  end if;
  if new.status = '已取消' then return new; end if;

  if new.substitute_teacher_id is null then
    insert into staff_notifications (teacher_id, category, message)
    values (new.original_teacher_id, '代課通知', v_text || '已登記請假，尚未安排代課教師，教務處會再安排。');
  else
    insert into staff_notifications (teacher_id, category, message)
    values (new.original_teacher_id, '代課通知', v_text || '已安排代課，代課教師：' || coalesce(v_sub, '') || coalesce('，事由：' || new.reason, '') || '。請先與代課教師溝通，完成課程交接。');
    insert into staff_notifications (teacher_id, category, message)
    values (new.substitute_teacher_id, '代課通知', v_text || '已安排由您代課，原任課教師：' || coalesce(v_orig, '') || coalesce('，事由：' || new.reason, '') || '。請與原任課教師確認課程交接。' || v_hand);
  end if;
  return new;
end;
$$ language plpgsql security definer set search_path = public;

notify pgrst, 'reload schema';
