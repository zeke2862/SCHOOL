'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { fetchReissues, reprintReissue, Reissue } from '@/lib/reissueRecords';

// 補發紀錄：依學年列出補發過的證書與成績單、件數統計、重印、匯出。
export default function ReissueRecordsTab() {
  const [all, setAll] = useState<Reissue[]>([]);
  const [issuers, setIssuers] = useState<Record<string, string>>({});
  const [year, setYear] = useState<number | null>(null);
  const [kind, setKind] = useState<'全部' | Reissue['kind']>('全部');
  const [msg, setMsg] = useState('載入中…');

  useEffect(() => {
    (async () => {
      try {
        const list = await fetchReissues();
        setAll(list);
        setYear(list.length ? Math.max(...list.map((r) => r.year)) : null);
        setMsg(list.length ? '' : '目前沒有任何補發紀錄');
        const ids = [...new Set(list.map((r) => r.issuedBy).filter(Boolean))] as string[];
        if (ids.length) {
          const { data } = await supabase.from('app_users').select('id, name').in('id', ids);
          setIssuers(Object.fromEntries((data ?? []).map((u: any) => [u.id, u.name])));
        }
      } catch (e: any) { setMsg('載入失敗：' + e.message); }
    })();
  }, []);

  const years = [...new Set(all.map((r) => r.year))].sort((a, b) => b - a);
  const inYear = all.filter((r) => r.year === year);
  const rows = inYear.filter((r) => kind === '全部' || r.kind === kind);
  const count = (k: Reissue['kind']) => inYear.filter((r) => r.kind === k && r.state !== '作廢').length;
  const voided = inYear.filter((r) => r.state === '作廢').length;

  async function reprint(r: Reissue) {
    setMsg('');
    try { await reprintReissue(r); } catch (e: any) { setMsg('重印失敗：' + e.message); }
  }

  // CSV 加 BOM，Excel 直接開中文不會亂碼；開頭是 = + - @ 的文字前面加 '，避免被當成公式
  function exportCsv() {
    const cell = (v: unknown) => {
      const s = String(v ?? '');
      return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    };
    const lines = [
      ['字號', '種類', '補發日期', '姓名', '學號', '學段', '畢業年', '班級', '座號', '補發原因', '經辦人', '狀態', '作廢原因'],
      ...rows.map((r) => [r.no, r.kind, r.date, r.name, r.studentNo, r.level, r.graduationYear, r.className, r.seatNo, r.reason, issuers[r.issuedBy ?? ''], r.state, r.state === '作廢' ? r.voidReason : '']),
    ].map((l) => l.map(cell).join(','));
    const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `補發紀錄_${year}學年.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const th: React.CSSProperties = { padding: 6, textAlign: 'left', borderBottom: '1px solid var(--line)', fontSize: 12, whiteSpace: 'nowrap' };
  const td: React.CSSProperties = { padding: 6, borderBottom: '1px solid var(--line)', fontSize: 13, whiteSpace: 'nowrap' };
  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24 }}>
      <h1 style={{ fontSize: 16, marginBottom: 4 }}>補發紀錄</h1>
      <p style={{ fontSize: 12, color: 'var(--sub)', lineHeight: 1.7, marginBottom: 12 }}>
        證書（補字）與成績單（補成字）的補發登記。列印失敗或沒存檔請按「重印」，沿用原字號；不要再按一次補發，否則會多用掉一個號碼。
      </p>
      {years.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10, fontSize: 13 }}>
          <label>學年 <select value={year ?? ''} onChange={(e) => setYear(Number(e.target.value))} style={{ padding: 6 }}>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select></label>
          <label>種類 <select value={kind} onChange={(e) => setKind(e.target.value as any)} style={{ padding: 6 }}><option>全部</option><option>證書</option><option>成績單</option></select></label>
          <strong>證書 {count('證書')} 件、成績單 {count('成績單')} 件</strong>
          <span style={{ color: 'var(--sub)' }}>（另有作廢 {voided} 件）</span>
          <button onClick={exportCsv} disabled={!rows.length} style={{ padding: '6px 12px' }}>匯出 Excel（CSV）</button>
        </div>
      )}
      {msg && <p style={{ fontSize: 13, color: 'var(--primary-ink)', marginBottom: 8 }}>{msg}</p>}
      {rows.length > 0 && (
        <div style={{ overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>{['字號', '補發日期', '姓名', '學號', '學段', '畢業年', '補發原因', '經辦人', '狀態', '操作'].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} style={r.state === '作廢' ? { color: '#999' } : undefined}>
                  <td style={td}>{r.no}</td><td style={td}>{r.date}</td><td style={td}>{r.name}</td><td style={td}>{r.studentNo ?? ''}</td>
                  <td style={td}>{r.level ?? ''}</td><td style={td}>{r.graduationYear ?? ''}</td>
                  <td style={{ ...td, whiteSpace: 'normal' }}>{r.reason}</td>
                  <td style={td}>{issuers[r.issuedBy ?? ''] ?? '—'}</td>
                  <td style={td} title={r.voidReason ?? undefined}>{r.state}</td>
                  <td style={td}>{r.state === '正常' && <button onClick={() => reprint(r)}>重印</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
