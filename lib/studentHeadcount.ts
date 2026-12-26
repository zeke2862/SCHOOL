import { supabase } from './supabaseClient';
import { chunk, fetchAllPages } from './supabasePaging';
import { getClubHiddenStudentNos } from './hiddenStudents';
import { classSortKey } from './clubOrder';
import { compareClassLabels } from './examSeating';
import { classRank } from './schoolOrder';
import type { CurrentTerm } from './academicTerm';

// 人數統計共用邏輯（學生人數統計、社團人數現況）。
// 「真正在校」＝本學期有現行學籍，且最新異動狀態不是休學／轉學／退學／畢業／肄業
// （enrollments.is_current 不會因離校自動改回 false，要另外排除，見 sql/170 的 hidden_student_nos）。

export type HeadClass = { id: string; department: string; grade_level: string; class_name: string };
export type HeadStudent = { student_no: string; class_id: string; gender: string | null };
export type Count = { male: number; female: number; unknown: number; total: number };
export type GradeGroup = { grade: string; count: Count; classes: { id: string; label: string; count: Count }[] };

export function countByGender(students: HeadStudent[]): Count {
  const c: Count = { male: 0, female: 0, unknown: 0, total: students.length };
  for (const s of students) {
    const g = (s.gender ?? '').trim();
    if (g.startsWith('男')) c.male++;
    else if (g.startsWith('女')) c.female++;
    else c.unknown++;
  }
  return c;
}

const compareClasses = (a: HeadClass, b: HeadClass) =>
  classSortKey(a.department, a.grade_level, a.class_name) - classSortKey(b.department, b.grade_level, b.class_name) ||
  compareClassLabels(a.class_name, b.class_name);

/** 依年級→班級彙總。classes 裡沒有任何學生的班也會列出（人數 0），只想列有人的班就先自行篩掉 */
export function groupByGrade(classes: HeadClass[], students: HeadStudent[]): GradeGroup[] {
  const byClass = new Map<string, HeadStudent[]>();
  for (const s of students) {
    const list = byClass.get(s.class_id);
    if (list) list.push(s);
    else byClass.set(s.class_id, [s]);
  }
  const grades = new Map<string, { students: HeadStudent[]; classes: GradeGroup['classes'] }>();
  for (const c of [...classes].sort(compareClasses)) {
    const list = byClass.get(c.id) ?? [];
    const g = grades.get(c.grade_level) ?? { students: [], classes: [] };
    g.students.push(...list);
    g.classes.push({ id: c.id, label: `${c.grade_level}${c.class_name}`, count: countByGender(list) });
    grades.set(c.grade_level, g);
  }
  return Array.from(grades, ([grade, g]) => ({ grade, count: countByGender(g.students), classes: g.classes }));
}

/** 本學期全部班級與真正在校的學生。任何一步讀取失敗就丟錯，不顯示少算的數字 */
export async function loadActiveStudents(term: CurrentTerm): Promise<{ classes: HeadClass[]; students: HeadStudent[] }> {
  const cls = await fetchAllPages<HeadClass>((from, to) =>
    supabase.from('classes').select('id, department, grade_level, class_name').eq('academic_year', term.academic_year).order('id').range(from, to)
  );
  if (cls.error) throw new Error('讀取班級失敗：' + cls.error);

  const rows: HeadStudent[] = [];
  for (const ids of chunk(cls.data.map((c) => c.id), 150)) {
    const res = await fetchAllPages<any>((from, to) =>
      supabase
        .from('enrollments')
        .select('id, student_no, class_id, students(gender)')
        .in('class_id', ids)
        .eq('term', term.term)
        .eq('is_current', true)
        .order('id')
        .range(from, to)
    );
    if (res.error) throw new Error('讀取學籍失敗：' + res.error);
    rows.push(...res.data.map((r) => ({ student_no: r.student_no, class_id: r.class_id, gender: r.students?.gender ?? null })));
  }

  const hidden = new Set<string>();
  for (const nos of chunk(rows.map((r) => r.student_no), 500)) {
    (await getClubHiddenStudentNos(nos)).forEach((n) => hidden.add(n));
  }
  // 同一學生若有重複的現行學籍，只算一次
  const unique = new Map(rows.filter((r) => !hidden.has(r.student_no)).map((r) => [r.student_no, r]));
  return { classes: cls.data, students: Array.from(unique.values()) };
}

