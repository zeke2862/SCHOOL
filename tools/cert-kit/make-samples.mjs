// 產生範例 Excel（全是虛構資料）：sample/名冊範例.xlsx、sample/成績範例.xlsx
import ExcelJS from 'exceljs';
import fs from 'node:fs';
fs.mkdirSync('sample', { recursive: true });
const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('名冊');
ws.addRow(['學號', '中文姓名', '性別', '民族', '籍貫（省）', '籍貫（縣市）', '出生日期', '學段', '班別', '修業年數', '升級成績', '證書類別']);
[['9001', '王小明', '男', '漢族', '雲南省', '騰衝縣', '2013-05-12', '小學', '忠班', 6, 78.5, ''],
 ['9002', '李小華', '女', '回族', '雲南省', '瀾滄縣', '2012-11-03', '小學', '孝班', 6, 55, ''],
 ['9003', '陳大文', '男', '傣族', '清萊府', '美賽縣', '2011-02-20', '初中', '', 3, 90, ''],
 ['9004', '張美玲', '女', '漢族', '雲南省', '龍陵縣', '2008-09-09', '高中', '', 3, '', '畢業'],
 ['9005', '林小凡', '男', '', '', '', '', '初中', '', 3, 61, '']].forEach((r) => ws.addRow(r));
ws.columns.forEach((c) => (c.width = 14));
await wb.xlsx.writeFile('sample/名冊範例.xlsx');
const wb2 = new ExcelJS.Workbook(); const w2 = wb2.addWorksheet('成績');
w2.addRow(['學號', '學年度', '學期', '科目', '期中考', '期末考', '平時分']);
for (const no of ['9001', '9002', '9003']) for (const term of ['上學期', '下學期']) for (const [s, a] of [['華文', 80], ['數學', 70], ['英文', 75]]) w2.addRow([no, 2025, term, s, a + (no === '9002' ? -25 : 0), a + 3, 88]);
await wb2.xlsx.writeFile('sample/成績範例.xlsx');
console.log('ok');
