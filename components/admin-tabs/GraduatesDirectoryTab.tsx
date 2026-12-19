'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { openGraduationPdf, latestPrincipal, todayBangkok, confirmReissue } from '@/lib/graduationClient';

type Row = {
  id: string; name: string; graduation_year: number | null; level: string; round_no: number | null; class_name: string | null; seat_no: number | null;
  student_no: string | null; gender: string | null; origin: string | null; cert_no: string | null; cert_type: string | null; kind: string; status: string; is_legacy: boolean;
};

// 歷屆畢業生查詢：姓名、學號、班級、字號都能搜；同名同姓用「畢業年＋班級＋座號」區分。
// 可重印證書、補發證書、補發成績單（證書用補字第○○○○○○○號、成績單用補成字第○○○○○○○號，各自從 001 編號）。
export default function GraduatesDirectoryTab() {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function search() {
    const t = q.trim().replace(/[,()%]/g, '');
    if (!t) return setMsg('請輸入姓名、學號、班級或字號');
    setBusy(true); setMsg('');
    const { data, error } = await supabase.from('graduation_certificate_directory').select('*')
      .or(`name.ilike.%${t}%,student_no.eq.${t},class_name.ilike.%${t}%,cert_no.ilike.%${t}%`).order('name').order('graduation_year').limit(200);
    setBusy(false);
    if (error) return setMsg('查詢失敗：' + error.message);
    setRows((data ?? []) as Row[]);
    setMsg(`找到 ${data?.length ?? 0} 筆${(data?.length ?? 0) >= 200 ? '（只顯示前 200 筆，請縮小條件）' : ''}`);
  }
  const sameCount = (name: string) => rows.filter((r) => r.name === name).length;

  async function reprint(r: Row) {
    try { await openGraduationPdf('/api/admin/graduation/pdf', { ids: [r.id] }); } catch (e: any) { setMsg(e.message); }
  }
  async function reissueCert(r: Row) {
    const reason = prompt(`補發 ${r.name}（${r.graduation_year ?? '?'}年 ${r.level} ${r.class_name ?? ''} ${r.seat_no ?? ''}號）的證書，原證書將作廢。\n補發原因：`);
    if (!reason) return;
    let type: string | null = null;
    if (!r.cert_type) { type = prompt('這張舊證書沒有記錄類別，請填「畢業」或「結業」：'); if (type !== '畢業' && type !== '結業') return setMsg('類別只能填 畢業 或 結業'); }
    const date = prompt('補發日期（YYYY-MM-DD）：', todayBangkok()); if (!date) return;
    const pr = prompt('證書上的校長姓名：', await latestPrincipal()); if (!pr) return;
    const who = `${r.name}（${r.graduation_year ?? '?'}年 ${r.level} ${r.class_name ?? ''} ${r.seat_no ?? ''}號${r.student_no ? `，學號 ${r.student_no}` : ''}）`;
    if (!(await confirmReissue({ what: `${type ?? r.cert_type}證書`, who, oldNo: r.cert_no, date, principal: pr, reason, certType: type ?? r.cert_type }))) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('reissue_graduation_certificate', { p_old_id: r.id, p_reason: reason, p_reissue_date: date, p_principal_name: pr, p_cert_type: type });
      if (error) throw new Error(error.message);
      setMsg(`已補發證書：${(data as any).cert_no}`);
      await openGraduationPdf('/api/admin/graduation/pdf', { ids: [(data as any).id] });
      await search();
    } catch (e: any) { setMsg('補發失敗：' + e.message); }
    setBusy(false);
  }
  async function reissueTranscript(r: Row) {
    if (!r.student_no) return setMsg('這位畢業生沒有學號，沒有電子成績');
    const reason = prompt(`補發 ${r.name} 的成績單。補發原因：`); if (!reason) return;
    const date = prompt('補發日期（YYYY-MM-DD）：', todayBangkok()); if (!date) return;
    if (!(await confirmReissue({ what: '成績單', who: `${r.name}（${r.graduation_year ?? '?'}年 ${r.level}，學號 ${r.student_no}）`, date, reason, transcript: true }))) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('issue_transcript_reissue', { p_certificate_id: r.id, p_reason: reason, p_issue_date: date });
      if (error) throw new Error(error.message);
      setMsg(`已登記補發成績單：${(data as any).reissue_no}`);
      await openGraduationPdf('/api/admin/graduation/transcript', { reissueId: (data as any).id });
    } catch (e: any) { setMsg('失敗：' + e.message + '（補成字號已登記用掉；若要作廢請通知開發人員）'); }
    setBusy(false);
  }

  const th: React.CSSProperties = { padding: 6, textAlign: 'left', borderBottom: '1px solid var(--line)', fontSize: 12 };
  const td: React.CSSProperties = { padding: 6, borderBottom: '1px solid var(--line)', fontSize: 13, whiteSpace: 'nowrap' };
  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
      <h1 style={{ fontSize: 16, marginBottom: 4 }}>歷屆畢業生查詢</h1>
      <p style={{ fontSize: 12, color: 'var(--sub)', lineHeight: 1.7, marginBottom: 12 }}>
        含新系統上線前的舊證書（字號待查紙本登記簿補上）。舊學號曾被不同人重複使用，同名同姓請看「畢業年／班級／座號」確認是不是同一人。
      </p>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="姓名、學號、班級、字號" style={{ padding: 8, width: 300 }} />
        <button onClick={search} disabled={busy} style={{ padding: '8px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 6 }}>查詢</button>
      </div>
      {msg && <p style={{ fontSize: 13, color: 'var(--primary-ink)', marginBottom: 8 }}>{msg}</p>}
      {rows.length > 0 && (
        <div style={{ overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>姓名</th><th style={th}>畢業年</th><th style={th}>學段</th><th style={th}>屆</th><th style={th}>班級</th><th style={th}>座號</th><th style={th}>學號</th><th style={th}>證書字號</th><th style={th}>類別</th><th style={th}>操作</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} style={r.status === '作廢' ? { color: '#999', textDecoration: 'line-through' } : undefined}>
                  <td style={td}>{r.name}{sameCount(r.name) > 1 && <span style={{ background: '#fde68a', borderRadius: 8, padding: '0 6px', fontSize: 11, marginLeft: 4 }}>同名{sameCount(r.name)}</span>}</td>
                  <td style={td}>{r.graduation_year ?? ''}</td><td style={td}>{r.level}</td><td style={td}>{r.round_no ?? ''}</td><td style={td}>{r.class_name ?? ''}</td><td style={td}>{r.seat_no ?? ''}</td><td style={td}>{r.student_no ?? ''}</td>
                  <td style={td}>{r.cert_no ?? '（未登錄）'}{r.kind === '補發' ? '（補發）' : ''}</td><td style={td}>{r.cert_type ?? ''}</td>
                  <td style={td}>{r.status === '正常' && (<>
                    {r.cert_no && <button onClick={() => reprint(r)}>重印</button>}{' '}
                    <button onClick={() => reissueCert(r)}>補發證書</button>{' '}
                    {r.student_no && <button onClick={() => reissueTranscript(r)}>補發成績單</button>}</>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
