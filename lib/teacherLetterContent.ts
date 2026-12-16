import { ServiceCertRow, MergedAppointmentRow, LetterCategory, computeServiceDuration } from './teacherLetters';
import { TeacherLetterSettings } from './teacherLetterSettings';

// 這個檔案把「0808.xlsm」印在職證明／印自聘教師聘書／印當年聘書 三張工作表的公式邏輯，
// 逐條對照著搬成一般 TS 函式（VLOOKUP／IF／DATEDIF 那些公式在瀏覽器端本來就不會重新計算，
// 只能用實際的資料庫資料算好內容再交給 PDF/Word 產生器排版），PDF 跟 Word 共用同一份內容，
// 排版邏輯改天要調整，數字/文字內容只要改這裡一個地方就好。

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

/** 個位數字轉中文數字（聘期年數通常是1~10年內，原始公式用Excel [DBNum1]格式；這裡只需要支援
 *  合理範圍內的整數，超過20的極端值就直接印阿拉伯數字，不特別處理更複雜的中文數字進位規則）。 */
export function toChineseNumber(n: number): string {
  if (n <= 10) return CHINESE_DIGITS[n] ?? String(n);
  if (n < 20) return '十' + CHINESE_DIGITS[n - 10];
  if (n < 100 && n % 10 === 0) return CHINESE_DIGITS[Math.floor(n / 10)] + '十';
  if (n < 100) return CHINESE_DIGITS[Math.floor(n / 10)] + '十' + CHINESE_DIGITS[n % 10];
  return String(n);
}

/** 阿拉伯數字與中文字之間補一個空格（例如「2016年2月27日」→「2016 年 2 月 27 日」）；
 *  已經有空格的地方不會重複加，中文數字（二〇二六）不受影響。對內容物件裡所有文字欄位（含陣列、巢狀物件）生效。 */
export function spaceDigits<T>(v: T): T {
  if (typeof v === 'string') {
    return v.replace(/([0-9])(?=[\u3400-\u9fff])/g, '$1 ').replace(/([\u3400-\u9fff])(?=[0-9])/g, '$1 ') as unknown as T;
  }
  if (Array.isArray(v)) return v.map((x) => spaceDigits(x)) as unknown as T;
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, spaceDigits(x)])) as T;
  }
  return v;
}

export function fmtDate(d: string | null | undefined): string {
  if (!d) return '';
  const [y, m, day] = d.split('-').map((x) => parseInt(x, 10));
  if (!y || !m || !day) return d;
  return `${y}/${m}/${day}`;
}

/** 西元年月日：2016-02-27 → 2016年2月27日（證明書的出生年月日、任職起訖使用，不用斜線） */
export function fmtDateZh(d: string | null | undefined): string {
  if (!d) return '';
  const [y, m, day] = d.split('-').map((x) => parseInt(x, 10));
  if (!y || !m || !day) return d;
  return `${y}年${m}月${day}日`;
}

/** 民國年逐字轉中文（與「公元二〇二六年」同一種寫法）：115 → 一一五、100 → 一〇〇 */
function rocYearZh(n: number): string {
  return String(n).split('').map((c) => (c === '0' ? '〇' : CHINESE_DIGITS[parseInt(c, 10)])).join('');
}

/** 中華民國曆（全部用文字）：2026-12-16 → 中華民國一一五年十二月十六日（證明書最下面的印製日期使用） */
export function fmtRocDateZh(d: string | null | undefined): string {
  if (!d) return '';
  const [y, m, day] = d.split('-').map((x) => parseInt(x, 10));
  if (!y || !m || !day) return d;
  return `中華民國${rocYearZh(y - 1911)}年${toChineseNumber(m)}月${toChineseNumber(day)}日`;
}

/** 中華民國曆：2027-05-01 → 民國116年5月1日（目前沒有文件使用，保留備用） */
export function fmtRocDate(d: string | null | undefined): string {
  if (!d) return '';
  const [y, m, day] = d.split('-').map((x) => parseInt(x, 10));
  if (!y || !m || !day) return d;
  return `中華民國${y - 1911}年${m}月${day}日`;
}

/** 公元大寫：2026-11-03 → 公元二〇二六年十一月三日（當年教師聘書使用） */
export function fmtGongyuanZh(d: string | null | undefined): string {
  if (!d) return '';
  const [y, m, day] = d.split('-').map((x) => parseInt(x, 10));
  if (!y || !m || !day) return d;
  const yearZh = String(y).split('').map((c) => (c === '0' ? '〇' : CHINESE_DIGITS[parseInt(c, 10)])).join('');
  return `公元${yearZh}年${toChineseNumber(m)}月${toChineseNumber(day)}日`;
}

export type CertificateContent = {
  schoolTitle: string;
  principalName: string;
  name: string;
  birthDate: string;
  gender: string;
  nationality: string;
  department: string;
  title: string;
  serviceSegments: { start: string; end: string }[];
  serviceDurationLabel: string;
  employmentStatusLabel: string; // "(現仍在職)" 或 "(現已離職)"
  note: string;
  phone: string;
  address: string;
  issueDateLabel: string;
};

