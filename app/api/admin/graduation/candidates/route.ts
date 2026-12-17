import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { createReportCardCache, getReportCardResult } from '@/lib/reportCard';
import { promotionSummary } from '@/lib/promotion';
import { LEVEL_TOP, requireAcademic } from '@/lib/graduationServer';

// 某學年度、某學段的「畢業班名單」＋每位學生的升級成績與畢業／結業判定。
// 升級成績算法與成績單相同（lib/promotion.ts）：學年學業平均＋（上下學期獎懲分）÷2；>= 60 畢業，否則結業。
// 學生可能已被標成「畢業」而從一般畫面隱藏，這裡用服務金鑰讀取，所以仍列得出來。
export async function GET(req: NextRequest) {
  const caller = await requireAcademic(req);
  if (caller instanceof NextResponse) return caller;
  const year = Number(req.nextUrl.searchParams.get('year'));
  const level = req.nextUrl.searchParams.get('level') ?? '';
  const top = LEVEL_TOP[level];
  if (!year || !top) return NextResponse.json({ error: '請指定學年度與學段（小學／初中／高中）' }, { status: 400 });

  const { data: classes } = await supabaseAdmin.from('classes').select('id, class_name').eq('academic_year', year).eq('department', top.dept).eq('grade_level', top.grade);
  const classMap = new Map((classes ?? []).map((c: any) => [c.id, c.class_name as string]));
  if (!classMap.size) return NextResponse.json({ candidates: [], note: `${year} 學年度沒有 ${top.dept}${top.grade} 的班級` });

  const { data: enr } = await supabaseAdmin
    .from('enrollments')
    .select('id, student_no, seat_no, class_id, students(name, gender, ethnicity, native_province, native_county, dob)')
    .eq('term', '下學期')
    .in('class_id', [...classMap.keys()]);
  const rows = (enr ?? []) as any[];
  const nos = rows.map((r) => r.student_no);

  const [{ data: st }, { data: certs }] = await Promise.all([
    supabaseAdmin.from('student_status_changes').select('student_no, status, effective_date, created_at').in('student_no', nos).order('effective_date', { ascending: false }).order('created_at', { ascending: false }),
    supabaseAdmin.from('graduation_certificates').select('id, student_no, cert_no, cert_type, status, kind').in('student_no', nos).eq('level', level).eq('is_legacy', false),
  ]);
  const latest = new Map<string, string>();
  for (const s of st ?? []) if (!latest.has(s.student_no)) latest.set(s.student_no, s.status as string);
  const certOf = new Map<string, any>();
  for (const c of certs ?? []) if (c.status === '正常' && c.kind === '正式') certOf.set(c.student_no, c);

  const cache = createReportCardCache();
  const out: any[] = [];
  const list = rows.filter((r) => !['退學', '轉學', '休學'].includes(latest.get(r.student_no) ?? ''));
  for (let i = 0; i < list.length; i += 6) {
    const part = await Promise.all(
      list.slice(i, i + 6).map(async (r) => {
        let score: number | null = null;
        let reason: string | null = null;
        try {
          const res = await getReportCardResult(r.id, cache);
          if ('reason' in res) reason = res.reason;
          else {
            const p = promotionSummary(res.data.currentTerm, res.data.terms);
            if (p) score = p.total;
            else reason = '上、下學期的學業平均沒有齊全，算不出升級成績';
          }
        } catch (e: any) {
          reason = e?.message ?? '計算失敗';
        }
        const s = r.students ?? {};
        return {
          enrollmentId: r.id, studentNo: r.student_no, name: s.name, gender: s.gender, className: classMap.get(r.class_id), seatNo: r.seat_no,
          status: latest.get(r.student_no) ?? '在學', score, result: score == null ? null : score >= 60 ? '畢業' : '結業', reason,
          missing: [!s.ethnicity && '民族', !(s.native_province || s.native_county) && '籍貫', !s.dob && '出生日期'].filter(Boolean),
          cert: certOf.get(r.student_no) ?? null,
        };
      })
    );
    out.push(...part);
  }
  out.sort((a, b) => String(a.className).localeCompare(String(b.className)) || a.seatNo - b.seatNo);
  return NextResponse.json({ candidates: out });
}
