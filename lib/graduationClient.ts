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

export async function latestPrincipal(): Promise<string> {
  const { data } = await supabase.from('graduation_settings').select('principal_name').order('academic_year', { ascending: false }).limit(1).maybeSingle();
  return data?.principal_name ?? '';
}

export const todayBangkok = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
