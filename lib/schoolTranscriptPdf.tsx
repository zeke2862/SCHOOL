import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';
import { registerNotoSansTC } from './pdfFonts';
import type { SchoolTranscript, TxLayout, TxYear } from './schoolTranscript';

registerNotoSansTC();

// 在校成績單 PDF（A4 橫式，一人一頁），依本校 Excel「小學在校成績單／國高中在校成績單」重做：
//   grid  ：國小式版面（國小 6 學年、國高中 3 學年），每學期一欄成績，不用學分。
//   credit：國高中學分版（原 Excel 樣式），每學期「學分＋成績」兩欄，另有實得學分、累計學分。
// 左邊是各科成績與學期統計，右邊是出席記錄、歷年獎懲、歷年導師評語、簽章欄。
// title／docNo：第一次開立是「在校成績單」不編號；補發時是「補發成績單」＋補成字號。

export type TranscriptPrintMeta = { title?: string; docNo?: string | null; issueDate: string; school?: string; watermark?: string };

const B = '0.6pt solid #000';
const s = StyleSheet.create({
  page: { fontFamily: 'NotoSansTC', paddingVertical: 22, paddingHorizontal: 24, fontSize: 8 },
  school: { fontSize: 13, fontWeight: 700, textAlign: 'center' },
  title: { fontSize: 16, fontWeight: 700, textAlign: 'center', letterSpacing: 6, marginTop: 2 },
  docNo: { textAlign: 'center', fontSize: 9, marginTop: 1 },
  info: { flexDirection: 'row', marginTop: 6, marginBottom: 4, fontSize: 9 },
  row: { flexDirection: 'row' },
  c: { borderRight: B, borderBottom: B, paddingVertical: 1.6, paddingHorizontal: 1, textAlign: 'center', justifyContent: 'center' },
  h: { backgroundColor: '#eee', fontWeight: 700 },
  box: { borderTop: B, borderLeft: B },
  side: { marginLeft: 8, flexGrow: 1 },
  sideTitle: { fontWeight: 700, fontSize: 9, marginBottom: 2, marginTop: 6 },
  foot: { marginTop: 4, fontSize: 7, color: '#444' },
});

const f = (v: number | null | undefined) => (v == null ? '' : String(Math.round(v * 100) / 100));
const pct = (w: number | null) => (w == null ? '' : `${Math.round(w * 1000) / 10}%`);
const yearLabel = (y: TxYear, level: string) => (level === '小學' ? `${'一二三四五六'[['1年', '2年', '3年', '4年', '5年', '6年'].indexOf(y.grade)] ?? y.grade}年級` : y.grade);

// 國高中只有三個學年，列數少，格子拉高一點把頁面填滿
let padV = 1.6;
function Cell({ w, children, st }: { w: number; children?: any; st?: any }) {
  return (
    <View style={[s.c, { width: w, paddingVertical: padV }, st]}>
      <Text>{children ?? ''}</Text>
    </View>
  );
}

function Watermark({ text }: { text: string }) {
  return (
    <View fixed style={{ position: 'absolute', left: 0, top: 0, width: 842, height: 595, justifyContent: 'center', alignItems: 'center' }}>
      <Text style={{ fontSize: 110, fontWeight: 700, color: '#d32f2f', opacity: 0.15, transform: 'rotate(-25deg)', letterSpacing: 20 }}>{text}</Text>
    </View>
  );
}

