import { NextRequest, NextResponse } from 'next/server';
import { renderToBuffer } from '@react-pdf/renderer';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { pdfResponse, requireAcademic } from '@/lib/graduationServer';
import { getActiveReportCardStyle } from '@/lib/reportCard';
import { buildSchoolTranscript, studentLevels, TxLayout, TxLevel } from '@/lib/schoolTranscript';
import { SchoolTranscriptDocument } from '@/lib/schoolTranscriptPdf';

// 列印「已登記」的補發成績單（登記時拿到補成字號）：成績單外頁＋與「在校成績單」相同版面的內頁，
// 標題「成績單」，開立日期前面印補成字號。
// 學號＋姓名必須都對得上才取成績，因為舊學號曾被不同人重複使用，只比學號會印到別人的成績。
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const caller = await requireAcademic(req);
  if (caller instanceof NextResponse) return caller;
  const { reissueId, layout = 'grid' } = (await req.json()) as { reissueId?: string; layout?: TxLayout };
  if (!reissueId) return NextResponse.json({ error: '缺少補發登記編號' }, { status: 400 });
  const { data: r } = await supabaseAdmin.from('transcript_reissues').select('*').eq('id', reissueId).maybeSingle();
  if (!r || r.status !== '正常') return NextResponse.json({ error: '找不到這筆補發登記，或已作廢' }, { status: 404 });
  if (!r.student_no) return NextResponse.json({ error: '這位畢業生沒有學號，沒有電子成績可以印' }, { status: 400 });
  const { data: stu } = await supabaseAdmin.from('students').select('name').eq('student_no', r.student_no).maybeSingle();
  if (!stu || stu.name !== r.name_snapshot) return NextResponse.json({ error: '系統裡這個學號的學生姓名與登記不符（舊學號可能是別人），無法印出電子成績' }, { status: 400 });

  // 學段以補發登記為準；沒記錄時用學生最後讀的學段
  const levels = await studentLevels(r.student_no);
  const level = (r.level && levels.includes(r.level) ? r.level : levels.at(-1)) as TxLevel | undefined;
  if (!level) return NextResponse.json({ error: '這位畢業生沒有電子成績資料' }, { status: 400 });
  const d = await buildSchoolTranscript(r.student_no, level);
  if ('error' in d) return NextResponse.json({ error: d.error }, { status: 400 });
  if (!d.years.some((y) => y.academicYear != null)) return NextResponse.json({ error: '這位畢業生沒有電子成績資料' }, { status: 400 });

  // 外頁右下角的日期用開立日期
  const cover = d.coverData ? { data: { ...d.coverData, printedAt: `${r.issue_date}T12:00:00+07:00` }, styleConfig: await getActiveReportCardStyle() } : undefined;
  const buf = await renderToBuffer(
    <SchoolTranscriptDocument items={[d]} layout={layout === 'credit' ? 'credit' : 'grid'} cover={cover} meta={{ reissue: true, docNo: r.reissue_no, issueDate: r.issue_date }} />
  );
  await supabaseAdmin.from('graduation_print_log').insert({ doc_type: '補發成績單', transcript_reissue_id: r.id, printed_by: caller.userId });
  return pdfResponse(buf, 'transcript.pdf');
}
