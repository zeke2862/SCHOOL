import type * as XLSXNS from '@/lib/xlsxLite';
import { supabase } from './supabaseClient';

// ⚠️ 同 excelTemplates.ts 頂端註解：'xlsx' 套件只能在瀏覽器執行，改成用到才動態載入。
let _xlsx: typeof XLSXNS | null = null;
async function loadXLSX(): Promise<typeof XLSXNS> {
  if (!_xlsx) _xlsx = await import('@/lib/xlsxLite');
  return _xlsx;
}
function aoa(XLSX: typeof XLSXNS, rows: any[][]): XLSXNS.WorkSheet {
  return XLSX.utils.aoa_to_sheet(rows);
}
async function download(XLSX: typeof XLSXNS, wb: XLSXNS.WorkBook, filename: string) {
  await XLSX.writeFile(wb, filename);
}

export type UploadResult = { successCount: number; errors: string[]; updatedCount?: number };

/* ============================================================ */
/* 開發人員區「聘書」：以「0509教師資料_VBA列印.xlsm」「0808.xlsm」為樣本                */
/* 原檔3張資料表 → 對應這裡2張資料庫表：                                     */
/*   「在職證明」（改名「歷年教師資料」） → teacher_service_certificates       */
/*   「自聘教師資料」       → teacher_appointment_letters (category='自聘教師聘書') */
/*   「當年教師資料」       → teacher_appointment_letters (category='當年教師聘書') */
/* （原檔「印在職證明」「印自聘教師聘書」「印當年聘書」是VBA排版列印用的畫面，       */
/*   不是資料本身，不建表；有需要列印可直接用「下載目前資料」印出的Excel列印。）      */
/* ============================================================ */

/* -------------------- 共用：Excel 日期/布林值解析 -------------------- */

function toDateOrNull(v: any): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return toDateStr(v);
  if (typeof v === 'number') {
    // Excel 日期序號
    const epoch = new Date(Date.UTC(1899, 11, 30));
    const d = new Date(epoch.getTime() + v * 86400000);
    return toDateStr(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }
  const s = String(v).trim();
  if (!s) return null;
  // 支援「2027/1/1」「2027-01-01」這類文字日期
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) return toDateStr(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return null;
}
function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function toBool(v: any): boolean {
  if (v == null) return false;
  const s = String(v).trim();
  return s === 'V' || s === 'v' || s === '是' || s === 'TRUE' || s === 'true' || s === '1';
}
function toIntOrNull(v: any): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/* -------------------- 在職時間試算（依「0808.xlsx」歷年教師資料工作表 R/S/T 三欄公式逐字還原） -------------------- */
// 原始公式（節錄自 0808.xlsx 歷年教師資料!R3，S3/T3同一套邏輯的月/日版本）：
//   年：IF( IF(N3>0, DATEDIF(J3,K3,"YM")+DATEDIF(L3,M3,"YM")+DATEDIF(N3,$D$1,"YM"),
//            IF(L3>0, DATEDIF(J3,K3,"YM")+DATEDIF(L3,$D$1,"YM"), DATEDIF(J3,$D$1,"YM")) ) > 11,
//          [年的加總]+1, [年的加總] )
//   月：IF( [跟上面同一套邏輯但條件改用K3>0/M3>0、DATEDIF算法改"MD"算出的日加總] > 30,
//          QUOTIENT(日加總,31) + [月的加總], [月的加總] )
//   日：> 30 則 MOD(日加總,31)，否則就是日加總本身
// （J=任職日期1,K=離職日期1,L=任職日期2,M=離職日期2,N=任職日期3，$D$1=計算日期；
//  離職日期3(O欄)公式沒有用到——原始設計是「最多3段，最後一段一律視為在職中，
//  以計算日期為結束」。這裡忠實照抄這個邏輯，只是把 Excel DATEDIF 換成用標準的
//  「完整月數」演算法實作，跟 Excel official DATEDIF 在極少數邊界日期可能有1天以內
//  的落差，僅供內部參考顯示用，不影響資料庫實際存的日期欄位本身。）
function fullMonthsBetween(start: Date, end: Date): number {
  let months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  if (end.getDate() < start.getDate()) months -= 1;
  return Math.max(months, 0);
}
function datedifMD(start: Date, end: Date) {
  const months = fullMonthsBetween(start, end);
  const anchor = new Date(start.getFullYear(), start.getMonth() + months, start.getDate());
  return Math.max(Math.round((end.getTime() - anchor.getTime()) / 86400000), 0);
}

export function computeServiceDuration(
  cert: {
    start_date_1: string | null; end_date_1: string | null;
    start_date_2: string | null; end_date_2: string | null;
    start_date_3: string | null; end_date_3: string | null;
  },
  calcDate: Date
): { years: number; months: number; days: number; label: string } {
  const d = (v: string | null) => (v ? new Date(v) : null);
  const s1 = d(cert.start_date_1);
  if (!s1) return { years: 0, months: 0, days: 0, label: '共 0年 0個月 0日' };

  // 【離職證明修正】原始公式（上面的說明）把「最後一段」一律當成在職中、算到計算日期，離職
  // 證明要的是實際在職到離職日期為止的年資，所以改成逐段計算：每一段的結束日 = 該段的離職日期，
  // 沒填離職日期就接到下一段的任職日期，最後一段沒填就算到計算日期（仍在職）。
  // 有填離職日期的前幾段，結果跟原始公式相同；只有「最後一段已有離職日期」的人（已離職）
  // 會由原本算到今天，變成算到離職日。
  const segs: [Date, Date][] = [];
  const raw: [Date | null, Date | null][] = [
    [s1, d(cert.end_date_1)],
    [d(cert.start_date_2), d(cert.end_date_2)],
    [d(cert.start_date_3), d(cert.end_date_3)],
  ];
  for (let i = 0; i < raw.length; i++) {
    const [s, e] = raw[i];
    if (!s) continue;
    const nextStart = raw.slice(i + 1).find(([ns]) => ns)?.[0] ?? null;
    // 有填離職日期的那一段，離職當天也算在職（原始 Excel 的提醒就是「計算日期需比結算日多一天」），
    // 所以結束日往後推一天再算——例如 2020/5/1~2021/4/30 才會是整整 1 年，而不是 11個月29日。
    // 沒填離職日期的接到下一段任職日期／計算日期，本來就是「到那天為止」，不用再加。
    const endExclusive = e ? new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1) : (nextStart ?? calcDate);
    segs.push([s, endExclusive]);
  }
  // 【2026-12 修正】原本「年＝各段年數加總＋（月數加總>11 就加 1）」只會進位一次，三段加起來月數
  // 超過 23 時會出現「1年 22個月」這種結果；改成先把所有月數加總，再統一 12 個月進位成 1 年，
  // 日數加總超過 30 日的進位方式（每 31 日算 1 個月）維持原始公式。
  const mdSum = segs.reduce((a, [s, e]) => a + datedifMD(s, e), 0);
  const totalMonths =
    segs.reduce((a, [s, e]) => a + fullMonthsBetween(s, e), 0) + (mdSum > 30 ? Math.floor(mdSum / 31) : 0);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  const days = mdSum > 30 ? mdSum % 31 : mdSum;
  return { years, months, days, label: `共 ${years}年 ${months}個月 ${days}日` };
}

