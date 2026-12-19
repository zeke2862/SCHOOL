import { NextRequest, NextResponse } from 'next/server';
import { renderToBuffer } from '@react-pdf/renderer';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CertificatesDocument, CertificateRow } from '@/lib/graduationCertificatePdf';
import { loadPhoto, pdfResponse, requireAcademic } from '@/lib/graduationServer';

// 證書「樣本預覽」：用畫面上目前的日期、校長與勾選的學生，模擬印出證書的樣子。
// 不登記字號、不寫列印紀錄、不改任何資料；字號是「如果現在登記」會拿到的號碼（僅供參考），整頁打上「樣本」浮水印。
const PREFIX: Record<string, string> = { 小學: '小學字', 初中: '初中字', 高中: '高中字' };
const YEARS: Record<string, number> = { 小學: 6, 初中: 3, 高中: 3 };

function ageOn(dob: string | null, on: string): number | null {
  if (!dob) return null;
  const [y1, m1, d1] = dob.slice(0, 10).split('-').map(Number);
  const [y2, m2, d2] = on.split('-').map(Number);
  return y2 - y1 - (m2 < m1 || (m2 === m1 && d2 < d1) ? 1 : 0);
}

export async function POST(req: NextRequest) {
  const caller = await requireAcademic(req);
  if (caller instanceof NextResponse) return caller;
  const { level, issueDate, principal, items } = (await req.json()) as {
    level?: string; issueDate?: string; principal?: string; items?: { student_no: string; score: number }[];
  };
  const prefix = PREFIX[level ?? ''];
  if (!prefix) return NextResponse.json({ error: '學段只能是 小學／初中／高中' }, { status: 400 });
  if (!issueDate || !/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) return NextResponse.json({ error: '請先填證書日期' }, { status: 400 });
  if (!Array.isArray(items) || !items.length) return NextResponse.json({ error: '沒有可預覽的學生' }, { status: 400 });
  if (items.length > 100) return NextResponse.json({ error: '一次最多預覽 100 張' }, { status: 400 });

  const nos = items.map((i) => i.student_no);
  const certYear = Number(issueDate.slice(0, 4));
  const [{ data: studs }, { data: last }] = await Promise.all([
    supabaseAdmin.from('students').select('student_no, name, gender, ethnicity, native_province, native_county, dob').in('student_no', nos),
    supabaseAdmin.from('graduation_certificates').select('seq').eq('cert_year', certYear).eq('prefix', prefix).order('seq', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const byNo = new Map((studs ?? []).map((s: any) => [s.student_no, s]));
  let seq = (last?.seq ?? 0) as number;

  const rows: CertificateRow[] = [];
  for (const it of items) {
    const s: any = byNo.get(it.student_no);
    if (!s || it.score == null) continue;
    seq += 1;
    rows.push({
      cert_no: `${prefix}第${certYear}${String(seq).padStart(3, '0')}號`,
      cert_type: it.score >= 60 ? '畢業' : '結業',
      level: level!, years: YEARS[level!], student_no: s.student_no, name: s.name, gender: s.gender, ethnicity: s.ethnicity,
      age: ageOn(s.dob, issueDate), origin: [s.native_province, s.native_county].filter(Boolean).join('') || null,
      issue_date: issueDate, principal_name: (principal ?? '').trim() || '（未填校長）', photo: await loadPhoto(s.student_no),
    });
  }
  if (!rows.length) return NextResponse.json({ error: '勾選的學生都找不到學籍資料或沒有升級成績' }, { status: 400 });
  const buf = await renderToBuffer(<CertificatesDocument rows={rows} watermark="樣 本" />);
  return pdfResponse(buf, 'certificates-preview.pdf');
}
