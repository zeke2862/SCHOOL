'use client';

import { Fragment, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { openGraduationPdf, latestPrincipal, todayBangkok, confirmReissue, chooseCertLang, checkThaiName, CERT_LANG_LABEL } from '@/lib/graduationClient';
import { fetchReissues, isSamePerson, reprintReissue, Reissue } from '@/lib/reissueRecords';

type Row = {
  id: string; name: string; graduation_year: number | null; level: string; round_no: number | null; class_name: string | null; seat_no: number | null;
  student_no: string | null; gender: string | null; origin: string | null; cert_no: string | null; cert_type: string | null; kind: string; status: string; is_legacy: boolean;
};

// 歷屆畢業生查詢：姓名、學號、班級、字號都能搜；同名同姓用「畢業年＋班級＋座號」區分。
// 每個人下面列出他所有的補發紀錄（可重印）。
// 可重印證書、補發證書、補發成績單（證書用補字第○○○○○○○號、成績單用補成字第○○○○○○○號，各自從 001 編號）。
export default function GraduatesDirectoryTab() {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [reissues, setReissues] = useState<Reissue[]>([]);

  async function search() {
    const t = q.trim().replace(/[,()%]/g, '');
    if (!t) return setMsg('請輸入姓名、學號、班級或字號');
    setBusy(true); setMsg('');
    let filter = `name.ilike.%${t}%,student_no.eq.${t},class_name.ilike.%${t}%,cert_no.ilike.%${t}%`;
    // 成績單的「補成字」號不在證書檢視裡：先查出是哪個學號，再一起搜
    if (t.includes('補')) {
      const { data: tx } = await supabase.from('transcript_reissues').select('student_no').ilike('reissue_no', `%${t}%`).limit(100);
      const nos = [...new Set((tx ?? []).map((r: any) => r.student_no).filter(Boolean))];
      if (nos.length) filter += `,student_no.in.(${nos.join(',')})`;
    }
    const { data, error } = await supabase.from('graduation_certificate_directory').select('*')
      .or(filter).order('name').order('graduation_year').limit(200);
    if (error) { setBusy(false); return setMsg('查詢失敗：' + error.message); }
    setRows((data ?? []) as Row[]);
    const loaded = await loadReissues((data ?? []) as Row[]);
    setBusy(false);
    if (!loaded) return;
    setMsg(`找到 ${data?.length ?? 0} 筆${(data?.length ?? 0) >= 200 ? '（只顯示前 200 筆，請縮小條件）' : ''}`);
  }
  async function loadReissues(list: Row[]) {
    try {
      setReissues(list.length ? await fetchReissues({ names: [...new Set(list.map((r) => r.name))] }) : []);
      return true;
    } catch (e: any) {
      setReissues([]);
      setMsg('補發紀錄載入失敗：' + e.message);
      return false;
    }
  }
  const sameCount = (name: string) => rows.filter((r) => r.name === name).length;

  async function reprintRecord(x: Reissue) {
    try { await reprintReissue(x); } catch (e: any) { setMsg('重印失敗：' + e.message); }
  }
  async function reprint(r: Row) {
    try { await openGraduationPdf('/api/admin/graduation/pdf', { ids: [r.id] }); } catch (e: any) { setMsg(e.message); }
  }
  async function reprintThai(r: Row) {
    try { await openGraduationPdf('/api/admin/graduation/pdf-thai', { ids: [r.id] }); } catch (e: any) { setMsg(e.message); }
  }
  async function reissueCert(r: Row) {
    const lang = await chooseCertLang();
    if (!lang) return;
    if (lang !== 'zh') { const bad = await checkThaiName(r.student_no, r.name); if (bad) return setMsg(bad); }
    const reason = prompt(`補發 ${r.name}（${r.graduation_year ?? '?'}年 ${r.level} ${r.class_name ?? ''} ${r.seat_no ?? ''}號）的證書，原證書將作廢。\n補發原因：`);
    if (!reason) return;
    let type: string | null = null;
    if (!r.cert_type) { type = prompt('這張舊證書沒有記錄類別，請填「畢業」或「結業」：'); if (type !== '畢業' && type !== '結業') return setMsg('類別只能填 畢業 或 結業'); }
    const date = prompt('補發日期（YYYY-MM-DD）：', todayBangkok()); if (!date) return;
    const pr = await latestPrincipal(); // 直接用現任校長，不另外詢問
    if (!pr) return setMsg('找不到現任校長姓名，請先到聘書設定或證書設定填寫校長');
    const who = `${r.name}（${r.graduation_year ?? '?'}年 ${r.level} ${r.class_name ?? ''} ${r.seat_no ?? ''}號${r.student_no ? `，學號 ${r.student_no}` : ''}）`;
    if (!(await confirmReissue({ what: `${type ?? r.cert_type}證書`, who, oldNo: r.cert_no, date, principal: pr, reason, certType: type ?? r.cert_type, lang: CERT_LANG_LABEL[lang] }))) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('reissue_graduation_certificate', { p_old_id: r.id, p_reason: reason, p_reissue_date: date, p_principal_name: pr, p_cert_type: type });
      if (error) throw new Error(error.message);
      setMsg(`已補發證書：${(data as any).cert_no}`);
      await openGraduationPdf('/api/admin/graduation/pdf', { ids: [(data as any).id], lang });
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
    let issuedNo = '';
    try {
      const { data, error } = await supabase.rpc('issue_transcript_reissue', { p_certificate_id: r.id, p_reason: reason, p_issue_date: date });
      if (error) throw new Error(error.message);
      issuedNo = (data as any).reissue_no;
      setMsg(`已登記補發成績單：${issuedNo}`);
      await loadReissues(rows);
      await openGraduationPdf('/api/admin/graduation/transcript', { reissueId: (data as any).id });
    } catch (e: any) { setMsg('失敗：' + e.message + (issuedNo ? `（${issuedNo} 已登記，請在下方補發紀錄按「重印」，不要再按一次補發）` : '')); }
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
              {rows.map((r, i) => {
                const mine = reissues.filter((x) => isSamePerson(x, r));
                // 同一人有好幾列（原證書、補發證書、不同學段）時，紀錄只列在第一列下面
                const first = rows.findIndex((o) => o.name === r.name && (r.student_no ? o.student_no === r.student_no : o.id === r.id)) === i;
                return (
                <Fragment key={r.id}>
                <tr style={r.status === '作廢' ? { color: '#999', textDecoration: 'line-through' } : undefined}>
                  <td style={td}>{r.name}{sameCount(r.name) > 1 && <span style={{ background: '#fde68a', borderRadius: 8, padding: '0 6px', fontSize: 11, marginLeft: 4 }}>同名{sameCount(r.name)}</span>}{mine.length > 0 && <span style={{ background: '#dbeafe', borderRadius: 8, padding: '0 6px', fontSize: 11, marginLeft: 4 }}>有補發</span>}</td>
                  <td style={td}>{r.graduation_year ?? ''}</td><td style={td}>{r.level}</td><td style={td}>{r.round_no ?? ''}</td><td style={td}>{r.class_name ?? ''}</td><td style={td}>{r.seat_no ?? ''}</td><td style={td}>{r.student_no ?? ''}</td>
                  <td style={td}>{r.cert_no ?? '（未登錄）'}{r.kind === '補發' ? '（補發）' : ''}</td><td style={td}>{r.cert_type ?? ''}</td>
                  <td style={td}>{r.status === '正常' && (<>
                    {r.cert_no && <button onClick={() => reprint(r)}>重印</button>}{' '}
                    {r.cert_no && <button onClick={() => reprintThai(r)}>泰文版</button>}{' '}
                    <button onClick={() => reissueCert(r)}>補發證書</button>{' '}
                    {r.student_no && <button onClick={() => reissueTranscript(r)}>補發成績單</button>}</>)}</td>
                </tr>
                {first && mine.length > 0 && (
                  <tr>
                    <td colSpan={10} style={{ ...td, whiteSpace: 'normal', paddingLeft: 24, background: 'var(--bg-soft, #f5f6f8)', fontSize: 12 }}>
                      <strong>{r.name} 的補發紀錄</strong>
                      {mine.map((x) => (
                        <div key={x.id} style={{ marginTop: 3, color: x.state === '作廢' ? '#999' : undefined }}>
                          {x.date}　{x.level ?? ''}{x.kind}　{x.no}　原因：{x.reason}　{x.state !== '正常' && `（${x.state}）`}
                          {x.state === '正常' && <button onClick={() => reprintRecord(x)} style={{ marginLeft: 8 }}>重印</button>}
                        </div>
                      ))}
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