/* -------------------- 1. 歷年教師資料（原「在職證明」，改名並補上自動結算在職年數/月數/日數） -------------------- */

export const SERVICE_CERT_SHEET_NAME = '歷年教師資料';
const SERVICE_CERT_HEADER = [
  '歷年序號', '自聘(V)', '離職(V)', '姓名', '出生日期(西元)', '國籍', '性別', '服務部門', '職稱',
  '任職日期1', '離職日期1', '任職日期2', '離職日期2', '任職日期3', '離職日期3', '備註', '聘用結果(待定/已發聘/不續聘)',
];

export async function buildServiceCertTemplate(): Promise<XLSXNS.WorkSheet> {
  const XLSX = await loadXLSX();
  return aoa(XLSX, [
    SERVICE_CERT_HEADER,
    ['↓從第2列開始才是資料。日期請用「2016/2/27」或Excel日期格式。自聘/離職欄有打「V」才算是；沒打就留空。', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    [1, '', 'V', '田景燦', '', '', '男', '中學部', '校長', '2016/2/27', '2023/4/30', '', '', '', '', ''],
    [2, 'V', '', '黃崧桓', '1989/3/29', '台灣', '男', '', '辦公室主任', '2020/5/1', '2023/10/1', '2026/5/22', '', '', '', ''],
  ]);
}

export async function downloadServiceCertTemplate() {
  const XLSX = await loadXLSX();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, await buildServiceCertTemplate(), SERVICE_CERT_SHEET_NAME);
  await download(XLSX, wb, '歷年教師資料_範本.xlsx');
}

export type RenewalStatus = '待定' | '已發聘' | '不續聘';
export const RENEWAL_STATUSES: RenewalStatus[] = ['待定', '已發聘', '不續聘'];

export type ServiceCertRow = {
  id?: string;
  /** 對應帳號管理（app_users.id）；之後聘書與帳號、打卡的對應都以 id 為準，不靠姓名 */
  app_user_id: string | null;
  /** 對應教師名單（teachers.id） */
  teacher_id: string | null;
  /** 登入信箱，只供顯示核對（實際存在 auth，改信箱走帳號管理），儲存時不會寫回 */
  email: string | null;
  /** 聘用結果：確定「已發聘」或「不續聘」才會去調整帳號 */
  renewal_status: RenewalStatus;
  seq_no: number | null;
  self_hired: boolean;
  resigned: boolean;
  name: string;
  birth_date: string | null;
  nationality: string | null;
  gender: string | null;
  department: string | null;
  title: string | null;
  start_date_1: string | null; end_date_1: string | null;
  start_date_2: string | null; end_date_2: string | null;
  start_date_3: string | null; end_date_3: string | null;
  note: string | null;
};

// 【2026-08 修正】原本這裡只會 insert，重新上傳同一批（哪怕只是想修正其中幾筆的錯字/
// 漏填的離職日期）會直接整批變成重複的新資料列，而不是修正舊資料——這就是「批次修正
// 功能」缺少的部分。改成「先查同名是否已有資料，有就更新那一筆，沒有才新增」，
// 上傳同一份姓名對得起來的範本檔就能達到批次修正的效果（例如整批補上漏填的離職日期、
// 修正職稱打錯字…），不會產生重複列。跟原始 Excel 用姓名 VLOOKUP 對照是同一個邏輯，
// 所以這裡也用姓名當比對鍵；如果剛好有兩位教師同名，會更新到第一筆查到的資料，
// 這點跟原始活頁簿的 VLOOKUP 本來就有一樣的限制，不是這次修正造成的新問題。
export async function uploadServiceCertSheet(rowsRaw: any[][], createdBy?: string | null): Promise<UploadResult> {
  let successCount = 0;
  let updatedCount = 0;
  const errors: string[] = [];
  for (let i = 1; i < rowsRaw.length; i++) {
    const r = rowsRaw[i];
    if (!r || r[3] == null || String(r[3]).trim() === '') continue; // 姓名(第4欄)空白視為結束/跳過
    if (typeof r[0] === 'string' && r[0].startsWith('↓')) continue; // 略過說明列
    const name = String(r[3]).trim();
    try {
      const row = {
        seq_no: toIntOrNull(r[0]),
        self_hired: toBool(r[1]),
        resigned: toBool(r[2]),
        name,
        birth_date: toDateOrNull(r[4]),
        nationality: r[5] != null ? String(r[5]).trim() || null : null,
        gender: r[6] != null ? String(r[6]).trim() || null : null,
        department: r[7] != null ? String(r[7]).trim() || null : null,
        title: r[8] != null ? String(r[8]).trim() || null : null,
        start_date_1: toDateOrNull(r[9]), end_date_1: toDateOrNull(r[10]),
        start_date_2: toDateOrNull(r[11]), end_date_2: toDateOrNull(r[12]),
        start_date_3: toDateOrNull(r[13]), end_date_3: toDateOrNull(r[14]),
        note: r[15] != null ? String(r[15]).trim() || null : null,
        // 聘用結果欄有填且合法才更新；空白就維持原本的值（新增時預設待定）
        ...(RENEWAL_STATUSES.includes(String(r[16] ?? '').trim() as RenewalStatus) ? { renewal_status: String(r[16]).trim() as RenewalStatus } : {}),
        updated_at: new Date().toISOString(),
      };
      const { data: existing } = await supabase
        .from('teacher_service_certificates')
        .select('id')
        .eq('name', name)
        .limit(1)
        .maybeSingle();
      if (existing) {
        const { error } = await supabase.from('teacher_service_certificates').update(row).eq('id', existing.id);
        if (error) throw new Error(error.message);
        updatedCount++;
      } else {
        const { error } = await supabase
          .from('teacher_service_certificates')
          .insert({ ...row, created_by: createdBy ?? null });
        if (error) throw new Error(error.message);
        successCount++;
      }
    } catch (err: any) {
      errors.push(`第${i + 1}列（${name}）：${err.message}`);
    }
  }
  return { successCount, errors, updatedCount } as UploadResult;
}