export type ClubHeadcount = { id: string; name: string; students: HeadStudent[] };

/** 本學期各社團「在社」且真正在校的學生；skipped＝在社紀錄但因離校或沒有本學期學籍而不計的筆數 */
export async function loadClubHeadcounts(term: CurrentTerm): Promise<{ classes: HeadClass[]; clubs: ClubHeadcount[]; skipped: number }> {
  const [{ classes, students }, clubRes] = await Promise.all([
    loadActiveStudents(term),
    supabase.from('clubs').select('id, name').eq('academic_year', term.academic_year).eq('term', term.term).order('name'),
  ]);
  if (clubRes.error) throw new Error('讀取社團失敗：' + clubRes.error.message);
  const clubs: ClubHeadcount[] = (clubRes.data ?? []).map((c: any) => ({ id: c.id, name: c.name, students: [] }));
  const clubById = new Map(clubs.map((c) => [c.id, c]));
  const studentByNo = new Map(students.map((s) => [s.student_no, s]));

  let skipped = 0;
  if (clubs.length > 0) {
    const members = await fetchAllPages<{ club_id: string; student_no: string }>((from, to) =>
      supabase
        .from('club_members')
        .select('id, club_id, student_no')
        .in('club_id', clubs.map((c) => c.id))
        .eq('status', '在社')
        .order('id')
        .range(from, to)
    );
    if (members.error) throw new Error('讀取社團名單失敗：' + members.error);
    for (const m of members.data) {
      const s = studentByNo.get(m.student_no);
      if (s) clubById.get(m.club_id)?.students.push(s);
      else skipped++;
    }
  }
  return { classes, clubs, skipped };
}

export type ClubItem = { name: string; students: HeadStudent[]; clubs: (ClubHeadcount & { label: string })[] };

// 分班名稱裡的年級寫法（沿用社團名稱習慣：國小用國字），照全校年級順序
const CLUB_GRADES = ['幼乙', '幼甲', '一', '二', '三', '四', '五', '六', '初一', '初二', '初三', '高一', '高二', '高三'];
const clubRank = (label: string) => {
  const i = CLUB_GRADES.findIndex((g) => label.startsWith(g));
  return (i === -1 ? CLUB_GRADES.length : i) * 10 + classRank(label);
};

/**
 * clubs 沒有「項目」欄位，項目靠名稱判斷：「硬筆-一仁」＝項目「硬筆」的分班「一仁」，沒有「-」的自成一項。
 * 另有分班時，與項目同名的空社團（如「硬筆」0 人）併入項目不單獨列出；它若有社員仍列成一班，人數才不會漏。
 */
export function groupClubsByItem(clubs: ClubHeadcount[]): ClubItem[] {
  const items = new Map<string, ClubItem['clubs']>();
  for (const c of clubs) {
    const [head, ...rest] = c.name.split(/[-－]/);
    const item = head.trim();
    const list = items.get(item) ?? [];
    list.push({ ...c, label: rest.join('-').trim() || item });
    items.set(item, list);
  }
  return Array.from(items, ([name, all]) => {
    const list = all
      .filter((c) => all.length === 1 || c.label !== name || c.students.length > 0)
      .sort((a, b) => clubRank(a.label) - clubRank(b.label) || compareClassLabels(a.label, b.label));
    return { name, clubs: list, students: list.flatMap((c) => c.students) };
  }).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
}
