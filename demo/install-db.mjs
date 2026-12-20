// 體驗站資料庫一鍵安裝：依序執行 sql/01～04、105～158，再加上 demo/sql/ 底下的體驗版專用 SQL。
//
// ⚠️ 只能對「全新、空的體驗站 Supabase 專案」執行。
//    若資料庫裡已經有 public.students 資料表（代表不是空的，可能是正式站），會直接中止。
//
// 用法（專案根目錄）：
//   npm i --no-save pg
//   node --env-file=demo/.env.demo demo/install-db.mjs
// 需要的環境變數：DATABASE_URL（Supabase 後台 Connect → Session pooler 的連線字串，含資料庫密碼）、DEMO_ALLOW_SEED=yes
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function die(msg) {
  console.error('✖ ' + msg);
  process.exit(1);
}

if (process.env.DEMO_ALLOW_SEED !== 'yes') die('請設定 DEMO_ALLOW_SEED=yes（確認這是體驗站的資料庫）');
if (!process.env.DATABASE_URL) die('缺少 DATABASE_URL');

let pg;
try {
  pg = (await import('pg')).default;
} catch {
  die('找不到 pg 套件，請先執行：npm i --no-save pg');
}

// 要執行的檔案與順序
const sqlDir = path.join(root, 'sql');
const files = [];
for (const f of ['01_schema.sql', '02_constraints_indexes.sql', '03_triggers_rls_policies.sql', '04_seed_and_storage.sql']) files.push(path.join(sqlDir, f));
const later = fs
  .readdirSync(sqlDir)
  .filter((f) => /^1\d\d.*\.sql$/.test(f) && !/rollback/i.test(f)) // 105 以後的遷移檔；回復用的 *_rollback 不執行
  .sort();
for (const f of later) files.push(path.join(sqlDir, f));
const demoDir = path.join(root, 'demo', 'sql');
for (const f of fs.readdirSync(demoDir).filter((f) => f.endsWith('.sql')).sort()) files.push(path.join(demoDir, f));

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await client.connect();

const { rows } = await client.query("select to_regclass('public.students') as t");
if (rows[0].t) die('這個資料庫已經有 public.students 資料表，不是全新的空資料庫，已中止（避免誤動到正式站）。');

for (const f of files) {
  const name = path.relative(root, f);
  process.stdout.write(`執行 ${name} … `);
  try {
    await client.query(fs.readFileSync(f, 'utf8'));
    console.log('完成');
  } catch (e) {
    console.log('失敗');
    die(`${name}：${e.message}${e.position ? '（位置 ' + e.position + '）' : ''}`);
  }
}
await client.end();
console.log('資料庫安裝完成。接著執行：node --env-file=demo/.env.demo demo/seed.mjs');
