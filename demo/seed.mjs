// 體驗版假資料產生腳本。
//
// ⚠️ 只能對「體驗站」的 Supabase 專案執行。內建三道保險避免誤打到正式站：
//    1. 必須明確設定 DEMO_ALLOW_SEED=yes；
//    2. 資料庫裡只要有「不是 @example.com／@portal.internal」的登入帳號，就直接中止；
//    3. 資料庫裡只要已有「不是示範用」的學生，就直接中止。
//
// 用法（在專案根目錄，環境變數放在 demo/.env.demo，內容見 demo/README.md）：
//   node --env-file=demo/.env.demo demo/seed.mjs
//
// 可重複執行：會先清掉上一次產生的示範資料再重建（登入帳號會保留並更新密碼）。
// 全部資料都是虛構的；沒有任何真實的學生、教師或家長資料。
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

// ---- 示範帳號（要跟 lib/demoAccounts.ts 保持一致；tools/unit-tests/demo.test.mjs 會檢查）----
export const DEMO_PASSWORD = 'Demo2026trial';
export const DEMO_ACCOUNTS = [
  { key: 'admin', email: 'demo-admin@example.com', name: '示範系統管理員', role: 'system_admin_s' },
  { key: 'academic', email: 'demo-academic@example.com', name: '陳教務主任', role: 'admin_a' },
  { key: 'discipline', email: 'demo-discipline@example.com', name: '林訓導主任', role: 'admin_b' },
  { key: 'general', email: 'demo-general@example.com', name: '黃總務主任', role: 'admin_b' },
  { key: 'homeroom', email: 'demo-homeroom@example.com', name: '王導師', role: 'homeroom_teacher' },
  { key: 'teacher', email: 'demo-teacher@example.com', name: '李老師', role: 'subject_teacher' },
];
export const DEMO_PARENT = { loginCode: 'HY131001', phone: '0812340001' };

// 單元測試只需要上面的帳號清單，會設 DEMO_SEED_IMPORT_ONLY=1 來避免真的去連資料庫
if (!process.env.DEMO_SEED_IMPORT_ONLY) await main();

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (process.env.DEMO_ALLOW_SEED !== 'yes') die('請在 demo/.env.demo 設定 DEMO_ALLOW_SEED=yes（確認這是體驗站的資料庫）');
  if (!url || !key) die('缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY');
  const sb = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
  console.log('目標資料庫：', url);

  await safetyChecks(sb);

  const today = new Date();
  const { academicYear, term, termStart } = currentTerm(today);
  console.log(`示範學期：${academicYear} ${term}（開學日 ${termStart}）`);

  console.log('1/9 建立示範登入帳號…');
  const authIds = await ensureAuthUsers(sb);

  console.log('2/9 清掉上一次的示範資料…');
  await wipe(sb);

  console.log('3/9 學期、教師、帳號權限…');
  const rng = mulberry32(20260101);
  const ctx = { sb, academicYear, term, termStart, today, rng, authIds };
  await seedStaff(ctx);

  console.log('4/9 班級、學生、監護人…');
  await seedStudents(ctx);

  console.log('5/9 科目、課表…');
  await seedCurriculum(ctx);

  console.log('6/9 成績…');
  await seedScores(ctx);

  console.log('7/9 出缺勤…');
  await seedAttendance(ctx);

  console.log('8/9 公佈欄、學校名稱、家長帳號…');
  await seedMisc(ctx);

  console.log('9/9 完成。');
  console.log('接下來請在資料庫執行：select public.demo_take_snapshot();   （把這份資料拍成每日重置的初始狀態）');
}

function die(msg) {
  console.error('✖ ' + msg);
  process.exit(1);
}

// ---------------- 保險 ----------------
async function safetyChecks(sb) {
  let page = 1;
  for (;;) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error) die('讀取登入帳號失敗：' + error.message);
    for (const u of data.users) {
      const em = (u.email ?? '').toLowerCase();
      if (!em.endsWith('@example.com') && !em.endsWith('@portal.internal')) {
        die(`資料庫裡有非示範帳號（${em}）。這看起來不是體驗站的資料庫，已中止。`);
      }
    }
    if (data.users.length < 200) break;
    page++;
  }
  const { data: st, error } = await sb.from('students').select('student_no').limit(1000);
  if (error) die('讀取學生資料失敗（資料庫是否已安裝完成？）：' + error.message);
  const foreign = (st ?? []).filter((s) => !/^\d{6}$/.test(s.student_no) || !isDemoStudentNo(s.student_no));
  if (foreign.length > 0) die('資料庫裡有非示範學生，已中止。');
}
function isDemoStudentNo(no) {
  return /^(13|14|23|33)[12]\d{3}$/.test(no);
}

