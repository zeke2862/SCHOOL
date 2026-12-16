import fs from 'fs';
import path from 'path';
import { Document, Page, Text, View, Image, StyleSheet } from '@react-pdf/renderer';
import { CertificateContent, AppointmentContent } from './teacherLetterContent';
import { registerNotoSansTC } from './pdfFonts';

// 中文字型註冊：見 lib/pdfFonts.ts 的完整說明。
registerNotoSansTC();

// 版面依「0509教師資料+VBA列印.xlsm」的「印在職證明」「印自聘教師聘書」「印當年聘書」三張
// 工作表重做：證明書是表格式、聘書是紅金雙線外框背景 + 校章。原檔字型是標楷體，伺服器端
// 沒有授權可內嵌的標楷體，這裡沿用系統既有的 Noto Sans TC。

const IMG_DIR = path.join(process.cwd(), 'public', 'images', 'letters');
// react-pdf 對字串路徑會當成網址去 fetch（伺服器端 fetch failed、圖不顯示），所以先讀成 Buffer 再交給 Image。
const BG_SRC = { data: fs.readFileSync(path.join(IMG_DIR, 'appointment-bg.png')), format: 'png' as const };
const SEAL_SRC = { data: fs.readFileSync(path.join(IMG_DIR, 'school-seal.png')), format: 'png' as const };

const BORDER = '1pt solid #000';

const cert = StyleSheet.create({
  page: { paddingTop: 56, paddingBottom: 40, paddingHorizontal: 56, fontSize: 14, fontFamily: 'NotoSansTC' },
  title: { fontSize: 20, fontWeight: 700, textAlign: 'center', marginBottom: 20, letterSpacing: 2 },
  table: { borderTop: BORDER, borderLeft: BORDER },
  row: { flexDirection: 'row' },
  cell: { borderRight: BORDER, borderBottom: BORDER, paddingVertical: 8, paddingHorizontal: 6, justifyContent: 'center' },
  label: { width: 90, textAlign: 'center' },
  val: { flex: 1, textAlign: 'center' },
  footer: { marginTop: 8 },
  stamp: { position: 'absolute', border: '1pt dotted #000', padding: 6 },
  stampLabel: { fontSize: 12 },
  footerLine: { marginBottom: 5 },
});

function Cell({ children, style }: { children?: string; style?: any }) {
  return (
    <View style={[cert.cell, style]}>
      <Text style={{ textAlign: 'center' }}>{children ?? ''}</Text>
    </View>
  );
}

export function CertificateDocument({ data }: { data: CertificateContent }) {
  // 任職起訖：固定至少印 3 列（對照原表 B7~D9 三組），沒資料的留白
  const segs = [0, 1, 2].map((i) => data.serviceSegments[i] ?? { start: '', end: '' });
  const segRowH = 40;
  return (
    <Document>
      <Page size="A4" style={cert.page}>
        <Text style={cert.title}>{data.schoolTitle}</Text>

        <View style={cert.table}>
          <View style={cert.row}>
            <Cell style={cert.label}>姓名</Cell>
            <Cell style={cert.val}>{data.name}</Cell>
            <Cell style={cert.label}>出生年月日</Cell>
            <Cell style={cert.val}>{data.birthDate}</Cell>
          </View>
          <View style={cert.row}>
            <Cell style={cert.label}>性別</Cell>
            <Cell style={cert.val}>{data.gender}</Cell>
            <Cell style={cert.label}>國籍</Cell>
            <Cell style={cert.val}>{data.nationality}</Cell>
          </View>
          <View style={cert.row}>
            <Cell style={cert.label}>服務部門</Cell>
            <Cell style={cert.val}>{data.department}</Cell>
            <Cell style={cert.label}>擔任職務</Cell>
            <Cell style={cert.val}>{data.title}</Cell>
          </View>

          {/* 任職起訖時間：左側標題格縱向合併 5 列（標題列＋3 段＋年資），右側欄寬與上方四欄完全對齊
              （標籤 90／值 flex／標籤 90／值 flex）。對照原表 A6:A11 合併、B11:D11 合併。 */}
          <View style={cert.row}>
            <View style={[cert.cell, cert.label, { height: segRowH * 5 }]}>
              <Text style={{ textAlign: 'center' }}>任職{'\n'}起訖時間</Text>
            </View>
            <View style={{ flex: 1 }}>
              <View style={cert.row}>
                <Cell style={[cert.val, { height: segRowH }]}>自</Cell>
                <Cell style={[cert.label, { height: segRowH }]}>起 至</Cell>
                <Cell style={[cert.val, { height: segRowH }]}>止</Cell>
              </View>
              {segs.map((s, i) => (
                <View key={i} style={cert.row}>
                  <Cell style={[cert.val, { height: segRowH }]}>{s.start}</Cell>
                  <Cell style={[cert.label, { height: segRowH }]}>{''}</Cell>
                  <Cell style={[cert.val, { height: segRowH }]}>{s.end}</Cell>
                </View>
              ))}
              <View style={cert.row}>
                <Cell style={{ flex: 1, height: segRowH }}>{`${data.serviceDurationLabel}　${data.employmentStatusLabel}`}</Cell>
              </View>
            </View>
          </View>

          <View style={cert.row}>
            <Cell style={cert.label}>備註</Cell>
            <Cell style={{ flex: 1, height: segRowH }}>{data.note}</Cell>
          </View>
        </View>

        {/* 蓋章處：對照原表備註下方的「大章」「小章」框（大章居中偏左、小章靠右） */}
        <View style={{ height: 135, marginTop: 14 }}>
          <View style={[cert.stamp, { left: 183, top: 0, width: 160, height: 120 }]}>
            <Text style={cert.stampLabel}>大章</Text>
          </View>
          <View style={[cert.stamp, { left: 380, top: 52, width: 87, height: 68 }]}>
            <Text style={cert.stampLabel}>小章</Text>
          </View>
        </View>

        <View style={cert.footer}>
          <Text style={cert.footerLine}>校長：{data.principalName}</Text>
          <Text style={cert.footerLine}>聯絡電話：{data.phone}</Text>
          <Text style={cert.footerLine}>地址：{data.address}</Text>
          <Text style={{ marginTop: 10, marginBottom: 6, fontSize: 16, textAlign: 'center', letterSpacing: 2 }}>{data.issueDateLabel}</Text>
          <Text style={{ fontSize: 12, textAlign: 'center' }}>※以上各項資料均屬確實無誤，如有不實願負一切法律責任</Text>
        </View>
      </Page>
    </Document>
  );
}

