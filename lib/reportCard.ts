import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { withEffectiveRole } from '@/lib/effectiveRole';
import { ReportCardData, ReportCardStyleConfig, TermBlock, DEFAULT_REPORT_CARD_STYLE } from '@/lib/ReportCardDocument';
import path from 'path';
import fs from 'fs';

const SCHOOL_NAME = '泰國清萊雲南會館附屬華雲學校'; // 依實際校名調整

// 校徽／校園照片的內建預設值（真實圖檔，來自你提供的「外頁修正.xlsx」內嵌圖片，
// 見 public/images/school-logo.png／campus-photo.jpg）。這裡組路徑用 'path' 這個
// Node.js 專用模組沒問題——這個檔案（lib/reportCard.ts）本來就只給伺服器端的
// API Route 用（因為要用 supabaseAdmin 的服務金鑰，本來就不能被瀏覽器端引用），
// 不會被打包進瀏覽器的程式碼。管理員如果之後在【成績單樣式設定】頁自己上傳了
// 圖片，會優先使用管理員上傳的，這裡的內建預設值只在管理員還沒上傳時當底。
// 圖片直接讀成內嵌資料（data URI）再交給 react-pdf：react-pdf 4 會把 Windows 的「C:\...」
// 路徑當成網址去抓，結果本機印出來沒有校徽/照片（而且不會報錯）；內嵌資料在哪個環境都一樣。
// 每次呼叫重新讀檔，換圖之後不會拿到舊的。
function dataUri(file: string, mime: string): string {
  try {
    return `data:${mime};base64,${fs.readFileSync(path.join(process.cwd(), 'public', 'images', file)).toString('base64')}`;
  } catch (err) {
    console.error(`[reportCard] 讀取內建圖片失敗：${file}`, err);
    return '';
  }
}
function defaultImagePaths() {
  return { logoUrl: dataUri('school-logo.png', 'image/png'), campusPhotoUrl: dataUri('campus-photo.jpg', 'image/jpeg') };
}

// 目前生效中的成績單樣式設定（顏色/字級/邊框/文字標籤，不含資料綁定，見
// components/admin-tabs/ReportCardStyleTab.tsx／sql/46wire_attendance_and_discipline_adjustments.sql
// 新增的 report_card_style 表）。管理員還沒上傳過自訂樣式時，回傳內建預設值。
export async function getActiveReportCardStyle(): Promise<ReportCardStyleConfig> {
  const defaults = defaultImagePaths();
  const { data } = await supabaseAdmin.from('report_card_style').select('config').eq('is_active', true).maybeSingle();
  if (!data?.config) {
    return { ...DEFAULT_REPORT_CARD_STYLE, layout: { ...DEFAULT_REPORT_CARD_STYLE.layout, ...defaults } };
  }
  // 用預設值當底，讓管理員上傳的設定檔即使漏了某些欄位也不會整份壞掉（只覆蓋有填的部分）。
  const layoutFromDb = (data.config as any).layout ?? {};
  return {
    colors: { ...DEFAULT_REPORT_CARD_STYLE.colors, ...(data.config as any).colors },
    sizes: { ...DEFAULT_REPORT_CARD_STYLE.sizes, ...(data.config as any).sizes },
    labels: { ...DEFAULT_REPORT_CARD_STYLE.labels, ...(data.config as any).labels },
    layout: {
      ...DEFAULT_REPORT_CARD_STYLE.layout,
      ...defaults,
      ...layoutFromDb,
      // layoutFromDb 裡如果 logoUrl/campusPhotoUrl 是空字串（管理員上傳過又移除），
      // 上面 ...layoutFromDb 展開後會蓋回空字串，這裡再補一次「空字串就用內建預設」，
      // 確保「移除自訂圖片」之後會自動退回真的校徽/照片，不會變成完全沒有圖。
      logoUrl: layoutFromDb.logoUrl || defaults.logoUrl,
      campusPhotoUrl: layoutFromDb.campusPhotoUrl || defaults.campusPhotoUrl,
    },
  };
}

