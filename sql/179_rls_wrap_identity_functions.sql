-- ============================================================
-- 179. 權限規則（RLS）加速：身分判斷函式改成「每次查詢算一次」
-- ------------------------------------------------------------
-- 問題：許多資料表的權限規則直接寫 is_system_admin()、has_department('academic')、
--       current_teacher_id() 這類「我是誰」的判斷函式。這種寫法資料庫會對「每一筆資料」
--       各算一次（每次又要查帳號、部門、代理狀態），資料越多越慢。
--       實測學生資料表：管理員讀全校 1,555 筆 269 毫秒、導師讀可見學生 1.6 秒。
-- 作法：把這些「跟哪一筆資料無關」的函式包成 (select 函式())，資料庫就只會在
--       每次查詢開始時算一次（Supabase 官方建議寫法，見 database linter 0003）。
--       判斷邏輯完全不變，只是計算次數變少；同一個 SQL 改寫後：
--       管理員讀全校學生 269 → 2.5 毫秒、導師 1,592 → 157 毫秒，可見筆數相同。
--   * 只改「沒有參數」或「參數是固定文字」的函式（例如 has_department('academic')），
--     有帶欄位的（例如 student_is_hidden(student_no)）每筆結果不同，維持原樣。
--   * 已經是 ( SELECT ... ) 寫法的不會重複包。
--   * 用程式逐條改寫既有規則（ALTER POLICY），規則名稱、適用動作、適用角色都不變。
-- 可重複執行（第二次執行時已沒有需要改的規則）。
-- ============================================================

do $mig$
declare
  r record;
  v_pat constant text :=
    '(?<!SELECT )(?<![A-Za-z0-9_.])(is_system_admin|current_role_name|current_teacher_id|can_view_hidden_students'
    '|current_portal_student_no|is_admin_sa|comp_is_staff|is_staff_user'
    '|has_department|is_department_lead|is_stage_a_approver)\(((''[a-z_]+''::admin_department)?)\)';
  v_using text;
  v_check text;
  v_sql text;
  v_n int := 0;
begin
  for r in
    select schemaname, tablename, policyname, qual, with_check
      from pg_policies
     where schemaname = 'public'
       and (coalesce(qual, '') ~ v_pat or coalesce(with_check, '') ~ v_pat)
  loop
    v_using := case when r.qual is not null then regexp_replace(r.qual, v_pat, '(select \1(\2))', 'g') end;
    v_check := case when r.with_check is not null then regexp_replace(r.with_check, v_pat, '(select \1(\2))', 'g') end;
    v_sql := format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
    if v_using is not null then v_sql := v_sql || format(' using (%s)', v_using); end if;
    if v_check is not null then v_sql := v_sql || format(' with check (%s)', v_check); end if;
    execute v_sql;
    v_n := v_n + 1;
  end loop;
  raise notice '179：已改寫 % 條權限規則', v_n;
end
$mig$;
