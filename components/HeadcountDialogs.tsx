'use client';

import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { resolveCurrentTerm, type CurrentTerm } from '@/lib/academicTerm';
import {
  countByGender,
  groupByGrade,
  loadActiveStudents,
  loadClubHeadcounts,
  type Count,
  type HeadClass,
  type HeadStudent,
} from '@/lib/studentHeadcount';

const th: CSSProperties = { textAlign: 'right', padding: '4px 8px' };
const td: CSSProperties = { textAlign: 'right', padding: '4px 8px' };
const line: CSSProperties = { borderTop: '1px solid var(--line)' };
const sub: CSSProperties = { fontSize: 12, color: 'var(--sub)' };

/** 開啟時讀本學期資料，外框是蓋在頁面上的視窗 */
function HeadcountModal<T>({
  title,
  load,
  onClose,
  children,
}: {
  title: string;
  load: (term: CurrentTerm) => Promise<T>;
  onClose: () => void;
  children: (data: T) => ReactNode;
}) {
  const [state, setState] = useState<{ term?: CurrentTerm; data?: T; error?: string }>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const term = await resolveCurrentTerm();
        if (!term) throw new Error('尚未設定目前生效的學年學期。');
        const data = await load(term);
        if (alive) setState({ term, data });
      } catch (e: any) {
        if (alive) setState({ error: e?.message ?? String(e) });
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50 }} onClick={onClose}>
      <div
        role="dialog"
        aria-label={title}
        style={{ background: 'var(--surface)', borderRadius: 8, padding: 20, width: 560, maxWidth: '94vw', maxHeight: '88vh', overflowY: 'auto', boxSizing: 'border-box' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <h2 style={{ fontSize: 15, margin: 0 }}>{title}</h2>
          <button onClick={onClose} style={{ padding: '4px 14px' }}>關閉</button>
        </div>
        <p style={{ ...sub, margin: '6px 0 12px' }}>
          {state.term ? `${state.term.academic_year} 學年 ${state.term.term}。` : ''}只計目前在校學生（不含休學、轉學、退學、畢業、肄業）。
        </p>
        {state.error && <p style={{ fontSize: 13, color: '#A32D2D' }}>{state.error}</p>}
        {!state.error && !state.data && <p style={sub}>統計中…</p>}
        {state.data && children(state.data)}
      </div>
    </div>
  );
}

function CountCells({ count, showUnknown }: { count: Count; showUnknown: boolean }) {
  return (
    <>
      <td style={td}>{count.male}</td>
      <td style={td}>{count.female}</td>
      {showUnknown && <td style={td}>{count.unknown}</td>}
      <td style={{ ...td, fontWeight: 600 }}>{count.total}</td>
    </>
  );
}

/** 各班、各年級小計、總計的人數表 */
function BreakdownTable({ classes, students, totalLabel }: { classes: HeadClass[]; students: HeadStudent[]; totalLabel: string }) {
  const grades = groupByGrade(classes, students);
  const total = countByGender(students);
  const showUnknown = total.unknown > 0;
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
      <thead>
        <tr>
          <th style={{ ...th, textAlign: 'left' }}>班級</th>
          <th style={th}>男</th>
          <th style={th}>女</th>
          {showUnknown && <th style={th}>性別未填</th>}
          <th style={th}>合計</th>
        </tr>
      </thead>
      <tbody>
        <tr style={{ ...line, fontWeight: 600, background: 'rgba(127,127,127,0.18)' }}>
          <td style={{ ...td, textAlign: 'left' }}>{totalLabel}</td>
          <CountCells count={total} showUnknown={showUnknown} />
        </tr>
        {grades.map((g) => (
          <Fragment key={g.grade}>
            <tr style={{ ...line, fontWeight: 600, background: 'rgba(127,127,127,0.08)' }}>
              <td style={{ ...td, textAlign: 'left' }}>{g.grade} 小計</td>
              <CountCells count={g.count} showUnknown={showUnknown} />
            </tr>
            {g.classes.map((c) => (
              <tr key={c.id} style={line}>
                <td style={{ ...td, textAlign: 'left', paddingLeft: 24 }}>{c.label}</td>
                <CountCells count={c.count} showUnknown={showUnknown} />
              </tr>
            ))}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

export function StudentHeadcountDialog({ onClose }: { onClose: () => void }) {
  return (
    <HeadcountModal title="學生人數統計" load={loadActiveStudents} onClose={onClose}>
      {({ classes, students }) => <BreakdownTable classes={classes} students={students} totalLabel="全校" />}
    </HeadcountModal>
  );
}

export function ClubHeadcountDialog({ onClose }: { onClose: () => void }) {
  const [openAll, setOpenAll] = useState(false);
  return (
    <HeadcountModal title="社團人數現況" load={loadClubHeadcounts} onClose={onClose}>
      {({ classes, clubs, skipped }) => {
        const all = countByGender(clubs.flatMap((c) => c.students));
        const genderText = (c: Count) => `男 ${c.male}、女 ${c.female}${c.unknown ? `、性別未填 ${c.unknown}` : ''}`;
        return (
          <>
            <p style={{ fontSize: 13, margin: '0 0 8px' }}>
              {clubs.length} 個社團，合計 <b>{all.total}</b> 人（{genderText(all)}）
            </p>
            {skipped > 0 && <p style={{ ...sub, margin: '0 0 8px' }}>另有 {skipped} 筆在社紀錄因學生已離校或沒有本學期學籍，未計入。</p>}
            {clubs.length === 0 && <p style={sub}>本學期尚未建立社團。</p>}
            {clubs.length > 0 && (
              <button onClick={() => setOpenAll((v) => !v)} style={{ padding: '4px 12px', fontSize: 12, marginBottom: 8 }}>
                {openAll ? '全部收合' : '全部展開'}
              </button>
            )}
            {clubs.map((club) => {
              const count = countByGender(club.students);
              const joined = new Set(club.students.map((s) => s.class_id));
              return (
                // key 帶 openAll：按「全部展開／收合」時重設每一塊的開合狀態
                <details key={`${club.id}-${openAll}`} open={openAll} style={{ ...line, padding: '6px 0' }}>
                  <summary style={{ cursor: 'pointer', fontSize: 13 }}>
                    <b>{club.name}</b>　{count.total} 人（{genderText(count)}）
                  </summary>
                  {count.total === 0 ? (
                    <p style={{ ...sub, margin: '6px 0' }}>目前沒有學生。</p>
                  ) : (
                    <BreakdownTable classes={classes.filter((c) => joined.has(c.id))} students={club.students} totalLabel="本社合計" />
                  )}
                </details>
              );
            })}
          </>
        );
      }}
    </HeadcountModal>
  );
}