// 誰可以產出/預覽一個班的成績單：管理員S/A/B、教務處成員、該班導師本人。
// app/api/reports/report-card/[enrollmentId]/route.tsx 跟 batch/route.tsx 都會呼叫
// 這支函式做權限檢查（用登入者的 auth.uid()，不是用 current_role_name() 那些讀
// session 的資料庫函式——這裡是從 API route 用 supabaseAdmin 直接查表，同樣不受
// 「service_role 呼叫時 auth.uid() 是 null」影響，因為呼叫者身份是從已經驗證過的
// access token 解出來的 callerAuth.user.id，用參數傳進來，不是靠資料庫 session）。
export async function canAccessClass(userId: string, classId: string): Promise<boolean> {
  const { data: appUserRaw } = await supabaseAdmin.from('app_users').select('role').eq('id', userId).maybeSingle();
  const appUser = await withEffectiveRole(appUserRaw, userId, { readOnly: true }); // 開發人員部門視同系統管理員S
  if (appUser && ['admin_a', 'admin_b', 'system_admin_s'].includes(appUser.role)) return true;

  const { data: teacher } = await supabaseAdmin.from('teachers').select('id').eq('app_user_id', userId).maybeSingle();
  if (!teacher) return false;

  const { data: dept } = await supabaseAdmin
    .from('app_user_departments')
    .select('department')
    .eq('app_user_id', userId)
    .eq('department', 'academic')
    .maybeSingle();
  if (dept) return true;

  const { data: cls } = await supabaseAdmin.from('classes').select('homeroom_teacher_id').eq('id', classId).maybeSingle();
  return !!cls && cls.homeroom_teacher_id === teacher.id;
}

export type ReportCardResult =
  | { ready: true; data: ReportCardData; studentNo: string; studentName: string }
  | { ready: false; studentNo: string; studentName: string; reason: string };

const TERMS = ['上學期', '下學期'] as const;
const ATTENDANCE_ITEMS = ['曠課', '遲到', '病假', '事假', '公假'] as const;
const DISCIPLINE_ITEMS = ['嘉獎', '小功', '大功', '警告', '小過', '大過'] as const;

// 單一學生、單一學期：組出「成績通知書」裡一個學期需要的所有資料（科目成績、
// 該學期的出席/懲獎、班排名/班人數）。學年成績通知書會呼叫這支函式各一次，
// 分別拿上學期/下學期的資料，兩份合併成一張表。
// 同一批列印（同班同學期的學生）共用的查詢快取：grading_rules / curriculum /
// academic_terms / conduct_point_defaults 這些「全班都一樣」的資料，一批只查一次。
// 快取只活在單次 API 請求內（呼叫端 new Map() 傳進來），不會跨請求，不會有過期問題。
export type ReportCardCache = Map<string, Promise<any>>;
export function createReportCardCache(): ReportCardCache {
  return new Map();
}
function memo<T>(cache: ReportCardCache | undefined, key: string, fn: () => PromiseLike<T>): Promise<T> {
  if (!cache) return Promise.resolve(fn());
  let hit = cache.get(key);
  if (!hit) {
    hit = Promise.resolve(fn());
    cache.set(key, hit);
  }
  return hit;
}

