import {
  Document, Packer, Paragraph, TextRun, AlignmentType, ImageRun, Table, TableRow, TableCell, WidthType,
  VerticalAlign, BorderStyle, HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom, TextWrappingType,
} from 'docx';
import { CertificateContent, AppointmentContent } from './teacherLetterContent';

// PDF跟Word共用同一份內容（lib/teacherLetterContent.ts 算出來的資料），這裡只負責排版成 .docx。
// 版面依「0509教師資料+VBA列印.xlsm」：證明書是表格、聘書是紅金外框背景 + 校章。
// 字型用標楷體（使用者的 Word 本機有），跟原始 Excel 一致。

const FONT = '標楷體';

function t(text: string, size: number, bold = false) {
  return new TextRun({ text, size, bold, font: FONT });
}

function p(text: string, opts: { bold?: boolean; size?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; before?: number; after?: number; indent?: number } = {}) {
  return new Paragraph({
    alignment: opts.align,
    spacing: { before: opts.before ?? 0, after: opts.after ?? 120 },
    indent: opts.indent ? { left: opts.indent } : undefined,
    children: [t(text, opts.size ?? 28, opts.bold)],
  });
}

function cell(text: string, opts: { width: number; span?: number; rowSpan?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; height?: number } = { width: 1000 }) {
  return new TableCell({
    width: { size: opts.width, type: WidthType.DXA },
    columnSpan: opts.span,
    rowSpan: opts.rowSpan,
    verticalAlign: VerticalAlign.CENTER,
    children: text.split('\n').map((line) => new Paragraph({ alignment: opts.align ?? AlignmentType.CENTER, spacing: { before: 100, after: 100 }, children: [t(line, 28)] })),
  });
}

const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const DOT = { style: BorderStyle.DOTTED, size: 6, color: '000000' };
const NO_BORDERS = { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER };
const DOT_BORDERS = { top: DOT, bottom: DOT, left: DOT, right: DOT };

/** 蓋章處：大章（居中偏左）、小章（靠右、較小），對照原表備註下方的兩個虛線框 */
function stampTable() {
  const blank = (w: number, rowSpan?: number) =>
    new TableCell({ width: { size: w, type: WidthType.DXA }, rowSpan, borders: NO_BORDERS, children: [new Paragraph('')] });
  const box = (w: number, label: string, rowSpan?: number) =>
    new TableCell({ width: { size: w, type: WidthType.DXA }, rowSpan, borders: DOT_BORDERS, children: [new Paragraph({ children: [t(label, 24)] })] });
  return new Table({
    width: { size: 9900, type: WidthType.DXA },
    columnWidths: [3660, 3270, 790, 1780, 400],
    borders: { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER, insideHorizontal: NO_BORDER, insideVertical: NO_BORDER },
    rows: [
      new TableRow({ height: { value: 800, rule: 'exact' as any }, children: [blank(3660, 2), box(3270, '大章', 2), blank(790, 2), blank(1780), blank(400, 2)] }),
      new TableRow({ height: { value: 1500, rule: 'exact' as any }, children: [box(1780, '小章')] }),
    ],
  });
}

async function loadImage(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('讀取圖片失敗：' + url);
  return new Uint8Array(await res.arrayBuffer());
}