// ---------------- 學期 ----------------
// 學校學制：上學期 5/1 開學、下學期 10/20 開學，學年度＝開學那一年。
function currentTerm(d) {
  const y = d.getFullYear();
  const md = (d.getMonth() + 1) * 100 + d.getDate();
  if (md >= 1020) return { academicYear: y, term: '下學期', termStart: `${y}-10-20` };
  if (md >= 501) return { academicYear: y, term: '上學期', termStart: `${y}-05-01` };
  return { academicYear: y - 1, term: '下學期', termStart: `${y - 1}-10-20` };
}

// ---------------- 工具 ----------------
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function insert(sb, table, rows) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from(table).insert(rows.slice(i, i + 500));
    if (error) die(`寫入 ${table} 失敗：${error.message}${error.details ? ' / ' + error.details : ''}`);
  }
}

// ---------------- 帳號 ----------------
async function ensureAuthUsers(sb) {
  const ids = {};
  const existing = new Map();
  let page = 1;
  for (;;) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error) die('讀取帳號失敗：' + error.message);
    for (const u of data.users) existing.set((u.email ?? '').toLowerCase(), u.id);
    if (data.users.length < 200) break;
    page++;
  }
  for (const a of DEMO_ACCOUNTS) {
    const id = existing.get(a.email);
    if (id) {
      const { error } = await sb.auth.admin.updateUserById(id, { password: DEMO_PASSWORD, email_confirm: true });
      if (error) die(`更新帳號 ${a.email} 失敗：${error.message}`);
      ids[a.key] = id;
    } else {
      const { data, error } = await sb.auth.admin.createUser({ email: a.email, password: DEMO_PASSWORD, email_confirm: true });
      if (error) die(`建立帳號 ${a.email} 失敗：${error.message}`);
      ids[a.key] = data.user.id;
    }
  }
  return ids;
}

// 依外鍵順序，由子到父清掉上一次產生的資料（只清示範會寫的表）
const WIPE_ORDER = [
  ['attendance', 'id'],
  ['scores', 'id'],
  ['class_schedule', 'id'],
  ['submission_windows', 'id'],
  ['portal_accounts', 'id'],
  ['guardians', 'id'],
  ['enrollments', 'id'],
  ['classes', 'id'],
  ['students', 'student_no'],
  ['curriculum', 'id'],
  ['period_config', 'id'],
  ['grading_rules', 'academic_year'],
  ['bulletin_posts', 'id'],
  ['app_user_departments', 'id'],
  ['teachers', 'id'],
  ['app_users', 'id'],
  ['academic_terms', 'id'],
];
async function wipe(sb) {
  for (const [table, col] of WIPE_ORDER) {
    const { error } = await sb.from(table).delete().not(col, 'is', null);
    if (error) die(`清除 ${table} 失敗：${error.message}`);
  }
}

// ---------------- 教師與帳號 ----------------
const TEACHERS = [
  // key, 姓名, 對應的示範帳號（沒有帳號就 null）, 任教科目
  { key: 'li', name: '李老師', account: 'teacher', subject: '國文' },
  { key: 'zhang', name: '張老師', account: null, subject: '英文' },
  { key: 'liu', name: '劉老師', account: null, subject: '數學' },
  { key: 'yang', name: '楊老師', account: null, subject: '自然' },
  { key: 'wang', name: '王導師', account: 'homeroom', subject: '社會' },
];
const SUBJECTS = TEACHERS.map((t) => t.subject);

async function seedStaff(ctx) {
  const { sb, academicYear, term, termStart, authIds } = ctx;
  await insert(sb, 'academic_terms', [{ academic_year: academicYear, term, term_start_date: termStart, is_current: true, status: '進行中' }]);
  await insert(sb, 'grading_rules', [{ academic_year: academicYear, term, midterm_weight: 0.35, final_weight: 0.35, daily_weight: 0.3 }]);

  await insert(
    sb,
    'app_users',
    DEMO_ACCOUNTS.map((a) => ({ id: authIds[a.key], name: a.name, role: a.role, must_change_password: false }))
  );
  await insert(sb, 'app_user_departments', [
    { app_user_id: authIds.academic, department: 'academic', level: 'lead' },
    { app_user_id: authIds.discipline, department: 'discipline', level: 'lead' },
    { app_user_id: authIds.general, department: 'general', level: 'lead' },
  ]);

  ctx.teacherIds = {};
  const rows = TEACHERS.map((t) => {
    const id = randomUUID();
    ctx.teacherIds[t.key] = id;
    return { id, name: t.name, app_user_id: t.account ? authIds[t.account] : null };
  });
  await insert(sb, 'teachers', rows);
}