function LeftTable({ d, layout }: { d: SchoolTranscript; layout: TxLayout }) {
  const n = d.years.length;
  const credit = layout === 'credit';
  const W0 = 58, W1 = 30;
  const avail = credit ? 400 : n === 6 ? 380 : 330;
  const termW = Math.floor((avail - W0 - W1) / (n * 2));
  const cw = credit ? Math.floor(termW * 0.4) : 0; // 學分欄
  const sw = termW - cw; // 成績欄
  const yw = termW * 2;
  const label = (t: string, st?: any) => <Cell w={W0 + W1} st={[{ textAlign: 'left', paddingLeft: 3 }, st]}>{t}</Cell>;

  // 每學期的值（scoreOnly：一個學期一格；credit 版用 [學分, 成績] 兩格時，統計列合併成一格）
  const perTerm = (fn: (t: NonNullable<TxYear['terms']['上學期']>, y: TxYear) => string) =>
    d.years.flatMap((y, yi) => (['上學期', '下學期'] as const).map((t) => <Cell key={`${yi}${t}`} w={termW}>{y.terms[t] ? fn(y.terms[t]!, y) : ''}</Cell>));
  const perYear = (fn: (y: TxYear) => string) => d.years.map((y, yi) => <Cell key={yi} w={yw}>{fn(y)}</Cell>);

  return (
    <View style={[s.box, { width: W0 + W1 + yw * n }]}>
      <View style={s.row}>
        <Cell w={W0} st={s.h}>學年度</Cell>
        <Cell w={W1} st={s.h}></Cell>
        {d.years.map((y, i) => <Cell key={i} w={yw} st={s.h}>{y.academicYear ?? ''}{y.className ? `　${y.className}` : ''}</Cell>)}
      </View>
      <View style={s.row}>
        <Cell w={W0} st={s.h}>科目</Cell>
        <Cell w={W1} st={s.h}>比重</Cell>
        {d.years.map((y, i) => <Cell key={i} w={yw} st={s.h}>{yearLabel(y, d.level)}{y.note && y.academicYear ? `（${y.note}）` : ''}</Cell>)}
      </View>
      <View style={s.row}>
        <Cell w={W0} st={s.h}></Cell>
        <Cell w={W1} st={s.h}></Cell>
        {d.years.flatMap((_, i) =>
          (['上', '下'] as const).flatMap((t) =>
            credit ? [<Cell key={`${i}${t}c`} w={cw} st={s.h}>學分</Cell>, <Cell key={`${i}${t}s`} w={sw} st={s.h}>{t}成績</Cell>] : [<Cell key={`${i}${t}`} w={termW} st={s.h}>{t}學期</Cell>]
          )
        )}
      </View>
      {d.subjects.map((sub) => (
        <View key={sub.name} style={s.row}>
          <Cell w={W0}>{sub.name}</Cell>
          <Cell w={W1}>{pct(sub.weight)}</Cell>
          {d.years.flatMap((y, yi) =>
            (['上學期', '下學期'] as const).flatMap((t) => {
              const tt = y.terms[t];
              const sc = tt && sub.name in tt.scores ? f(tt.scores[sub.name]) : tt ? '-' : '';
              return credit
                ? [<Cell key={`${yi}${t}c`} w={cw}>{tt && sub.name in tt.credits ? f(tt.credits[sub.name]) : ''}</Cell>, <Cell key={`${yi}${t}s`} w={sw}>{sc}</Cell>]
                : [<Cell key={`${yi}${t}`} w={termW}>{sc}</Cell>];
            })
          )}
        </View>
      ))}
      <View style={s.row}>{label('學業平均', { fontWeight: 700 })}{perTerm((t) => f(t.average))}</View>
      <View style={s.row}>{label('操行成績')}{perTerm((t) => f(t.conduct))}</View>
      {credit && (
        <>
          <View style={s.row}>
            {label('實得學分')}
            {perTerm((t) => {
              const earned = Object.entries(t.scores).reduce((a, [k, v]) => a + (v != null && v >= 60 ? Number(t.credits[k] ?? 0) : 0), 0);
              const hasCredit = Object.values(t.credits).some((v) => v != null);
              return hasCredit && Object.values(t.scores).some((v) => v != null) ? String(earned) : '';
            })}
          </View>
          <View style={s.row}>
            {label('累計學分')}
            {(() => {
              let acc = 0;
              return perYear((y) => {
                let any = false;
                for (const t of ['上學期', '下學期'] as const) {
                  const tt = y.terms[t];
                  if (!tt) continue;
                  for (const [k, v] of Object.entries(tt.scores)) if (v != null && tt.credits[k] != null) { any = true; if (v >= 60) acc += Number(tt.credits[k]); }
                }
                return any ? String(acc) : '';
              });
            })()}
          </View>
        </>
      )}
      <View style={s.row}>{label('全班人數')}{perTerm((t) => f(t.classSize))}</View>
      <View style={s.row}>{label('全班名次')}{perTerm((t) => f(t.classRank))}</View>
      <View style={s.row}>{label('學年成績', { fontWeight: 700 })}{perYear((y) => f(y.annual))}</View>
      <View style={s.row}>{label('升留級')}{perYear((y) => y.promotion ?? '')}</View>
      {!credit &&
        (['嘉獎', '小功', '大功', '警告', '小過', '大過'] as const).map((k) => (
          <View key={k} style={s.row}>{label(k)}{perTerm((t) => (t.discipline[k] ? String(t.discipline[k]) : '0'))}</View>
        ))}
    </View>
  );
}

