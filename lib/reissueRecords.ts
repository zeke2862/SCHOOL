// 補發紀錄（證書「補字」＋成績單「補成字」）：「補發紀錄」分頁與「歷屆畢業生查詢」共用。
import { supabase } from '@/lib/supabaseClient';
import { openGraduationPdf } from '@/lib/graduationClient';

export type Reissue = {
  id: string;
  kind: '證書' | '成績單';
  no: string;
  year: number; // 字號裡的學年
  date: string;
  name: string;
  studentNo: string | null;
  level: string | null;
  graduationYear: number | null;
  className: string | null;
  seatNo: number | null;
  reason: string;
  // 已換新證：這張補發證書後來又補發了一次（當時確實發出過，仍計入件數）
  state: '正常' | '已換新證' | '作廢';
  voidReason: string | null;
  issuedBy: string | null;
};

// year：只取某一學年；names：只取這些姓名的
export async function fetchReissues(filter: { year?: number; names?: string[] } = {}): Promise<Reissue[]> {
  let c = supabase.from('graduation_certificates').select('*').eq('kind', '補發');
  let t = supabase.from('transcript_reissues').select('*');
  if (filter.year) { c = c.eq('cert_year', filter.year); t = t.eq('cert_year', filter.year); }
  if (filter.names) { c = c.in('name_snapshot', filter.names); t = t.in('name_snapshot', filter.names); }
  const [certs, txs] = await Promise.all([c.limit(1000), t.limit(1000)]);
  const error = certs.error ?? txs.error;
  if (error) throw new Error(error.message);
  const out: Reissue[] = [
    ...((certs.data ?? []) as any[]).map((r): Reissue => ({
      id: r.id, kind: '證書', no: r.cert_no, year: r.cert_year, date: r.reissue_date ?? r.issue_date, name: r.name_snapshot, studentNo: r.student_no,
      level: r.level, graduationYear: r.academic_year != null ? r.academic_year + 1 : r.original_issue_date ? Number(String(r.original_issue_date).slice(0, 4)) : null,
      className: r.class_name, seatNo: r.seat_no, reason: r.reissue_reason ?? '',
      state: r.status !== '作廢' ? '正常' : String(r.void_reason ?? '').startsWith('補發：') ? '已換新證' : '作廢',
      voidReason: r.void_reason, issuedBy: r.issued_by,
    })),
    ...((txs.data ?? []) as any[]).map((r): Reissue => ({
      id: r.id, kind: '成績單', no: r.reissue_no, year: r.cert_year, date: r.issue_date, name: r.name_snapshot, studentNo: r.student_no,
      level: r.level, graduationYear: r.graduation_year, className: r.class_name, seatNo: r.seat_no, reason: r.reason,
      state: r.status === '作廢' ? '作廢' : '正常', voidReason: r.void_reason, issuedBy: r.issued_by,
    })),
  ];
  return out.sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no));
}

// 重印：用原本登記的字號重新產生 PDF，不會新增號碼（伺服器端仍會留列印紀錄）
export function reprintReissue(r: Reissue) {
  return r.kind === '證書'
    ? openGraduationPdf('/api/admin/graduation/pdf', { ids: [r.id] })
    : openGraduationPdf('/api/admin/graduation/transcript', { reissueId: r.id });
}

// 舊學號曾被不同人重複使用，所以學號之外一定要加姓名；沒有學號的舊畢業生用畢業年／學段／班級／座號比對
export function isSamePerson(
  r: Reissue,
  p: { name: string; student_no: string | null; level: string; graduation_year: number | null; class_name: string | null; seat_no: number | null }
) {
  if (r.name !== p.name) return false;
  if (p.student_no || r.studentNo) return r.studentNo === p.student_no;
  return r.level === p.level && r.graduationYear === p.graduation_year && r.className === p.class_name && r.seatNo === p.seat_no;
}