// ---------------- 班級與學生 ----------------
const CLASSES = [
  { name: '初一甲', grade: '初一', dept: '國中', code: '13', homeroom: 'wang' },
  { name: '初一乙', grade: '初一', dept: '國中', code: '14', homeroom: 'zhang' },
  { name: '初二甲', grade: '初二', dept: '國中', code: '23', homeroom: 'liu' },
  { name: '高一甲', grade: '高一', dept: '高中', code: '33', homeroom: 'yang' },
];
const SURNAMES = ['王', '陳', '林', '黃', '李', '張', '劉', '楊', '吳', '趙', '周', '徐', '孫', '馬', '朱', '胡'];
const BOY = ['小明', '志豪', '家豪', '建宏', '俊傑', '宗翰', '承恩', '冠宇', '柏翰', '彥廷', '宇軒', '品睿'];
const GIRL = ['小美', '雅婷', '怡君', '佳穎', '欣怡', '宜庭', '詩涵', '靜宜', '佩珊', '思妤', '芷晴', '雨彤'];
const PER_CLASS = 12;

async function seedStudents(ctx) {
  const { sb, academicYear, term, rng } = ctx;
  ctx.classes = [];
  ctx.students = [];
  const classRows = [];
  const studentRows = [];
  const guardianRows = [];
  const enrollRows = [];
  let g = 0; // 全校流水號
  for (const c of CLASSES) {
    const id = randomUUID();
    classRows.push({ id, class_name: c.name, academic_year: academicYear, department: c.dept, grade_level: c.grade, homeroom_teacher_id: ctx.teacherIds[c.homeroom] });
    ctx.classes.push({ id, ...c });
    for (let i = 0; i < PER_CLASS; i++) {
      g++;
      const male = g % 2 === 1; // 全校第一位（王小明）是男生
      const no = `${c.code}${male ? '1' : '2'}${String(g).padStart(3, '0')}`;
      const name = g === 1 ? '王小明' : pick(rng, SURNAMES) + pick(rng, male ? BOY : GIRL);
      const born = new Date(2026 - (c.grade === '初一' ? 13 : c.grade === '初二' ? 14 : 16), Math.floor(rng() * 12), 1 + Math.floor(rng() * 27));
      studentRows.push({
        student_no: no,
        name,
        gender: male ? '男' : '女',
        dob: ymd(born),
        nationality: '泰國',
        address: '示範市示範路 ' + (10 + g) + ' 號',
        phone: '091234' + String(g).padStart(4, '0'),
      });
      guardianRows.push({
        student_no: no,
        relation: male ? '父親' : '母親',
        name: pick(rng, SURNAMES) + (male ? '大偉' : '美玲'),
        phone: '081234' + String(g).padStart(4, '0'),
      });
      enrollRows.push({ student_no: no, class_id: id, term, seat_no: i + 1, is_current: true });
      ctx.students.push({ no, classId: id, seat: i + 1, grade: c.grade });
    }
  }
  await insert(sb, 'classes', classRows);
  await insert(sb, 'students', studentRows);
  await insert(sb, 'guardians', guardianRows);
  await insert(sb, 'enrollments', enrollRows);
}

// ---------------- 科目、課表 ----------------
async function seedCurriculum(ctx) {
  const { sb, academicYear, term } = ctx;
  const cur = [];
  for (const grade of ['初一', '初二', '高一']) {
    for (const subject of SUBJECTS) cur.push({ academic_year: academicYear, term, grade_level: grade, subject, weight: 0.2, periods: 6 });
  }
  await insert(sb, 'curriculum', cur);

  const pc = [];
  for (let wd = 1; wd <= 5; wd++) pc.push({ scope: '全校', scope_ref: null, weekday: wd, period_count: 6 });
  await insert(sb, 'period_config', pc);

  // 課表：同一個時段、不同班級的科目一定不同（科目由 (星期+節次+班級序號) 決定），
  // 一科只有一位老師，所以老師不會在同一時段被排到兩個班。
  const rows = [];
  ctx.classes.forEach((c, ci) => {
    for (let wd = 1; wd <= 5; wd++) {
      for (let p = 1; p <= 6; p++) {
        const si = (wd + p + ci) % SUBJECTS.length;
        rows.push({ class_id: c.id, academic_year: academicYear, term, weekday: wd, period_no: p, subject: SUBJECTS[si], teacher_id: ctx.teacherIds[TEACHERS[si].key] });
      }
    }
  });
  await insert(sb, 'class_schedule', rows);
}

