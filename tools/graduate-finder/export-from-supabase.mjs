// 從資料庫匯出：①證書登記簿（新發＋舊證書，含字號）→ data/graduates.json
//               ②有電子成績的畢業生成績明細 → data/transcripts.json
// 需要環境變數 NEXT_PUBLIC_SUPABASE_URL 與 SUPABASE_SERVICE_ROLE_KEY（會自動讀專案根目錄的 .env.local）。
// ⚠ 服務金鑰權限很大，只在教務處自己的電腦執行；匯出檔含學生個資，不要上傳或 commit（data/ 已在 .gitignore）。
// 用法：node export-from-supabase.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(here, '..', '..', '.env.local');
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error('缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY'); process.exit(1); }
const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

async function all(table, select, build = (q) => q) {
  const out = []; for (let from = 0; ; from += 1000) {
    const { data, error } = await build(sb.from(table).select(select)).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`); out.push(...data); if (data.length < 1000) break;
  } return out;
}
async function byIds(table, select, col, ids) {
  const out = []; for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await sb.from(table).select(select).in(col, ids.slice(i, i + 150));
    if (error) throw new Error(`${table}: ${error.message}`); out.push(...data);
  } return out;
}

const certs = await all('graduation_certificates', '*');
const graduates = certs.map((c) => ({
  id: c.id, name: c.name_snapshot, graduation_year: c.kind === '補發' ? (c.academic_year ? c.academic_year + 1 : null) : (c.cert_year ?? (c.academic_year ? c.academic_year + 1 : null)), level: c.level, round_no: c.round_no,
  class_name: c.class_name, seat_no: c.seat_no, student_no: c.student_no, gender: c.gender_snapshot, origin: c.origin_snapshot, cert_no: c.cert_no,
  cert_type: c.cert_type, kind: c.kind, status: c.status, is_legacy: c.is_legacy, issue_date: c.issue_date, replaces_id: c.replaces_id,
}));
console.log(`證書登記簿：${graduates.length} 筆`);

// 成績：學號對得上、且姓名一致才匯出（舊學號曾被不同人重複使用，只比學號會印錯人）
const nos = [...new Set(graduates.map((g) => g.student_no).filter(Boolean))];
const studs = await byIds('students', 'student_no,name', 'student_no', nos);
const nameOf = new Map(studs.map((s) => [s.student_no, s.name]));
const okNos = new Set(graduates.filter((g) => g.student_no && nameOf.get(g.student_no) === g.name).map((g) => g.student_no));
const enr = await byIds('enrollments', 'id,student_no,class_id,term,seat_no', 'student_no', [...okNos]);
const classIds = [...new Set(enr.map((e) => e.class_id))];
const classes = new Map((await byIds('classes', 'id,class_name,academic_year', 'id', classIds)).map((c) => [c.id, c]));
const scores = await byIds('scores', 'enrollment_id,exam_type,subject,score', 'enrollment_id', enr.map((e) => e.id));
// 班排名：同班同學期所有人的學期總分
const mates = await byIds('enrollments', 'id,class_id,term', 'class_id', classIds);
const totals = new Map((await byIds('student_total_scores', 'enrollment_id,total_score', 'enrollment_id', mates.map((m) => m.id))).map((t) => [t.enrollment_id, t.total_score]));
const groupKey = (e) => `${e.class_id}|${e.term}`;
const groups = new Map(); for (const m of mates) { const k = groupKey(m); (groups.get(k) || groups.set(k, []).get(k)).push(m); }

const transcripts = {};
for (const no of okNos) {
  const terms = [];
  for (const e of enr.filter((x) => x.student_no === no)) {
    const cls = classes.get(e.class_id); if (!cls) continue;
    const bySub = new Map();
    for (const s of scores.filter((x) => x.enrollment_id === e.id)) {
      const r = bySub.get(s.subject) || { subject: s.subject, midterm: null, final: null, daily: null };
      if (s.exam_type === '期中考') r.midterm = s.score; else if (s.exam_type === '期末考') r.final = s.score; else if (s.exam_type === '平時分') r.daily = s.score;
      bySub.set(s.subject, r);
    }
    if (!bySub.size) continue;
    const mine = totals.get(e.id); const grp = (groups.get(groupKey(e)) || []).map((m) => totals.get(m.id)).filter((v) => v != null);
    terms.push({ academic_year: cls.academic_year, term: e.term, class_name: cls.class_name, seat_no: e.seat_no, subjects: [...bySub.values()],
      total: mine ?? null, rank: mine != null ? grp.filter((v) => Number(v) > Number(mine)).length + 1 : null, class_size: grp.length || null });
  }
  if (terms.length) transcripts[no] = { name: nameOf.get(no), terms };
}
fs.mkdirSync(path.join(here, 'data'), { recursive: true });
fs.writeFileSync(path.join(here, 'data', 'graduates.json'), JSON.stringify(graduates));
fs.writeFileSync(path.join(here, 'data', 'transcripts.json'), JSON.stringify(transcripts));
const sf = path.join(here, 'data', 'school.json');
if (!fs.existsSync(sf)) fs.writeFileSync(sf, JSON.stringify({ name: '泰國清萊雲南會館附屬美賽華雲學校' }, null, 2));
console.log(`成績單資料：${Object.keys(transcripts).length} 位 → data/transcripts.json`);
