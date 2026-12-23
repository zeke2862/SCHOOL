'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import type { TeacherOption } from './LeaveForm';
import { TeacherOptgroups, useTeacherGroups } from './TeacherPicker';

type Row = {
  id: string;
  substitute_date: string;
  weekday: number;
  period_no: number;
  subject: string;
  status: string;
  reason: string | null;
  leave_type: string | null;
  leave_group: string | null;
  original_teacher_id: string;
  substitute_teacher_id: string | null;
  term: string;
  academic_year: number;
  classes: { grade_level: string; class_name: string } | null;
};

const SELECT =
  'id, substitute_date, weekday, period_no, subject, status, reason, leave_type, leave_group, original_teacher_id, substitute_teacher_id, term, academic_year, classes(grade_level, class_name)';
const today = () => new Date().toISOString().slice(0, 10);

function Badge({ s }: { s: string }) {
  const color = s === '待安排' || s === '待核准' ? '#A36A00' : s === '已取消' ? '#999' : '#3B6D11';
  return <span style={{ color, fontWeight: 'bold' }}>{s}</span>;
}

// 進度移交另外查：sql/187 還沒執行時，只是看不到移交內容，清單本身照常顯示
async function fetchHandoverNotes(ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const { data } = await supabase.from('substitute_assignments').select('id, handover_note').in('id', ids);
  return Object.fromEntries((data ?? []).filter((r: any) => r.handover_note).map((r: any) => [r.id, r.handover_note]));
}

function HandoverNote({ note }: { note?: string }) {
  if (!note) return null;
  return <div style={{ fontSize: 12, color: 'var(--sub)', marginTop: 4, whiteSpace: 'pre-wrap' }}>進度移交：{note}</div>;
}

/** 我要代的課（今天起已排定的），連同原任課老師打的進度移交 */
export function MySubstituteList({ teacherId, teacherNames, refreshKey }: { teacherId: string; teacherNames: Record<string, string>; refreshKey: number }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from('substitute_assignments')
        .select(SELECT)
        .eq('substitute_teacher_id', teacherId)
        .eq('status', '已排定')
        .gte('substitute_date', today())
        .order('substitute_date')
        .order('period_no')
        .limit(100);
      if (error) return setError(error.message);
      setRows((data ?? []) as any);
      setNotes(await fetchHandoverNotes((data ?? []).map((r: any) => r.id)));
    })();
  }, [teacherId, refreshKey]);

  if (error) return <p style={{ fontSize: 12, color: '#A32D2D' }}>讀取代課清單失敗：{error}</p>;
  if (!rows.length) return <p style={{ fontSize: 12, color: 'var(--sub)' }}>目前沒有要代的課。</p>;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {rows.map((r) => (
        <div key={r.id} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 10, fontSize: 13 }}>
          <b>{r.substitute_date}　第{r.period_no}節</b>　{r.classes ? `${r.classes.grade_level}${r.classes.class_name}` : '社團'}／{r.subject}　原任課：{teacherNames[r.original_teacher_id] ?? '—'}
          {notes[r.id] ? <HandoverNote note={notes[r.id]} /> : <div style={{ fontSize: 12, color: '#A36A00', marginTop: 4 }}>沒有填進度移交，請向原任課老師詢問。</div>}
        </div>
      ))}
    </div>
  );
}

