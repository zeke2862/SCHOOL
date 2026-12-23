import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getCaller, Caller } from '@/lib/serverAuth';

// ⚠️ 只能在伺服器端使用。畢業／結業證書與補發成績單相關 API 共用：
// 只有教務處、管理員A、系統管理員S 可以用（和資料庫登記簿的權限一致）。

export const LEVEL_TOP: Record<string, { dept: string; grade: string }> = {
  小學: { dept: '國小', grade: '6年' },
  初中: { dept: '國中', grade: '初三' },
  高中: { dept: '高中', grade: '高三' },
};

export async function requireAcademic(req: NextRequest): Promise<Caller | NextResponse> {
  const caller = await getCaller(req);
  if ('error' in caller) return NextResponse.json({ error: caller.error }, { status: caller.status });
  if (!(caller.isSD || caller.isA || caller.hasAcademic)) {
    return NextResponse.json({ error: '只有教務處、管理員A、系統管理員S 可以處理畢業證書' }, { status: 403 });
  }
  return caller;
}

export async function loadPhoto(studentNo: string | null): Promise<{ data: Buffer; format: 'jpg' } | null> {
  if (!studentNo) return null;
  try {
    const { data, error } = await supabaseAdmin.storage.from('student-photos').download(`${studentNo}.jpg`);
    if (error || !data) return null;
    return { data: Buffer.from(await data.arrayBuffer()), format: 'jpg' };
  } catch {
    return null;
  }
}

export function pdfResponse(buf: Buffer, filename: string) {
  return new NextResponse(new Uint8Array(buf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Cache-Control': 'no-store' },
  });
}

// ── 證書列印共用：把登記簿的資料列轉成中文版／泰文版證書要印的內容 ──
import type { CertificateRow } from '@/lib/graduationCertificatePdf';
import type { ThaiCertificateRow } from '@/lib/graduationCertificateThaiPdf';

export async function zhRowsOf(usable: any[]): Promise<CertificateRow[]> {
  const rows: CertificateRow[] = [];
  for (const c of usable) {
    rows.push({
      cert_no: c.cert_no, cert_type: c.cert_type, level: c.level, years: c.years ?? (c.level === '小學' ? 6 : 3), student_no: c.student_no, name: c.name_snapshot,
      gender: c.gender_snapshot, ethnicity: c.ethnicity_snapshot, age: c.age_snapshot, origin: c.origin_snapshot, issue_date: c.issue_date,
      principal_name: c.principal_name, photo: await loadPhoto(c.student_no),
    });
  }
  return rows;
}

// 泰文版需要學生資料的「泰文姓名」；沒有的列在 missing（呼叫端要整批不印）。
// 舊學號曾被不同人重複使用：學號對到的學生姓名和證書上的姓名不同，不能拿來印。
// 補發證書（kind = 補發）編號旁加「ใบแทน」。
export async function thaiRowsOf(usable: any[]): Promise<{ rows: ThaiCertificateRow[]; missing: string[] }> {
  const nos = [...new Set(usable.map((c) => c.student_no).filter(Boolean))] as string[];
  const { data: stu } = nos.length ? await supabaseAdmin.from('students').select('student_no, name, thai_name').in('student_no', nos) : { data: [] as any[] };
  const bySno = new Map((stu ?? []).map((x: any) => [x.student_no, x]));
  const missing: string[] = [];
  const rows: ThaiCertificateRow[] = [];
  for (const c of usable) {
    const st: any = c.student_no ? bySno.get(c.student_no) : null;
    const thai = st && st.name === c.name_snapshot ? String(st.thai_name ?? '').trim() : '';
    if (!thai) { missing.push(`${c.name_snapshot}${c.student_no ? `（學號 ${c.student_no}）` : '（無學號）'}`); continue; }
    const year = Number(c.cert_year) || Number(String(c.issue_date).slice(0, 4));
    const num = c.seq != null ? `${c.seq}/${year + 543}` : `${String(c.cert_no).replace(/\D/g, '')}`;
    rows.push({ number: num, thai_name: thai, zh_name: c.name_snapshot, level: c.level, issue_date: c.issue_date, reissue: c.kind === '補發' });
  }
  return { rows, missing };
}

export function missingThaiMessage(missing: string[]) {
  return `以下 ${missing.length} 位沒有泰文姓名（或學號對到的姓名不同），請先到「查詢學生」補上泰文姓名：${missing.slice(0, 15).join('、')}${missing.length > 15 ? '…' : ''}`;
}
