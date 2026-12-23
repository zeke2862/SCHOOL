import fs from 'fs';
import path from 'path';
import { Document, Page, Text, View, Image, StyleSheet } from '@react-pdf/renderer';
import { registerNotoSansTC } from './pdfFonts';

registerNotoSansTC();

// 泰文版證書（หนังสือรับรอง／ใบประกาศนียบัตร，A4 橫式單頁），版面依學校原本的泰文證書 Excel
// （ประกาศนียบัตร 各年度檔「ใบประกาศนียบัตร」工作表）重做：
//   右上證書編號、校徽圓章、校名、校址、受教育部監督、本文、姓名（泰文＋括號中文）、課程級別年數、
//   佛曆日期、祝福語、簽署人與「ผู้รับใบอนุญาต」。
// 原檔字型是 TH Charmonman（泰文書法體），系統沒有這套字型，先用 Noto Sans Thai。
// 原檔沒有外框（紙張預印），所以預設不畫框；有 public/images/graduation/frame-thai.png 才會當外框印。

const IMG = path.join(process.cwd(), 'public', 'images');
function readImg(p: string) {
  try {
    return { data: fs.readFileSync(p), format: (p.endsWith('.png') ? 'png' : 'jpg') as 'png' | 'jpg' };
  } catch {
    return null;
  }
}

export type ThaiCertificateRow = {
  number: string; // 例：146/2569（流水號／佛曆年）
  thai_name: string; // 含稱謂，例：นางสาว…
  zh_name: string;
  level: string; // 小學／初中／高中
  issue_date: string; // YYYY-MM-DD（西元）
  reissue?: boolean; // 補發證書：編號旁加「ใบแทน」（代替／補發）
};

export const THAI_SIGNER = 'นางสาวอรทัย  เภาเจริญ';

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
export function thaiDateParts(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return { day: String(d).padStart(2, '0'), month: THAI_MONTHS[m - 1], year: y + 543 };
}
// 級別與年數：小學 6 年；初中、高中各 3 年
export const THAI_LEVEL: Record<string, string> = {
  小學: 'ขั้นความรู้ชั้นต้น (ป.6) 6 ปี',
  初中: 'ขั้นความรู้ชั้นกลาง (ม.ต้น) 3 ปี',
  高中: 'ขั้นความรู้ชั้นสูง (ม.ปลาย) 3 ปี',
};

const TH = 'NotoSansThai';
const s = StyleSheet.create({
  page: { fontFamily: TH, paddingTop: 30, alignItems: 'center', color: '#000' },
  line: { textAlign: 'center', fontFamily: TH },
});

function Watermark({ text }: { text: string }) {
  return (
    <View fixed style={{ position: 'absolute', left: 0, top: 0, width: 842, height: 595, justifyContent: 'center', alignItems: 'center' }}>
      <Text style={{ fontSize: 110, fontWeight: 700, color: '#d32f2f', opacity: 0.15, transform: 'rotate(-25deg)', letterSpacing: 20, fontFamily: 'NotoSansTC' }}>{text}</Text>
    </View>
  );
}

export function ThaiCertificatePage({ r, signer = THAI_SIGNER, watermark }: { r: ThaiCertificateRow; signer?: string; watermark?: string }) {
  const seal = readImg(path.join(IMG, 'graduation', 'thai-seal.jpg'));
  const frame = readImg(path.join(IMG, 'graduation', 'frame-thai.png'));
        const d = thaiDateParts(r.issue_date);
        return (
          <Page size="A4" orientation="landscape" style={s.page}>
            {frame ? <Image src={frame} style={{ position: 'absolute', left: 0, top: 0, width: 842, height: 595 }} fixed /> : null}
            {/* 右上：เลขที่ ＋ 編號 */}
            <View style={{ position: 'absolute', right: 56, top: 34, flexDirection: 'row', alignItems: 'baseline' }}>
              {r.reissue ? <Text style={{ fontSize: 16, fontWeight: 700 }}>ใบแทน  </Text> : null}
              <Text style={{ fontSize: 16, fontWeight: 700 }}>เลขที่  </Text>
              <Text style={{ fontSize: 18, fontWeight: 700 }}>{r.number}</Text>
            </View>
            {seal ? <Image src={seal} style={{ width: 96, height: 96 }} /> : <View style={{ height: 96 }} />}
            <Text style={[s.line, { fontSize: 32, fontWeight: 700, marginTop: 4 }]}>โรงเรียนหัวหยุน</Text>
            <Text style={[s.line, { fontSize: 17, marginTop: 4 }]}>เลขที่ ๖๑๘ หมู่ที่ ๖  ตำบลแม่สาย  อำเภอแม่สาย  จังหวัดเชียงราย</Text>
            <Text style={[s.line, { fontSize: 13.5, marginTop: 2 }]}>(โรงเรียนเอกชนนอกระบบ  ในความควบคุมของกระทรวงศึกษาธิการ)</Text>
            <Text style={[s.line, { fontSize: 17, marginTop: 22 }]}>หนังสือรับรองฉบับนี้ให้ไว้เพื่อแสดงว่า</Text>
            <Text style={[s.line, { fontSize: 24, fontWeight: 700, marginTop: 14 }]}>
              {r.thai_name}
              <Text style={{ fontFamily: 'NotoSansTC', fontSize: 20 }}>{`  ( ${r.zh_name.slice(0, 4)} )`}</Text>
            </Text>
            <Text style={[s.line, { fontSize: 21, fontWeight: 700, marginTop: 14 }]}>{`ได้สำเร็จวิชา หลักสูตรภาษาจีนกลาง ${THAI_LEVEL[r.level] ?? ''}`}</Text>
            <Text style={[s.line, { fontSize: 17, marginTop: 14 }]}>{`ให้ไว้  ณ  วันที่ ${d.day}  เดือน ${d.month}  พ.ศ. ${d.year}`}</Text>
            <Text style={[s.line, { fontSize: 17, marginTop: 14 }]}>ขอให้มีความสุข ความเจริญเทอญ</Text>
            <Text style={[s.line, { fontSize: 15.5, marginTop: 40 }]}>{`(  ${signer}  )`}</Text>
            <Text style={[s.line, { fontSize: 13.5, marginTop: 4 }]}>ผู้รับใบอนุญาต</Text>
            {watermark ? <Watermark text={watermark} /> : null}
          </Page>
        );
}

export function ThaiCertificatesDocument({ rows, signer, watermark }: { rows: ThaiCertificateRow[]; signer?: string; watermark?: string }) {
  return (
    <Document>
      {rows.map((r, i) => <ThaiCertificatePage key={i} r={r} signer={signer} watermark={watermark} />)}
    </Document>
  );
}
