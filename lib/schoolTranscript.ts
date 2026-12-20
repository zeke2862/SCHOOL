import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { createReportCardCache, getReportCardResult, ReportCardCache } from '@/lib/reportCard';
import type { ReportCardData } from '@/lib/ReportCardDocument';
import { promotionSummary } from '@/lib/promotion';

// ⚠️ 只能在伺服器端使用。
// 在校成績單（國小／國中／高中）：把學生在某個學段每一學年、每一學期的成績彙整成一張表。
// 每一學年都直接用成績單的算法（getReportCardResult），所以各科成績、學業平均、操行、
// 名次、升留級、出缺席、獎懲都跟當年的成績單一致；成績沒鎖定的學期維持空白。
// 電子成績從 2023 學年度開始才有，更早的學年在表上標「無電子成績」。

export type TxLevel = '小學' | '初中' | '高中';
export type TxLayout = 'grid' | 'credit'; // grid：國小式（不用學分）；credit：國高中學分版（原 Excel 樣式）
export const TX_LEVELS: Record<TxLevel, { dept: string; grades: string[]; label: string }> = {
  小學: { dept: '國小', grades: ['1年', '2年', '3年', '4年', '5年', '6年'], label: '小學部' },
  初中: { dept: '國中', grades: ['初一', '初二', '初三'], label: '初中部' },
  高中: { dept: '高中', grades: ['高一', '高二', '高三'], label: '高中部' },
};
export const TERMS = ['上學期', '下學期'] as const;
const ATT = ['曠課', '遲到', '病假', '事假', '公假'] as const;
const DIS = ['嘉獎', '小功', '大功', '警告', '小過', '大過'] as const;
const NOT_SUBJECT = new Set(['全勤', '出缺席']);

export type TxTerm = {
  scores: Record<string, number | null>;
  weights: Record<string, number | null>; // 各科這學期的比重（小數，0.35＝35%）
  credits: Record<string, number | null>;
  average: number | null;
  conduct: number | null;
  classSize: number | null;
  classRank: number | null;
  discipline: Record<string, number> | null; // null：這學期系統還沒有獎懲紀錄（電子紀錄開始之前）
  attendance: Record<string, number> | null; // null：這學期系統還沒有點名紀錄（點名自 2026-05 起）
};
export type TxYear = {
  grade: string;
  academicYear: number | null;
  className: string | null;
  terms: Record<(typeof TERMS)[number], TxTerm | null>;
  annual: number | null;
  promotion: '升級' | '留級' | null;
  remark: string;
  note: string | null; // 例：無電子成績、成績尚未鎖定
};
export type SchoolTranscript = {
  level: TxLevel;
  levelLabel: string;
  studentNo: string;
  name: string;
  gender: string | null;
  subjects: { name: string; weight: number | null }[];
  years: TxYear[];
  coverData: ReportCardData | null; // 最後一個學年的成績單資料，印外頁用
  attendanceTotal: Record<string, number>;
  perfectAttendance: boolean | null; // null：在校期間完全沒有點名紀錄，無法判斷
  attendancePartial: boolean; // 有些學期沒有點名紀錄，總計只含有紀錄的學期
};

const round2 = (n: number) => Math.round(Number((n * 100).toPrecision(15))) / 100;
const num = (v: any) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : round2(Number(v)));

// 學生讀過哪些學段（有學籍的）：給畫面選學段用
export async function studentLevels(studentNo: string): Promise<TxLevel[]> {
  const { data } = await supabaseAdmin.from('enrollments').select('classes(department)').eq('student_no', studentNo);
  const depts = new Set(((data ?? []) as any[]).map((r) => r.classes?.department));
  return (Object.keys(TX_LEVELS) as TxLevel[]).filter((l) => depts.has(TX_LEVELS[l].dept));
}

