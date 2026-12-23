import { NextRequest, NextResponse } from 'next/server';
import { renderToBuffer, Document } from '@react-pdf/renderer';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CertificatePage } from '@/lib/graduationCertificatePdf';
import { ThaiCertificatePage } from '@/lib/graduationCertificateThaiPdf';
import { missingThaiMessage, pdfResponse, requireAcademic, thaiRowsOf, zhRowsOf } from '@/lib/graduationServer';

// 列印已登記的證書（一次最多 100 張，一人一頁）。
// lang：zh（中文，預設）／th（泰文）／both（中泰：每人先中文頁、再泰文頁）。
// 只印「登記簿裡狀態為正常、有字號」的證書；作廢的不能印。每次列印都寫進 graduation_print_log。
export async function POST(req: NextRequest) {
  const caller = await requireAcademic(req);
  if (caller instanceof NextResponse) return caller;
  const { ids, lang = 'zh' } = (await req.json()) as { ids?: string[]; lang?: 'zh' | 'th' | 'both' };
  if (!Array.isArray(ids) || !ids.length) return NextResponse.json({ error: '沒有選取證書' }, { status: 400 });
  if (ids.length > 100) return NextResponse.json({ error: '一次最多印 100 張' }, { status: 400 });
  if (lang !== 'zh' && lang !== 'th' && lang !== 'both') return NextResponse.json({ error: '格式只能是 中文、泰文、中泰' }, { status: 400 });

  const { data: certs, error } = await supabaseAdmin.from('graduation_certificates').select('*').in('id', ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const needZh = lang !== 'th';
  const usable = (certs ?? []).filter((c: any) => c.status === '正常' && c.cert_no && c.issue_date && (!needZh || (c.cert_type && c.principal_name)));
  if (!usable.length) return NextResponse.json({ error: '選取的證書都不能印（已作廢、或缺字號／類別／日期）' }, { status: 400 });
  const order = new Map(ids.map((id, i) => [id, i]));
  usable.sort((a: any, b: any) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  const zh = needZh ? await zhRowsOf(usable) : [];
  let th: Awaited<ReturnType<typeof thaiRowsOf>>['rows'] = [];
  if (lang !== 'zh') {
    const r = await thaiRowsOf(usable);
    if (r.missing.length) return NextResponse.json({ error: missingThaiMessage(r.missing) }, { status: 400 });
    th = r.rows;
  }
  const buf = await renderToBuffer(
    <Document>
      {usable.flatMap((c: any, i: number) => [
        ...(needZh ? [<CertificatePage key={`z${i}`} r={zh[i]} />] : []),
        ...(lang !== 'zh' ? [<ThaiCertificatePage key={`t${i}`} r={th[i]} />] : []),
      ])}
    </Document>
  );
  const now = new Date().toISOString();
  const note = lang === 'zh' ? null : lang === 'th' ? '泰文版' : '中泰版';
  await supabaseAdmin.from('graduation_print_log').insert(usable.map((c: any) => ({ doc_type: '證書', certificate_id: c.id, printed_by: caller.userId, ...(note ? { note } : {}) })));
  await supabaseAdmin.from('graduation_certificates').update({ printed_at: now }).in('id', usable.map((c: any) => c.id));
  return pdfResponse(buf, 'certificates.pdf');
}
