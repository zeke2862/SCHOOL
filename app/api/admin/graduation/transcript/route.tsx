import { NextRequest, NextResponse } from 'next/server';
import { renderToBuffer } from '@react-pdf/renderer';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { TranscriptDocument, TranscriptTerm } from '@/lib/graduationTranscriptPdf';
import { pdfResponse, requireAcademic } from '@/lib/graduationServer';

// 列印「已登記」的補發成績單（登記時拿到補字號）。學號＋姓名必須都對得上才取成績，
// 因為舊學號曾被不同人重複使用，只比學號會印到別人的成績。
export async function POST(req: NextRequest) {
  const caller = await requireAcademic(req);
  if (caller instanceof NextResponse) return caller;
  const { reissueId } = (await req.json()) as { reissueId?: string };
  if (!reissueId) return NextResponse.json({ error: '缺少補發登記編號' }, { status: 400 });
  const { data: r } = await supabaseAdmin.from('transcript_reissues').select('*').eq('id', reissueId).maybeSingle();
  if (!r || r.status !== '正常') return NextResponse.json({ error: '找不到這筆補發登記，或已作廢' }, { status: 404 });
  if (!r.student_no) return NextResponse.json({ error: '這位畢業生沒有學號，沒有電子成績可以印' }, { status: 400 });
  const { data: stu } = await supabaseAdmin.from('students').select('name').eq('student_no', r.student_no).maybeSingle();
  if (!stu || stu.name !== r.name_snapshot) return NextResponse.json({ error: '系統裡這個學號的學生姓名與登記不符（舊學號可能是別人），無法印出電子成績' }, { status: 400 });

  const { data: enr } = await supabaseAdmin.from('enrollments').select('id, term, seat_no, class_id, classes(class_name, academic_year)').eq('student_no', r.student_no);
  const list = (enr ?? []) as any[];
  const ids = list.map((e) => e.id);
  const [{ data: scores }, { data: mates }] = await Promise.all([
    supabaseAdmin.from('scores').select('enrollment_id, exam_type, subject, score').in('enrollment_id', ids),
    supabaseAdmin.from('enrollments').select('id, class_id, term').in('class_id', [...new Set(list.map((e) => e.class_id))]),
  ]);
  const { data: totals } = await supabaseAdmin.from('student_total_scores').select('enrollment_id, total_score').in('enrollment_id', (mates ?? []).map((m: any) => m.id));
  const tot = new Map((totals ?? []).map((t: any) => [t.enrollment_id, t.total_score as number]));
  const terms: TranscriptTerm[] = [];
  for (const e of list) {
    const by = new Map<string, any>();
    for (const sc of (scores ?? []).filter((x: any) => x.enrollment_id === e.id)) {
      const row = by.get(sc.subject) ?? { subject: sc.subject, midterm: null, final: null, daily: null };
      if (sc.exam_type === '期中考') row.midterm = sc.score; else if (sc.exam_type === '期末考') row.final = sc.score; else row.daily = sc.score;
      by.set(sc.subject, row);
    }
    if (!by.size) continue;
    const mine = tot.get(e.id) ?? null;
    const grp = (mates ?? []).filter((m: any) => m.class_id === e.class_id && m.term === e.term).map((m: any) => tot.get(m.id)).filter((v) => v != null) as number[];
    terms.push({ academic_year: e.classes?.academic_year, term: e.term, class_name: e.classes?.class_name ?? '', seat_no: e.seat_no, subjects: [...by.values()], total: mine,
      rank: mine != null ? grp.filter((v) => Number(v) > Number(mine)).length + 1 : null, class_size: grp.length || null });
  }
  terms.sort((a, b) => a.academic_year - b.academic_year || (a.term === '上學期' ? -1 : 1));
  if (!terms.length) return NextResponse.json({ error: '這位畢業生沒有電子成績資料' }, { status: 400 });

  const buf = await renderToBuffer(<TranscriptDocument d={{ reissue_no: r.reissue_no, name: r.name_snapshot, student_no: r.student_no, level: r.level, graduation_year: r.graduation_year, issue_date: r.issue_date, terms }} />);
  await supabaseAdmin.from('graduation_print_log').insert({ doc_type: '補發成績單', transcript_reissue_id: r.id, printed_by: caller.userId });
  return pdfResponse(buf, 'transcript.pdf');
}
