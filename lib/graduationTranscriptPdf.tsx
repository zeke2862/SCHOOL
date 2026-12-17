import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';
import { registerNotoSansTC } from './pdfFonts';

registerNotoSansTC();

// 補發成績單（簡式）：各學期各科期中／期末／平時分、學期總分、班排名。
// 版面與學校平常的「成績通知書」不同（沒有學業平均、操行、出缺席）；之後可再依需要補。
export type TranscriptTerm = {
  academic_year: number; term: string; class_name: string; seat_no: number | null;
  subjects: { subject: string; midterm: number | null; final: number | null; daily: number | null }[];
  total: number | null; rank: number | null; class_size: number | null;
};
export type TranscriptData = { reissue_no: string; name: string; student_no: string; level: string | null; graduation_year: number | null; issue_date: string; terms: TranscriptTerm[] };

const b = '0.8pt solid #000';
const s = StyleSheet.create({
  page: { fontFamily: 'NotoSansTC', padding: 36, fontSize: 10.5 },
  title: { fontSize: 22, fontWeight: 700, textAlign: 'center', letterSpacing: 6 },
  no: { textAlign: 'center', fontSize: 12, marginTop: 4 },
  school: { textAlign: 'center', fontSize: 11, marginVertical: 8 },
  info: { flexDirection: 'row', flexWrap: 'wrap', border: b, padding: 6, marginBottom: 6 },
  infoCell: { width: '25%', paddingVertical: 2 },
  termTitle: { fontWeight: 700, marginTop: 10, marginBottom: 3, fontSize: 11 },
  row: { flexDirection: 'row' },
  cell: { borderRight: b, borderBottom: b, padding: 3, textAlign: 'center' },
  foot: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 28 },
});
const W = [160, 70, 70, 70];
const fmt = (v: number | null) => (v == null ? '' : String(v));

export function TranscriptDocument({ d }: { d: TranscriptData }) {
  return (
    <Document>
      <Page size="A4" style={s.page}>
        <Text style={s.title}>補 發 成 績 單</Text>
        <Text style={s.no}>{d.reissue_no}</Text>
        <Text style={s.school}>泰國清萊雲南會館附屬美賽華雲學校</Text>
        <View style={s.info}>
          <Text style={s.infoCell}>姓名：{d.name}</Text>
          <Text style={s.infoCell}>學號：{d.student_no}</Text>
          <Text style={s.infoCell}>學段：{d.level ?? ''}</Text>
          <Text style={s.infoCell}>畢業年：{d.graduation_year ?? ''}</Text>
        </View>
        {d.terms.map((t, i) => (
          <View key={i} wrap={false}>
            <Text style={s.termTitle}>
              {t.academic_year} 學年度 {t.term}　{t.class_name}　座號 {t.seat_no ?? ''}
              {t.rank ? `　班排名 ${t.rank}／${t.class_size ?? ''}` : ''}
              {t.total != null ? `　學期總分 ${t.total}` : ''}
            </Text>
            <View style={{ borderTop: b, borderLeft: b }}>
              <View style={[s.row, { backgroundColor: '#eee' }]}>
                {['科目', '期中考', '期末考', '平時分'].map((h, k) => <Text key={k} style={[s.cell, { width: W[k] }]}>{h}</Text>)}
              </View>
              {t.subjects.map((x, k) => (
                <View key={k} style={s.row}>
                  <Text style={[s.cell, { width: W[0] }]}>{x.subject}</Text>
                  <Text style={[s.cell, { width: W[1] }]}>{fmt(x.midterm)}</Text>
                  <Text style={[s.cell, { width: W[2] }]}>{fmt(x.final)}</Text>
                  <Text style={[s.cell, { width: W[3] }]}>{fmt(x.daily)}</Text>
                </View>
              ))}
            </View>
          </View>
        ))}
        <View style={s.foot}>
          <Text>補發日期：{d.issue_date}</Text>
          <Text>教務處（蓋章）：＿＿＿＿＿＿＿＿</Text>
        </View>
      </Page>
    </Document>
  );
}