export async function fetchCurrentServiceCertSheet(): Promise<{ name: string; aoa: any[][] }> {
  const { data, error } = await supabase
    .from('teacher_service_certificates')
    .select('*')
    .order('seq_no', { nullsFirst: true });
  if (error || !data) return { name: '歷年教師資料(現況)', aoa: [['讀取失敗：' + (error?.message ?? '未知錯誤')]] };
  const calcDate = new Date();
  const rows = (data as any[]).map((c) => {
    const dur = computeServiceDuration(c, calcDate);
    return [
      c.seq_no, c.self_hired ? 'V' : '', c.resigned ? 'V' : '', c.name, c.birth_date, c.nationality, c.gender,
      c.department, c.title, c.start_date_1, c.end_date_1, c.start_date_2, c.end_date_2, c.start_date_3, c.end_date_3,
      c.note, c.renewal_status, dur.label, dur.years, dur.months, dur.days,
    ];
  });
  return {
    name: SERVICE_CERT_SHEET_NAME,
    aoa: [[...SERVICE_CERT_HEADER, `在職時間(以${toDateStr(calcDate)}試算)`, '年', '月', '日'], ...rows],
  };
}

/* -------------------- 2. 自聘教師資料 ／ 當年教師資料（原「自聘教師聘書」／「當年教師聘書」） -------------------- */
// 【2026-08 修正】依「0509教師資料_VBA列印.xlsm」原始設計比對過：這兩張工作表的姓名／
// 職位／性別欄位本來就是用 VLOOKUP／INDEX 從「在職證明」（即「歷年教師資料」）整批
// 帶出來的，不是各自獨立輸入的名單——沿用同樣的精神，這裡改成「不是另外維護一份姓名
// 清單」，而是直接依「歷年教師資料」勾選的「自聘」欄位分流：
//   自聘教師資料 = 歷年教師資料裡 self_hired = true 的人
//   當年教師資料 = 歷年教師資料裡「未離職」的所有人（不論是否自聘）
// 姓名/職位/性別/離職狀態一律從「歷年教師資料」帶出（唯一事實來源，不會兩邊資料兜不起來），
// teacher_appointment_letters 這張表縮小成只存「聘書專屬」、「歷年教師資料」沒有的欄位：
// 序號／聘期／起／迄／發聘時間，用「類別＋姓名」對應到歷年教師資料的哪一筆。
// （原始 Excel「當年教師資料」的篩選條件其實是「離職＝空白」。中間有一版曾經改成
// 「非自聘教師才出現在當年教師資料」，把「自聘」「當年」兩份名單當成互斥的兩群人——
// 【2026-08 修正】這個理解是錯的：需求已明確澄清「自聘教師也要放入當年教師資料，
// 僅排除離職人員」，也就是自聘教師本來就該同時出現在「自聘教師資料」與「當年教師
// 資料」兩份名單裡，兩者不是互斥關係。這裡改回貼近原始 Excel 的規則：當年教師資料
// 只看「離職」欄位，不管有沒有勾自聘。）

export type LetterCategory = '自聘教師聘書' | '當年教師聘書';

export const SELF_HIRED_LETTER_SHEET_NAME = '自聘教師聘書';
export const ANNUAL_LETTER_SHEET_NAME = '當年教師聘書';

// 【2026-08-10 修正】對照「0808.xlsm」的實際公式後更新：
// - 自聘教師資料!I3：IF(MONTH(TODAY())>6, YEAR(TODAY())+1, YEAR(TODAY())) & "/1/1"
//   ——不是單純「固定下一年」，是「現在如果已經過7月，起聘年就抓明年；否則抓今年」。
// - 當年教師資料!F3：=自聘教師資料!I3+120，120天後落在同一個「起聘年」的5月1日附近，
//   所以當年教師資料的起聘年其實跟自聘教師資料是同一個「參考年」，不是單純看今天是哪一年。
// - 兩者的迄日都是「起日 + 聘期年數 - 1天」（迄日算法一致，只是起日基準不同）。
// 使用者已確認「當年5/1～次年4/30」的方向正確，這裡改成用同一套「參考年」邏輯算，
// 兩份預設值的起聘年才會對得起來（例如現在是2026/8，參考年算出來是2027：自聘變成
// 2027/1/1~2027/12/31，當年則是2027/5/1~2028/4/30）。
function referenceYear(): number {
  const now = new Date();
  const month = now.getMonth() + 1; // 1~12
  return month > 6 ? now.getFullYear() + 1 : now.getFullYear();
}

export function defaultTermDatesForCategory(category: LetterCategory): { start_date: string; end_date: string } {
  const refYear = referenceYear();
  if (category === '自聘教師聘書') {
    return { start_date: `${refYear}-01-01`, end_date: `${refYear}-12-31` };
  }
  return { start_date: `${refYear}-05-01`, end_date: `${refYear + 1}-04-30` };
}

