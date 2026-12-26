'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { resolveCurrentTerm, type CurrentTerm } from '@/lib/academicTerm';
import { countByGender, groupByGrade, loadClubHeadcounts, type Count } from '@/lib/studentHeadcount';

const cell: CSSProperties = { textAlign: 'left', padding: '4px 8px', verticalAlign: 'top' };
const num: CSSProperties = { ...cell, textAlign: 'right', whiteSpace: 'nowrap' };
const line: CSSProperties = { borderTop: '1px solid var(--line)' };
const sub: CSSProperties = { fontSize: 12, color: 'var(--sub)' };

const genderText = (c: Count) => `男 ${c.male}、女 ${c.female}${c.unknown ? `、性別未填 ${c.unknown}` : ''}`;

type Data = { term: CurrentTerm } & Awaited<ReturnType<typeof loadClubHeadcounts>>;

/** 社團入口的「社團人數現況」分頁：每個社團的總人數、原年級、原班級人數，全部直接列出 */
export default function ClubHeadcount() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const term = await resolveCurrentTerm();
        if (!term) throw new Error('尚未設定目前生效的學年學期。');
        const result = await loadClubHeadcounts(term);
        if (alive) setData({ term, ...result });
      } catch (e: any) {
        if (alive) setError(e?.message ?? String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const all = countByGender(data?.clubs.flatMap((c) => c.students) ?? []);

  return (
    <main style={{ maxWidth: 960, margin: '0 auto', padding: 24 }}>
      <h1 style={{ fontSize: 16, marginBottom: 4 }}>社團人數現況</h1>
      <p style={{ ...sub, margin: '0 0 12px' }}>
        {data ? `${data.term.academic_year} 學年 ${data.term.term}。` : ''}年級與班級為社員的原班級；只計「在社」且目前在校的學生。
      </p>
      {error && <p style={{ fontSize: 13, color: '#A32D2D' }}>{error}</p>}
      {!error && !data && <p style={sub}>統計中…</p>}
      {data && (
        <>
          <p style={{ fontSize: 13, margin: '0 0 8px' }}>
            {data.clubs.length} 個社團，合計 <b>{all.total}</b> 人（{genderText(all)}）
          </p>
          {data.skipped > 0 && <p style={{ ...sub, margin: '0 0 8px' }}>另有 {data.skipped} 筆在社紀錄因學生已離校或沒有本學期學籍，未計入。</p>}
          {data.clubs.length === 0 && <p style={sub}>本學期尚未建立社團。</p>}
          {data.clubs.map((club) => {
            const count = countByGender(club.students);
            const joined = new Set(club.students.map((s) => s.class_id));
            const grades = groupByGrade(data.classes.filter((c) => joined.has(c.id)), club.students);
            return (
              <section key={club.id} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
                <h2 style={{ fontSize: 14, margin: '0 0 6px' }}>
                  {club.name}　總人數 {count.total} 人<span style={{ ...sub, fontWeight: 400 }}>（{genderText(count)}）</span>
                </h2>
                {count.total === 0 ? (
                  <p style={{ ...sub, margin: 0 }}>目前沒有學生。</p>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr>
                        <th style={cell}>原年級</th>
                        <th style={num}>年級人數</th>
                        <th style={num}>男</th>
                        <th style={num}>女</th>
                        {count.unknown > 0 && <th style={num}>性別未填</th>}
                        <th style={cell}>原班級人數</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grades.map((g) => (
                        <tr key={g.grade} style={line}>
                          <td style={{ ...cell, whiteSpace: 'nowrap' }}>{g.grade}</td>
                          <td style={{ ...num, fontWeight: 600 }}>{g.count.total}</td>
                          <td style={num}>{g.count.male}</td>
                          <td style={num}>{g.count.female}</td>
                          {count.unknown > 0 && <td style={num}>{g.count.unknown}</td>}
                          <td style={cell}>
                            <span style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 16px' }}>
                              {g.classes.map((c) => (
                                <span key={c.id} style={{ whiteSpace: 'nowrap' }}>
                                  {c.label} <b>{c.count.total}</b>
                                  <span style={sub}>（{genderText(c.count)}）</span>
                                </span>
                              ))}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            );
          })}
        </>
      )}
    </main>
  );
}
