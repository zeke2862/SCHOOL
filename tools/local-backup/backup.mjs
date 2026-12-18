// 本機備份：把 Supabase 的資料存到這台電腦，並在寫完後重新讀回驗證。
//   node tools/local-backup/backup.mjs             備份「目前」的全部資料
//   node tools/local-backup/backup.mjs --history   另外把雲端既有的歷史備份抓下來
//   node tools/local-backup/backup.mjs --verify    只檢查磁碟上的備份能不能讀、內容有沒有變
// 目的資料夾預設 F:\校務系統備份，可用環境變數 LOCAL_BACKUP_DIR 覆寫。
// 金鑰讀專案根目錄的 .env.local，不會寫進備份資料夾。
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync, readdirSync, appendFileSync, rmSync, cpSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEST = process.env.LOCAL_BACKUP_DIR || 'F:\\校務系統備份';

const env = {};
for (const line of readFileSync(join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const URL_BASE = (env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;

async function api(path, init = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(URL_BASE + path, {
        ...init,
        headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, ...init.headers },
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      return res;
    } catch (e) {
      if (attempt >= 4) throw new Error(`讀取失敗 ${path}：${e.message}`);
      await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
}

const stamp = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '');
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function log(msg) {
  console.log(msg);
  appendFileSync(join(DEST, '備份紀錄.log'), `${stamp()}  ${msg}\n`, 'utf8');
}

/** 寫檔後立刻從磁碟讀回來比對雜湊並解析 JSON */
function writeVerified(path, value) {
  const buf = Buffer.from(JSON.stringify(value), 'utf8');
  writeFileSync(path, buf);
  const back = readFileSync(path);
  const hash = sha256(buf);
  if (sha256(back) !== hash) throw new Error(`寫入後讀回的內容不一致：${path}`);
  JSON.parse(back.toString('utf8'));
  return { bytes: buf.length, sha256: hash };
}

// 檢視表（由原始資料即時算出）不必備份，有些重算很久會讓整個備份逾時失敗；新增檢視表時補進這裡。
const VIEWS = new Set([
  'student_adjustments', 'subject_scores', 'subject_weighted_scores', 'student_base_scores', 'class_rankings',
  'club_submission_status', 'grade_rankings', 'graduation_certificate_directory', 'student_absence_counts',
  'students_exceeding_exam_deduction_threshold', 'teacher_schedule_conflicts', 'student_examtype_totals', 'student_total_scores',
]);

/** 向 API 要目前所有資料表與主鍵，之後新增的資料表會自動納入 */
async function listTables() {
  const spec = await (await api('/rest/v1/')).json();
  return Object.entries(spec.definitions)
    .filter(([name]) => !VIEWS.has(name))
    .map(([name, def]) => ({
      name,
      pk: Object.entries(def.properties).filter(([, p]) => p.description?.includes('<pk/>')).map(([c]) => c),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function countRows(table) {
  const res = await api(`/rest/v1/${table}?select=*`, { method: 'HEAD', headers: { Prefer: 'count=exact' } });
  return Number(res.headers.get('content-range').split('/')[1]);
}

async function fetchTable({ name, pk }) {
  const order = pk.length ? `&order=${pk.map((c) => `${c}.asc`).join(',')}` : '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const before = await countRows(name);
    const rows = [];
    // 一直抓到空的那一頁為止：不假設伺服器單次上限一定是 1000
    for (;;) {
      const page = await (await api(`/rest/v1/${name}?select=*${order}&limit=1000&offset=${rows.length}`)).json();
      if (page.length === 0) break;
      for (const r of page) rows.push(r);
    }
    const after = await countRows(name);
    const unique = !pk.length || new Set(rows.map((r) => JSON.stringify(pk.map((c) => r[c])))).size === rows.length;
    // 系統使用中筆數可能變動，落在前後兩次計數之間就算完整
    if (unique && rows.length >= Math.min(before, after) && rows.length <= Math.max(before, after)) return rows;
  }
  throw new Error(`資料表 ${name} 連續三次筆數對不上，備份中止`);
}

async function fetchAuthUsers() {
  const users = [];
  for (let page = 1; ; page++) {
    const body = await (await api(`/auth/v1/admin/users?page=${page}&per_page=1000`)).json();
    users.push(...body.users);
    if (body.users.length < 1000) return users;
  }
}

async function backupNow() {
  const tables = await listTables();
  if (tables.length < 50) throw new Error(`只看到 ${tables.length} 張資料表，明顯不對，備份中止`);
  const snapshot = {};
  let present = [];
  for (const t of tables) {
    const rows = await fetchTable(t);
    // 還原檔沿用系統原本的格式：出缺席只放非「出席」，「出席」另存一檔（合起來就是全部）
    if (t.name === 'attendance') {
      present = rows.filter((r) => r.status === '出席');
      snapshot[t.name] = rows.filter((r) => r.status !== '出席');
    } else {
      snapshot[t.name] = rows;
    }
  }
  const users = await fetchAuthUsers();

  const name = stamp();
  const finalDir = join(DEST, '每日備份', name);
  const tmpDir = `${finalDir}.未完成`;
  mkdirSync(tmpDir, { recursive: true });
  const counts = Object.fromEntries(Object.entries(snapshot).map(([t, r]) => [t, r.length]));
  const files = {
    '還原用.json': writeVerified(join(tmpDir, '還原用.json'), snapshot),
    '出席紀錄.json': writeVerified(join(tmpDir, '出席紀錄.json'), present),
    '登入帳號清單.json': writeVerified(join(tmpDir, '登入帳號清單.json'), users),
  };
  writeFileSync(
    join(tmpDir, 'manifest.json'),
    JSON.stringify({ createdAt: new Date().toISOString(), tables: counts, attendancePresent: present.length, authUsers: users.length, files }, null, 2),
    'utf8'
  );
  renameSync(tmpDir, finalDir);
  const total = Object.values(counts).reduce((a, b) => a + b, 0) + present.length;
  const mb = Object.values(files).reduce((a, f) => a + f.bytes, 0) / 1048576;
  log(`完成 ${name}：${tables.length} 張資料表、${total} 筆、登入帳號 ${users.length} 個、${mb.toFixed(1)} MB，已讀回驗證`);
}

const download = async (path) => (await api(`/storage/v1/object/backup-uploads/${path}`)).json();

async function backupHistory() {
  const dir = join(DEST, '雲端歷史備份');
  mkdirSync(dir, { recursive: true });
  const list = await (await api('/rest/v1/backups?select=id,kind,created_at,storage_path,table_counts&order=created_at.asc')).json();
  const index = [];
  const failures = [];
  for (const b of list) {
    const when = new Date(new Date(b.created_at).getTime() + 8 * 3600e3).toISOString().slice(0, 16).replace('T', '_').replace(':', '');
    const file = `${when}_${b.kind}.json`;
    try {
      let snapshot;
      if (b.storage_path) {
        const head = await download(b.storage_path);
        if (head.format === 'parts') {
          snapshot = {};
          for (const [table, parts] of Object.entries(head.parts)) {
            if (parts === null) {
              snapshot[table] = null;
              continue;
            }
            const chunks = [];
            for (let i = 0; i < parts.length; i += 6) chunks.push(...(await Promise.all(parts.slice(i, i + 6).map(download))));
            snapshot[table] = chunks.flat();
          }
        } else snapshot = head;
      } else {
        snapshot = (await (await api(`/rest/v1/backups?select=tables&id=eq.${b.id}`)).json())[0].tables;
      }
      for (const [table, n] of Object.entries(b.table_counts ?? {})) {
        if (n !== null && snapshot[table]?.length !== n) throw new Error(`${table} 應有 ${n} 筆，實際 ${snapshot[table]?.length}`);
      }
      index.push({ file, id: b.id, kind: b.kind, createdAt: b.created_at, ...writeVerified(join(dir, file), snapshot) });
      console.log(`  ✓ ${file}`);
    } catch (e) {
      failures.push(`${file}：${e.message}`);
      console.log(`  ✗ ${file}：${e.message}`);
    }
  }
  writeFileSync(join(dir, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
  log(`歷史備份：雲端 ${list.length} 份，成功 ${index.length} 份，失敗 ${failures.length} 份`);
  for (const f of failures) log(`  失敗 ${f}`);
  if (failures.length) process.exitCode = 1;
}

function verifyDisk() {
  const bad = [];
  let checked = 0;
  const check = (path, expected) => {
    checked++;
    try {
      const buf = readFileSync(path);
      if (sha256(buf) !== expected) throw new Error('內容與備份當時不同');
      JSON.parse(buf.toString('utf8'));
    } catch (e) {
      bad.push(`${path}：${e.message}`);
    }
  };
  const daily = join(DEST, '每日備份');
  for (const d of existsSync(daily) ? readdirSync(daily) : []) {
    if (d.endsWith('.未完成')) continue;
    const manifest = JSON.parse(readFileSync(join(daily, d, 'manifest.json'), 'utf8'));
    for (const [f, info] of Object.entries(manifest.files)) check(join(daily, d, f), info.sha256);
  }
  const history = join(DEST, '雲端歷史備份');
  if (existsSync(join(history, 'index.json'))) {
    for (const h of JSON.parse(readFileSync(join(history, 'index.json'), 'utf8'))) check(join(history, h.file), h.sha256);
  }
  console.log(`檢查 ${checked} 個檔案，異常 ${bad.length} 個`);
  for (const b of bad) console.log(`  ✗ ${b}`);
  if (bad.length) process.exitCode = 1;
}

try {
  mkdirSync(DEST, { recursive: true });
  if (process.argv.includes('--verify')) verifyDisk();
  else {
    if (!URL_BASE || !KEY) throw new Error('.env.local 缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY');
    await backupNow();
    if (process.argv.includes('--history')) await backupHistory();
    // 資料庫結構的 SQL 一併放一份，重建系統時用得到
    cpSync(join(ROOT, 'sql'), join(DEST, '資料庫結構SQL'), { recursive: true });
    writeFileSync(join(DEST, '最後狀態.txt'), `${stamp()} ${process.exitCode ? '部分失敗，請看 備份紀錄.log' : '成功'}\n`, 'utf8');
  }
} catch (e) {
  process.exitCode = 1;
  log(`失敗：${e.message}`);
  writeFileSync(join(DEST, '最後狀態.txt'), `${stamp()} 失敗：${e.message}\n`, 'utf8');
}