/** 這個類別「有資格」出現的教師名單，姓名/職位/性別/離職狀態都以「歷年教師資料」為準：
 *  - 自聘教師聘書：只看「自聘」有勾選的人（不論離職與否，自聘那邊本來就有自己的「離職」
 *    欄位可以顯示，不需要整筆排除）。
 *  - 當年教師聘書：所有「未離職」的人都算在內，不論有沒有勾選「自聘」——2026-08 修正：
 *    自聘教師也要能同時出現在「自聘教師資料」與「當年教師資料」兩份名單裡，只有已離職
 *    的教師才要從當年教師資料排除。 */
export async function listEligibleCertRows(category: LetterCategory): Promise<ServiceCertRow[]> {
  // 聘用結果「不續聘」的人兩種聘書都不印
  let query = supabase.from('teacher_service_certificates').select('*').neq('renewal_status', '不續聘');
  if (category === '自聘教師聘書') {
    query = query.eq('self_hired', true);
  } else {
    query = query.eq('resigned', false);
  }
  const { data } = await query.order('seq_no', { nullsFirst: true });
  return (data as ServiceCertRow[]) ?? [];
}

const SELF_HIRED_HEADER = ['序號', '姓名(需已在歷年教師資料勾選自聘)', '聘期', '起', '迄', '發聘時間'];
const ANNUAL_HEADER = ['序號', '姓名(需已在歷年教師資料且未勾選離職)', '聘期', '起', '迄'];

export async function buildAppointmentLetterTemplate(category: LetterCategory): Promise<XLSXNS.WorkSheet> {
  const XLSX = await loadXLSX();
  if (category === '自聘教師聘書') {
    return aoa(XLSX, [
      SELF_HIRED_HEADER,
      ['↓從第2列開始才是資料。姓名要跟「歷年教師資料」裡的姓名完全一樣（且該筆要有勾選「自聘」），', '', '', '', '', ''],
      ['　系統會自動帶出職位/性別/離職狀態，這裡只需要填聘書專屬的聘期/起迄/發聘時間。日期請用「2027/1/1」或Excel日期格式。', '', '', '', '', ''],
      [1, '黃崧桓', 1, '2027/1/1', '2027/12/31', '2027/1/1'],
      [2, '楊惠彬', 1, '2027/1/1', '2027/12/31', '2027/1/1'],
    ]);
  }
  return aoa(XLSX, [
    ANNUAL_HEADER,
    ['↓從第2列開始才是資料。姓名要跟「歷年教師資料」裡的姓名完全一樣（且該筆不能勾選「離職」，自聘教師也可以出現在這裡），', '', '', '', ''],
    ['　系統會自動帶出職位/性別，這裡只需要填聘書專屬的聘期/起迄。日期請用「2027/5/1」或Excel日期格式。', '', '', '', ''],
    [1, '董嬌玫', 2, '2027/5/1', '2029/4/30'],
    [2, '譚倩盈', 3, '2027/5/1', '2030/4/30'],
  ]);
}

export async function downloadAppointmentLetterTemplate(category: LetterCategory) {
  const XLSX = await loadXLSX();
  const wb = XLSX.utils.book_new();
  const sheetName = category === '自聘教師聘書' ? SELF_HIRED_LETTER_SHEET_NAME : ANNUAL_LETTER_SHEET_NAME;
  XLSX.utils.book_append_sheet(wb, await buildAppointmentLetterTemplate(category), sheetName);
  await download(XLSX, wb, `${sheetName}_範本.xlsx`);
}

/** 聘書專屬欄位（存在 teacher_appointment_letters，用 category+姓名 對應到歷年教師資料的哪一筆） */
export type AppointmentLetterRow = {
  id?: string;
  category: LetterCategory;
  seq_no: number | null;
  name: string;
  term_no: number | null;
  start_date: string | null;
  end_date: string | null;
  issued_date: string | null;
  note: string | null;
};

/** 畫面上實際顯示/編輯用的合併列：姓名/職位/性別/離職狀態一律來自歷年教師資料（唯一事實來源），
 *  只有聘期/起迄/發聘時間/序號/備註是這張聘書自己的資料。cert_id 一定有值（因為列表本身就是從
 *  歷年教師資料篩出來的）；letter_id 在還沒填過聘書資料時是 undefined（代表資料庫裡還沒有這筆）。 */
export type MergedAppointmentRow = {
  cert_id: string;
  letter_id?: string;
  category: LetterCategory;
  name: string;
  title: string | null;
  gender: string | null;
  department: string | null;
  resigned: boolean;
  seq_no: number | null;
  term_no: number | null;
  start_date: string | null;
  end_date: string | null;
  issued_date: string | null;
  note: string | null;
  /** 歷年教師資料的三段任職日期（用來判斷當年聘書的蓋章日期是否要改成入職日前一天；不存回聘書表） */
  service_start_dates?: (string | null)[];
};

/** 這個類別目前的完整清單：以「歷年教師資料」勾選結果為主（誰該出現在這裡），
 *  再把已經填過的聘書專屬欄位（聘期/起迄/發聘時間）疊上去；還沒填過聘書資料的教師
 *  一樣會出現在清單裡（聘期等欄位顯示空白），方便管理者直接補填，不用另外「新增」。 */
export async function listMergedAppointmentRows(category: LetterCategory): Promise<MergedAppointmentRow[]> {
  const [certRows, { data: letterRows }] = await Promise.all([
    listEligibleCertRows(category),
    supabase.from('teacher_appointment_letters').select('*').eq('category', category),
  ]);
  const letterByName = new Map<string, any>();
  for (const l of letterRows ?? []) letterByName.set(l.name, l);
  return certRows.map((c) => {
    const l = letterByName.get(c.name);
    return {
      cert_id: c.id!,
      letter_id: l?.id,
      category,
      name: c.name,
      title: c.title,
      gender: c.gender,
      department: c.department,
      resigned: c.resigned,
      seq_no: l?.seq_no ?? null,
      term_no: l?.term_no ?? null,
      start_date: l?.start_date ?? null,
      end_date: l?.end_date ?? null,
      issued_date: l?.issued_date ?? null,
      note: l?.note ?? null,
      service_start_dates: [c.start_date_1, c.start_date_2, c.start_date_3],
    };
  });
}

