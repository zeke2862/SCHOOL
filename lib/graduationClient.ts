'use client';

import { supabase } from '@/lib/supabaseClient';

// 呼叫畢業證書相關 API（需要登入憑證），回傳 PDF 就在新分頁打開。
export async function openGraduationPdf(url: string, body: unknown): Promise<void> {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.error || `產生 PDF 失敗（${res.status}）`);
  }
  const blob = await res.blob();
  window.open(URL.createObjectURL(blob), '_blank');
}

// 校長姓名以「聘書設定」為準（teacher_letter_settings），證書與聘書同一個來源；聘書那邊沒填才退回以前證書用過的名字。
export async function letterPrincipal(): Promise<string> {
  const { data } = await supabase.from('teacher_letter_settings').select('principal_name').eq('id', 1).maybeSingle();
  return (data?.principal_name ?? '').trim();
}

export async function latestPrincipal(): Promise<string> {
  const fromLetter = await letterPrincipal();
  if (fromLetter) return fromLetter;
  const { data } = await supabase.from('graduation_settings').select('principal_name').order('academic_year', { ascending: false }).limit(1).maybeSingle();
  return data?.principal_name ?? '';
}

// 預估補發會拿到的字號（給確認視窗看；真正號碼以送出後資料庫給的為準，查不到就回傳 null）。
// 證書：補字第…號；成績單：補成字第…號。兩者各自從 001 編號（sql/183）。
export async function predictReissueNo(date: string, transcript = false): Promise<string | null> {
  try {
    const { data: year, error: e1 } = await supabase.rpc('reissue_academic_year', { p_date: date });
    if (e1 || year == null) return null;
    const { data: seq, error: e2 } = await supabase.rpc(transcript ? 'next_transcript_reissue_seq' : 'next_reissue_seq', { p_year: year });
    if (e2 || seq == null) return null;
    return `${transcript ? '補成字' : '補字'}第${year}${String(seq).padStart(3, '0')}號`;
  } catch {
    return null;
  }
}

// 補發前的最後確認：列出誰、哪張作廢、新字號、日期、校長，按「確定」才送出。
export async function confirmReissue(o: { what: string; who: string; oldNo?: string | null; date: string; principal?: string; reason: string; certType?: string | null; transcript?: boolean }): Promise<boolean> {
  const no = await predictReissueNo(o.date, o.transcript);
  const lines = [
    `確定要補發${o.what}嗎？`,
    '',
    `學生：${o.who}`,
    o.oldNo !== undefined ? `原證書：${o.oldNo ?? '（舊證書，未登錄字號）'} → 將標為「作廢」（不會刪除）` : '',
    o.certType ? `類別：${o.certType}` : '',
    `新字號：${no ?? '（送出時編號）'}${no ? '（預估）' : ''}`,
    `補發日期：${o.date}`,
    o.principal !== undefined ? `校長：${o.principal}` : '',
    `補發原因：${o.reason}`,
    '',
    '按「確定」後會立即登記並開啟 PDF；字號登記後不能刪除。',
  ].filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== ''));
  return confirm(lines.join('\n'));
}

export const todayBangkok = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
