'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { resolveCurrentTerm } from '@/lib/academicTerm';
import LeaveForm, { TeacherOption } from '@/components/leave/LeaveForm';
import { MyLeaveList, MySubstituteList } from '@/components/leave/LeaveList';
import { StaffLeaveForm, StaffLeaveList } from '@/components/leave/StaffLeave';

// 老師自己請假：只能替自己的課請假，順便選那一節有空堂的老師代課（也可以先不選，由教務處安排）。
export default function LeavePage() {
  const [me, setMe] = useState<{ userId: string; teacherId: string | null; name: string } | null>(null);
  const [term, setTerm] = useState<{ academic_year: number; term: string } | null>(null);
  const [teachers, setTeachers] = useState<TeacherOption[]>([]);
  const [ready, setReady] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) {
        setReady(true);
        return;
      }
      const [{ data: t }, { data: all }, cur] = await Promise.all([
        supabase.from('teachers').select('id, name').eq('app_user_id', uid).maybeSingle(),
        supabase.from('teachers').select('id, name').eq('active', true).order('name'),
        resolveCurrentTerm(),
      ]);
      setMe({ userId: uid, teacherId: t?.id ?? null, name: t?.name ?? '' });
      setTeachers((all ?? []) as TeacherOption[]);
      setTerm(cur);
      setReady(true);
    })();
  }, []);

  if (!ready) return <p style={{ padding: 24, fontSize: 13, color: 'var(--sub)' }}>載入中…</p>;
  if (!me) return <p style={{ padding: 24, fontSize: 13 }}>請先登入。</p>;
  if (!me.teacherId) {
    return (
      <main style={{ maxWidth: 560, margin: '0 auto', padding: 24 }}>
        <h1 style={{ fontSize: 16 }}>請假與代課</h1>
        <p style={{ fontSize: 13, color: 'var(--sub)' }}>您的帳號沒有對應到教師資料，無法自己請假。臨時有事請洽教務處代為登記。</p>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 900, margin: '0 auto', padding: 24 }}>
      <h1 style={{ fontSize: 16, marginBottom: 4 }}>請假與代課</h1>
      <p style={{ fontSize: 12, color: 'var(--sub)', marginBottom: 16, lineHeight: 1.7 }}>
        選好請假日期，系統會列出您當天的課；勾選要請假的節次，每一節旁邊可以直接選那一節「有空堂」的老師代課。
        送出後會通知教務主任，等「教務主任同意」才正式生效，代課老師也要等核准後才會收到通知，所以請您先與預定的代課老師聯絡，做好課程交接。不確定誰能代課也可以先不選，核准後狀態是「待安排」，教務處會再安排。只能替自己請假；臨時來不及登記，請洽教務處代為輸入。
        {term ? `（目前學期：${term.academic_year} ${term.term}）` : ''}
      </p>

      <section style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 16, marginBottom: 24 }}>
        <h2 style={{ fontSize: 14, marginBottom: 12 }}>我要代的課</h2>
        <MySubstituteList teacherId={me.teacherId} teacherNames={Object.fromEntries(teachers.map((t) => [t.id, t.name]))} refreshKey={refreshKey} />
      </section>

      <section style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 16, marginBottom: 24 }}>
        <h2 style={{ fontSize: 14, marginBottom: 12 }}>我要請假</h2>
        <LeaveForm mode="self" userId={me.userId} term={term} teachers={teachers.filter((t) => t.id === me.teacherId)} fixedTeacherId={me.teacherId} onDone={() => setRefreshKey((k) => k + 1)} />
      </section>

      <section style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 16, marginBottom: 24 }}>
        <h2 style={{ fontSize: 14, marginBottom: 4 }}>整天請假（當天沒有課）</h2>
        <p style={{ fontSize: 12, color: 'var(--sub)', marginBottom: 12, lineHeight: 1.7 }}>
          行政人員或當天沒有排課時用這裡登記，送出後由教務主任核准，核准後打卡紀錄會自動顯示請假。當天有課請用上面的「我要請假」安排代課。
        </p>
        <StaffLeaveForm mode="self" onDone={() => setRefreshKey((k) => k + 1)} />
        <StaffLeaveList teacherId={me.teacherId} refreshKey={refreshKey} />
      </section>

      <section>
        <h2 style={{ fontSize: 14, marginBottom: 12 }}>我的請假紀錄（有課的節次）</h2>
        <MyLeaveList teacherId={me.teacherId} teacherNames={Object.fromEntries(teachers.map((t) => [t.id, t.name]))} refreshKey={refreshKey} />
      </section>
    </main>
  );
}