/** 老師自己的請假紀錄（可取消還沒發生的） */
export function MyLeaveList({ teacherId, teacherNames, refreshKey }: { teacherId: string; teacherNames: Record<string, string>; refreshKey: number }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  // 正在補填／修改進度的那一列
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const editable = (r: Row) => (r.status === '待核准' || r.status === '待安排' || r.status === '已排定') && r.substitute_date >= today();
  // 同一次請假的同班同科一起更新（跟請假表單「按班級科目填一次」一致）
  const sameLesson = (r: Row) =>
    rows.filter(
      (x) =>
        x.id === r.id ||
        (editable(x) && !!r.leave_group && x.leave_group === r.leave_group && x.subject === r.subject && x.classes?.grade_level === r.classes?.grade_level && x.classes?.class_name === r.classes?.class_name),
    );

  async function saveNote(r: Row) {
    if (!editing) return;
    setSaving(true);
    const { error } = await supabase.rpc('set_leave_handover', { p_ids: sameLesson(r).map((x) => x.id), p_note: editing.text });
    setSaving(false);
    if (error) {
      return alert(/set_leave_handover/.test(error.message) ? '儲存失敗：資料庫還沒有這個功能，請系統管理員先執行 sql/188_edit_leave_handover.sql。' : '儲存失敗：' + error.message);
    }
    setEditing(null);
    // 代課老師的通知信立刻寄出
    supabase.auth.getSession().then(({ data }) => {
      const token = data.session?.access_token;
      if (token) fetch('/api/delegation/notify', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    });
    await load();
  }

  async function load() {
    const { data, error } = await supabase.from('substitute_assignments').select(SELECT).eq('original_teacher_id', teacherId).order('substitute_date', { ascending: false }).limit(100);
    if (error) setError(error.message);
    else {
      setRows((data ?? []) as any);
      setNotes(await fetchHandoverNotes((data ?? []).map((r: any) => r.id)));
    }
  }
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teacherId, refreshKey]);

  async function cancel(r: Row) {
    if (!confirm(`取消 ${r.substitute_date} 第${r.period_no}節的請假？`)) return;
    const { error } = await supabase.from('substitute_assignments').update({ status: '已取消', cancelled_at: new Date().toISOString() }).eq('id', r.id);
    if (error) alert('取消失敗：' + error.message);
    await load();
  }

  return (
    <div>
      {error && <p style={{ fontSize: 12, color: '#A32D2D' }}>讀取失敗：{error}（請確認 sql/110_leave_and_substitute.sql 是否已執行）</p>}
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ borderBottom: '1px solid var(--line-strong)', textAlign: 'left' }}>
            {['日期', '節次', '班級／科目', '假別', '代課老師', '狀態', ''].map((h) => (
              <th key={h} style={{ padding: 8 }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} style={{ borderBottom: '1px solid var(--line)', color: r.status === '已取消' ? 'var(--sub)' : undefined }}>
              <td style={{ padding: 8 }}>{r.substitute_date}</td>
              <td style={{ padding: 8 }}>第{r.period_no}節</td>
              <td style={{ padding: 8 }}>{r.classes ? `${r.classes.grade_level}${r.classes.class_name}` : '社團'}／{r.subject}
                {editing?.id === r.id ? (
                  <div style={{ marginTop: 4 }}>
                    <textarea
                      value={editing.text}
                      onChange={(e) => setEditing({ id: r.id, text: e.target.value })}
                      maxLength={500}
                      rows={3}
                      autoFocus
                      placeholder="例：上到第 3 課第 2 段；作業收習作第 10 頁"
                      style={{ display: 'block', width: '100%', minWidth: 220, padding: 6, fontSize: 13, resize: 'vertical' }}
                    />
                    <div style={{ fontSize: 12, color: '#A36A00', margin: '4px 0' }}>
                      {sameLesson(r).length > 1 ? `會一起更新這次請假同班同科的 ${sameLesson(r).length} 節。` : ''}仍請與代課老師當面交接一次。
                    </div>
                    <button onClick={() => saveNote(r)} disabled={saving} style={{ fontSize: 12, padding: '3px 10px', marginRight: 6 }}>{saving ? '儲存中…' : '儲存'}</button>
                    <button onClick={() => setEditing(null)} disabled={saving} style={{ fontSize: 12, padding: '3px 10px' }}>取消</button>
                  </div>
                ) : (
                  <>
                    <HandoverNote note={notes[r.id]} />
                    {editable(r) && (
                      <button onClick={() => setEditing({ id: r.id, text: notes[r.id] ?? '' })} style={{ display: 'block', fontSize: 12, padding: '3px 10px', marginTop: 4 }}>
                        {notes[r.id] ? '修改進度' : '補填進度'}
                      </button>
                    )}
                  </>
                )}
              </td>
              <td style={{ padding: 8 }}>{r.leave_type ?? '—'}</td>
              <td style={{ padding: 8 }}>{r.substitute_teacher_id ? teacherNames[r.substitute_teacher_id] ?? '—' : '尚未安排'}</td>
              <td style={{ padding: 8 }}><Badge s={r.status} /></td>
              <td style={{ padding: 8 }}>
                {(r.status === '待核准' || r.status === '待安排' || r.status === '已排定') && r.substitute_date >= today() && (
                  <button onClick={() => cancel(r)} style={{ fontSize: 12, padding: '3px 10px' }}>取消請假</button>
                )}
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={7} style={{ padding: 16, color: 'var(--sub)', textAlign: 'center' }}>還沒有請假紀錄</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/** 教務處：老師已請假、但還沒指定代課老師的節次，在這裡補上代課人選 */
export function PendingLeavePanel({ term, teachers, onChanged, refreshKey }: { term: { academic_year: number; term: string } | null; teachers: TeacherOption[]; onChanged: () => void; refreshKey: number }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [opts, setOpts] = useState<Record<string, TeacherOption[]>>({});
  const [pick, setPick] = useState<Record<string, string>>({});
  const teacherGroups = useTeacherGroups();
  const names = Object.fromEntries(teachers.map((t) => [t.id, t.name]));

  async function load() {
    const { data } = await supabase.from('substitute_assignments').select(SELECT).eq('status', '待安排').gte('substitute_date', today()).order('substitute_date').limit(200);
    setRows((data ?? []) as any);
  }
  useEffect(() => {
    load();
  }, [refreshKey]);

  async function loadOpts(r: Row) {
    const { data } = await supabase.rpc('available_substitute_teachers', {
      p_academic_year: r.academic_year,
      p_term: r.term,
      p_weekday: r.weekday,
      p_period_no: r.period_no,
      p_date: r.substitute_date,
    });
    setOpts((o) => ({ ...o, [r.id]: (data ?? []).map((x: any) => ({ id: x.teacher_id, name: x.teacher_name })).filter((t: TeacherOption) => t.id !== r.original_teacher_id) }));
  }
  useEffect(() => {
    rows.forEach((r) => loadOpts(r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.map((r) => r.id).join(',')]);

  async function assign(r: Row) {
    const sub = pick[r.id];
    if (!sub) return alert('請先選代課老師');
    const { error } = await supabase.from('substitute_assignments').update({ substitute_teacher_id: sub, status: '已排定' }).eq('id', r.id);
    if (error) return alert('安排失敗：' + error.message);
    await load();
    onChanged();
  }

  if (!term) return null;
  if (rows.length === 0) return <p style={{ fontSize: 12, color: 'var(--sub)' }}>目前沒有等待安排代課老師的請假。</p>;
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
      <thead>
        <tr style={{ borderBottom: '1px solid var(--line-strong)', textAlign: 'left' }}>
          {['日期', '節次', '班級／科目', '請假老師', '假別／事由', '安排代課老師', ''].map((h) => (
            <th key={h} style={{ padding: 8 }}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} style={{ borderBottom: '1px solid var(--line)' }}>
            <td style={{ padding: 8 }}>{r.substitute_date}</td>
            <td style={{ padding: 8 }}>第{r.period_no}節</td>
            <td style={{ padding: 8 }}>{r.classes ? `${r.classes.grade_level}${r.classes.class_name}` : '社團'}／{r.subject}</td>
            <td style={{ padding: 8 }}>{names[r.original_teacher_id] ?? '—'}</td>
            <td style={{ padding: 8 }}>{[r.leave_type, r.reason].filter(Boolean).join('／') || '—'}</td>
            <td style={{ padding: 8 }}>
              <select value={pick[r.id] ?? ''} onChange={(e) => setPick((p) => ({ ...p, [r.id]: e.target.value }))} style={{ padding: 5, minWidth: 150 }}>
                <option value="">{opts[r.id] ? (opts[r.id].length ? '選空堂老師' : '查不到空堂老師') : '查詢中…'}</option>
                <TeacherOptgroups teachers={opts[r.id] ?? []} groups={teacherGroups} />
              </select>
            </td>
            <td style={{ padding: 8 }}>
              <button onClick={() => assign(r)} style={{ fontSize: 12, padding: '3px 10px' }}>安排</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 教務主任（教務處主管／系統管理員S）：老師自己送出的請假，在這裡同意或退回；同意後才通知代課老師 */
export function ApproveLeavePanel({ teachers, isLead, isPrincipal, onChanged, refreshKey }: { teachers: TeacherOption[]; isLead: boolean; isPrincipal: boolean; onChanged: () => void; refreshKey: number }) {
  // 規則：一般老師的請假由教務主任（或校長／管理員S）核定；教務主任自己的請假只能由校長（管理員S）核定；
  // 任何人都不能核定自己的請假。資料庫端同樣會擋。
  const [leadIds, setLeadIds] = useState<Set<string>>(new Set());
  const [myTeacherId, setMyTeacherId] = useState<string | null>(null);
  useEffect(() => {
    supabase.rpc('academic_lead_teacher_ids').then(({ data }) => setLeadIds(new Set((data ?? []) as string[])));
    supabase.auth.getUser().then(async ({ data }) => {
      const uid = data.user?.id;
      if (!uid) return;
      const { data: t } = await supabase.from('teachers').select('id').eq('app_user_id', uid).maybeSingle();
      setMyTeacherId(t?.id ?? null);
    });
  }, []);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const names = Object.fromEntries(teachers.map((t) => [t.id, t.name]));

  async function load() {
    const { data } = await supabase.from('substitute_assignments').select(SELECT).eq('status', '待核准').order('substitute_date').limit(500);
    setRows((data ?? []) as any);
  }
  useEffect(() => {
    load();
  }, [refreshKey]);

  // 同一次請假（leave_group）合成一張卡片，一次同意或退回
  const groups = Object.values(
    rows.reduce<Record<string, Row[]>>((acc, r) => {
      (acc[r.leave_group ?? r.id] ??= []).push(r);
      return acc;
    }, {}),
  );

  async function decide(list: Row[], approve: boolean) {
    let note = '';
    if (!approve) {
      note = (prompt('退回原因（會通知請假老師）：') ?? '').trim();
      if (!note) return;
    } else if (!confirm(`同意 ${names[list[0].original_teacher_id] ?? ''} 老師共 ${list.length} 節的請假？同意後會通知請假老師與代課老師。`)) return;
    setBusy(true);
    const { error } = await supabase.rpc('decide_leave', { p_ids: list.map((r) => r.id), p_approve: approve, p_note: note || null });
    setBusy(false);
    if (error) return alert('處理失敗：' + error.message);
    supabase.auth.getSession().then(({ data }) => {
      const token = data.session?.access_token;
      if (token) fetch('/api/delegation/notify', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    });
    await load();
    onChanged();
  }

  if (rows.length === 0) return <p style={{ fontSize: 12, color: 'var(--sub)' }}>目前沒有等待核准的節次請假。</p>;
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {groups.map((g) => {
        const first = g[0];
        const dates = Array.from(new Set(g.map((r) => r.substitute_date))).sort();
        const byLead = leadIds.has(first.original_teacher_id);
        const mine = !!myTeacherId && first.original_teacher_id === myTeacherId;
        const can = !mine && (byLead ? isPrincipal : isPrincipal || isLead);
        const why = mine ? '這是您自己的請假，不能自己核定，請由另一位核定人處理。' : byLead ? '教務主任的請假由校長（管理員S）核定。' : '只有教務主任（教務處主管）可以同意或退回。';
        return (
          <div key={first.leave_group ?? first.id} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 12, background: '#fffaf0' }}>
            <div style={{ fontSize: 13, marginBottom: 6 }}>
              <b>{names[first.original_teacher_id] ?? '—'}</b>　{first.leave_type ?? '請假'}　共 {g.length} 節　{dates[0]}
              {dates.length > 1 ? `～${dates[dates.length - 1]}` : ''}
              {first.reason ? `　事由：${first.reason}` : ''}
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, marginBottom: 8 }}>
              <tbody>
                {g.map((r) => (
                  <tr key={r.id} style={{ borderTop: '1px dashed var(--line)' }}>
                    <td style={{ padding: '3px 6px' }}>{r.substitute_date}</td>
                    <td style={{ padding: '3px 6px' }}>第{r.period_no}節</td>
                    <td style={{ padding: '3px 6px' }}>{r.classes ? `${r.classes.grade_level}${r.classes.class_name}` : '社團'}／{r.subject}</td>
                    <td style={{ padding: '3px 6px' }}>代課：{r.substitute_teacher_id ? names[r.substitute_teacher_id] ?? '—' : '尚未選'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {can ? (
              <span style={{ display: 'flex', gap: 8 }}>
                <button disabled={busy} onClick={() => decide(g, true)} style={{ padding: '4px 14px', fontSize: 13 }}>同意</button>
                <button disabled={busy} onClick={() => decide(g, false)} style={{ padding: '4px 14px', fontSize: 13 }}>退回</button>
              </span>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--sub)' }}>{why}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