export async function buildCertificateDocxBlob(data: CertificateContent): Promise<Blob> {
  // 欄寬（DXA，A4 內容區約 9900）：標籤 1500 / 值 3450 / 標籤 1500 / 值 3450
  const L = 1500, V = 3450;
  const segs = [0, 1, 2].map((i) => data.serviceSegments[i] ?? { start: '', end: '' });
  const rows: TableRow[] = [
    new TableRow({ children: [cell('姓名', { width: L }), cell(data.name, { width: V }), cell('出生年月日', { width: L }), cell(data.birthDate, { width: V })] }),
    new TableRow({ children: [cell('性別', { width: L }), cell(data.gender, { width: V }), cell('國籍', { width: L }), cell(data.nationality, { width: V })] }),
    new TableRow({ children: [cell('服務部門', { width: L }), cell(data.department, { width: V }), cell('擔任職務', { width: L }), cell(data.title, { width: V })] }),
    new TableRow({
      children: [cell('任職\n起訖時間', { width: L, rowSpan: 5 }), cell('自', { width: V }), cell('起 至', { width: L }), cell('止', { width: V })],
    }),
    ...segs.map((s) => new TableRow({ children: [cell(s.start, { width: V }), cell('', { width: L }), cell(s.end, { width: V })] })),
    new TableRow({ children: [cell(`${data.serviceDurationLabel}　${data.employmentStatusLabel}`, { width: V * 2 + L, span: 3 })] }),
    new TableRow({
      children: [cell('備註', { width: L }), cell(data.note, { width: V * 2 + L, span: 3 })],
    }),
  ];

  const doc = new Document({
    sections: [
      {
        properties: { page: { margin: { top: 1000, bottom: 800, left: 1000, right: 1000 } } },
        children: [
          p(data.schoolTitle, { bold: true, size: 40, align: AlignmentType.CENTER, after: 360 }),
          new Table({ width: { size: 9900, type: WidthType.DXA }, columnWidths: [L, V, L, V], rows }),
          stampTable(),
          p(`校長：${data.principalName}`, { before: 200, after: 80 }),
          p(`聯絡電話：${data.phone}`, { after: 80 }),
          p(`地址：${data.address}`, { after: 80 }),
          p(data.issueDateLabel, { size: 32, align: AlignmentType.CENTER, before: 160, after: 80 }),
          p('※以上各項資料均屬確實無誤，如有不實願負一切法律責任', { size: 24, align: AlignmentType.CENTER, before: 80 }),
        ],
      },
    ],
  });
  return Packer.toBlob(doc);
}

export async function buildAppointmentDocxBlob(data: AppointmentData): Promise<Blob> {
  const [bg, seal] = await Promise.all([
    loadImage('/images/letters/appointment-bg.png'),
    loadImage('/images/letters/school-seal.png'),
  ]);
  const PAGE_W = 794, PAGE_H = 1123; // A4 @96dpi (px)，docx 圖片尺寸單位是 px
  const floatBase = { behindDocument: true, allowOverlap: true, lockAnchor: true, wrap: { type: TextWrappingType.NONE } };
  const bgRun = new ImageRun({
    type: 'png',
    data: bg,
    transformation: { width: PAGE_W, height: PAGE_H },
    floating: {
      ...floatBase,
      horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 },
      verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 0 },
    },
  });
  const sealRun = new ImageRun({
    type: 'png',
    data: seal,
    transformation: { width: 115, height: 115 },
    floating: {
      ...floatBase,
      horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: Math.round(340 * 9525) },
      verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: Math.round(68 * 9525) },
    },
  });

  const doc = new Document({
    sections: [
      {
        properties: { page: { margin: { top: 2900, bottom: 1200, left: 1500, right: 1500 } } },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 560 }, children: [bgRun, sealRun, new TextRun({ text: '聘　書', size: 80, bold: true, font: FONT, characterSpacing: 280 })] }),
          p('茲敦聘', { size: 44, after: 200 }),
          p(`${data.name} ${data.genderTitle}`, { size: 48, after: 200, indent: 440 }),
          p(data.positionLine, { size: 38, after: 200, indent: 440 }),
          p('約聘期間：', { size: 38, after: 160, indent: 440 }),
          p(`自 ${data.startDateLabel} 起，`, { size: 38, after: 160, indent: 800 }),
          p(`至 ${data.endDateLabel} 止。`, { size: 38, after: 160, indent: 800 }),
          p('此聘', { size: 38, after: 600, indent: 800 }),
          p(data.closingLine1, { size: 44, align: AlignmentType.CENTER, after: 160 }),
          p(data.closingLine2, { size: 44, align: AlignmentType.CENTER, after: 560 }),
          p(data.signatureLine, { size: 44, align: AlignmentType.CENTER, after: 700 }),
          p(data.issueDateLabel, { size: 40, align: AlignmentType.CENTER }),
        ],
      },
    ],
  });
  return Packer.toBlob(doc);
}

type AppointmentData = AppointmentContent;