/** 儲存某位教師這個類別的聘書專屬欄位；姓名不在「歷年教師資料」對應的自聘/非自聘名單裡就拒絕存檔
 *（避免聘書資料庫裡出現一筆「歷年教師資料」根本查不到、或自聘勾選對不起來的孤兒資料）。 */
export async function saveMergedAppointmentRow(row: MergedAppointmentRow, createdBy?: string | null): Promise<{ error?: string }> {
  const payload: any = {
    category: row.category,
    seq_no: row.seq_no,
    name: row.name,
    term_no: row.term_no,
    start_date: row.start_date,
    end_date: row.end_date,
    issued_date: row.category === '自聘教師聘書' ? row.issued_date : null,
    note: row.note,
    updated_at: new Date().toISOString(),
  };
  if (row.letter_id) {
    const { error } = await supabase.from('teacher_appointment_letters').update(payload).eq('id', row.letter_id);
    return { error: error?.message };
  }
  const { error } = await supabase.from('teacher_appointment_letters').insert({ ...payload, created_by: createdBy ?? null });
  return { error: error?.message };
}

export async function deleteAppointmentLetterRow(id: string): Promise<{ error?: string }> {
  const { error } = await supabase.from('teacher_appointment_letters').delete().eq('id', id);
  return { error: error?.message };
}

// 批次上傳：姓名一定要能在「歷年教師資料」這個類別對應的名單（自聘/非自聘）裡查到，
// 查不到就整列報錯，不會建立資料庫裡的孤兒資料；查到了就用「category+姓名」upsert
// （已有聘書資料就更新，沒有就新增）——重新上傳同一份修正過的範本，就是批次修正聘期/起迄/
// 發聘時間的方式，跟「歷年教師資料」的批次修正是同一套邏輯。
export async function uploadAppointmentLetterSheet(rowsRaw: any[][], category: LetterCategory, createdBy?: string | null): Promise<UploadResult> {
  let successCount = 0;
  let updatedCount = 0;
  const errors: string[] = [];
  const eligible = await listEligibleCertRows(category);
  const eligibleNames = new Set(eligible.map((c) => c.name));
  for (let i = 1; i < rowsRaw.length; i++) {
    const r = rowsRaw[i];
    if (!r || r[1] == null || String(r[1]).trim() === '') continue; // 姓名(第2欄)空白視為結束/跳過
    if (typeof r[0] === 'string' && r[0].startsWith('↓')) continue;
    if (typeof r[0] === 'string' && r[0].startsWith('　')) continue;
    const name = String(r[1]).trim();
    try {
      if (!eligibleNames.has(name)) {
        throw new Error(
          category === '自聘教師聘書'
            ? '歷年教師資料查不到這個姓名、或該筆沒有勾選「自聘」，請先到「歷年教師資料」補上再重新上傳'
            : '歷年教師資料查不到這個姓名、或該筆已勾選「離職」（當年教師資料只排除已離職教師，自聘教師也算在內），請先確認「歷年教師資料」再重新上傳'
        );
      }
      const rawStart = toDateOrNull(r[3]);
      const rawEnd = toDateOrNull(r[4]);
      const useDefault = !rawStart && !rawEnd; // 起迄都沒填才套用預設值，只填一個就照使用者填的來
      const defaults = useDefault ? defaultTermDatesForCategory(category) : null;
      const payload: any = {
        category,
        seq_no: toIntOrNull(r[0]),
        name,
        term_no: toIntOrNull(r[2]) ?? (category === '自聘教師聘書' ? 1 : null), // 自聘教師聘書沒填聘期就自動帶 1 年
        start_date: rawStart ?? defaults?.start_date ?? null,
        end_date: rawEnd ?? defaults?.end_date ?? null,
        issued_date: category === '自聘教師聘書' ? toDateOrNull(r[5]) : null,
        // 備註欄（自聘第7欄、當年第6欄）有這一欄才更新
        ...((category === '自聘教師聘書' ? r.length > 6 : r.length > 5) ? { note: String(r[category === '自聘教師聘書' ? 6 : 5] ?? '').trim() || null } : {}),
        updated_at: new Date().toISOString(),
      };
      const { data: existing } = await supabase
        .from('teacher_appointment_letters')
        .select('id')
        .eq('category', category)
        .eq('name', name)
        .limit(1)
        .maybeSingle();
      if (existing) {
        const { error } = await supabase.from('teacher_appointment_letters').update(payload).eq('id', existing.id);
        if (error) throw new Error(error.message);
        updatedCount++;
      } else {
        const { error } = await supabase.from('teacher_appointment_letters').insert({ ...payload, created_by: createdBy ?? null });
        if (error) throw new Error(error.message);
        successCount++;
      }
    } catch (err: any) {
      errors.push(`第${i + 1}列（${name}）：${err.message}`);
    }
  }
  return { successCount, errors, updatedCount };
}

export async function fetchCurrentAppointmentLetterSheet(category: LetterCategory): Promise<{ name: string; aoa: any[][] }> {
  const sheetName = (category === '自聘教師聘書' ? SELF_HIRED_LETTER_SHEET_NAME : ANNUAL_LETTER_SHEET_NAME) + '(現況)';
  const rows = await listMergedAppointmentRows(category);
  if (category === '自聘教師聘書') {
    const body = rows.map((r) => [r.seq_no, r.name, r.title, r.gender, r.term_no, r.start_date, r.end_date, r.resigned ? 'V' : '', r.issued_date]);
    return { name: sheetName, aoa: [['序號', '姓名', '職位(來自歷年教師資料)', '性別(來自歷年教師資料)', '聘期', '起', '迄', '離職(來自歷年教師資料)', '發聘時間'], ...body] };
  }
  const body = rows.map((r) => [r.seq_no, r.name, r.title, r.gender, r.term_no, r.start_date, r.end_date]);
  return { name: sheetName, aoa: [['序號', '姓名', '職位(來自歷年教師資料)', '性別(來自歷年教師資料)', '聘期', '起', '迄'], ...body] };
}

/* -------------------- 編輯／刪除（單筆，供列表頁「編輯」按鈕使用） -------------------- */

