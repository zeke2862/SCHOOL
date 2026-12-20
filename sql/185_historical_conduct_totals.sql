-- 歷屆畢業生的舊學期獎懲累計（系統獎懲登記上線前，來源：原始 Excel 成績單「考勤及評語」的嘉獎～大過欄）。
-- 欄位存的是原始成績單上印的數值（可能是小數），系統照原值顯示，不換算成次數、也不重算成績。
-- 只放「有畢業證書紀錄」學生的資料；只由伺服器端（service role）讀取。資料本身含學生個資，不放進版本庫。
create table if not exists public.historical_conduct_totals (
  student_no text not null references public.students(student_no) on update cascade on delete cascade,
  academic_year integer not null,
  term text not null check (term in ('上學期', '下學期')),
  commendation numeric not null default 0,  -- 嘉獎
  minor_merit numeric not null default 0,   -- 小功
  major_merit numeric not null default 0,   -- 大功
  minor_demerit numeric not null default 0, -- 小過
  major_demerit numeric not null default 0, -- 大過
  primary key (student_no, academic_year, term)
);
alter table public.historical_conduct_totals enable row level security;
revoke all on public.historical_conduct_totals from anon, authenticated;
