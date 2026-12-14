'use client';

// 整天請假（當天沒有課的教職員）：表單、清單、核准。資料表 staff_leaves，寫入一律走資料庫函式（sql/174）。
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import type { TeacherOption } from '@/components/leave/LeaveForm';

const LEAVE_TYPES = ['事假', '病假', '公假', '公出', '喪假', '婚假', '產假／陪產假', '其他'];

type Row = {
  id: string;
  teacher_id: string;
  start_date: string;
  end_date: string;
  leave_type: string;
  reason: string | null;
  status: '待核准' | '已核准' | '已取消';
  approval_note: string | null;
};

const SELECT = 'id, teacher_id, start_date, end_date, leave_type, reason, status, approval_note';
const field: React.CSSProperties = { display: 'block', padding: 6, marginTop: 4 };
const cell: React.CSSProperties = { padding: '4px 8px' };
const span = (r: Row) => (r.end_date > r.start_date ? `${r.start_date} ～ ${r.end_date}` : r.start_date);
const today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10); // 泰國日期

/** 通知是資料庫寫的，這裡立刻把佇列裡的通知信寄出 */
function flushNotifications() {
  supabase.auth.getSession().then(({ data }) => {
    const token = data.session?.access_token;
    if (token) fetch('/api/delegation/notify', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
  });
}

export function StaffLeaveForm({ mode, teachers = [], onDone }: { mode: 'self' | 'proxy'; teachers?: TeacherOption[]; onDone?: () => void }) {
  const [teacherId, setTeacherId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [leaveType, setLeaveType] = useState('事假');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (mode === 'proxy' && !teacherId) return alert('請先選擇請假人員');
    if (!from) return alert('請選擇請假日期');
    const range = to && to > from ? `${from} ～ ${to}` : from;
    if (!confirm(`登記整天${leaveType}：${range}${mode === 'self' ? '，送出後等待核准' : ''}。確定送出嗎？`)) return;
    setBusy(true);
    const { error } = await supabase.rpc('request_staff_leave', {
      p_teacher: mode === 'proxy' ? teacherId : null,
      p_from: from,
      p_to: to || from,
      p_type: leaveType,
      p_reason: reason.trim() || null,
    });
    setBusy(false);
    if (error) return alert('送出失敗：' + error.message);
    flushNotifications();
    alert(mode === 'self' ? '已送出，等待核准。' : '已登記。');
    setFrom('');
    setTo('');
    setReason('');
    if (mode === 'proxy') setTeacherId('');
    onDone?.();
  }

  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', fontSize: 13 }}>
      {mode === 'proxy' && (
        <label>
          請假人員
          <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} style={{ ...field, minWidth: 160 }}>
            <option value="">— 選擇人員 —</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        請假起日
        <input type="date" value={from} min={mode === 'self' ? today() : undefined} onChange={(e) => { setFrom(e.target.value); if (to && e.target.value > to) setTo(''); }} style={field} />
      </label>
      <label>
        迄日（單日可不填）
        <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} style={field} />
      </label>
      <label>
        假別
        <select value={leaveType} onChange={(e) => setLeaveType(e.target.value)} style={field}>
          {LEAVE_TYPES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </label>
      <label style={{ flex: 1, minWidth: 160 }}>
        事由（選填）
        <input value={reason} onChange={(e) => setReason(e.target.value)} style={{ ...field, width: '100%' }} />
      </label>
      <button type="button" onClick={submit} disabled={busy} style={{ padding: '7px 18px', cursor: 'pointer' }}>
        {busy ? '送出中…' : '送出整天請假'}
      </button>
    </div>
  );
}

/** teacherId 有給＝只列本人（可取消還沒開始的）；沒給＝教務處看全部（任何一筆都可取消） */
export function StaffLeaveList({ teacherId, teachers, refreshKey }: { teacherId?: string; teachers?: TeacherOption[]; refreshKey: number }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const names = Object.fromEntries((teachers ?? []).map((t) => [t.id, t.name]));

  async function load() {
    let q = supabase.from('staff_leaves').select(SELECT).order('start_date', { ascending: false }).limit(50);
    if (teacherId) q = q.eq('teacher_id', teacherId);
    const { data, error } = await q;
    setError(error ? '讀取整天請假紀錄失敗：' + error.message : '');
    setRows((data ?? []) as Row[]);
  }
  useEffect(() => {
    load();
  }, [teacherId, refreshKey]);

  async function cancel(r: Row) {
    if (!confirm(`取消 ${span(r)} 的${r.leave_type}？`)) return;
    const { error } = await supabase.rpc('cancel_staff_leave', { p_id: r.id });
    if (error) return alert('取消失敗：' + error.message);
    load();
  }

  if (error) return <p style={{ fontSize: 12, color: '#c00' }}>{error}</p>;
  if (rows.length === 0) return <p style={{ fontSize: 12, color: 'var(--sub)' }}>沒有整天請假紀錄。</p>;
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, marginTop: 12 }}>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} style={{ borderTop: '1px dashed var(--line)' }}>
            {!teacherId && <td style={cell}>{names[r.teacher_id] ?? '—'}</td>}
            <td style={cell}>{span(r)}</td>
            <td style={cell}>{[r.leave_type, r.reason].filter(Boolean).join('／')}</td>
            <td style={cell}>{r.status}{r.status === '已取消' && r.approval_note ? `（${r.approval_note}）` : ''}</td>
            <td style={cell}>
              {r.status !== '已取消' && (!teacherId || r.start_date >= today()) && (
                <button type="button" onClick={() => cancel(r)} style={{ fontSize: 12 }}>取消</button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 待核准的整天請假。誰能核定的規則與節次假相同，資料庫端也會擋。沒有待核准的就不顯示。 */
export function ApproveStaffLeavePanel({ teachers, isLead, isPrincipal, onChanged, refreshKey }: { teachers: TeacherOption[]; isLead: boolean; isPrincipal: boolean; onChanged: () => void; refreshKey: number }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [leadIds, setLeadIds] = useState<Set<string>>(new Set());
  const [myTeacherId, setMyTeacherId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const names = Object.fromEntries(teachers.map((t) => [t.id, t.name]));

  useEffect(() => {
    supabase.rpc('academic_lead_teacher_ids').then(({ data }) => setLeadIds(new Set((data ?? []) as string[])));
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: t } = await supabase.from('teachers').select('id').eq('app_user_id', data.user.id).maybeSingle();
      setMyTeacherId(t?.id ?? null);
    });
  }, []);

  async function load() {
    const { data } = await supabase.from('staff_leaves').select(SELECT).eq('status', '待核准').order('start_date').limit(200);
    setRows((data ?? []) as Row[]);
  }
  useEffect(() => {
    load();
  }, [refreshKey]);

  async function decide(r: Row, approve: boolean) {
    let note = '';
    if (!approve) {
      note = (prompt('退回原因（會通知請假人）：') ?? '').trim();
      if (!note) return;
    } else if (!confirm(`同意 ${names[r.teacher_id] ?? ''} ${span(r)} 的整天${r.leave_type}？`)) return;
    setBusy(true);
    const { error } = await supabase.rpc('decide_staff_leave', { p_id: r.id, p_approve: approve, p_note: note || null });
    setBusy(false);
    if (error) return alert('處理失敗：' + error.message);
    flushNotifications();
    await load();
    onChanged();
  }

  if (rows.length === 0) return null;
  return (
    <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
      {rows.map((r) => {
        const mine = r.teacher_id === myTeacherId;
        const byLead = leadIds.has(r.teacher_id);
        const can = !mine && (byLead ? isPrincipal : isPrincipal || isLead);
        return (
          <div key={r.id} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 12, background: '#fffaf0', fontSize: 13 }}>
            <div style={{ marginBottom: 6 }}>
              <b>{names[r.teacher_id] ?? '—'}</b>　整天{r.leave_type}　{span(r)}
              {r.reason ? `　事由：${r.reason}` : ''}
            </div>
            {can ? (
              <span style={{ display: 'flex', gap: 8 }}>
                <button disabled={busy} onClick={() => decide(r, true)} style={{ padding: '4px 14px' }}>同意</button>
                <button disabled={busy} onClick={() => decide(r, false)} style={{ padding: '4px 14px' }}>退回</button>
              </span>
            ) : (
              <span style={{ fontSize: 12, color: 'var(--sub)' }}>
                {mine ? '這是您自己的請假，請由另一位核定人處理。' : byLead ? '教務主任的請假由校長（管理員S）核定。' : '只有教務主任（教務處主管）可以同意或退回。'}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
