'use client';

import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { resolveCurrentTerm, type CurrentTerm } from '@/lib/academicTerm';
import { countByGender, groupByGrade, groupClubsByItem, loadClubHeadcounts, type Count, type HeadClass, type HeadStudent } from '@/lib/studentHeadcount';

const line: CSSProperties = { borderTop: '1px solid var(--line)' };
const sub: CSSProperties = { fontSize: 12, color: 'var(--sub)' };
const inner: CSSProperties = { paddingLeft: 18 };

const genderText = (c: Count) => `男 ${c.male}、女 ${c.female}${c.unknown ? `、性別未填 ${c.unknown}` : ''}`;

type Data = { term: CurrentTerm } & Awaited<ReturnType<typeof loadClubHeadcounts>>;

/** 一層可展開的列：標題、人數、男女 */
function Level({ title, note, students, children }: { title: string; note?: string; students: HeadStudent[]; children: ReactNode }) {
  const count = countByGender(students);
  return (
    <details style={line}>
      <summary style={{ cursor: 'pointer', padding: '7px 4px', fontSize: 13 }}>
        <b>{title}</b>　{count.total} 人<span style={sub}>（{genderText(count)}）</span>
        {note && <span style={sub}>　{note}</span>}
      </summary>
      <div style={inner}>{children}</div>
    </details>
  );
}

/** 某個分班的原年級分布，點年級再看原班級分布 */
function Grades({ classes, students }: { classes: HeadClass[]; students: HeadStudent[] }) {
  if (students.length === 0) return <p style={{ ...sub, margin: '4px 0 8px' }}>目前沒有學生。</p>;
  const joined = new Set(students.map((s) => s.class_id));
  const grades = groupByGrade(classes.filter((c) => joined.has(c.id)), students);
  return (
    <>
      {grades.map((g) => {
        const ids = new Set(g.classes.map((c) => c.id));
        return (
          <Level key={g.grade} title={g.grade} students={students.filter((s) => ids.has(s.class_id))}>
            {g.classes.map((c) => (
              <div key={c.id} style={{ ...line, padding: '5px 4px', fontSize: 13 }}>
                {c.label}　{c.count.total} 人<span style={sub}>（{genderText(c.count)}）</span>
              </div>
            ))}
          </Level>
        );
      })}
    </>
  );
}

/** 社團入口的「社團人數現況」分頁：項目 → 分班 → 原年級 → 原班級，逐層點開 */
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

  const items = groupClubsByItem(data?.clubs ?? []);
  const all = countByGender(items.flatMap((i) => i.students));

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
            {items.length} 個項目，合計 <b>{all.total}</b> 人（{genderText(all)}）。點項目可逐層展開。
          </p>
          {data.skipped > 0 && <p style={{ ...sub, margin: '0 0 8px' }}>另有 {data.skipped} 筆在社紀錄因學生已離校或沒有本學期學籍，未計入。</p>}
          {items.length === 0 && <p style={sub}>本學期尚未建立社團。</p>}
          {items.map((item) => {
            // 沒有分班的單一社團：點開直接看年級，不多一層同名的分班
            const single = item.clubs.length === 1 && item.clubs[0].label === item.name;
            return (
              <Level key={item.name} title={item.name} students={item.students} note={single ? undefined : `分 ${item.clubs.length} 班`}>
                {single ? (
                  <Grades classes={data.classes} students={item.students} />
                ) : (
                  item.clubs.map((club) => (
                    <Level key={club.id} title={club.label} students={club.students}>
                      <Grades classes={data.classes} students={club.students} />
                    </Level>
                  ))
                )}
              </Level>
            );
          })}
        </>
      )}
    </main>
  );
}