// ignoreLocks 只給「預覽樣張」用：沒鎖定的分數／排名也照樣顯示。正式列印一律 false。
async function buildTermBlock(enrollmentId: string, cache?: ReportCardCache, ignoreLocks = false): Promise<TermBlock | null> {
  const { data: enrollment } = await supabaseAdmin
    .from('enrollments')
    .select('id, term, class_id, student_no, classes(academic_year, grade_level)')
    .eq('id', enrollmentId)
    .maybeSingle();
  if (!enrollment) return null;
  const cls = (enrollment as any).classes;
  const studentNo = (enrollment as any).student_no;

  // 底下這些查詢彼此沒有相依，一次同時送出（原本是一個接一個 await）。
  // 各項說明（為什麼要查、公式怎麼來）見下方各變數使用處。
  const [
    gradingRes,
    locksRes,
    subjectRes,
    curriculumRes,
    examtypeRes,
    totalRes,
    termRes,
    classSizeRes,
    classRankRes,
    attendanceScoreRes,
    disciplineAdjRes,
    conductRes,
  ] = await Promise.all([
    // 期中/期末/平時 各佔比重（%），成績單科目表格的「35% 35% 30% 100%」那一列
    memo(cache, `gr:${cls.academic_year}:${enrollment.term}`, () =>
      supabaseAdmin
        .from('grading_rules')
        .select('midterm_weight, final_weight, daily_weight')
        .eq('academic_year', cls.academic_year)
        .eq('term', enrollment.term)
        .maybeSingle()
    ),
    // 期中/期末/平時 個別鎖定狀態（sql/47 的 report_card_exam_type_locks()）
    supabaseAdmin.rpc('report_card_exam_type_locks', { p_enrollment_id: enrollmentId }),
    supabaseAdmin
      .from('subject_weighted_scores')
      .select('subject, midterm, final, daily, subject_weighted_score')
      .eq('enrollment_id', enrollmentId),
    // 比重=0（已停開/停用）的科目不顯示，並依比重高到低排序
    memo(cache, `cur:${cls.academic_year}:${enrollment.term}:${cls.grade_level}`, () =>
      supabaseAdmin
        .from('curriculum')
        .select('subject, weight')
        .eq('academic_year', cls.academic_year)
        .eq('term', enrollment.term)
        .eq('grade_level', cls.grade_level)
    ),
    // 學業平均：student_examtype_totals 的 {type}_average（sql/45 對調公式後的加權平均）
    supabaseAdmin
      .from('student_examtype_totals')
      .select('midterm_total, final_total, daily_total, midterm_average, final_average, daily_average')
      .eq('enrollment_id', enrollmentId)
      .maybeSingle(),
    supabaseAdmin.from('student_total_scores').select('total_score').eq('enrollment_id', enrollmentId).maybeSingle(),
    // 出席／懲獎記錄一定要用這個學期的日期範圍篩選（academic_terms 起訖日）
    memo(cache, `term:${cls.academic_year}:${enrollment.term}`, () =>
      supabaseAdmin
        .from('academic_terms')
        .select('term_start_date, term_end_date')
        .eq('academic_year', cls.academic_year)
        .eq('term', enrollment.term)
        .maybeSingle()
    ),
    // 班級人數／排名要排除休學/轉學/退學等學生，見 sql/88
    supabaseAdmin.rpc('report_card_class_size', { p_enrollment_id: enrollmentId }),
    supabaseAdmin.rpc('report_card_class_rank', { p_enrollment_id: enrollmentId }),
    // 出缺席分數：sql/48 的 attendance_score()，跟排名/總分用同一支函式
    supabaseAdmin.rpc('attendance_score', { p_enrollment_id: enrollmentId }),
    // 操行成績＝禮貌/衣著/服務/紀律的平均，再加減懲獎點數（3e）
    supabaseAdmin.rpc('discipline_adjustment', { p_enrollment_id: enrollmentId }),
    supabaseAdmin.from('conduct_scores').select('politeness, dress, service, discipline').eq('enrollment_id', enrollmentId).maybeSingle(),
  ]);

  const gradingRow = gradingRes.data;
  const stageWeights = gradingRow
    ? {
        midterm: Number(gradingRow.midterm_weight) * 100,
        final: Number(gradingRow.final_weight) * 100,
        daily: Number(gradingRow.daily_weight) * 100,
      }
    : null;

  const locks = locksRes.data;
  const lockRow = Array.isArray(locks) ? locks[0] : locks;
  const midLocked = ignoreLocks || !!lockRow?.mid_locked;
  const finLocked = ignoreLocks || !!lockRow?.fin_locked;
  const dayLocked = ignoreLocks || !!lockRow?.day_locked;
  // fullyReady：三項都鎖定，「學業平均-總分」「全班排名」才顯示；
  // ready：任一項有鎖定就算這個學期有東西可以先印。
  const fullyReady = midLocked && finLocked && dayLocked;
  const ready = midLocked || finLocked || dayLocked;

  const subjectRows = subjectRes.data;
  const weightBySubject = new Map((curriculumRes.data ?? []).map((r: any) => [r.subject, Number(r.weight)]));
  // sql/48 之後「全勤」／「出缺席」跟其他科目一樣正常顯示，不再排除。
  const visibleSubjects = (subjectRows ?? [])
    .filter((s: any) => (weightBySubject.get(s.subject) ?? 0) > 0)
    .sort((a: any, b: any) => (weightBySubject.get(b.subject) ?? 0) - (weightBySubject.get(a.subject) ?? 0));

  const examtypeTotals = examtypeRes.data;
  const totalRow = totalRes.data;
  const termRow = termRes.data;
  const classSize = classSizeRes.data ?? null;
  const classRankValue = classRankRes.data;
  const attendanceScoreRaw = attendanceScoreRes.data;
  const attendanceScore = attendanceScoreRaw === null || attendanceScoreRaw === undefined ? null : Number(attendanceScoreRaw);
  const disciplineAdj = disciplineAdjRes.data;
  const conductRow = conductRes.data;

  // 出席／懲獎需要 termRow 的日期範圍，所以第二階段才查（兩個同時送出）。
  const hasRange = !!(termRow?.term_start_date && termRow?.term_end_date && studentNo);
  const [attRes, eventRes] = hasRange
    ? await Promise.all([
        supabaseAdmin
          .from('attendance')
          .select('status')
          .eq('student_no', studentNo)
          .gte('record_date', termRow!.term_start_date)
          .lte('record_date', termRow!.term_end_date)
          .neq('status', '出席'),
        supabaseAdmin
          .from('conduct_events')
          .select('event_type, count')
          .eq('student_no', studentNo)
          .gte('event_date', termRow!.term_start_date)
          .lte('event_date', termRow!.term_end_date),
      ])
    : [{ data: null }, { data: null }];

  const attendanceCounts: Record<(typeof ATTENDANCE_ITEMS)[number], number> = {
    曠課: 0,
    遲到: 0,
    病假: 0,
    事假: 0,
    公假: 0,
  };
  ((attRes.data as any[] | null) ?? []).forEach((r: any) => {
    if (r.status in attendanceCounts) attendanceCounts[r.status as (typeof ATTENDANCE_ITEMS)[number]] += 1;
  });
  // 歷屆畢業生在系統點名上線前的學期：沒有逐日紀錄，改用匯入的學期累計（sql/184，只有畢業生有資料）。
  const { data: hist } = await supabaseAdmin
    .from('historical_attendance_totals')
    .select('absent, late, sick_leave, personal_leave, official_leave, early_leave')
    .eq('student_no', studentNo)
    .eq('academic_year', cls.academic_year)
    .eq('term', (enrollment as any).term)
    .maybeSingle();
  if (hist) {
    attendanceCounts.曠課 = Number(hist.absent);
    attendanceCounts.遲到 = Number(hist.late);
    attendanceCounts.病假 = Number(hist.sick_leave);
    attendanceCounts.事假 = Number(hist.personal_leave);
    attendanceCounts.公假 = Number(hist.official_leave);
  }
  const isPerfectAttendance = ATTENDANCE_ITEMS.every((k) => attendanceCounts[k] === 0) && !Number(hist?.early_leave ?? 0);

  const disciplineCounts: Record<(typeof DISCIPLINE_ITEMS)[number], number> = {
    嘉獎: 0,
    小功: 0,
    大功: 0,
    警告: 0,
    小過: 0,
    大過: 0,
  };
  ((eventRes.data as any[] | null) ?? []).forEach((r: any) => {
    if (r.event_type in disciplineCounts) disciplineCounts[r.event_type as (typeof DISCIPLINE_ITEMS)[number]] += Number(r.count ?? 1);
  });

  // 歷屆畢業生的舊學期獎懲：系統沒有逐筆紀錄，改用原始成績單的學期累計（sql/185）。
  // 欄位值就是當年加扣的分數，獎懲分照當時算法＝嘉獎＋小功＋大功－小過－大過（不套現行點數表、也不併入操行）。
  const { data: histConduct } = await supabaseAdmin
    .from('historical_conduct_totals')
    .select('commendation, minor_merit, major_merit, minor_demerit, major_demerit')
    .eq('student_no', studentNo)
    .eq('academic_year', cls.academic_year)
    .eq('term', (enrollment as any).term)
    .maybeSingle();
  if (histConduct) {
    disciplineCounts.嘉獎 = Number(histConduct.commendation);
    disciplineCounts.小功 = Number(histConduct.minor_merit);
    disciplineCounts.大功 = Number(histConduct.major_merit);
    disciplineCounts.小過 = Number(histConduct.minor_demerit);
    disciplineCounts.大過 = Number(histConduct.major_demerit);
  }
  const historicalAdj = histConduct
    ? Math.round((disciplineCounts.嘉獎 + disciplineCounts.小功 + disciplineCounts.大功 - disciplineCounts.小過 - disciplineCounts.大過) * 100) / 100
    : null;

  const conductValues = [conductRow?.politeness, conductRow?.dress, conductRow?.service, conductRow?.discipline].filter(
    (v): v is number => v !== null && v !== undefined
  );
  const conduct = {
    politeness: conductRow?.politeness ?? null,
    dress: conductRow?.dress ?? null,
    service: conductRow?.service ?? null,
    discipline: conductRow?.discipline ?? null,
    // 操行成績＝四個分項的平均，再加減懲獎點數（3e）；四個分項都沒填時維持 null
    // （沒有任何基準分數可以加減，不要顯示成 0 或負數）。
    overall: conductValues.length > 0 ? conductValues.reduce((a, b) => a + b, 0) / conductValues.length + Number(disciplineAdj ?? 0) : null,
  };

  return {
    ready: !!ready,
    subjects: visibleSubjects.map((s: any) => ({
      subject: s.subject,
      weight: weightBySubject.get(s.subject) ?? 0,
      midterm: s.midterm,
      final: s.final,
      daily: s.daily,
      total: s.subject_weighted_score,
    })),
    academicAverage: {
      // 學業平均＝依各科比重加權平均，見 sql/45swap_total_and_average_formulas.sql——
      // 期中/期末/平時三欄各自只看「這一項自己」有沒有鎖定，不再互相牽連；「總分」
      // 欄需要三項都有數字加總才有意義，所以維持只在 fullyReady（三項都鎖定）時顯示。
      midterm: midLocked ? examtypeTotals?.midterm_average ?? null : null,
      final: finLocked ? examtypeTotals?.final_average ?? null : null,
      daily: dayLocked ? examtypeTotals?.daily_average ?? null : null,
      total: fullyReady ? totalRow?.total_score ?? null : null,
    },
    // 出缺勤／懲獎／操行分數不是「考試成績」，跟期中/期末/平時有沒有鎖定無關（本來
    // 就是整個學期持續累計的紀錄），過去被一起綁在 ready 底下、要等三項都鎖定才
    // 顯示，是不必要的限制，這裡改成只要這個學期本身查得到資料就顯示。
    attendance: attendanceCounts,
    isPerfectAttendance,
    attendanceScore,
    discipline: disciplineCounts,
    conduct,
    // 見 lib/ReportCardDocument.tsx 的 TermBlock.disciplineAdjustment 說明：跟
    // conduct.overall 裡加的是同一個數字，這裡另外存一份給成績單顯示用。
    disciplineAdjustment: historicalAdj ?? (disciplineAdj === null || disciplineAdj === undefined ? null : Number(disciplineAdj)),
    classSize: classSize ?? null,
    // 全班排名：跟「學業平均-總分」一樣，需要三項都鎖定、總分才穩定，維持只在
    // fullyReady 時顯示，避免印出「還會再變動」的排名讓人誤會是正式名次。
    classRank: fullyReady ? classRankValue ?? null : null,
    stageWeights,
  };
}