function SidePanel({ d, layout }: { d: SchoolTranscript; layout: TxLayout }) {
  const att = ['曠課', '遲到', '病假', '事假', '公假'] as const;
  const aw = 40;
  const yearsWithData = d.years;
  return (
    <View style={s.side}>
      <Text style={[s.sideTitle, { marginTop: 0 }]}>在校期間出席記錄（節數）</Text>
      <View style={s.box}>
        <View style={s.row}>{att.map((k) => <Cell key={k} w={aw} st={s.h}>{k}</Cell>)}<Cell w={aw} st={s.h}>全勤</Cell></View>
        <View style={s.row}>{att.map((k) => <Cell key={k} w={aw}>{String(d.attendanceTotal[k] ?? 0)}</Cell>)}<Cell w={aw}>{d.perfectAttendance ? '是' : ''}</Cell></View>
      </View>
      {layout === 'credit' && (
        <>
          <Text style={s.sideTitle}>歷年懲獎記錄</Text>
          <View style={s.box}>
            <View style={s.row}><Cell w={40} st={s.h}>項目</Cell>{yearsWithData.map((y, i) => <Cell key={i} w={60} st={s.h}>{y.grade}</Cell>)}</View>
            {(['嘉獎', '小功', '大功', '警告', '小過', '大過'] as const).map((k) => (
              <View key={k} style={s.row}>
                <Cell w={40}>{k}</Cell>
                {yearsWithData.map((y, i) => {
                  const v = (['上學期', '下學期'] as const).reduce((a, t) => a + (y.terms[t]?.discipline[k] ?? 0), 0);
                  return <Cell key={i} w={60}>{y.academicYear ? String(v) : ''}</Cell>;
                })}
              </View>
            ))}
          </View>
        </>
      )}
      <Text style={s.sideTitle}>歷年導師評語</Text>
      <View style={s.box}>
        {yearsWithData.map((y, i) => (
          <View key={i} style={s.row}>
            <Cell w={44} st={s.h}>{yearLabel(y, d.level)}</Cell>
            <View style={[s.c, { flexGrow: 1, flexBasis: 0, textAlign: 'left', paddingHorizontal: 3, minHeight: d.years.length === 6 ? 26 : 40 }]}>
              <Text>{y.remark}</Text>
            </View>
          </View>
        ))}
      </View>
      <View style={[s.row, { marginTop: 14, justifyContent: 'space-between', fontSize: 9 }]}>
        <Text>校長簽章：＿＿＿＿＿</Text>
        <Text>教務簽章：＿＿＿＿＿</Text>
        <Text>訓導簽章：＿＿＿＿＿</Text>
      </View>
    </View>
  );
}

export function TranscriptPage({ d, layout, meta }: { d: SchoolTranscript; layout: TxLayout; meta: TranscriptPrintMeta }) {
  padV = d.years.length === 6 ? 1.6 : 3;
  return (
    <Page size="A4" orientation="landscape" style={s.page}>
      <Text style={s.school}>{meta.school ?? '泰國清萊雲南會館附屬美賽華雲學校'}</Text>
      <Text style={s.title}>{meta.title ?? '在校成績單'}</Text>
      {meta.docNo ? <Text style={s.docNo}>{meta.docNo}</Text> : null}
      <View style={s.info}>
        <Text style={{ width: 120 }}>學號：{d.studentNo}</Text>
        <Text style={{ width: 160 }}>姓名：{d.name}</Text>
        <Text style={{ width: 80 }}>性別：{d.gender ?? ''}</Text>
        <Text style={{ width: 100 }}>學段：{d.levelLabel}</Text>
        <Text style={{ flexGrow: 1, textAlign: 'right' }}>開立日期：{meta.issueDate}</Text>
      </View>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        <LeftTable d={d} layout={layout} />
        <SidePanel d={d} layout={layout} />
      </View>
      <Text style={s.foot}>
        說明：學期成績為期中、期末、平時依比重加權；學年成績＝上下學期學業平均的平均＋獎懲加減分，≥60 升級。成績未鎖定的學期不列印。電子成績自 2023 學年度起，空白學年表示無在校紀錄或無電子成績。
      </Text>
      {meta.watermark ? <Watermark text={meta.watermark} /> : null}
    </Page>
  );
}

export function SchoolTranscriptDocument({ items, layout, meta }: { items: SchoolTranscript[]; layout: TxLayout; meta: TranscriptPrintMeta }) {
  return <Document>{items.map((d, i) => <TranscriptPage key={i} d={d} layout={layout} meta={meta} />)}</Document>;
}
