// 把「03_舊證書匯入用.csv」轉成程式用的 data/graduates.json（只含舊證書；新系統發的證書由 export-from-supabase.mjs 匯出）。
// 用法：node build-data.mjs [csv 路徑]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const csvPath = process.argv[2] || path.join(here, '..', '..', '畢業典禮整理', '03_舊證書匯入用.csv');

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const rows = parseCsv(fs.readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, ''));
const head = rows.shift();
const num = (v) => (v === '' || v == null ? null : Number(v));
const out = rows.filter((r) => r.length === head.length).map((r, i) => {
  const o = Object.fromEntries(head.map((h, j) => [h, r[j]]));
  const ay = num(o.academic_year);
  return {
    id: `legacy-${i + 1}`, name: o.name_snapshot, graduation_year: ay ? ay + 1 : null, level: o.level, round_no: num(o.round_no),
    class_name: o.class_name || null, seat_no: num(o.seat_no), student_no: o.student_no || null, gender: o.gender_snapshot || null,
    origin: o.origin_snapshot || null, cert_no: null, cert_type: null, kind: '正式', status: '正常', is_legacy: true, issue_date: null,
  };
});
fs.mkdirSync(path.join(here, 'data'), { recursive: true });
fs.writeFileSync(path.join(here, 'data', 'graduates.json'), JSON.stringify(out));
const sf = path.join(here, 'data', 'school.json');
if (!fs.existsSync(sf)) fs.writeFileSync(sf, JSON.stringify({ name: '泰國清萊雲南會館附屬美賽華雲學校' }, null, 2));
console.log(`已輸出 ${out.length} 筆 → data/graduates.json`);
