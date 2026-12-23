import fs from 'fs';
import path from 'path';
import { Document, Page, Text, View, Image, Svg, Path, Rect, StyleSheet } from '@react-pdf/renderer';
import { registerNotoSansTC } from './pdfFonts';

registerNotoSansTC();

// 畢業／結業證書（A4 直式），版面依 2023 年 Word 證書重做：
//   金色外框、校徽、大標題、「華雲證字：○字第○號　學號」、右側照片框、本文三行、「此證」、
//   校名兩行、校長（目前先印當年校長姓名；簽名圖／字體之後再議）、中文數字日期。
// 補發證書的字號是「補字第○○○○○○○號」，其他版面相同。
// 外框：public/images/graduation/frame.png 存在就用它（學校自己的框）；沒有就用程式畫的金色雙線框。
// （原 Word 的花飾框是素材網站圖片，帶有網站浮水印，沒有放進系統。）

const IMG = path.join(process.cwd(), 'public', 'images');
function readImg(p: string) {
  try {
    return { data: fs.readFileSync(p), format: (p.endsWith('.png') ? 'png' : 'jpg') as 'png' | 'jpg' };
  } catch {
    return null;
  }
}

export type CertificateRow = {
  cert_no: string;
  cert_type: '畢業' | '結業';
  level: string;
  years: number;
  student_no: string | null;
  name: string;
  gender: string | null;
  ethnicity: string | null;
  age: number | null;
  origin: string | null;
  issue_date: string; // YYYY-MM-DD
  principal_name: string;
  photo?: { data: Buffer; format: 'jpg' | 'png' } | null;
};

const DIGITS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
function cnNumber(n: number): string {
  if (n < 10) return DIGITS[n];
  if (n < 20) return '十' + (n % 10 ? DIGITS[n % 10] : '');
  return DIGITS[Math.floor(n / 10)] + '十' + (n % 10 ? DIGITS[n % 10] : '');
}
export function cnDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `公 元 ${String(y).split('').map((c) => DIGITS[+c]).join(' ')} 年 ${cnNumber(m)} 月 ${cnNumber(d)} 日`;
}
function spaced(s: string) {
  return s.split('').join(' ');
}

const s = StyleSheet.create({
  page: { fontFamily: 'NotoSansTC', paddingTop: 60, paddingHorizontal: 70, fontSize: 14, color: '#000' },
  logo: { width: 86, height: 86, alignSelf: 'center' },
  title: { fontSize: 38, fontWeight: 700, textAlign: 'center', marginTop: 26, letterSpacing: 8 },
  numRow: { flexDirection: 'row', marginTop: 22, fontSize: 10.5 },
  photo: { position: 'absolute', right: 70, top: 262, width: 96, height: 128, border: '1pt dashed #555', justifyContent: 'center', alignItems: 'center' },
  body: { marginTop: 18, fontSize: 15, lineHeight: 2.1 },
  b: { fontWeight: 700 },
  thisCert: { fontSize: 18, fontWeight: 700, textAlign: 'center', marginTop: 26, letterSpacing: 4 },
  school: { textAlign: 'center', fontSize: 14, marginTop: 14, lineHeight: 2.1 },
  principal: { flexDirection: 'row', justifyContent: 'center', marginTop: 18, fontSize: 14, alignItems: 'center' },
  date: { textAlign: 'center', marginTop: 26, fontSize: 13, letterSpacing: 1 },
});