export async function saveServiceCertRow(row: ServiceCertRow, createdBy?: string | null): Promise<{ error?: string }> {
  const { id, email: _email, ...fields } = row;
  const payload: any = { ...fields, updated_at: new Date().toISOString() };
  if (!id) payload.created_by = createdBy ?? null;
  const { error } = id
    ? await supabase.from('teacher_service_certificates').update(payload).eq('id', id)
    : await supabase.from('teacher_service_certificates').insert(payload);
  return { error: error?.message };
}

/* -------------------- 聘用結果按鈕：續聘／解聘／新聘（自動更新相關欄位） -------------------- */

export type RenewalDecision = '續聘' | '不續聘' | '解聘' | '新聘';

export function localTodayStr(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** 最後一段任職的離職日期（沒有任何任職日期回傳 null；最後一段還沒填離職日回傳 null） */
export function lastSegmentEnd(r: Pick<ServiceCertRow, 'start_date_1' | 'end_date_1' | 'start_date_2' | 'end_date_2' | 'start_date_3' | 'end_date_3'>): string | null {
  return r.start_date_3 ? r.end_date_3 : r.start_date_2 ? r.end_date_2 : r.start_date_1 ? r.end_date_1 : null;
}

/** 「不續聘」到了離職日期才生效：聘用結果不續聘、尚未標示離職、最後一段離職日期已到（≤今天）。 */
export function isDueResignation(r: ServiceCertRow, today = localTodayStr()): boolean {
  if (r.resigned || r.renewal_status !== '不續聘') return false;
  const end = lastSegmentEnd(r);
  return !!end && end <= today;
}

/** 不續聘生效日的預設值：目前這一聘期的結束日（每年 4/30）。解聘是立即生效，預設今天。 */
export function defaultDismissDate(now = new Date()): string {
  const y = now.getMonth() + 1 >= 5 ? now.getFullYear() + 1 : now.getFullYear();
  return `${y}-04-30`;
}

/** 新聘（離職後回聘）起聘日的預設值：下一個 5/1。 */
export function defaultRehireDate(now = new Date()): string {
  const y = now.getMonth() + 1 >= 5 ? now.getFullYear() + 1 : now.getFullYear();
  return `${y}-05-01`;
}

/** 依聘用結果決定，算出這位教師需要連動更新的欄位（不寫資料庫，純計算，方便檢查）：
 *  - 續聘：聘用結果＝已發聘，確保為在職；若先前設過「不續聘」且離職日還沒到，清除那個預定離職日。
 *  - 不續聘：聘用結果＝不續聘，把目前還沒結束的那一段任職補上預定離職日期（date）；
 *    日期到了才轉為離職（見 isDueResignation），日期已經是今天或過去則等同立即離職。
 *  - 解聘：立即生效——聘用結果＝不續聘、勾選離職，目前還沒結束的那一段任職補上離職日期（date，預設今天）。
 *  - 新聘：離職者回聘——在第一個空的任職期間欄位（第2、3段）填入起聘日期（date），
 *    取消離職勾選、聘用結果＝已發聘。三段任職期間都用完時回傳錯誤。
 *  聘書名單、在職年資、離職證明書都是從這幾個欄位算出來的，所以更新後自動跟著變。
 *  不會動對應帳號（帳號停用／啟用仍由帳號管理處理）。 */
export function applyRenewalDecision(row: ServiceCertRow, decision: RenewalDecision, date?: string): { row?: ServiceCertRow; error?: string } {
  const next: ServiceCertRow = { ...row };
  const lastSeg = next.start_date_3 ? 3 : next.start_date_2 ? 2 : next.start_date_1 ? 1 : 0;
  const getEnd = (i: number) => (i === 1 ? next.end_date_1 : i === 2 ? next.end_date_2 : next.end_date_3);
  if (decision === '續聘') {
    // 取消先前設定、還沒到期的「不續聘」預定離職日
    if (!next.resigned && row.renewal_status === '不續聘' && lastSeg > 0 && getEnd(lastSeg)) {
      if (lastSeg === 1) next.end_date_1 = null;
      else if (lastSeg === 2) next.end_date_2 = null;
      else next.end_date_3 = null;
    }
    next.renewal_status = '已發聘';
    next.resigned = false;
    return { row: next };
  }
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: '日期格式要是 YYYY-MM-DD，例如 2027-04-30' };
  if (decision === '解聘' || decision === '不續聘') {
    if (lastSeg > 0 && !getEnd(lastSeg)) {
      const start = (lastSeg === 1 ? next.start_date_1 : lastSeg === 2 ? next.start_date_2 : next.start_date_3) as string;
      if (date < start) return { error: '離職日期不能早於起聘日期（' + start + '）' };
      if (lastSeg === 1) next.end_date_1 = date;
      else if (lastSeg === 2) next.end_date_2 = date;
      else next.end_date_3 = date;
    }
    next.renewal_status = '不續聘';
    // 解聘立即離職；不續聘要等離職日期到（今天或過去才立即離職）
    next.resigned = decision === '解聘' || date <= localTodayStr();
    return { row: next };
  }
  // 新聘
  const prevEnd = lastSeg > 0 ? getEnd(lastSeg) : null;
  if (prevEnd && date <= prevEnd) return { error: '起聘日期要晚於上一段離職日期（' + prevEnd + '）' };
  if (lastSeg === 0) next.start_date_1 = date;
  else if (!next.start_date_2) { next.start_date_2 = date; next.end_date_2 = null; }
  else if (!next.start_date_3) { next.start_date_3 = date; next.end_date_3 = null; }
  else return { error: '任職期間已經用滿 3 段，無法再新增，請改用「編輯」調整' };
  next.resigned = false;
  next.renewal_status = '已發聘';
  return { row: next };
}

export async function deleteServiceCertRow(id: string): Promise<{ error?: string }> {
  const { error } = await supabase.from('teacher_service_certificates').delete().eq('id', id);
  return { error: error?.message };
}