// ---------------- 成績 ----------------
async function seedScores(ctx) {
  const { sb, academicYear, term, rng } = ctx;
  const { data: enr, error } = await sb.from('enrollments').select('id, student_no').eq('term', term);
  if (error) die('讀取選課失敗：' + error.message);
  const rows = [];
  for (const e of enr ?? []) {
    const ability = 60 + rng() * 30; // 每位學生有自己的程度
    for (const subject of SUBJECTS) {
      for (const exam of ['期中考', '平時分']) {
        const s = Math.max(35, Math.min(100, Math.round(ability + (rng() - 0.5) * 24)));
        rows.push({ enrollment_id: e.id, exam_type: exam, subject, score: s });
      }
    }
  }
  await insert(sb, 'scores', rows);
  // 期中考鎖定（排名、成績單看得到）；期末考與平時分保持開放，讓體驗者可以自己登錄成績
  await insert(sb, 'submission_windows', [{ academic_year: academicYear, term, data_type: '期中考', scope: '全校', scope_ref: null, is_locked: true }]);
}

// ---------------- 出缺勤 ----------------
async function seedAttendance(ctx) {
  const { sb, today, termStart, rng } = ctx;
  const start = new Date(termStart + 'T00:00:00');
  const days = [];
  const d = new Date(today);
  d.setDate(d.getDate() - 1);
  while (days.length < 15 && d >= start) {
    if (d.getDay() >= 1 && d.getDay() <= 5) days.push(ymd(d));
    d.setDate(d.getDate() - 1);
  }
  const statuses = ['病假', '事假', '曠課', '遲到', '公假'];
  const rows = [];
  const seen = new Set();
  for (const s of ctx.students) {
    for (const day of days) {
      if (rng() > 0.06) continue; // 約 6% 的學生日有例外紀錄
      const status = pick(rng, statuses);
      const whole = status === '病假' || status === '事假';
      const periods = whole ? [1, 2, 3, 4, 5, 6] : [1 + Math.floor(rng() * 6)];
      for (const p of periods) {
        const k = `${s.no}|${day}|${p}`;
        if (seen.has(k)) continue;
        seen.add(k);
        rows.push({ student_no: s.no, record_date: day, period_no: p, status });
      }
    }
  }
  await insert(sb, 'attendance', rows);
}

// ---------------- 其他 ----------------
async function seedMisc(ctx) {
  const { sb } = ctx;
  const now = new Date().toISOString();
  await insert(sb, 'bulletin_posts', [
    { title: '歡迎來到校務行政系統體驗版', content: '這裡的學生、教師與成績全部是虛構的示範資料，歡迎自由操作。資料每天會自動重置。\n登入頁可以一鍵切換不同身分（管理員、教務、訓導、總務、導師、任課老師、家長）。', is_published: true, published_at: now },
    { title: '期中考成績已公布', content: '本學期期中考成績已鎖定，導師與家長可查詢成績與班級排名。', is_published: true, published_at: new Date(Date.now() - 86400000).toISOString() },
    { title: '本週五全校大掃除', content: '請各班導師提醒學生攜帶清潔用具。', is_published: true, published_at: new Date(Date.now() - 2 * 86400000).toISOString() },
  ]);

  // 學校名稱（聘書／成績單等會用到）
  const { error } = await sb
    .from('teacher_letter_settings')
    .upsert({ id: 1, school_name_zh: '示範學校', principal_name: '示範校長', chairman_name: '示範董事長', phone: '000-0000000', address: '示範市示範路 1 號' });
  if (error) console.warn('（略過）學校名稱未更新：' + error.message);

  // 家長登入帳號：代碼 HY＋學號，手機號碼跟監護人電話比對（auth 身分在第一次登入時才會自動建立）
  await insert(sb, 'portal_accounts', [{ student_no: DEMO_PARENT.loginCode.slice(2), login_code: DEMO_PARENT.loginCode, relation: '家長' }]);
}
