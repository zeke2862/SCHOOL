-- ============================================================
-- 171. 通知類別補上「請假待核准」「請假結果」
-- ------------------------------------------------------------
-- 問題：sql/148 的觸發器會寫入「請假待核准」（通知教務主任）與「請假結果」（核准／退回後通知請假老師），
--       但 staff_notifications_category_check 沒有這兩個類別，通知寫入失敗，
--       連帶整筆請假被回滾——老師自己送出的請假從 11/13 起全部送不出去，教務主任當然看不到。
-- 作法：重建約束，保留原有 10 種類別，再加上這兩種。可重複執行。
-- ============================================================
alter table public.staff_notifications drop constraint if exists staff_notifications_category_check;
alter table public.staff_notifications add constraint staff_notifications_category_check
  check (category = any (array['個資修改申請','出缺勤示警','代課通知','考場通知','學生資料變更','審核通知','代理通知','請假申請','學籍異動申請','賽事通知','請假待核准','請假結果']));
