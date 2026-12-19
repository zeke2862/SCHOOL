'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { openGraduationPdf } from '@/lib/graduationClient';

type Stu = { student_no: string; name: string; gender: string | null; status: string; levels: ('小學' | '初中' | '高中')[] };

// 在校成績單：查學生（在校、轉學、畢業都可以）→ 選學段 → 預覽或列印。
// 國小一律 6 學年版面；國高中可選「簡易版」（國小式、3 學年、不用學分）或「學分版」（原 Excel 樣式）。
// 第一次開立不編字號（只留列印紀錄）；遺失要補發，請到「歷屆畢業生查詢」用「補發成績單」（補成字號）。
export default function SchoolTranscriptTab() {
  const [q, setQ] = useState('');
  const [list, setList] = useState<Stu[]>([]);
  const [layout, setLayout] = useState<'grid' | 'credit'>('grid');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function search() {
    if (!q.trim()) return setMsg('請輸入姓名或學號');
    setBusy(true); setMsg('');
    try {
      const token = (await supabase.auth.getSession()).data.session?.access_token;
      const res = await fetch(`/api/admin/transcript?q=${encodeURIComponent(q.trim())}`, { headers: { Authorization: `Bearer ${token}` } });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setList(j.students);
      setMsg(`找到 ${j.students.length} 位${j.students.length >= 50 ? '（只列前 50 位，請縮小條件）' : ''}`);
    } catch (e: any) { setMsg('查詢失敗：' + e.message); }
    setBusy(false);
  }

  async function print(s: Stu, level: Stu['levels'][number], preview: boolean) {
    setBusy(true); setMsg('');
    try {
      await openGraduationPdf('/api/admin/transcript', { studentNos: [s.student_no], level, layout: level === '小學' ? 'grid' : layout, preview });
      setMsg(`已開啟 ${s.name} 的${level}在校成績單${preview ? '（樣本預覽）' : ''}`);
    } catch (e: any) { setMsg('產生失敗：' + e.message); }
    setBusy(false);
  }

  const th: React.CSSProperties = { padding: 6, textAlign: 'left', borderBottom: '1px solid var(--line)', fontSize: 12 };
  const td: React.CSSProperties = { padding: 6, borderBottom: '1px solid var(--line)', fontSize: 13 };
  return (
    <div style={{ maxWidth: 1000, margin: '0 auto', padding: 24 }}>
      <h1 style={{ fontSize: 16, marginBottom: 4 }}>在校成績單</h1>
      <p style={{ fontSize: 12, color: 'var(--sub)', lineHeight: 1.7, marginBottom: 12 }}>
        給轉學生、畢業生、歷屆畢業生用。一個學段一頁（國小 6 學年、初中／高中各 3 學年），成績與成績單算法相同，成績未鎖定的學期留空。
        電子成績從 2023 學年度開始才有，更早的學年請附紙本。第一次開立不編字號；遺失補發請到「歷屆畢業生查詢」。
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="姓名或學號" style={{ padding: 8, width: 240 }} />
        <button onClick={search} disabled={busy} style={{ padding: '8px 16px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 6 }}>查詢</button>
        <label style={{ fontSize: 13, marginLeft: 12 }}>
          初中／高中版面{' '}
          <select value={layout} onChange={(e) => setLayout(e.target.value as any)} style={{ padding: 6 }}>
            <option value="grid">簡易版（同國小格式，不用學分）</option>
            <option value="credit">學分版（原 Excel 樣式）</option>
          </select>
        </label>
      </div>
      {msg && <p style={{ fontSize: 13, color: 'var(--primary-ink)', marginBottom: 8 }}>{msg}</p>}
      {list.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr><th style={th}>學號</th><th style={th}>姓名</th><th style={th}>性別</th><th style={th}>學籍狀態</th><th style={th}>在校成績單</th></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.student_no}>
                <td style={td}>{s.student_no}</td><td style={td}>{s.name}</td><td style={td}>{s.gender ?? ''}</td><td style={td}>{s.status}</td>
                <td style={td}>
                  {s.levels.length === 0 && <span style={{ color: 'var(--sub)', fontSize: 12 }}>沒有國小／初中／高中的學籍資料</span>}
                  {s.levels.map((lv) => (
                    <span key={lv} style={{ marginRight: 12, whiteSpace: 'nowrap' }}>
                      {lv}：<button onClick={() => print(s, lv, true)} disabled={busy}>預覽</button>{' '}
                      <button onClick={() => print(s, lv, false)} disabled={busy}>列印</button>
                    </span>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