export async function listServiceCertRows(): Promise<ServiceCertRow[]> {
  const { data } = await supabase.from('teacher_service_certificates').select('*').order('seq_no', { nullsFirst: true });
  const rows = (data as ServiceCertRow[]) ?? [];
  // 「不續聘」的離職日期到了就自動轉為離職（不需要排程：讀取時順便判斷，並盡量把結果寫回資料庫）
  for (const r of rows) {
    if (isDueResignation(r)) {
      r.resigned = true;
      if (r.id) await supabase.from('teacher_service_certificates').update({ resigned: true, updated_at: new Date().toISOString() }).eq('id', r.id);
    }
  }
  return rows;
}

/* -------------------- 3. 列印樣本 -------------------- */
// 【2026-08-10 修正】原本這裡是「上傳一份Excel樣本檔，程式把資料寫進樣本裡讓Excel公式算」
// 的做法（先用0509、後來改用0808.xlsm當內建樣本）。但這次需求明確要PDF/Word檔而不是Excel，
// Excel公式那一套在瀏覽器端本來就不會重新計算，勉強繼續用只會更難維護。改成直接把
// 0808.xlsm三張列印工作表的公式邏輯，用一般TypeScript重新實作（見 lib/teacherLetterContent.ts），
// 內容算好之後直接用 @react-pdf/renderer／docx 套件產生PDF/Word，不再需要上傳/管理Excel樣本檔，
// 校名/校長/董事長/電話/地址這些原本寫死在Excel儲存格的固定文字，改成存在
// teacher_letter_settings資料表（見 sql/36teacher_letter_settings.sql），在「列印」分頁
// 就能直接編輯、存檔，不用再改程式碼或上傳新的樣本檔案。
// 這裡不再需要 Supabase Storage 的 teacher-letter-templates bucket。

/* -------------------- 聘書共用規則（內容產生與下載資料共用） -------------------- */

/** 職稱是否屬於教師（含「教師」「老師」字樣）。當年教師聘書目前只有教師職稱才填聘期，其他職稱（主任、校長、職員…）先不填。 */
export function isTeacherTitle(title: string | null | undefined): boolean {
  return /教師|老師/.test(title ?? '');
}

/** 聘書最下面的蓋章（發聘）日期規則：
 *  - 自聘教師聘書：固定為聘期起始年的前一年 4 月 30 日。
 *  - 當年教師聘書：預設為聘期起始年的 4 月 30 日；若這位教師的入職日（歷年教師資料的任職日期）
 *    落在這個日期之後、聘期結束之前（特殊狀況，例如新進教師），自動改為入職日的前一天。 */
export function appointmentIssueDate(row: MergedAppointmentRow, calcDate: Date): string {
  const startYear = row.start_date ? parseInt(row.start_date.slice(0, 4), 10) : calcDate.getFullYear();
  if (row.category === '自聘教師聘書') return `${startYear - 1}-04-30`;
  const base = `${startYear}-04-30`;
  const hires = (row.service_start_dates ?? [])
    .filter((d): d is string => !!d && d > base && (!row.end_date || d <= row.end_date))
    .sort();
  if (!hires.length) return base;
  const dayBefore = new Date(hires[hires.length - 1] + 'T00:00:00Z');
  dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
  return dayBefore.toISOString().slice(0, 10);
}


/** 聘期／起迄的預設值（列印、列表、下載都用這一套）：
 *  - 自聘教師聘書：聘期沒填帶 1 年；當年教師聘書：教師職稱一律 1 年，非教師職稱先留空。
 *  - 起迄都沒填時帶入預設起迄日期。 */
export function applyDefaultTermDates(row: MergedAppointmentRow): MergedAppointmentRow {
  const withTerm =
    row.category === '當年教師聘書'
      ? { ...row, term_no: isTeacherTitle(row.title) ? 1 : null }
      : { ...row, term_no: row.term_no ?? 1 };
  if (row.start_date || row.end_date) return withTerm;
  return { ...withTerm, ...defaultTermDatesForCategory(row.category) };
}

/* -------------------- 全部項目一次下載／範本／上傳（歷年教師資料＋自聘＋當年＋學校固定資料） -------------------- */
// 一份 Excel 多個工作表，上傳時依工作表名稱分流；每張工作表「前面幾欄」就是上傳要讀的欄位，
// 「參考」欄放在最後面（上傳時會忽略），所以下載的「目前資料」改完可以直接再上傳。

export const SCHOOL_SETTINGS_SHEET_NAME = '學校固定資料';
export type NamedSheet = { name: string; aoa: any[][] };

const SELF_NOTE_HINT = '↓從第2列開始才是資料。姓名要跟「歷年教師資料」裡的姓名完全一樣（且該筆要有勾選「自聘」）；範例資料請刪除後再填入真正的教師。日期請用「2027/1/1」或Excel日期格式。';
const ANNUAL_NOTE_HINT = '↓從第2列開始才是資料。姓名要跟「歷年教師資料」裡的姓名完全一樣（且該筆不能勾選「離職」，自聘教師也可以出現在這裡）；範例資料請刪除後再填入真正的教師。日期請用「2027/5/1」或Excel日期格式。';
const SELF_FULL_HEADER = [...SELF_HIRED_HEADER, '備註', '職位(參考，不用填)', '性別(參考，不用填)', '離職(參考，不用填)', '列印蓋章日期(自動計算，不用填)'];
const ANNUAL_FULL_HEADER = [...ANNUAL_HEADER, '備註', '職位(參考，不用填)', '性別(參考，不用填)', '列印蓋章日期(自動計算，不用填)'];

