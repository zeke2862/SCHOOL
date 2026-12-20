import { supabase } from '@/lib/supabaseClient';

// 社團課固定在星期六（clubs 只記節次），社團老師不一定在班級課表(class_schedule)裡有這一節，
// 所以教師課表、請假／代課的節次清單都要把社團併進來。沒填節次的社團視為第 5 節。
export const CLUB_WEEKDAY = 6;
export const CLUB_DEFAULT_PERIOD = 5;

export type ClubSlot = { club_id: string; teacher_id: string; period_no: number; name: string };

export async function fetchClubSlots(academicYear: number, term: string, teacherId?: string): Promise<ClubSlot[]> {
  let q = supabase.from('clubs').select('id, name, teacher_id, period_no').eq('academic_year', academicYear).eq('term', term).eq('is_active', true).not('teacher_id', 'is', null).order('name');
  if (teacherId) q = q.eq('teacher_id', teacherId);
  const { data, error } = await q;
  if (error) throw new Error('讀取社團失敗：' + error.message);
  return (data ?? []).map((c: any) => ({ club_id: c.id, teacher_id: c.teacher_id, period_no: c.period_no ?? CLUB_DEFAULT_PERIOD, name: c.name }));
}

export type TeacherPeriod = {
  class_id: string | null;
  club_id: string | null;
  period_no: number;
  subject: string;
  classLabel: string;
};

/** 某位老師在星期幾要上的節次（班級課表＋社團），請假與代課用 */
export async function fetchTeacherPeriods(teacherId: string, academicYear: number, term: string, weekday: number): Promise<TeacherPeriod[]> {
  const [{ data, error }, clubs] = await Promise.all([
    supabase
      .from('class_schedule')
      .select('class_id, period_no, subject, classes(grade_level, class_name)')
      .eq('teacher_id', teacherId)
      .eq('academic_year', academicYear)
      .eq('term', term)
      .eq('weekday', weekday)
      .order('period_no'),
    weekday === CLUB_WEEKDAY ? fetchClubSlots(academicYear, term, teacherId) : Promise.resolve([] as ClubSlot[]),
  ]);
  if (error) throw new Error(error.message);
  const out: TeacherPeriod[] = (data ?? []).map((r: any) => ({
    class_id: r.class_id,
    club_id: null,
    period_no: r.period_no,
    subject: r.subject,
    classLabel: r.classes ? `${r.classes.grade_level}${r.classes.class_name}` : '',
  }));
  for (const c of clubs) {
    const row = out.find((p) => p.period_no === c.period_no);
    if (!row) {
      out.push({ class_id: null, club_id: c.club_id, period_no: c.period_no, subject: c.name, classLabel: '社團' });
    } else if (row.subject === '才藝') {
      // 保留班級（代課老師當天才看得到該班點名），畫面上加註社團名稱
      row.club_id = c.club_id;
      row.classLabel = `社團 ${c.name}・${row.classLabel}`;
    }
  }
  return out.sort((a, b) => a.period_no - b.period_no);
}
