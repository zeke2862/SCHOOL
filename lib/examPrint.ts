// 考場座位表＋簽到表的列印版面（只負責組 HTML 字串，開視窗與列印由呼叫端處理）。
// 兩份各自一頁 A4：座位表依實際排出的欄列數決定直式／橫式，簽到表固定直式。
import { buildSignInRows, escapeHtml, type ExamRoom, type ExamRoomSeatRow } from './examSeating';

/** 兩份表頭都有的手寫欄位，一律留白給監考教師填 */
const FILL_FIELDS = `<div class="fields">${['日期', '科目', '考場', '監考教師']
  .map((label) => `<div class="field">${label}：<span class="line"></span></div>`)
  .join('')}</div>`;

export function buildRoomPrintHtml(params: {
  examSessionName: string;
  room: Pick<ExamRoom, 'room_name'>;
  seats: ExamRoomSeatRow[];
  classLabelMap: Record<string, string>;
}): string {
  const { examSessionName, room, seats, classLabelMap } = params;

  // 座位表：欄數多於列數、或達 6 欄（直式格子太窄，姓名會貼邊）用橫式，否則用直式
  const rows = Math.max(1, ...seats.map((s) => s.row_no + 1));
  const cols = Math.max(1, ...seats.map((s) => s.col_no + 1));
  const landscape = cols > rows || cols >= 6;
  // 格子高度隨列數縮放，確保整張座位表留在同一頁（單位 mm）
  const cellHeight = Math.min(28, Math.floor((landscape ? 140 : 220) / rows));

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
      gridHtml += `<div class="seat">
        <div class="no">#${seat.seat_no}</div>
        <div class="cls">${escapeHtml(cls)}</div>
        <div>${stu?.class_seat_no != null ? `座號${escapeHtml(stu.class_seat_no)} ` : ''}${escapeHtml(stu?.students?.name ?? '')}</div>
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
    `<table><colgroup><col style="width:15mm"><col style="width:9mm"><col style="width:18mm"><col style="width:23mm"><col></colgroup>
  <thead><tr><th>班級</th><th>座號</th><th>學號</th><th>姓名</th><th>簽名</th></tr></thead>
  <tbody>${list
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.classLabel)}</td><td>${escapeHtml(r.classSeatNo)}</td><td>${escapeHtml(r.studentNo)}</td><td>${escapeHtml(r.name)}</td><td></td></tr>`
    )
    .join('')}</tbody></table>`;

  const header = (sheetName: string) =>
    `<h1>${escapeHtml(examSessionName)}　${sheetName}</h1><h2>${escapeHtml(room.room_name)}</h2>${FILL_FIELDS}`;

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${escapeHtml(examSessionName)}－${escapeHtml(room.room_name)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  @page seat-landscape { size: A4 landscape; margin: 12mm; }
  body{font-family:sans-serif;margin:0;font-size:12px;color:#000;}
  h1{font-size:16px;margin:0;text-align:center;}
  h2{font-size:12px;color:#555;margin:2px 0 0;font-weight:400;text-align:center;}
  .fields{display:flex;gap:5mm;margin:5mm 0 4mm;font-size:13px;}
  .field{flex:1;display:flex;align-items:flex-end;white-space:nowrap;}
  .field:last-child{flex:1.25;}
  .line{flex:1;border-bottom:1px solid #000;height:6mm;}
  .seat-sheet.landscape{page:seat-landscape;}
  .sign-sheet{break-before:page;}
  .grid{display:grid;gap:1.5mm;}
  .seat{border:1px solid #777;border-radius:3px;height:${cellHeight}mm;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-size:11px;line-height:1.3;break-inside:avoid;}
  .seat.empty{border-color:#ccc;border-style:dashed;}
  .seat .no{color:#555;font-size:9px;}
  .seat .cls{font-weight:600;}
  .columns{display:grid;grid-template-columns:1fr 1fr;gap:4mm;align-items:start;}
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
