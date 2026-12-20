import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';
import { registerNotoSansTC } from './pdfFonts';
import type { SchoolTranscript, TxLayout, TxYear } from './schoolTranscript';
import { ReportCoverPage, ReportCardData, ReportCardStyleConfig } from './ReportCardDocument';

registerNotoSansTC();

// 在校成績單 PDF（A4 橫式，一人一頁），依本校 Excel「小學在校成績單／國高中在校成績單」重做：
//   grid  ：國小式版面（國小 6 學年、國高中 3 學年），每學期一欄成績，不用學分。
//   credit：國高中學分版（原 Excel 樣式），每學期「學分＋成績」兩欄，另有實得學分、累計學分。
// 左邊是各科成績（每學期各自的比重）與學期統計，右邊是逐學期出席記錄＋總計、歷年獎懲（學分版）、歷年導師評語、簽章欄。
// 第一次開立是「在校成績單」不編號；補發時（reissue）前面加成績單外頁，標題「成績單」與校名同一行，
// 補成字號印在開立日期前面。

export type TranscriptPrintMeta = { docNo?: string | null; reissue?: boolean; issueDate: string; school?: string; watermark?: string };

const B = '0.6pt solid #000';
const s = StyleSheet.create({
  page: { fontFamily: 'NotoSansTC', paddingVertical: 22, paddingHorizontal: 24, fontSize: 8 },
  school: { fontSize: 13, fontWeight: 700, textAlign: 'center' },
  title: { fontSize: 16, fontWeight: 700, textAlign: 'center', letterSpacing: 6, marginTop: 2 },
  info: { flexDirection: 'row', marginTop: 6, marginBottom: 4, fontSize: 9 },
  row: { flexDirection: 'row' },
  c: { borderRight: B, borderBottom: B, paddingVertical: 1.6, paddingHorizontal: 1, textAlign: 'center', justifyContent: 'center' },
  h: { backgroundColor: '#eee', fontWeight: 700 },
  box: { borderTop: B, borderLeft: B },
  side: { marginLeft: 8, flexGrow: 1 },
  body: { flexDirection: 'row', flexGrow: 1 },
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

// 每學期的子欄位：簡易版［比重、成績］；學分版［學分、比重、成績］
type Sub = 'credit' | 'weight' | 'score';

function LeftTable({ d, layout, width }: { d: SchoolTranscript; layout: TxLayout; width: number }) {
  const n = d.years.length;
  const credit = layout === 'credit';
  const W0 = 60;
  const subs: Sub[] = credit ? ['credit', 'weight', 'score'] : ['weight', 'score'];
  const termW = Math.floor((width - W0) / (n * 2));
  const ratio: Record<Sub, number> = credit ? { credit: 0.27, weight: 0.3, score: 0.43 } : { credit: 0, weight: 0.42, score: 0.58 };
  const subW = (k: Sub) => (k === 'score' ? termW - subs.filter((x) => x !== 'score').reduce((a, x) => a + Math.floor(termW * ratio[x]), 0) : Math.floor(termW * ratio[k]));
  const yw = termW * 2;
  const subLabel: Record<Sub, string> = { credit: '學分', weight: '比重', score: '成績' };
  const label = (t: string, st?: any) => <Cell w={W0} st={[{ textAlign: 'left', paddingLeft: 3 }, st]}>{t}</Cell>;

  // 統計列：每學期一格（橫跨該學期的子欄位）；學年統計：每學年一格
  const perTerm = (fn: (t: NonNullable<TxYear['terms']['上學期']>, y: TxYear) => string) =>
    d.years.flatMap((y, yi) => (['上學期', '下學期'] as const).map((t) => <Cell key={`${yi}${t}`} w={termW}>{y.terms[t] ? fn(y.terms[t]!, y) : ''}</Cell>));
  const perYear = (fn: (y: TxYear) => string) => d.years.map((y, yi) => <Cell key={yi} w={yw}>{fn(y)}</Cell>);

  return (
    <View style={[s.box, { width: W0 + yw * n }]}>
      <View style={s.row}>
        <Cell w={W0} st={s.h}>學年度</Cell>
        {d.years.map((y, i) => <Cell key={i} w={yw} st={s.h}>{y.academicYear ?? ''}{y.className ? `　${y.className}` : ''}</Cell>)}
      </View>
      <View style={s.row}>
        <Cell w={W0} st={s.h}>年級</Cell>
        {d.years.map((y, i) => <Cell key={i} w={yw} st={s.h}>{yearLabel(y, d.level)}{y.note && y.academicYear ? `（${y.note}）` : ''}</Cell>)}
      </View>
      <View style={s.row}>
        <Cell w={W0} st={s.h}>學期</Cell>
        {d.years.flatMap((_, i) => (['上', '下'] as const).map((t) => <Cell key={`${i}${t}`} w={termW} st={s.h}>{t}學期</Cell>))}
      </View>
      <View style={s.row}>
        <Cell w={W0} st={s.h}>科目</Cell>
        {d.years.flatMap((_, i) => (['上', '下'] as const).flatMap((t) => subs.map((k) => <Cell key={`${i}${t}${k}`} w={subW(k)} st={[s.h, { fontSize: 6.5 }]}>{subLabel[k]}</Cell>)))}
      </View>
      {d.subjects.map((sub) => (
        <View key={sub.name} style={s.row}>
          <Cell w={W0}>{sub.name}</Cell>
          {d.years.flatMap((y, yi) =>
            (['上學期', '下學期'] as const).flatMap((t) => {
              const tt = y.terms[t];
              const has = !!tt && sub.name in tt.scores;
              const val: Record<Sub, string> = {
                credit: has ? f(tt!.credits[sub.name]) : '',
                weight: has ? pct(tt!.weights[sub.name] ?? null) : '',
                score: has ? f(tt!.scores[sub.name]) : tt ? '-' : '',
              };
              return subs.map((k) => <Cell key={`${yi}${t}${k}`} w={subW(k)} st={k === 'weight' ? { fontSize: 6.5, color: '#444' } : undefined}>{val[k]}</Cell>);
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
          <View key={k} style={s.row}>{label(k)}{perTerm((t) => (t.discipline ? String(t.discipline[k] ?? 0) : '—'))}</View>
        ))}
    </View>
  );
}

const ATT = ['曠課', '遲到', '病假', '事假', '公假'] as const;

// 右側：出席記錄（每學期一列＋總計）→（學分版）歷年獎懲 → 歷年導師評語 → 簽章
function SidePanel({ d, layout, width }: { d: SchoolTranscript; layout: TxLayout; width: number }) {
  const six = d.years.length === 6;
  const termLabel = (y: TxYear, t: '上學期' | '下學期') => `${d.level === '小學' ? yearLabel(y, d.level).replace('年級', '') : y.grade}${t === '上學期' ? '上' : '下'}`;
  const rows = d.years.flatMap((y) => (['上學期', '下學期'] as const).map((t) => ({ label: termLabel(y, t), att: y.terms[t]?.attendance ?? null, exists: !!y.terms[t] })));
  const LW = 40;
  // react-pdf 用 flexGrow 撐開的格子量不到文字寬度（會被擠成直排），所以寬度一律算好
  const att6 = Math.floor((width - LW) / 5);
  const dis6 = Math.floor((width - LW) / 6);
  const AC = ({ children, st, w = att6 }: { children?: any; st?: any; w?: number }) => (
    <View style={[s.c, { width: w, paddingVertical: six ? 1.2 : 2.2 }, st]}><Text>{children ?? ''}</Text></View>
  );
  return (
    <View style={s.side}>
      <Text style={[s.sideTitle, { marginTop: 0 }]}>在校期間出席記錄（節數）</Text>
      <View style={[s.box, { width: LW + att6 * 5 }]}>
        <View style={s.row}><Cell w={LW} st={s.h}>學期</Cell>{ATT.map((k) => <AC key={k} st={s.h}>{k}</AC>)}</View>
        {rows.map((r, i) => (
          <View key={i} style={s.row}>
            <Cell w={LW}>{r.label}</Cell>
            {r.att ? ATT.map((k) => <AC key={k}>{String(r.att![k] ?? 0)}</AC>) : <AC w={att6 * 5} st={{ color: '#666' }}>{r.exists ? '無電子點名紀錄' : ''}</AC>}
          </View>
        ))}
        <View style={s.row}>
          <Cell w={LW} st={[s.h]}>{d.attendancePartial ? '總計*' : '總計'}</Cell>
          {ATT.map((k) => <AC key={k} st={{ fontWeight: 700 }}>{String(d.attendanceTotal[k] ?? 0)}</AC>)}
        </View>
        <View style={s.row}>
          <Cell w={LW} st={s.h}>全勤</Cell>
          <AC w={att6 * 5} st={{ textAlign: 'left', paddingLeft: 4 }}>
            {d.perfectAttendance == null ? '無電子點名紀錄' : d.perfectAttendance ? '是（在校期間無缺曠、遲到、請假）' : d.attendancePartial && ATT.every((k) => !d.attendanceTotal[k]) ? '有紀錄的學期皆無缺曠、遲到、請假' : '否'}
          </AC>
        </View>
      </View>
      {layout === 'credit' && (
        <>
          <Text style={s.sideTitle}>歷年獎懲記錄</Text>
          <View style={[s.box, { width: LW + dis6 * 6 }]}>
            <View style={s.row}><Cell w={LW} st={s.h}>學年</Cell>{(['嘉獎', '小功', '大功', '警告', '小過', '大過'] as const).map((k) => <AC key={k} w={dis6} st={s.h}>{k}</AC>)}</View>
            {d.years.map((y, i) => (
              <View key={i} style={s.row}>
                <Cell w={LW}>{y.grade}</Cell>
                {(['嘉獎', '小功', '大功', '警告', '小過', '大過'] as const).map((k) => {
                  const known = (['上學期', '下學期'] as const).some((t) => y.terms[t]?.discipline);
                  const v = (['上學期', '下學期'] as const).reduce((a, t) => a + (y.terms[t]?.discipline?.[k] ?? 0), 0);
                  return <AC key={k} w={dis6}>{!y.academicYear ? '' : known ? String(Math.round(v * 100) / 100) : '—'}</AC>;
                })}
              </View>
            ))}
          </View>
        </>
      )}
      <Text style={s.sideTitle}>歷年導師評語</Text>
      <View style={[s.box, { width }]}>
        {d.years.map((y, i) => (
          <View key={i} style={s.row}>
            <Cell w={LW} st={s.h}>{yearLabel(y, d.level)}</Cell>
            <View style={[s.c, { width: width - LW, textAlign: 'left', paddingHorizontal: 3, minHeight: six ? 22 : layout === 'credit' ? 30 : 40 }]}>
              <Text>{y.remark}</Text>
            </View>
          </View>
        ))}
      </View>
      {/* 三長簽章與關防固定在右欄最底下 */}
      <View style={[s.row, { marginTop: 'auto', paddingTop: 16, justifyContent: 'space-between', fontSize: 9 }]}>
        <Text>校長：＿＿＿＿＿</Text>
        <Text>教務：＿＿＿＿＿</Text>
        <Text>訓導：＿＿＿＿＿</Text>
      </View>
      <Text style={{ marginTop: 10, fontSize: 9, textAlign: 'right' }}>（學校關防）</Text>
    </View>
  );
}

export function TranscriptPage({ d, layout, meta }: { d: SchoolTranscript; layout: TxLayout; meta: TranscriptPrintMeta }) {
  padV = d.years.length === 6 ? 1.6 : 3;
  const school = meta.school ?? '泰國清萊雲南會館附屬美賽華雲學校';
  const leftW = layout === 'credit' ? 520 : d.years.length === 6 ? 540 : 470;
  return (
    <Page size="A4" orientation="landscape" style={s.page}>
      {meta.reissue ? (
        <Text style={s.school}>{`${school}　成績單`}</Text>
      ) : (
        <>
          <Text style={s.school}>{school}</Text>
          <Text style={s.title}>在校成績單</Text>
        </>
      )}
      <View style={s.info}>
        <Text style={{ width: 120 }}>學號：{d.studentNo}</Text>
        <Text style={{ width: 160 }}>姓名：{d.name}</Text>
        <Text style={{ width: 80 }}>性別：{d.gender ?? ''}</Text>
        <Text style={{ width: 100 }}>學段：{d.levelLabel}</Text>
        <Text style={{ flexGrow: 1, textAlign: 'right' }}>{meta.docNo ? `${meta.docNo}　　` : ''}開立日期：{meta.issueDate}</Text>
      </View>
      <View style={s.body}>
        <View style={{ alignSelf: 'flex-start' }}>
          <LeftTable d={d} layout={layout} width={leftW} />
        </View>
        <SidePanel d={d} layout={layout} width={794 - 8 - leftW} />
      </View>
      <Text style={s.foot}>
        說明：學期成績為期中、期末、平時依比重加權；學年成績＝上下學期學業平均的平均＋獎懲加減分，≥60 升級。成績未鎖定的學期不列印。電子成績自 2023 學年度起，空白學年表示無在校紀錄或無電子成績。「—」／「無電子點名紀錄」表示該學期系統尚無獎懲或點名資料（點名自 2026 年 5 月起）；總計*只含有紀錄的學期。
      </Text>
      {meta.watermark ? <Watermark text={meta.watermark} /> : null}
    </Page>
  );
}

// cover：成績單外頁（封面說明頁）的資料與樣式，有給就排在內頁前面
export type TranscriptCover = { data: ReportCardData; styleConfig: ReportCardStyleConfig };

export function SchoolTranscriptDocument({ items, layout, meta, cover }: { items: SchoolTranscript[]; layout: TxLayout; meta: TranscriptPrintMeta; cover?: TranscriptCover }) {
  return (
    <Document>
      {cover ? <ReportCoverPage data={cover.data} styleConfig={cover.styleConfig} /> : null}
      {items.map((d, i) => <TranscriptPage key={i} d={d} layout={layout} meta={meta} />)}
    </Document>
  );
}
