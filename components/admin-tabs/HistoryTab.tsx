'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { useCaps } from '@/lib/useCaps';

type TermRecord = {
  enrollment_id: string;
  academic_year: number;
  term: string;
  class_name: string;
  grade_level: string;
  total_score: number | null;
  class_rank: number | null;
  subjectScores: { exam_type: string; subject: string; score: number | null }[];
};

// 【身分決定看到什麼】
//  ‧ 導師／教務處：看總分與班排名（原本的樣子）。
//  ‧ 只有任課身分的老師：只看到「自己現在有教的那位學生、自己任教的同一科目」的歷年成績（每學期各次考試），
//    不會看到其他科目、總分或排名。這一層限制由資料庫權限（RLS，sql/109）保證，畫面只是跟著呈現。
// 這個頁面目前開放給管理員／導師使用，直接用學號查詢歷年紀錄。
// 跟舊系統最大的差異：完全不用任何「文字拼接」去對到成績總表，
// 而是用 enrollments.student_no 這個真正的外鍵一路 join 過去，
// 所以不會出現舊系統「個人歷年成績表」裡那種大量 #N/A 的狀況。
export default function HistoryQueryPage() {
  const [keyword, setKeyword] = useState('');
  const [studentNo, setStudentNo] = useState('');
  const [studentName, setStudentName] = useState('');
  const [candidates, setCandidates] = useState<{ student_no: string; name: string }[]>([]);
  const [records, setRecords] = useState<TermRecord[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const { caps } = useCaps();
  // 教務處／訓導處／管理員看得到全校；其他人（導師、任課老師）只看得到自己班上或任教的學生，
  // 查不到時多半是「沒有權限」而不是「真的沒有紀錄」，所以要分開提示。
  const fullAccess = !!caps && (caps.academic || caps.discipline);
  const subjectOnly = !!caps && caps.teacherLike && !caps.homeroom && !caps.academic && !caps.discipline;

  // 輸入的內容可以是學號或姓名：全是數字就當學號查；否則用姓名（部分相符）找學生，
  // 找到一位就直接顯示，找到多位就先列出來讓使用者點選（不一定每位學生都有人記得學號）。
  async function handleSearch() {
    const kw = keyword.trim();
    setCandidates([]);
    setRecords([]);
    setStudentNo('');
    setStudentName('');
    setSearched(true);
    if (!kw) return;
    setBusy(true);
    try {
      if (/^\d+$/.test(kw)) {
        await loadHistory(kw);
        return;
      }
      const safe = kw.replace(/[%,()]/g, '');
      const { data: found } = await supabase.from('students').select('student_no, name').ilike('name', `%${safe}%`).order('student_no').limit(30);
      const list = (found ?? []) as { student_no: string; name: string }[];
      if (list.length === 1) await loadHistory(list[0].student_no);
      else setCandidates(list);
    } finally {
      setBusy(false);
    }
  }

  async function pickCandidate(no: string) {
    setBusy(true);
    try { await loadHistory(no); } finally { setBusy(false); }
  }

  async function loadHistory(no: string) {
    setCandidates([]);
    setStudentNo(no);
    const [{ data: student }, { data: enrollRows }] = await Promise.all([
      supabase.from('students').select('name').eq('student_no', no).maybeSingle(),
      supabase.from('enrollments').select('id, term, classes(academic_year, class_name, grade_level)').eq('student_no', no).order('id'),
    ]);
    setStudentName(student?.name ?? '');

    const results: TermRecord[] = [];
    const ids = (enrollRows ?? []).map((e: any) => e.id);
    const subjMap = new Map<string, TermRecord['subjectScores']>();
    if (ids.length > 0) {
      const { data: sc } = await supabase.from('scores').select('enrollment_id, exam_type, subject, score').in('enrollment_id', ids);
      for (const r of (sc ?? []) as any[]) {
        const arr = subjMap.get(r.enrollment_id) ?? [];
        arr.push({ exam_type: r.exam_type, subject: r.subject, score: r.score });
        subjMap.set(r.enrollment_id, arr);
      }
    }
    // 總分與班排名各用一次查詢取回全部學期（原本每學期各查兩次、依序等待，學期多時很慢）。
    const totalMap = new Map<string, number | null>();
    const rankMap = new Map<string, number | null>();
    if (!subjectOnly && ids.length > 0) {
      const [{ data: tRows }, { data: rRows }] = await Promise.all([
        supabase.from('student_total_scores').select('enrollment_id, total_score').in('enrollment_id', ids),
        supabase.from('class_rankings').select('enrollment_id, class_rank').in('enrollment_id', ids),
      ]);
      for (const r of (tRows ?? []) as any[]) totalMap.set(r.enrollment_id, r.total_score);
      for (const r of (rRows ?? []) as any[]) rankMap.set(r.enrollment_id, r.class_rank);
    }
    for (const e of enrollRows ?? []) {
      const cls: any = (e as any).classes;
      if (subjectOnly) {
        results.push({
          enrollment_id: e.id, academic_year: cls.academic_year, term: (e as any).term, class_name: cls.class_name, grade_level: cls.grade_level,
          total_score: null, class_rank: null, subjectScores: subjMap.get(e.id) ?? [],
        });
        continue;
      }
      results.push({
        enrollment_id: e.id,
        academic_year: cls.academic_year,
        term: (e as any).term,
        class_name: cls.class_name,
        grade_level: cls.grade_level,
        total_score: totalMap.get(e.id) ?? null,
        class_rank: rankMap.get(e.id) ?? null,
        subjectScores: subjMap.get(e.id) ?? [],
      });
    }
    // 依學年、學期排序，方便一眼看出成長趨勢
    results.sort((a, b) => a.academic_year - b.academic_year || a.term.localeCompare(b.term));
    setRecords(results);
  }

  return (
    <div style={{ maxWidth: 820, margin: '0 auto', padding: 24 }}>
      <h1 style={{ fontSize: 16, marginBottom: 16 }}>歷年成績查詢</h1>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input
          placeholder="輸入學號或姓名"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleSearch(); }}
          style={{ padding: 8, flex: 1 }}
        />
        <button onClick={handleSearch} style={{ padding: '8px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 6 }}>
          查詢
        </button>
      </div>

      {!subjectOnly && caps?.homeroom && !caps.academic && (
        <p style={{ fontSize: 12, color: 'var(--sub)' }}>導師可查詢「目前班上學生」過去所有學期（包含上一個年級）的各科期中、期末、平時分、總分與班排名。</p>
      )}
      {subjectOnly && <p style={{ fontSize: 12, color: 'var(--sub)' }}>任課教師可查詢「目前正在教的學生」在您任教的同一科目的歷年成績。</p>}
      {candidates.length > 1 && (
        <div style={{ marginBottom: 16 }}>
          <p style={{ fontSize: 13, color: 'var(--sub)', marginBottom: 6 }}>找到 {candidates.length} 位符合的學生，請點選要查詢的人：</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {candidates.map((c) => (
              <button key={c.student_no} onClick={() => pickCandidate(c.student_no)}
                style={{ padding: '6px 12px', border: '1px solid var(--line)', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 13 }}>
                {c.name}（{c.student_no}）
              </button>
            ))}
          </div>
        </div>
      )}
      {busy && <p style={{ fontSize: 13, color: 'var(--sub)' }}>查詢中…</p>}
      {!busy && searched && records.length === 0 && candidates.length <= 1 && keyword.trim() !== '' && (
        <p style={{ fontSize: 13, color: 'var(--sub)' }}>
          {!fullAccess
            ? '無相關查詢權限'
            : studentNo || /^\d+$/.test(keyword.trim())
              ? '查無此學生的歷年紀錄。'
              : '查無符合此姓名的學生。'}
        </p>
      )}

      {records.length > 0 && (
        <>
          <p style={{ fontSize: 14, marginBottom: 8 }}>{studentName}（學號 {studentNo}）</p>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', padding: 6 }}>學年度</th>
                <th style={{ textAlign: 'left', padding: 6 }}>學期</th>
                <th style={{ textAlign: 'left', padding: 6 }}>班級</th>
                {subjectOnly ? (
                  <th style={{ textAlign: 'left', padding: 6 }}>您任教科目的成績</th>
                ) : (
                  <>
                    <th style={{ textAlign: 'right', padding: 6 }}>總分</th>
                    <th style={{ textAlign: 'right', padding: 6 }}>班排名</th>
                    <th style={{ textAlign: 'left', padding: 6 }}>各科成績（期中／期末／平時）</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.enrollment_id} style={{ borderTop: '1px solid var(--line)' }}>
                  <td style={{ padding: 6 }}>{r.academic_year}</td>
                  <td style={{ padding: 6 }}>{r.term}</td>
                  <td style={{ padding: 6 }}>{r.grade_level}{r.class_name}</td>
                  {subjectOnly ? (
                    <td style={{ padding: 6 }}>
                      {r.subjectScores.length === 0
                        ? '—'
                        : r.subjectScores.map((x, i) => (
                            <div key={i}>{x.subject}・{x.exam_type}：{x.score ?? '—'}</div>
                          ))}
                    </td>
                  ) : (
                    <>
                      <td style={{ padding: 6, textAlign: 'right' }}>{r.total_score ?? '—'}</td>
                      <td style={{ padding: 6, textAlign: 'right' }}>{r.class_rank ?? '—'}</td>
                      <td style={{ padding: 6, fontSize: 12 }}>
                        {r.subjectScores.length === 0
                          ? '—'
                          : Object.entries(
                              r.subjectScores.reduce<Record<string, Record<string, number | null>>>((acc, x) => {
                                (acc[x.subject] ||= {})[x.exam_type] = x.score;
                                return acc;
                              }, {})
                            ).map(([subject, v]) => (
                              <div key={subject}>
                                {subject}：{v['期中考'] ?? '—'}／{v['期末考'] ?? '—'}／{v['平時分'] ?? '—'}
                              </div>
                            ))}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