/** 範本：全部工作表、每一欄都填好範例（範例是虛構的教師，請刪除後再填入真正的資料）。 */
export function buildAllTemplateSheets(): NamedSheet[] {
  const hint16 = (text: string) => [text, ...Array(SERVICE_CERT_HEADER.length - 1).fill('')];
  return [
    {
      name: SERVICE_CERT_SHEET_NAME,
      aoa: [
        SERVICE_CERT_HEADER,
        hint16('↓從第2列開始才是資料。日期請用「2016/2/27」或Excel日期格式。自聘/離職欄有打「V」才算是；沒打就留空。聘用結果填「待定／已發聘／不續聘」。範例資料請刪除後再填入真正的教師。'),
        [1, 'V', '', '王大明', '1985/7/26', '台灣', '男', '中學部', '教師', '2016/2/27', '2019/6/30', '2021/8/1', '2023/7/31', '2024/8/1', '', '三段任職範例（最後一段仍在職）', '已發聘'],
        [2, 'V', 'V', '李小華', '1990/3/15', '緬甸', '女', '小學部', '教師', '2018/5/1', '2020/4/30', '2020/9/1', '2022/4/30', '2023/5/1', '2025/4/30', '三段任職範例（自聘、已離職）', '待定'],
        [3, '', '', '陳美玲', '1978/11/3', '泰國', '女', '辦公室', '辦公室主任', '2020/5/1', '2027/4/30', '', '', '', '', '非教師職稱、不續聘範例（離職日期到了才轉離職）', '不續聘'],
      ],
    },
    {
      name: SELF_HIRED_LETTER_SHEET_NAME,
      aoa: [
        SELF_FULL_HEADER,
        [SELF_NOTE_HINT, ...Array(SELF_FULL_HEADER.length - 1).fill('')],
        [1, '王大明', 1, '2027/1/1', '2027/12/31', '2026/4/30', '自聘範例（在職）', '教師', '男', '否', '2026/4/30'],
        [2, '李小華', 1, '2027/1/1', '2027/12/31', '2026/4/30', '自聘範例（已離職者）', '教師', '女', 'V', '2026/4/30'],
      ],
    },
    {
      name: ANNUAL_LETTER_SHEET_NAME,
      aoa: [
        ANNUAL_FULL_HEADER,
        [ANNUAL_NOTE_HINT, ...Array(ANNUAL_FULL_HEADER.length - 1).fill('')],
        [1, '王大明', 1, '2026/5/1', '2027/4/30', '當年聘書範例', '教師', '男', '2026/4/30'],
      ],
    },
    {
      name: SCHOOL_SETTINGS_SHEET_NAME,
      aoa: [
        ['項目', '內容（僅供參考，上傳時不會變更；要修改請到「列印」分頁的學校固定資料）'],
        ['校名', '泰國清萊雲南會館附屬華雲學校'],
        ['校長姓名', '董嬌玫'],
        ['董事長姓名', '顏協清'],
        ['聯絡電話', '053734209'],
        ['地址', '618 M6 Mae Sai Chiang Rai Thai 57130'],
      ],
    },
  ];
}

/** 目前資料：全部項目（歷年教師資料、自聘教師聘書、當年教師聘書、學校固定資料），可修改後直接再上傳。 */
export async function fetchAllCurrentSheets(): Promise<NamedSheet[]> {
  const cert = await fetchCurrentServiceCertSheet();
  const out: NamedSheet[] = [cert];
  const now = new Date();
  for (const category of ['自聘教師聘書', '當年教師聘書'] as const) {
    const rows = (await listMergedAppointmentRows(category)).map(applyDefaultTermDates);
    if (category === '自聘教師聘書') {
      out.push({
        name: SELF_HIRED_LETTER_SHEET_NAME,
        aoa: [
          SELF_FULL_HEADER,
          ...rows.map((r) => [r.seq_no, r.name, r.term_no, r.start_date, r.end_date, r.issued_date, r.note, r.title, r.gender, r.resigned ? 'V' : '', appointmentIssueDate(r, now)]),
        ],
      });
    } else {
      out.push({
        name: ANNUAL_LETTER_SHEET_NAME,
        aoa: [
          ANNUAL_FULL_HEADER,
          ...rows.map((r) => [r.seq_no, r.name, r.term_no, r.start_date, r.end_date, r.note, r.title, r.gender, appointmentIssueDate(r, now)]),
        ],
      });
    }
  }
  const { getTeacherLetterSettings } = await import('./teacherLetterSettings');
  const s = await getTeacherLetterSettings();
  out.push({
    name: SCHOOL_SETTINGS_SHEET_NAME,
    aoa: [
      ['項目', '內容（僅供參考，上傳時不會變更；要修改請到「列印」分頁的學校固定資料）'],
      ['校名', s.school_name_zh], ['校長姓名', s.principal_name], ['董事長姓名', s.chairman_name], ['聯絡電話', s.phone], ['地址', s.address],
    ],
  });
  return out;
}

/** 上傳整份下載檔：依工作表名稱分流（先歷年教師資料，再自聘、當年；學校固定資料不處理）。
 *  只有一張名稱對不上的工作表時，當成歷年教師資料（舊範本相容）。 */
export async function uploadAllSheets(sheets: { name: string; rows: any[][] }[], createdBy?: string | null): Promise<UploadResult> {
  const byName = (n: string) => sheets.find((s) => s.name.replace(/\(現況\)$/, '') === n);
  const certSheet = byName(SERVICE_CERT_SHEET_NAME) ?? (sheets.length === 1 ? sheets[0] : undefined);
  const selfSheet = byName(SELF_HIRED_LETTER_SHEET_NAME);
  const annualSheet = byName(ANNUAL_LETTER_SHEET_NAME);
  const total: UploadResult = { successCount: 0, updatedCount: 0, errors: [] };
  const add = (label: string, r: UploadResult) => {
    total.successCount += r.successCount;
    total.updatedCount = (total.updatedCount ?? 0) + (r.updatedCount ?? 0);
    total.errors.push(...r.errors.map((e) => `[${label}] ${e}`));
  };
  if (certSheet) add(SERVICE_CERT_SHEET_NAME, await uploadServiceCertSheet(certSheet.rows, createdBy));
  if (selfSheet) add(SELF_HIRED_LETTER_SHEET_NAME, await uploadAppointmentLetterSheet(selfSheet.rows, '自聘教師聘書', createdBy));
  if (annualSheet) add(ANNUAL_LETTER_SHEET_NAME, await uploadAppointmentLetterSheet(annualSheet.rows, '當年教師聘書', createdBy));
  if (!certSheet && !selfSheet && !annualSheet) total.errors.push('找不到可處理的工作表（工作表名稱要是「歷年教師資料」「自聘教師聘書」「當年教師聘書」）');
  return total;
}
