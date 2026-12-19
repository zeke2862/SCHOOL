-- 列印紀錄加一種類別「在校成績單」（第一次開立不編字號，只留紀錄：誰、什麼時候、印了誰的哪個學段）。
-- 學號、姓名、學段、版面寫在 note（例：「491 馬雅雯 高中 grid」）。
alter table public.graduation_print_log drop constraint if exists graduation_print_log_doc_type_check;
alter table public.graduation_print_log add constraint graduation_print_log_doc_type_check
  check (doc_type in ('證書', '補發成績單', '在校成績單'));
