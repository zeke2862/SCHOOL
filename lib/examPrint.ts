// 考場座位表＋簽到表的列印版面（只負責組 HTML 字串，開視窗與列印由呼叫端處理）。
// 兩份各自一頁 A4：座位表依實際排出的欄列數決定直式／橫式，簽到表固定直式。
import { buildSignInRows, escapeHtml, type ExamRoom, type ExamRoomSeatRow } from './examSeating';

/** 兩份表頭都有的手寫欄位，一律留白給監考教師填 */
const FILL_FIELDS = `<div class="fields">${['日期', '科目', '考場', '監考教師']
  .map((label) => `<div class="field">${label}：<span class="line"></span></div>`)
  .join('')}</div>`;

export function buildRoomPrintHtml(params: {
  examSessionName: string;
  academicYear: number;
  term: string;
  room: Pick<ExamRoom, 'room_name'>;
  seats: ExamRoomSeatRow[];
  classLabelMap: Record<string, string>;
}): string {
  const { examSessionName, academicYear, term, room, seats, classLabelMap } = params;

  // 座位表：欄數多於列數、或達 6 欄（直式格子太窄，姓名會貼邊）用橫式，否則用直式
  const rows = Math.max(1, ...seats.map((s) => s.row_no + 1));
  const cols = Math.max(1, ...seats.map((s) => s.col_no + 1));
  const landscape = cols > rows || cols >= 6;
  // 格子高度隨列數縮放，確保整張座位表留在同一頁（單位 mm）
  const cellHeight = Math.min(28, Math.floor((landscape ? 140 : 220) / rows));

  // 黑白列印用底色區分班級（一間考場最多 4 班）：依班名順序為白、淺灰、中灰、斜線框
  // 直接用中文排序會把「乙」排在「甲」前面，所以先把天干換成數字再比
  const sortKey = (id: string) => (classLabelMap[id] ?? '').replace(/[甲乙丙丁戊己庚辛]/g, (c) => String('甲乙丙丁戊己庚辛'.indexOf(c)));
  const classIds = Array.from(new Set(seats.flatMap((s) => (s.class_id ? [s.class_id] : [])))).sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'zh-Hant'));
  const fillOf = (classId: string) => `fill${classIds.indexOf(classId) % 4}`;
  const legendHtml = classIds
    .map((id) => {
      const count = seats.filter((s) => s.class_id === id && s.exam_seat_students?.student_no).length;
      return `<div class="key"><span class="swatch ${fillOf(id)}"></span>${escapeHtml(classLabelMap[id] ?? '')} ${count} 人</div>`;
    })
    .join('');

  const bySeat = new Map(seats.map((s) => [`${s.row_no}-${s.col_no}`, s]));
  let gridHtml = '';
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const seat = bySeat.get(`${row}-${col}`);
      if (!seat) {
        gridHtml += `<div class="seat empty"></div>`;
        continue;
      }
      const stu = seat.exam_seat_students;
      const cls = seat.class_id ? classLabelMap[seat.class_id] ?? '' : '';
      const name = stu?.students?.name ?? '';
      const fill = seat.class_id ? fillOf(seat.class_id) : '';
      // 斜線格的文字區較窄，長姓名的門檻少一個字
      const longName = name.length > (fill === 'fill3' ? 5 : 6);
      // 姓名用大字給監考教師與學生辨認；太長的名字縮小一級，避免被格子切掉
      gridHtml += `<div class="seat ${fill}">
        <div class="meta">#${seat.seat_no}　${escapeHtml(cls)}</div>
        <div class="name${longName ? ' long' : ''}">${escapeHtml(name)}</div>
        <div class="num">${stu?.class_seat_no != null ? `座號 ${escapeHtml(stu.class_seat_no)}` : ''}</div>
      </div>`;
    }
  }

  const signInRows = buildSignInRows(seats, classLabelMap);
  // 應考人數＝實際排到座位的學生數（沒填學生的空位不算）
  const expected = seats.filter((s) => s.class_id && s.exam_seat_students?.student_no).length;
  // 簽到表分左右兩欄（先左欄由上到下，再接右欄）；列高依單欄列數縮放，維持一頁
  const perColumn = Math.max(1, Math.ceil(signInRows.length / 2));
  const rowHeight = Math.min(10, Math.floor((215 / perColumn) * 10) / 10);
  const signInTable = (list: typeof signInRows) =>
    `<table><colgroup><col style="width:13mm"><col style="width:8mm"><col style="width:17mm"><col style="width:22mm"><col></colgroup>
  <thead><tr><th>班級</th><th>座號</th><th>學號</th><th>姓名</th><th>簽名</th></tr></thead>
  <tbody>${list
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.classLabel)}</td><td>${escapeHtml(r.classSeatNo)}</td><td>${escapeHtml(r.studentNo)}</td><td>${escapeHtml(r.name)}</td><td></td></tr>`
    )
    .join('')}</tbody></table>`;

  const title = `華雲學校 佛曆 ${academicYear + 543} (${academicYear}) 學年度 ${term === '上學期' ? '上' : '下'} 學期　${examSessionName}`;
  const header = (sheetName: string) =>
    `<h1>${escapeHtml(title)}</h1><h2>${sheetName}　${escapeHtml(room.room_name)}</h2>${FILL_FIELDS}`;

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${escapeHtml(examSessionName)}－${escapeHtml(room.room_name)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm 20mm; }
  @page seat-landscape { size: A4 landscape; margin: 12mm; }
  body{font-family:sans-serif;margin:0;font-size:12px;color:#000;}
  h1{font-size:18px;margin:0;text-align:center;}
  h2{font-size:14px;color:#333;margin:2px 0 0;font-weight:400;text-align:center;}
  .fields{display:flex;gap:5mm;margin:3mm 0;font-size:13px;}
  .field{flex:1;display:flex;align-items:flex-end;white-space:nowrap;}
  .field:last-child{flex:1.25;}
  .line{flex:1;border-bottom:1px solid #000;height:6mm;}
  .seat-sheet.landscape{page:seat-landscape;}
  .sign-sheet{break-before:page;}
  .grid{display:grid;gap:1.5mm;}
  .seat{border:1px solid #777;border-radius:3px;height:${cellHeight}mm;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;line-height:1.2;break-inside:avoid;}
  .seat.empty{border-color:#ccc;border-style:dashed;}
  .seat .meta{font-size:15px;}
  .seat .name{font-size:22px;font-weight:700;overflow-wrap:anywhere;}
  .seat .name.long{font-size:15px;}
  .seat .num{font-size:16px;}
  .columns{display:grid;grid-template-columns:1fr 1fr;gap:4mm;align-items:start;}
  .fill0{background:#fff;}
  .fill1{background:#e8e8e8;}
  .fill2{background:#cfcfcf;}
  .fill3{background:repeating-linear-gradient(45deg,#888 0 1.2px,#fff 1.2px 7px);}
  .seat.fill3 > div{background:#fff;width:84%;}
  /* 瀏覽器預設不印背景，強制印出底色與斜線 */
  .seat,.swatch{-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .legend{display:flex;justify-content:center;gap:10mm;margin:0 0 2mm;font-size:15px;}
  .key{display:flex;align-items:center;gap:2mm;}
  .swatch{display:inline-block;width:9mm;height:5mm;border:1px solid #000;}
  table{border-collapse:collapse;width:100%;table-layout:fixed;}
  th,td{border:1px solid #777;padding:0 2px;font-size:11px;line-height:1.1;text-align:center;overflow-wrap:anywhere;}
  th{height:7mm;}
  td{height:${rowHeight}mm;}
  tr{break-inside:avoid;}
  .counts{display:flex;justify-content:space-between;margin-top:5mm;font-size:13px;break-inside:avoid;}
  .blank{display:inline-block;width:22mm;border-bottom:1px solid #000;}
</style></head><body>
<section class="seat-sheet${landscape ? ' landscape' : ''}">
  ${header('座位表')}
  <div class="legend">${legendHtml}</div>
  <div class="grid" style="grid-template-columns:repeat(${cols}, minmax(0, 1fr));">${gridHtml}</div>
</section>
<section class="sign-sheet">
  ${header('簽到表')}
  <div class="columns">${signInTable(signInRows.slice(0, perColumn))}${signInTable(signInRows.slice(perColumn))}</div>
  <div class="counts">
    <div>應考人數：${expected} 人</div>
    <div>實考人數：<span class="blank"></span> 人</div>
    <div>缺考人數：<span class="blank"></span> 人</div>
  </div>
</section>
</body></html>`;
}