/** 對照「印在職證明」：D3(出生)/B4(性別)/D4(國籍)/B5(部門)/D5(職務)/B7~D9(任職起訖)/B11(服務年資) */
export function buildCertificateContent(cert: ServiceCertRow, settings: TeacherLetterSettings, calcDate: Date): CertificateContent {
  const duration = computeServiceDuration(cert, calcDate);
  const segments: { start: string; end: string }[] = [];
  if (cert.start_date_1) segments.push({ start: fmtDateZh(cert.start_date_1), end: cert.end_date_1 ? fmtDateZh(cert.end_date_1) : '至今' });
  if (cert.start_date_2) segments.push({ start: fmtDateZh(cert.start_date_2), end: cert.end_date_2 ? fmtDateZh(cert.end_date_2) : '至今' });
  if (cert.start_date_3) segments.push({ start: fmtDateZh(cert.start_date_3), end: cert.end_date_3 ? fmtDateZh(cert.end_date_3) : '至今' });

  return spaceDigits({
    // 已離職（歷年教師資料勾選離職）印「離職證明書」，仍在職印「在職證明書」
    schoolTitle: `${settings.school_name_zh}${cert.resigned ? '離職' : '在職'}證明書`,
    principalName: settings.principal_name,
    name: cert.name,
    birthDate: fmtDateZh(cert.birth_date),
    gender: cert.gender ?? '',
    nationality: cert.nationality ?? '',
    department: cert.department ?? '',
    title: cert.title ?? '',
    serviceSegments: segments,
    serviceDurationLabel: `※服務年資共計：${duration.label}`,
    employmentStatusLabel: cert.resigned ? '(現已離職)' : '(現仍在職)',
    note: cert.resigned ? '本證書旨在證明該員曾在本校服務' : '本證書旨在證明該員在本校服務',
    phone: settings.phone,
    address: settings.address,
    issueDateLabel: fmtRocDateZh(calcDate.toISOString().slice(0, 10)),
  });
}

/** 聘期年數沒填時，由起迄日期推算（例如 2027/5/1~2029/4/30 → 2 年）；日期不全就回傳 null。 */
function termYearsFromDates(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return Math.max(1, Math.round(ms / (365.25 * 86400000)));
}

export type AppointmentContent = {
  category: LetterCategory;
  name: string;
  genderTitle: string; // 先生/女士
  positionLine: string; // "擔任本校 {部門}{職位}，聘期為{中文數字}年，"
  startDateLabel: string;
  endDateLabel: string;
  closingLine1: string; // "泰國清萊雲南會館"
  closingLine2: string; // "附屬美賽華雲學校"
  signatureLine: string; // "校長  XXX" 或 "董事長 XXX"
  issueDateLabel: string;
};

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

/** 對照「印自聘教師聘書」／「印當年聘書」：B11/B10(姓名+稱謂)、B13/B12(擔任本校...聘期為N年)、
 *  D17~D19／D16~D18(約聘期間起訖)、D25/D26(校長或董事長簽署——如果印的人剛好是校長本人，
 *  簽署人改成董事長，避免校長替自己簽聘書這種奇怪狀況)。 */
export function buildAppointmentContent(row: MergedAppointmentRow, settings: TeacherLetterSettings, calcDate: Date): AppointmentContent {
  const genderTitle = row.gender === '女' ? '女士' : '先生';
  // 當年教師聘書的聘期一律一年；自聘沒填聘期時也預設一年
  const termYears = row.category === '當年教師聘書' ? 1 : row.term_no ?? termYearsFromDates(row.start_date, row.end_date) ?? 1;
  // 當年教師聘書：非教師職稱的聘期先不填（之後再補），句子只寫到職稱
  const noTerm = row.category === '當年教師聘書' && !isTeacherTitle(row.title);
  const positionLine = noTerm
    ? `擔任本校 ${row.department ?? ''}${row.title ?? ''}，`
    : `擔任本校 ${row.department ?? ''}${row.title ?? ''}，聘期為${toChineseNumber(termYears)}年，`;
  const isPrincipalHerself = !!settings.principal_name && row.name === settings.principal_name;
  const signatureLine = isPrincipalHerself && settings.chairman_name ? `董事長 ${settings.chairman_name}` : `校長  ${settings.principal_name}`;
  const issueDate = appointmentIssueDate(row, calcDate);
  return spaceDigits({
    category: row.category,
    name: row.name,
    genderTitle,
    positionLine,
    // 自聘／當年教師聘書的日期一律寫成「公元二〇二六年十一月三日」
    startDateLabel: fmtGongyuanZh(row.start_date),
    endDateLabel: fmtGongyuanZh(row.end_date),
    closingLine1: '泰國清萊雲南會館',
    closingLine2: '附屬美賽華雲學校',
    signatureLine,
    issueDateLabel: fmtGongyuanZh(issueDate),
  });
}
