'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { useCaps } from '@/lib/useCaps';
import ErrorBanner from '@/components/ErrorBanner';

type Slot = { date: string; period: number; class_id: string; class_name: string; subject: string | null; is_sub: boolean };
type TeacherRow = { teacher_id: string; name: string; expected: number; missing_count: number; missing: Slot[] };
type Result = { from: string | null; to: string | null; all: boolean; me: string | null; teachers: TeacherRow[] };

const WEEKDAY_LABEL = ['日', '一', '二', '三', '四', '五', '六'];
const dateLabel = (d: string) => `${d.slice(5).replace('-', '/')}（${WEEKDAY_LABEL[new Date(`${d}T00:00:00`).getDay()]}）`;

function SlotList({ slots, canFill }: { slots: Slot[]; canFill: boolean }) {
  if (slots.length === 0) return <p style={{ fontSize: 13, color: 'var(--sub)', margin: '8px 0' }}>沒有漏點名的節次。</p>;
  const byDate = new Map<string, Slot[]>();
  for (const s of slots) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s]);
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
      <tbody>
        {[...byDate].map(([date, list]) => (
          <tr key={date} style={{ borderTop: '1px solid var(--line)' }}>
            <td style={{ padding: 6, whiteSpace: 'nowrap', verticalAlign: 'top' }}>{dateLabel(date)}</td>
            <td style={{ padding: 6, lineHeight: 1.9 }}>
              {list.map((s) => (
                <div key={`${s.period}|${s.class_id}`}>
                  第 {s.period} 節　{s.class_name}
                  {s.subject ? ` ${s.subject}` : ''}
                  {s.is_sub ? '（代課）' : ''}
                  {canFill && (
                    <a
                      href={`/attendance/weekly?classId=${s.class_id}&date=${s.date}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ marginLeft: 8, fontSize: 12, color: '#185FA5' }}
                    >
                      去補點 ↗
                    </a>
                  )}
                </div>
              ))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// 漏點名查詢：教師只看得到自己要補的節次；訓導／教務／管理者看全校每位老師的節數，點開才看日期。
export default function MissingRollCallPage() {
  const { caps, loading: capsLoading } = useCaps();
  // 「預覽教師畫面」時 caps 不帶管理權限，這裡就跟著只查自己
  const manage = !!caps && (caps.discipline || caps.academic);
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (capsLoading) return;
    let alive = true;
    (async () => {
      setData(null);
      setError(null);
      const { data: res, error: err } = await supabase.rpc('missing_roll_calls', { p_only_me: !manage });
      if (!alive) return;
      if (err) setError('查詢失敗：' + err.message);
      else setData(res as Result);
    })();
    return () => {
      alive = false;
    };
  }, [capsLoading, manage, reloadTick]);

  const rows = data?.teachers ?? [];
  const lacking = rows.filter((r) => r.missing_count > 0);
  const total = lacking.reduce((n, r) => n + r.missing_count, 0);
  // 管理者兼任課時，全校清單上方也列出自己要補的
  const mine = rows.find((r) => r.teacher_id === data?.me);

  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: 24 }}>
      <h1 style={{ fontSize: 16, marginBottom: 4 }}>漏點名查詢</h1>
      <p style={{ fontSize: 12, color: 'var(--sub)', margin: '0 0 12px' }}>
        {data?.from && data.to ? `統計期間 ${data.from} ～ ${data.to}。` : ''}
        依本學期課表與代課紀錄比對；今天的課不計，放假日（已登記的假日、全校整天沒有點名的日子）自動不計。
      </p>
      <ErrorBanner message={error} />
      {!error && !data && <p style={{ fontSize: 13, color: 'var(--sub)' }}>查詢中…</p>}

      {data && (
        <>
          <button type="button" onClick={() => setReloadTick((n) => n + 1)} style={{ padding: '4px 12px', fontSize: 12, marginBottom: 12 }}>
            重新查詢
          </button>

          {mine ? (
            <section style={{ marginBottom: 24 }}>
              <p style={{ fontSize: 14, fontWeight: 600 }}>
                我的課：應點名 {mine.expected} 節，還有 {mine.missing_count} 節要補
              </p>
              <SlotList slots={mine.missing} canFill />
            </section>
          ) : (
            !data.all && <p style={{ fontSize: 13, color: 'var(--sub)' }}>這段期間您沒有需要點名的課。</p>
          )}

          {data.all && (
            <>
              <p style={{ fontSize: 14, fontWeight: 600 }}>
                {lacking.length} 位老師有漏點名，共 {total} 節（點姓名看日期）
              </p>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: 'left', padding: 6 }}>教師</th>
                    <th style={{ textAlign: 'right', padding: 6 }}>應點名</th>
                    <th style={{ textAlign: 'right', padding: 6 }}>已點名</th>
                    <th style={{ textAlign: 'right', padding: 6 }}>漏點</th>
                  </tr>
                </thead>
                {rows.map((r) => (
                  <tbody key={r.teacher_id}>
                    <tr style={{ borderTop: '1px solid var(--line)' }}>
                      <td style={{ padding: 6 }}>
                        <button
                          type="button"
                          aria-expanded={openId === r.teacher_id}
                          onClick={() => setOpenId(openId === r.teacher_id ? null : r.teacher_id)}
                          style={{ background: 'none', border: 'none', padding: 0, color: '#185FA5', textDecoration: 'underline', cursor: 'pointer', fontSize: 13 }}
                        >
                          {openId === r.teacher_id ? '▾' : '▸'} {r.name}
                        </button>
                      </td>
                      <td style={{ padding: 6, textAlign: 'right' }}>{r.expected}</td>
                      <td style={{ padding: 6, textAlign: 'right' }}>{r.expected - r.missing_count}</td>
                      <td style={{ padding: 6, textAlign: 'right', fontWeight: r.missing_count ? 700 : 400 }}>{r.missing_count}</td>
                    </tr>
                    {openId === r.teacher_id && (
                      <tr>
                        <td colSpan={4} style={{ padding: '0 6px 10px 20px' }}>
                          <SlotList slots={r.missing} canFill={false} />
                        </td>
                      </tr>
                    )}
                  </tbody>
                ))}
              </table>
            </>
          )}
        </>
      )}
    </main>
  );
}