// 一個學生：組出「學年成績通知書」需要的完整資料——上學期／下學期各自一個 TermBlock
// （哪個學期還沒有資料，那個學期就整個是 null，畫面上對應欄位維持空白，不會是 0 或
// 錯誤訊息；下學期的資料還沒建立前，本來就應該是空白，等下學期開始才會有）。
// ready 的判斷維持跟過去一樣：只有「本次要印的這個學期」三項都鎖定，才視為可以正式
// 產出（另一個學期不論有沒有鎖定，都只是「還沒有資料/還沒鎖定」單純空白顯示，不會擋住
// 這學期先印）。
// 「預覽樣張」用：這個學期有沒有任何考試成績。「全勤／出缺席」是系統依點名紀錄自動算的，
// 學期一開始就有數字，不能當成「已經有成績」。
function hasScores(block: TermBlock | null): boolean {
  return (
    !!block &&
    block.subjects.some((s: any) => s.subject !== '全勤' && s.subject !== '出缺席' && (s.midterm != null || s.final != null || s.daily != null))
  );
}

// 「預覽樣張」用：從同班另一位同學找一個「有已鎖定成績」的學期整欄借來當假資料。
// 只讀取、只組在記憶體裡，不寫任何資料。
async function findSampleBlock(classId: string, excludeStudentNo: string, preferTerm: string, cache: ReportCardCache): Promise<TermBlock | null> {
  const { data: mates } = await supabaseAdmin
    .from('enrollments')
    .select('id, term')
    .eq('class_id', classId)
    .neq('student_no', excludeStudentNo)
    .order('seat_no', { ascending: true });
  // 同一個學期優先，找不到再用另一個學期；最多試前幾位，避免整班掃一遍
  const sorted = [...(mates ?? [])].sort((a: any, b: any) => Number(b.term === preferTerm) - Number(a.term === preferTerm));
  for (const term of [preferTerm, ...TERMS.filter((t) => t !== preferTerm)]) {
    for (const m of sorted.filter((r: any) => r.term === term).slice(0, 5)) {
      const block = await buildTermBlock((m as any).id, cache);
      if (block?.ready && hasScores(block)) return block;
    }
  }
  return null;
}

