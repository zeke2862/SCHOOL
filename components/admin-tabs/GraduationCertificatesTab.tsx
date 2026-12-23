'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { resolveCurrentTerm } from '@/lib/academicTerm';
import { openGraduationPdf, latestPrincipal, letterPrincipal, todayBangkok, confirmReissue, chooseCertLang, checkThaiName, CERT_LANG_LABEL } from '@/lib/graduationClient';

type Cand = {
  enrollmentId: string; studentNo: string; name: string; className: string; seatNo: number; status: string;
  score: number | null; result: '畢業' | '結業' | null; reason: string | null; missing: string[];
  cert: { id: string; cert_no: string; cert_type: string } | null;
};

// 畢業／結業證書：選學年度與學段 → 列出畢業班 → 依升級成績判定（>=60 畢業，否則結業）→ 登記字號並列印。
// 日期（每年三月底）與校長姓名每學年設定一次。已登記的可以重印或補發（補字第○○○○○○○號）。
export default function GraduationCertificatesTab() {
  const [year, setYear] = useState(new Date().getFullYear() - 1);
  const [level, setLevel] = useState<'小學' | '初中' | '高中'>('小學');
  const [issueDate, setIssueDate] = useState('');
  const [principal, setPrincipal] = useState('');
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [letterName, setLetterName] = useState('');
  const [cands, setCands] = useState<Cand[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [txLayout, setTxLayout] = useState<'grid' | 'credit'>('grid');

  useEffect(() => {
    letterPrincipal().then(setLetterName);
    resolveCurrentTerm().then((c) => c && setYear(c.academic_year));
  }, []);
  useEffect(() => {
    setSettingsSaved(false);
    supabase.from('graduation_settings').select('issue_date, principal_name').eq('academic_year', year).maybeSingle().then(({ data }) => {
      if (data) { setIssueDate(data.issue_date); setPrincipal(data.principal_name); setSettingsSaved(true); }
      else { setIssueDate(`${year + 1}-03-31`); latestPrincipal().then(setPrincipal); }
    });
  }, [year]);

  async function saveSettings() {
    if (!issueDate || !principal.trim()) return setMsg('請填證書日期與校長姓名');
    const { error } = await supabase.from('graduation_settings').upsert({ academic_year: year, issue_date: issueDate, principal_name: principal.trim(), updated_at: new Date().toISOString() });
    setMsg(error ? '儲存失敗：' + error.message : '已儲存發證設定');
    if (!error) setSettingsSaved(true);
  }

  async function load() {
    setBusy(true); setMsg(''); setSel(new Set());
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      const res = await fetch(`/api/admin/graduation/candidates?year=${year}&level=${encodeURIComponent(level)}`, { headers: { Authorization: `Bearer ${token}` } });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setCands(j.candidates);
      setMsg(j.note ?? `共 ${j.candidates.length} 位（升級成績需逐人計算，已完成）`);
    } catch (e: any) { setMsg('載入失敗：' + e.message); }
    setBusy(false);
  }

  const issuable = cands.filter((c) => !c.cert && c.score != null);
  const toggle = (no: string) => setSel((p) => { const n = new Set(p); n.has(no) ? n.delete(no) : n.add(no); return n; });

  async function issueAndPrint() {
    const chosen = cands.filter((c) => sel.has(c.studentNo));
    if (!chosen.length) return setMsg('請先勾選學生');
    if (!settingsSaved) return setMsg('請先儲存這個學年度的發證設定（日期與校長）');
    const miss = chosen.filter((c) => c.missing.length);
    if (miss.length && !confirm(`${miss.length} 位學生缺民族／籍貫／出生日期，證書上這些欄位會空白。仍要登記並列印嗎？\n（登記後字號就會用掉，不能退回）`)) return;
    if (!confirm(`即將登記 ${chosen.length} 張${level}證書（${chosen.filter((c) => c.result === '畢業').length} 畢業、${chosen.filter((c) => c.result === '結業').length} 結業）。字號登記後不能刪除，確定嗎？`)) return;
    setBusy(true); setMsg('');
    try {
      const { data, error } = await supabase.rpc('issue_graduation_certificates', { p_academic_year: year, p_level: level, p_items: chosen.map((c) => ({ student_no: c.studentNo, score: c.score })) });
      if (error) throw new Error(error.message);
      const { data: rows } = await supabase.from('graduation_certificates').select('id, student_no').eq('academic_year', year).eq('level', level).eq('kind', '正式').eq('status', '正常').eq('is_legacy', false).in('student_no', chosen.map((c) => c.studentNo));
      const ids = chosen.map((c) => rows?.find((r) => r.student_no === c.studentNo)?.id).filter(Boolean) as string[];
      setMsg(`已登記 ${(data as any).issued} 張，略過 ${(data as any).skipped?.length ?? 0} 張（原本就有證書）`);
      for (let i = 0; i < ids.length; i += 100) await openGraduationPdf('/api/admin/graduation/pdf', { ids: ids.slice(i, i + 100) });
      await load();
    } catch (e: any) { setMsg('失敗：' + e.message); }
    setBusy(false);
  }

  // 預覽樣本：不登記字號，用目前畫面上的日期與校長模擬印出（有勾選就印勾選的，沒勾就印全部可登記者，最多 100 張）。
  async function preview() {
    const pool = sel.size ? cands.filter((c) => sel.has(c.studentNo) && c.score != null) : issuable;
    if (!pool.length) return setMsg('沒有可預覽的學生（需有升級成績）');
    if (!issueDate) return setMsg('請先填證書日期');
    setBusy(true); setMsg('');
    try {
      await openGraduationPdf('/api/admin/graduation/preview', { level, issueDate, principal, items: pool.slice(0, 100).map((c) => ({ student_no: c.studentNo, score: c.score })) });
      setMsg(`已開啟 ${Math.min(pool.length, 100)} 張樣本預覽（未登記字號，字號僅供參考）${pool.length > 100 ? '；超過 100 位只預覽前 100 位' : ''}`);
    } catch (e: any) { setMsg('預覽失敗：' + e.message); }
    setBusy(false);
  }

  // 批次印在校成績單：有勾選就印勾選的，沒勾就印整個畢業班（一次最多 60 人）
  async function printTranscripts(preview: boolean) {
    const pool = sel.size ? cands.filter((c) => sel.has(c.studentNo)) : cands;
    if (!pool.length) return setMsg('沒有學生');
    if (pool.length > 60) return setMsg(`共 ${pool.length} 位，一次最多 60 位；請先勾選要印的學生分批列印`);
    setBusy(true); setMsg(`正在產生 ${pool.length} 份在校成績單…`);
    try {
      await openGraduationPdf('/api/admin/transcript', { studentNos: pool.map((c) => c.studentNo), level, layout: level === '小學' ? 'grid' : txLayout, preview });
      setMsg(`已開啟 ${pool.length} 份在校成績單${preview ? '（樣本預覽）' : ''}`);
    } catch (e: any) { setMsg('在校成績單產生失敗：' + e.message); }
    setBusy(false);
  }

  async function reprint(c: Cand) {
    try { await openGraduationPdf('/api/admin/graduation/pdf', { ids: [c.cert!.id] }); } catch (e: any) { setMsg(e.message); }
  }
  async function reprintThai(c: Cand) {
    try { await openGraduationPdf('/api/admin/graduation/pdf-thai', { ids: [c.cert!.id] }); } catch (e: any) { setMsg(e.message); }
  }
  async function reissue(c: Cand) {
    const lang = await chooseCertLang();
    if (!lang) return;
    if (lang !== 'zh') { const bad = await checkThaiName(c.studentNo, c.name); if (bad) return setMsg(bad); }
    const reason = prompt(`補發 ${c.name} 的${c.cert!.cert_type}證書（舊證書將作廢）。\n請填補發原因（例：遺失）：`);
    if (!reason) return;
    const date = prompt('補發日期（YYYY-MM-DD）：', todayBangkok());
    if (!date) return;
    const pr = await latestPrincipal(); // 直接用現任校長，不另外詢問
    if (!pr) return setMsg('找不到現任校長姓名，請先到聘書設定或證書設定填寫校長');
    if (!(await confirmReissue({ what: `${c.cert!.cert_type}證書`, who: `${c.name}（${c.className} ${c.seatNo} 號，學號 ${c.studentNo}）`, oldNo: c.cert!.cert_no, date, principal: pr, reason, certType: c.cert!.cert_type, lang: CERT_LANG_LABEL[lang] }))) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('reissue_graduation_certificate', { p_old_id: c.cert!.id, p_reason: reason, p_reissue_date: date, p_principal_name: pr });
      if (error) throw new Error(error.message);
      setMsg(`已補發：${(data as any).cert_no}`);
      await openGraduationPdf('/api/admin/graduation/pdf', { ids: [(data as any).id], lang });
      await load();
    } catch (e: any) { setMsg('補發失敗：' + e.message); }
    setBusy(false);
  }

  const th: React.CSSProperties = { padding: 6, textAlign: 'left', borderBottom: '1px solid var(--line)', fontSize: 12, background: 'var(--bg-soft, #f5f6f8)' };
  const td: React.CSSProperties = { padding: 6, borderBottom: '1px solid var(--line)', fontSize: 13 };
  return (
    <div style={{ maxWidth: 1000, margin: '0 auto', padding: 24 }}>
      <h1 style={{ fontSize: 16, marginBottom: 4 }}>畢業／結業證書</h1>
      <p style={{ fontSize: 12, color: 'var(--sub)', lineHeight: 1.7, marginBottom: 12 }}>
        升級成績 ≥ 60 發畢業證書，未滿 60 發結業證書（算法同成績單：學年學業平均＋上下學期獎懲分÷2）。字號格式「小學字／初中字／高中字第＋發證年＋3 碼流水號」，登記後不能刪除；遺失請用「補發」（字號改為補字第○○○○○○○號）。
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <label>學年度 <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 80, padding: 6 }} /></label>
        <select value={level} onChange={(e) => setLevel(e.target.value as any)} style={{ padding: 6 }}><option>小學</option><option>初中</option><option>高中</option></select>
        <label>證書日期 <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} style={{ padding: 5 }} /></label>
        <label>校長 <input value={principal} onChange={(e) => setPrincipal(e.target.value)} style={{ width: 100, padding: 6 }} /></label>
        <button onClick={() => letterName && setPrincipal(letterName)} disabled={!letterName} title="帶入「聘書」設定裡的校長姓名" style={{ padding: '6px 10px' }}>同步聘書校長{letterName ? `（${letterName}）` : ''}</button>
        <button onClick={saveSettings} style={{ padding: '6px 12px' }}>{settingsSaved ? '更新設定' : '儲存設定'}</button>
        <button onClick={load} disabled={busy} style={{ padding: '6px 14px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 6 }}>載入畢業班名單</button>
      </div>
      {letterName && principal.trim() !== letterName && <p style={{ fontSize: 12, color: '#b45309', marginBottom: 6 }}>注意：這裡的校長（{principal || '未填'}）和聘書設定的校長（{letterName}）不同；證書登記後姓名就固定了。</p>}
      {msg && <p style={{ fontSize: 13, color: 'var(--primary-ink)', marginBottom: 8 }}>{msg}</p>}
      {cands.length > 0 && (
        <>
          <div style={{ marginBottom: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
            <button onClick={() => setSel(new Set(issuable.map((c) => c.studentNo)))} style={{ padding: '4px 10px' }}>全選可登記者（{issuable.length}）</button>
            <button onClick={() => setSel(new Set())} style={{ padding: '4px 10px' }}>取消</button>
            <button onClick={preview} disabled={busy} title="不登記字號、不留列印紀錄，印出有「樣本」浮水印的證書看版面" style={{ padding: '6px 12px' }}>預覽樣本（{sel.size || issuable.length}，不登記）</button>
            <button onClick={issueAndPrint} disabled={busy || !sel.size} style={{ padding: '6px 14px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 6 }}>登記字號並列印（{sel.size}）</button>
          </div>
          <div style={{ marginBottom: 8, display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            在校成績單（{sel.size || cands.length} 位）：
            {level !== '小學' && (
              <select value={txLayout} onChange={(e) => setTxLayout(e.target.value as any)} style={{ padding: 4 }}>
                <option value="grid">簡易版</option>
                <option value="credit">學分版</option>
              </select>
            )}
            <button onClick={() => printTranscripts(true)} disabled={busy} style={{ padding: '4px 10px' }}>預覽</button>
            <button onClick={() => printTranscripts(false)} disabled={busy} style={{ padding: '4px 10px' }}>列印</button>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}></th><th style={th}>班級</th><th style={th}>座號</th><th style={th}>學號</th><th style={th}>姓名</th><th style={th}>升級成績</th><th style={th}>判定</th><th style={th}>缺資料</th><th style={th}>證書</th></tr></thead>
            <tbody>
              {cands.map((c) => (
                <tr key={c.enrollmentId}>
                  <td style={td}>{!c.cert && c.score != null && <input type="checkbox" checked={sel.has(c.studentNo)} onChange={() => toggle(c.studentNo)} />}</td>
                  <td style={td}>{c.className}</td><td style={td}>{c.seatNo}</td><td style={td}>{c.studentNo}</td><td style={td}>{c.name}{c.status !== '在學' && <span style={{ color: 'var(--sub)', fontSize: 11 }}>（{c.status}）</span>}</td>
                  <td style={td}>{c.score ?? <span title={c.reason ?? ''} style={{ color: '#b45309' }}>算不出</span>}</td>
                  <td style={td}>{c.result}</td>
                  <td style={{ ...td, color: c.missing.length ? '#b45309' : undefined }}>{c.missing.join('、')}</td>
                  <td style={td}>{c.cert ? (<>{c.cert.cert_no}　<button onClick={() => reprint(c)}>重印</button> <button onClick={() => reprintThai(c)}>泰文版</button> <button onClick={() => reissue(c)}>補發</button></>) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
