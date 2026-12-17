import { NextRequest, NextResponse } from 'next/server';
import { renderToBuffer } from '@react-pdf/renderer';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CertificatesDocument, CertificateRow } from '@/lib/graduationCertificatePdf';
import { loadPhoto, pdfResponse, requireAcademic } from '@/lib/graduationServer';

// 列印已登記的證書（一次最多 100 張，一人一頁）。
// 只印「登記簿裡狀態為正常、有字號」的證書；作廢的不能印。每次列印都寫進 graduation_print_log。
export async function POST(req: NextRequest) {
  const caller = await requireAcademic(req);
  if (caller instanceof NextResponse) return caller;
  const { ids } = (await req.json()) as { ids?: string[] };
  if (!Array.isArray(ids) || !ids.length) return NextResponse.json({ error: '沒有選取證書' }, { status: 400 });
  if (ids.length > 100) return NextResponse.json({ error: '一次最多印 100 張' }, { status: 400 });

  const { data: certs, error } = await supabaseAdmin.from('graduation_certificates').select('*').in('id', ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const usable = (certs ?? []).filter((c: any) => c.status === '正常' && c.cert_no && c.cert_type && c.issue_date && c.principal_name);
  if (!usable.length) return NextResponse.json({ error: '選取的證書都不能印（已作廢、或缺字號／類別／日期）' }, { status: 400 });
  const order = new Map(ids.map((id, i) => [id, i]));
  usable.sort((a: any, b: any) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  const rows: CertificateRow[] = [];
  for (const c of usable as any[]) {
    rows.push({
      cert_no: c.cert_no, cert_type: c.cert_type, level: c.level, years: c.years ?? (c.level === '小學' ? 6 : 3), student_no: c.student_no, name: c.name_snapshot,
      gender: c.gender_snapshot, ethnicity: c.ethnicity_snapshot, age: c.age_snapshot, origin: c.origin_snapshot, issue_date: c.issue_date,
      principal_name: c.principal_name, photo: await loadPhoto(c.student_no),
    });
  }
  const buf = await renderToBuffer(<CertificatesDocument rows={rows} />);
  const now = new Date().toISOString();
  await supabaseAdmin.from('graduation_print_log').insert(usable.map((c: any) => ({ doc_type: '證書', certificate_id: c.id, printed_by: caller.userId })));
  await supabaseAdmin.from('graduation_certificates').update({ printed_at: now }).in('id', usable.map((c: any) => c.id));
  return pdfResponse(buf, 'certificates.pdf');
}
