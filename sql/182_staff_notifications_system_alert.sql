-- 站內通知新增「系統警告」類別：空間快滿、雲端備份沒做成時，每日健康檢查通知開發人員（系統管理員 S）。見 lib/health.ts maybeNotifyDevelopers。
alter table public.staff_notifications drop constraint if exists staff_notifications_category_check;
alter table public.staff_notifications add constraint staff_notifications_category_check
  check (category in ('個資修改申請', '出缺勤示警', '代課通知', '考場通知', '學生資料變更', '審核通知', '代理通知', '請假申請', '學籍異動申請', '賽事通知', '請假待核准', '請假結果', '系統警告'));
