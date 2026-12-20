-- 歷屆畢業生的舊學期出缺席累計（系統點名上線前，來源：原始 Excel 成績單，每學期一筆累計數字）。
-- 只放「有畢業證書紀錄」學生在該畢業學段的學期；成績單／在校成績單在該學期沒有點名紀錄時讀這裡。
-- 只由伺服器端（service role）讀取，前端帳號一律無法存取。
-- 資料本身含學生個資，不放進版本庫。
create table if not exists public.historical_attendance_totals (
  student_no text not null references public.students(student_no) on update cascade on delete cascade,
  academic_year integer not null,
  term text not null check (term in ('上學期', '下學期')),
  personal_leave numeric not null default 0, -- 事假
  official_leave numeric not null default 0, -- 公假
  early_leave numeric not null default 0,    -- 早退
  absent numeric not null default 0,         -- 曠課
  sick_leave numeric not null default 0,     -- 病假（2023 年原始檔的「病假/公假」合併欄記在這裡）
  late numeric not null default 0,           -- 遲到
  primary key (student_no, academic_year, term)
);
alter table public.historical_attendance_totals enable row level security;
revoke all on public.historical_attendance_totals from anon, authenticated;
