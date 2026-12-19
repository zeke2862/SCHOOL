import { NextRequest, NextResponse } from 'next/server';
import { renderToBuffer } from '@react-pdf/renderer';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { pdfResponse, requireAcademic } from '@/lib/graduationServer';
import { createReportCardCache } from '@/lib/reportCard';
import { buildSchoolTranscript, studentLevels, SchoolTranscript, TxLayout, TxLevel, TX_LEVELS } from '@/lib/schoolTranscript';
import { SchoolTranscriptDocument } from '@/lib/schoolTranscriptPdf';

// 在校成績單（國小／國中／高中）。只有教務處、管理員A、系統管理員S 可以用。
// GET ?q=姓名或學號：找學生（在校、轉學、畢業都找得到）＋他讀過哪些學段。
// POST { studentNos, level, layout, preview }：產生 PDF（一人一頁，一次最多 60 人）。
//   preview=true 只看樣子（加「樣本」浮水印、不留紀錄）；正式列印會寫一筆列印紀錄（不編字號）。
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const caller = await requireAcademic(req);
  if (caller instanceof NextResponse) return caller;
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().replace(/[,()%]/g, '');
  if (!q) return NextResponse.json({ error: '請輸入姓名或學號' }, { status: 400 });
  const { data, error } = await supabaseAdmin.from('students').select('student_no, name, gender').or(`name.ilike.%${q}%,student_no.eq.${q}`).order('name').limit(50);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const nos = (data ?? []).map((s: any) => s.student_no);
  const { data: st } = nos.length
    ? await supabaseAdmin.from('student_status_changes').select('student_no, status, effective_date, created_at').in('student_no', nos).order('effective_date', { ascending: false }).order('created_at', { ascending: false })
    : { data: [] as any[] };
  const latest = new Map<string, string>();
  for (const s of st ?? []) if (!latest.has(s.student_no)) latest.set(s.student_no, s.status);
  const students = await Promise.all((data ?? []).map(async (s: any) => ({ ...s, status: latest.get(s.student_no) ?? '在學', levels: await studentLevels(s.student_no) })));
  return NextResponse.json({ students });
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

export async function POST(req: NextRequest) {
  const caller = await requireAcademic(req);
  if (caller instanceof NextResponse) return caller;
  const { studentNos, level, layout = 'grid', preview = false } = (await req.json()) as { studentNos?: string[]; level?: TxLevel; layout?: TxLayout; preview?: boolean };
  if (!level || !TX_LEVELS[level]) return NextResponse.json({ error: '請選學段（小學／初中／高中）' }, { status: 400 });
  if (layout !== 'grid' && layout !== 'credit') return NextResponse.json({ error: '版面只能是 grid 或 credit' }, { status: 400 });
  if (!Array.isArray(studentNos) || !studentNos.length) return NextResponse.json({ error: '沒有選學生' }, { status: 400 });
  if (studentNos.length > 60) return NextResponse.json({ error: '一次最多 60 人，請分批' }, { status: 400 });

  const cache = createReportCardCache();
  const built = await mapPool(studentNos, 4, (no) => buildSchoolTranscript(no, level, cache));
  const items = built.filter((b): b is SchoolTranscript => !('error' in b) && b.years.some((y) => y.academicYear != null));
  if (!items.length) {
    const why = built.find((b) => 'error' in b) as { error: string } | undefined;
    return NextResponse.json({ error: why?.error ?? `選取的學生在${level}都沒有學籍資料` }, { status: 400 });
  }
  const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const buf = await renderToBuffer(<SchoolTranscriptDocument items={items} layout={layout} meta={{ issueDate: today, watermark: preview ? '樣 本' : undefined }} />);
  if (!preview) {
    // 列印紀錄（第一次開立不編字號）；資料庫還沒允許「在校成績單」這個類別時略過，不影響列印
    await supabaseAdmin.from('graduation_print_log').insert(items.map((d) => ({ doc_type: '在校成績單', printed_by: caller.userId, note: `${d.studentNo} ${d.name} ${level} ${layout}` })));
  }
  return pdfResponse(buf, preview ? 'transcript-preview.pdf' : 'transcripts.pdf');
}