export async function buildSchoolTranscript(studentNo: string, level: TxLevel, cache: ReportCardCache = createReportCardCache()): Promise<SchoolTranscript | { error: string }> {
  const cfg = TX_LEVELS[level];
  if (!cfg) return { error: '學段只能是 小學／初中／高中' };
  const [{ data: stu }, { data: enr }] = await Promise.all([
    supabaseAdmin.from('students').select('name, gender').eq('student_no', studentNo).maybeSingle(),
    supabaseAdmin.from('enrollments').select('id, term, created_at, classes!inner(academic_year, grade_level, class_name, department)').eq('student_no', studentNo).eq('classes.department', cfg.dept),
  ]);
  if (!stu) return { error: `查無學號 ${studentNo}` };
  const rows = (enr ?? []) as any[];

  // 每個年級取最近一個學年度（留級重讀時以最後一次為準）
  const byGrade = new Map<string, { year: number; className: string; ids: Record<string, string> }>();
  for (const r of rows) {
    const c = r.classes;
    const cur = byGrade.get(c.grade_level);
    if (cur && cur.year > c.academic_year) continue;
    if (!cur || cur.year < c.academic_year) byGrade.set(c.grade_level, { year: c.academic_year, className: c.class_name, ids: { [r.term]: r.id } });
    else cur.ids[r.term] = r.id;
  }

  const allIds = [...byGrade.values()].flatMap((g) => Object.values(g.ids));
  const years = [...new Set([...byGrade.values()].map((g) => g.year))];
  const [{ data: remarks }, { data: curr }, { data: termDates }] = await Promise.all([
    allIds.length ? supabaseAdmin.from('student_remarks').select('enrollment_id, comment').in('enrollment_id', allIds) : Promise.resolve({ data: [] as any[] }),
    years.length
      ? supabaseAdmin.from('curriculum').select('academic_year, term, grade_level, subject, weight, periods').in('academic_year', years).in('grade_level', cfg.grades)
      : Promise.resolve({ data: [] as any[] }),
    years.length ? supabaseAdmin.from('academic_terms').select('academic_year, term, term_start_date, term_end_date').in('academic_year', years) : Promise.resolve({ data: [] as any[] }),
  ]);
  const remarkOf = new Map(((remarks ?? []) as any[]).map((r) => [r.enrollment_id, (r.comment ?? '').trim()]));
  const currKey = (y: number, t: string, g: string, s: string) => `${y}|${t}|${g}|${s}`;
  const currMap = new Map(((curr ?? []) as any[]).map((c) => [currKey(c.academic_year, c.term, c.grade_level, c.subject), c]));
  const rangeOf = new Map(((termDates ?? []) as any[]).filter((t) => t.term_start_date && t.term_end_date).map((t) => [`${t.academic_year}|${t.term}`, [t.term_start_date as string, t.term_end_date as string] as [string, string]] as const));

  // 出缺席與獎懲直接依各學期起訖日查（不受成績是否鎖定影響，轉學生當學期的紀錄也算得到）
  const ranges = [...byGrade.values()].flatMap((g) => Object.keys(g.ids).map((t) => rangeOf.get(`${g.year}|${t}`)).filter(Boolean)) as [string, string][];
  const lo = ranges.length ? ranges.map((r) => r[0]).sort()[0] : null;
  const hi = ranges.length ? ranges.map((r) => r[1]).sort().at(-1)! : null;
  // 系統最早的點名／獎懲紀錄日期：在那之前結束的學期是「無紀錄」，不是 0
  const [{ data: attFirst }, { data: evFirst }] = await Promise.all([
    supabaseAdmin.from('attendance').select('record_date').order('record_date', { ascending: true }).limit(1),
    supabaseAdmin.from('conduct_events').select('event_date').order('event_date', { ascending: true }).limit(1),
  ]);
  const attStart: string | null = (attFirst as any)?.[0]?.record_date ?? null;
  const evStart: string | null = (evFirst as any)?.[0]?.event_date ?? null;
  const covered = (start: string | null, r?: [string, string]) => !!start && !!r && r[1] >= start;
  let attendancePartial = false;
  const [{ data: attRows }, { data: evRows }] = lo && hi
    ? await Promise.all([
        supabaseAdmin.from('attendance').select('status, record_date').eq('student_no', studentNo).gte('record_date', lo).lte('record_date', hi).limit(20000),
        supabaseAdmin.from('conduct_events').select('event_type, count, event_date').eq('student_no', studentNo).gte('event_date', lo).lte('event_date', hi),
      ])
    : [{ data: [] as any[] }, { data: [] as any[] }];
  const inRange = (d: string, r?: [string, string]) => !!r && d >= r[0] && d <= r[1];

  // 歷屆畢業生在系統點名上線前的學期累計（sql/184，只有畢業生有資料）
  const { data: histRows } = await supabaseAdmin.from('historical_attendance_totals').select('*').eq('student_no', studentNo);
  const histOf = new Map(((histRows ?? []) as any[]).map((h) => [`${h.academic_year}|${h.term}`, h] as const));
  const HIST_COL: Record<string, string> = { 曠課: 'absent', 遲到: 'late', 早退: 'early_leave', 病假: 'sick_leave', 事假: 'personal_leave', 公假: 'official_leave' };

  // 歷屆畢業生舊學期獎懲累計（sql/185，原始成績單的數值）
  const { data: conductRows } = await supabaseAdmin.from('historical_conduct_totals').select('*').eq('student_no', studentNo);
  const conductHistOf = new Map(((conductRows ?? []) as any[]).map((h) => [`${h.academic_year}|${h.term}`, h] as const));
  const CONDUCT_COL: Record<string, string> = { 嘉獎: 'commendation', 小功: 'minor_merit', 大功: 'major_merit', 小過: 'minor_demerit', 大過: 'major_demerit' };

  const subjectWeight = new Map<string, { weight: number | null; year: number }>();
  const attendanceTotal: Record<string, number> = Object.fromEntries(ATT.map((k) => [k, 0]));
  let hasAttendanceRecord = false;
  let leftEarly = false; // 早退不列在出席記錄表，但有早退就不算全勤

  // 各學年的成績單同時查（彼此沒有相依），比一年一年等快很多
  const results = await Promise.all(
    cfg.grades.map((grade) => {
      const g = byGrade.get(grade);
      return g ? getReportCardResult(g.ids['下學期'] ?? g.ids['上學期'], cache) : Promise.resolve(null);
    })
  );

  const out: TxYear[] = [];
  for (const [gi, grade] of cfg.grades.entries()) {
    const g = byGrade.get(grade);
    if (!g) {
      out.push({ grade, academicYear: null, className: null, terms: { 上學期: null, 下學期: null }, annual: null, promotion: null, remark: '', note: null });
      continue;
    }
    const res = results[gi];
    const ready = !!res && !('reason' in res);
    const remark = remarkOf.get(g.ids['下學期']) || remarkOf.get(g.ids['上學期']) || '';
    const terms: TxYear['terms'] = { 上學期: null, 下學期: null };
    for (const t of TERMS) {
      if (!g.ids[t]) continue;
      const b: any = ready ? (res as any).data.terms[t] : null;
      const scores: Record<string, number | null> = {};
      const credits: Record<string, number | null> = {};
      const weights: Record<string, number | null> = {};
      for (const sub of (b?.subjects ?? []) as any[]) {
        if (NOT_SUBJECT.has(sub.subject)) continue;
        scores[sub.subject] = b.ready ? num(sub.total) : null;
        weights[sub.subject] = sub.weight != null ? Number(sub.weight) : null;
        const c = currMap.get(currKey(g.year, t, grade, sub.subject));
        credits[sub.subject] = c?.periods != null ? Number(c.periods) : null;
        const w = subjectWeight.get(sub.subject);
        if (!w || w.year <= g.year) subjectWeight.set(sub.subject, { weight: sub.weight != null ? Number(sub.weight) : null, year: g.year });
      }
      const r = rangeOf.get(`${g.year}|${t}`);
      let attendance: Record<string, number> | null = null;
      const hist = histOf.get(`${g.year}|${t}`);
      if (hist) {
        hasAttendanceRecord = true;
        attendance = Object.fromEntries(ATT.map((k) => [k, Number(hist[HIST_COL[k]] ?? 0)]));
        for (const k of ATT) attendanceTotal[k] += attendance[k];
        if (Number(hist.early_leave) > 0) leftEarly = true;
      } else if (covered(attStart, r)) {
        hasAttendanceRecord = true;
        attendance = Object.fromEntries(ATT.map((k) => [k, 0]));
        for (const a of (attRows ?? []) as any[]) {
          if (!inRange(a.record_date, r)) continue;
          if (a.status in attendance) { attendance[a.status] += 1; attendanceTotal[a.status] += 1; }
        }
      } else attendancePartial = true;
      let discipline: Record<string, number> | null = null;
      const conductHist = conductHistOf.get(`${g.year}|${t}`);
      if (conductHist) {
        discipline = Object.fromEntries(DIS.map((k) => [k, Number(conductHist[CONDUCT_COL[k]] ?? 0)]));
      } else if (covered(evStart, r)) {
        discipline = Object.fromEntries(DIS.map((k) => [k, 0]));
        for (const e of (evRows ?? []) as any[]) if (inRange(e.event_date, r) && e.event_type in discipline) discipline[e.event_type] += Number(e.count ?? 1);
      }
      terms[t] = {
        scores, weights, credits, discipline, attendance,
        average: num(b?.academicAverage?.total),
        conduct: num(b?.conduct?.overall),
        classSize: b?.classSize ?? null,
        classRank: b?.classRank ?? null,
      };
    }
    const p = ready ? promotionSummary('下學期', (res as any).data.terms) : null;
    const hasAny = TERMS.some((t) => terms[t] && Object.values(terms[t]!.scores).some((v) => v != null));
    out.push({ grade, academicYear: g.year, className: g.className, terms, annual: p?.total ?? null, promotion: p?.result ?? null, remark, note: hasAny ? null : '成績尚未鎖定' });
  }

  // 比重小數 → 百分比（0.35 → 35%），依比重高到低排列
  const subjects = [...subjectWeight.entries()]
    .map(([name, w]) => ({ name, weight: w.weight }))
    .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || a.name.localeCompare(b.name));

  const coverData = results.flatMap((r) => (r && !('reason' in r) ? [r.data] : [])).at(-1) ?? null;

  return {
    level, levelLabel: cfg.label, studentNo, name: stu.name, gender: stu.gender ?? null, subjects, years: out, coverData,
    attendanceTotal,
    perfectAttendance: hasAttendanceRecord ? !attendancePartial && !leftEarly && ATT.every((k) => attendanceTotal[k] === 0) : null,
    attendancePartial: hasAttendanceRecord && attendancePartial,
  };
}