const ap = StyleSheet.create({
  page: { fontFamily: 'NotoSansTC', color: '#000' },
  bg: { position: 'absolute', top: 0, left: 0, width: 595.28, height: 841.89 },
  // 校章位置依原檔：頁寬 42.8%~57.3%、頁高 6.0%~15.6%
  seal: { position: 'absolute', left: 255, top: 51, width: 86, height: 86 },
  body: { position: 'absolute', left: 78, right: 78, top: 150 },
  title: { fontSize: 40, fontWeight: 700, textAlign: 'center', letterSpacing: 14 },
});

function AppointmentPage({ data }: { data: AppointmentContent }) {
  return (
    <Page size="A4" style={ap.page}>
        <Image src={BG_SRC} style={ap.bg} fixed />
        <Image src={SEAL_SRC} style={ap.seal} fixed />
        <View style={ap.body}>
          <Text style={ap.title}>聘　書</Text>

          <Text style={{ fontSize: 22, marginTop: 36 }}>茲敦聘</Text>
          <Text style={{ fontSize: 24, marginTop: 14, marginLeft: 22 }}>
            {data.name} {data.genderTitle}
          </Text>
          <Text style={{ fontSize: 19, marginTop: 14, marginLeft: 22, lineHeight: 1.5 }}>{data.positionLine}</Text>

          <Text style={{ fontSize: 19, marginTop: 14, marginLeft: 22 }}>約聘期間：</Text>
          <Text style={{ fontSize: 19, marginTop: 10, marginLeft: 40 }}>自 {data.startDateLabel} 起，</Text>
          <Text style={{ fontSize: 19, marginTop: 10, marginLeft: 40 }}>至 {data.endDateLabel} 止。</Text>
          <Text style={{ fontSize: 19, marginTop: 14, marginLeft: 40 }}>此聘</Text>

          <Text style={{ fontSize: 22, marginTop: 40, textAlign: 'center', letterSpacing: 3 }}>{data.closingLine1}</Text>
          <Text style={{ fontSize: 22, marginTop: 10, textAlign: 'center', letterSpacing: 3 }}>{data.closingLine2}</Text>

          <Text style={{ fontSize: 22, marginTop: 36, textAlign: 'center' }}>{data.signatureLine}</Text>
          <Text style={{ fontSize: 20, marginTop: 46, textAlign: 'center' }}>{data.issueDateLabel}</Text>
        </View>
      </Page>
  );
}

export function AppointmentDocument({ data }: { data: AppointmentContent }) {
  return (
    <Document>
      <AppointmentPage data={data} />
    </Document>
  );
}

/** 批次列印：多位教師的聘書合成同一份 PDF，一人一頁 */
export function AppointmentBatchDocument({ items }: { items: AppointmentContent[] }) {
  return (
    <Document>
      {items.map((data, i) => (
        <AppointmentPage key={i} data={data} />
      ))}
    </Document>
  );
}
