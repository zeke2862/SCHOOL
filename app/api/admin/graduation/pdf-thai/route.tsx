import { NextRequest, NextResponse } from 'next/server';
import { renderToBuffer } from '@react-pdf/renderer';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { ThaiCertificatesDocument } from '@/lib/graduationCertificateThaiPdf';
import { missingThaiMessage, pdfResponse, requireAcademic, thaiRowsOf } from '@/lib/graduationServer';

// 列印泰文版證書（一次最多 100 張，一人一頁）。條件與中文版相同：登記簿狀態「正常」、有字號與日期；
// 另外學生資料裡必須有「泰文姓名」，沒有的會列出名單、整批不印（不會印出空白姓名的證書）。
// 每次列印寫進 graduation_print_log（doc_type 沿用「證書」，note 註明泰文版）。
export async function POST(req: NextRequest) {
  const caller = await requireAcademic(req);
  if (caller instanceof NextResponse) return caller;
  const { ids } = (await req.json()) as { ids?: string[] };
  if (!Array.isArray(ids) || !ids.length) return NextResponse.json({ error: '沒有選取證書' }, { status: 400 });
  if (ids.length > 100) return NextResponse.json({ error: '一次最多印 100 張' }, { status: 400 });

  const { data: certs, error } = await supabaseAdmin.from('graduation_certificates').select('*').in('id', ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const usable = (certs ?? []).filter((c: any) => c.status === '正常' && c.cert_no && c.issue_date);
  if (!usable.length) return NextResponse.json({ error: '選取的證書都不能印（已作廢、或缺字號／日期）' }, { status: 400 });
  const order = new Map(ids.map((id, i) => [id, i]));
  usable.sort((a: any, b: any) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  const { rows, missing } = await thaiRowsOf(usable);
  if (missing.length) return NextResponse.json({ error: missingThaiMessage(missing) }, { status: 400 });
  const buf = await renderToBuffer(<ThaiCertificatesDocument rows={rows} />);
  await supabaseAdmin.from('graduation_print_log').insert(usable.map((c: any) => ({ doc_type: '證書', certificate_id: c.id, printed_by: caller.userId, note: '泰文版' })));
  return pdfResponse(buf, 'certificates-th.pdf');
}