export async function getReportCardResult(
  enrollmentId: string,
  cache?: ReportCardCache,
  options: { sample?: boolean } = {}
): Promise<ReportCardResult> {
  const { data: enrollment } = await supabaseAdmin
    .from('enrollments')
    .select('id, seat_no, term, student_no, class_id, students(student_no, name), classes(id, class_name, grade_level, academic_year, homeroom_teacher_id)')
    .eq('id', enrollmentId)
    .single();

  if (!enrollment) {
    return { ready: false, studentNo: '', studentName: '', reason: '查無此學生的學籍資料' };
  }

  const student = (enrollment as any).students;
  const cls = (enrollment as any).classes;
  const studentNo = student?.student_no ?? '';
  const studentName = student?.name ?? '';

  // 改成「只要期中/期末/平時至少有一項鎖定」就先讓成績單可以產出（已鎖定的部分
  // 正常顯示，還沒鎖定的部分維持空白——見 buildTermBlock 的說明），對應這次反映
  // 「'期中'、'期末'、'平時'沒有個人的列印，只有在'全部'時能印成績單」。
  // 三項都還沒有任何一項鎖定時，才真的沒有東西可以印，這時才擋下來並說明原因。
  // 「是否任一項已鎖定」「同學年另一個學期的學籍」「導師評語」「封面說明頁資料」
  // 彼此沒有相依，同時送出；不可印時（沒有任何鎖定）直接丟掉其餘結果。
  // 找同一個學生、同一個學年度的另一個學期學籍（可能還不存在——下學期還沒開始就是這樣）。
  const [anyLockedRes, siblingRes, remarkRes, policy] = await Promise.all([
    supabaseAdmin.rpc('report_card_any_locked', { p_enrollment_id: enrollmentId }),
    supabaseAdmin
      .from('enrollments')
      .select('id, term, classes!inner(academic_year)')
      .eq('student_no', studentNo)
      .eq('classes.academic_year', cls.academic_year),
    supabaseAdmin.from('student_remarks').select('comment').eq('enrollment_id', enrollmentId).maybeSingle(),
    // 成績單「外頁」資料全部從資料庫現有設定抓，見 buildPolicySummary()
    buildPolicySummary(cls.academic_year, enrollment.term, cls.grade_level, cache),
  ]);
  // 改成「只要期中/期末/平時至少有一項鎖定」就先讓成績單可以產出（已鎖定的部分
  // 正常顯示，未鎖定的維持空白）；三項都沒鎖定才真的沒有東西可以印。
  if (!anyLockedRes.data && !options.sample) {
    return { ready: false, studentNo, studentName, reason: '期中考／期末考／平時分尚未有任一項鎖定，目前沒有已完成的成績可以列印' };
  }
  const siblingEnrollments = siblingRes.data;

  const enrollmentIdByTerm: Record<string, string> = {};
  (siblingEnrollments ?? []).forEach((r: any) => {
    enrollmentIdByTerm[r.term] = r.id;
  });

  const [springBlock, fallBlock] = await Promise.all(
    TERMS.map((t) => (enrollmentIdByTerm[t] ? buildTermBlock(enrollmentIdByTerm[t], cache, !!options.sample) : Promise.resolve(null)))
  );
  const termBlocks: Record<(typeof TERMS)[number], TermBlock | null> = {
    上學期: springBlock,
    下學期: fallBlock,
  };

  let currentTerm = enrollment.term;
  if (options.sample) {
    const sampleCache = cache ?? createReportCardCache();
    for (const t of TERMS) {
      if (hasScores(termBlocks[t])) continue;
      const borrowed = await findSampleBlock((enrollment as any).class_id, studentNo, t, sampleCache);
      if (borrowed) termBlocks[t] = borrowed;
    }
    if (termBlocks['下學期']) currentTerm = '下學期'; // 樣張一律看「兩學期都有」的下學期版面
  }

  const remarkRow = remarkRes.data;

  return {
    ready: true,
    studentNo,
    studentName,
    data: {
      school: SCHOOL_NAME,
      academicYear: cls.academic_year,
      currentTerm,
      sample: !!options.sample,
      gradeLevel: cls.grade_level,
      className: cls.class_name,
      studentNo,
      studentName,
      seatNo: enrollment.seat_no,
      terms: termBlocks,
      remark: remarkRow?.comment ?? '',
      printedAt: new Date().toISOString(),
      policy,
    },
  };
}