function Frame() {
  const custom = readImg(path.join(IMG, 'graduation', 'frame.png'));
  if (custom) return <Image src={custom} style={{ position: 'absolute', left: 0, top: 0, width: 595, height: 842 }} fixed />;
  const gold = '#C8993A';
  return (
    <Svg viewBox="0 0 595 842" style={{ position: 'absolute', left: 0, top: 0, width: 595, height: 842 }} fixed>
      <Rect x={26} y={26} width={543} height={790} stroke={gold} strokeWidth={2.2} fill="none" />
      <Rect x={34} y={34} width={527} height={774} stroke={gold} strokeWidth={0.8} fill="none" />
      {[[26, 26, 1, 1], [569, 26, -1, 1], [26, 816, 1, -1], [569, 816, -1, -1]].map(([x, y, dx, dy], i) => (
        <Path key={i} d={`M ${x} ${y + dy * 70} Q ${x + dx * 6} ${y + dy * 6} ${x + dx * 70} ${y} M ${x + dx * 14} ${y + dy * 56} Q ${x + dx * 14} ${y + dy * 14} ${x + dx * 56} ${y + dy * 14}`} stroke={gold} strokeWidth={2} fill="none" />
      ))}
    </Svg>
  );
}

// 預覽用浮水印：斜放的大字，提醒這張只是樣本、不能當正式證書。
function Watermark({ text }: { text: string }) {
  return (
    <View fixed style={{ position: 'absolute', left: 0, top: 0, width: 595, height: 842, justifyContent: 'center', alignItems: 'center' }}>
      <Text style={{ fontSize: 110, fontWeight: 700, color: '#d32f2f', opacity: 0.18, transform: 'rotate(-35deg)', letterSpacing: 20 }}>{text}</Text>
    </View>
  );
}

export function CertificatePage({ r, schoolLine1 = '泰國清萊雲南會館', schoolLine2 = '附屬美賽華雲學校', watermark }: { r: CertificateRow; schoolLine1?: string; schoolLine2?: string; watermark?: string }) {
  const logo = readImg(path.join(IMG, 'school-logo.png'));
        const yearsCn = cnNumber(r.years);
        const tail = r.cert_type === '畢業' ? '修業期滿，成績合格，准予畢業。' : '修業期滿，准予結業。';
        return (
          <Page size="A4" style={s.page}>
            <Frame />
            {logo ? <Image src={logo} style={s.logo} /> : null}
            <Text style={s.title}>{spaced(r.cert_type + '證書')}</Text>
            <View style={s.numRow}>
              <Text>華雲證字:{r.cert_no}　　學號：{r.student_no ?? ''}</Text>
            </View>
            <View style={s.photo}>{r.photo ? <Image src={r.photo} style={{ width: 96, height: 128 }} /> : <Text style={{ fontSize: 9, color: '#888' }}>照片</Text>}</View>
            <Text style={s.body}>
              {'　　'}
              <Text style={s.b}>{r.name}</Text>同學，<Text style={s.b}>{r.gender ?? '　'}</Text>，<Text style={s.b}>{r.ethnicity ?? '　　'}</Text>，現年 {r.age ?? '　'} 歲，{'\n'}
              祖籍<Text style={s.b}>{r.origin ?? '　　　'}</Text>，在本校<Text style={s.b}>{r.level}部</Text>{'\n'}
              <Text style={s.b}>{yearsCn}年</Text>{tail}
            </Text>
            <Text style={s.thisCert}>此 證</Text>
            <View style={s.school}>
              <Text>{schoolLine1}</Text>
              <Text>{schoolLine2}</Text>
            </View>
            <View style={s.principal}>
              <Text>校　長　　</Text>
              <Text style={{ fontSize: 20, fontWeight: 700, letterSpacing: 4 }}>{r.principal_name}</Text>
            </View>
            <Text style={s.date}>{cnDate(r.issue_date)}</Text>
            {watermark ? <Watermark text={watermark} /> : null}
          </Page>
        );
}

export function CertificatesDocument({ rows, schoolLine1, schoolLine2, watermark }: { rows: CertificateRow[]; schoolLine1?: string; schoolLine2?: string; watermark?: string }) {
  return (
    <Document>
      {rows.map((r, i) => <CertificatePage key={i} r={r} schoolLine1={schoolLine1} schoolLine2={schoolLine2} watermark={watermark} />)}
    </Document>
  );
}