// 成績單封面說明頁用的動態資料：獎懲點數（conduct_point_defaults）、學業成績佔比
// （grading_rules）、出缺席比重與扣分點數（curriculum 的「全勤／出缺席」科目 +
// conduct_point_defaults）。任何一組資料庫裡查不到時，對應欄位維持 null，封面頁
// 那一行就不印出來，不會印出「undefined」或錯誤的假數字。
async function buildPolicySummary(academicYear: number, term: string, gradeLevel: string, cache?: ReportCardCache) {
  const [conductRes, gradingRes, attCurRes] = await Promise.all([
    memo(cache, 'cpd', () => supabaseAdmin.from('conduct_point_defaults').select('item, points')),
    memo(cache, `gr:${academicYear}:${term}`, () =>
      supabaseAdmin
        .from('grading_rules')
        .select('midterm_weight, final_weight, daily_weight')
        .eq('academic_year', academicYear)
        .eq('term', term)
        .maybeSingle()
    ),
    memo(cache, `attcur:${academicYear}:${term}:${gradeLevel}`, () =>
      supabaseAdmin
        .from('curriculum')
        .select('subject, weight')
        .eq('academic_year', academicYear)
        .eq('term', term)
        .eq('grade_level', gradeLevel)
        .in('subject', ['全勤', '出缺席'])
        .gt('weight', 0)
        .order('subject', { ascending: false }) // 「出缺席」優先於「全勤」，跟 sql/48 的防呆邏輯一致
        .limit(1)
        .maybeSingle()
    ),
  ]);
  const conductMap: Record<string, number> = {};
  (conductRes.data ?? []).forEach((r: any) => (conductMap[r.item] = Number(r.points)));
  const gradingRow = gradingRes.data;
  const attendanceCurriculum = attCurRes.data;
  const attendanceWeight = attendanceCurriculum ? Number(attendanceCurriculum.weight) : null;

  // 每一項換算成「最終影響總分的百分比」＝原始分數 × 出缺席比重，跟成績單「學業
  // 平均」欄位實際採用的公式（sql/48fix_attendance_score_formula.sql）一致，這裡
  // 印出來的百分比數字，跟真正拿去算總分的邏輯保證是同一套。
  // 【2026-08-21 修正】attendanceWeight 本身已經是小數（例如3%存成0.03），
  // rawScore × attendanceWeight 這一步算出來就已經是「百分比點數」本身
  // （例如 100 × 0.03 = 3，意思是「+3個百分點」），不需要再乘一次100——上一輪
  // 這裡多乘了一次100，導致全勤印成「+300%」而不是「+3%」，曠課等其餘幾項因為
  // 數字本身很小（-0.1、-0.02...），多乘100後的視覺落差沒那麼誇張，比較不容易
  // 一眼看出來，這輪你比對「全勤」那一項才抓到。
  const attendanceItem = (name: string, rawScore: number | null) => ({
    name,
    rawScore,
    percentOfTotal: rawScore !== null && attendanceWeight !== null ? rawScore * attendanceWeight : null,
  });

  return {
    conduct: {
      merit1: conductMap['嘉獎'] ?? null,
      demerit1: conductMap['警告'] ?? null,
      merit3: conductMap['小功'] ?? null,
      demerit3: conductMap['小過'] ?? null,
      merit9: conductMap['大功'] ?? null,
      demerit9: conductMap['大過'] ?? null,
    },
    academicWeights: {
      midterm: gradingRow ? Number(gradingRow.midterm_weight) * 100 : null,
      final: gradingRow ? Number(gradingRow.final_weight) * 100 : null,
      daily: gradingRow ? Number(gradingRow.daily_weight) * 100 : null,
    },
    attendanceWeightPercent: attendanceWeight !== null ? attendanceWeight * 100 : null,
    attendance: [
      attendanceItem('全勤', 100),
      attendanceItem('曠課', conductMap['曠課'] ?? null),
      attendanceItem('遲到', conductMap['遲到'] ?? null),
      attendanceItem('事假', conductMap['事假'] ?? null),
      attendanceItem('病假', conductMap['病假'] ?? null),
      attendanceItem('公假', conductMap['公假'] ?? null),
    ],
  };
}
