import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getCaller, Caller } from '@/lib/serverAuth';

// ⚠️ 只能在伺服器端使用。畢業／結業證書與補發成績單相關 API 共用：
// 只有教務處、管理員A、系統管理員S 可以用（和資料庫登記簿的權限一致）。

export const LEVEL_TOP: Record<string, { dept: string; grade: string }> = {
  小學: { dept: '國小', grade: '6年' },
  初中: { dept: '國中', grade: '初三' },
  高中: { dept: '高中', grade: '高三' },
};

export async function requireAcademic(req: NextRequest): Promise<Caller | NextResponse> {
  const caller = await getCaller(req);
  if ('error' in caller) return NextResponse.json({ error: caller.error }, { status: caller.status });
  if (!(caller.isSD || caller.isA || caller.hasAcademic)) {
    return NextResponse.json({ error: '只有教務處、管理員A、系統管理員S 可以處理畢業證書' }, { status: 403 });
  }
  return caller;
}

export async function loadPhoto(studentNo: string | null): Promise<{ data: Buffer; format: 'jpg' } | null> {
  if (!studentNo) return null;
  try {
    const { data, error } = await supabaseAdmin.storage.from('student-photos').download(`${studentNo}.jpg`);
    if (error || !data) return null;
    return { data: Buffer.from(await data.arrayBuffer()), format: 'jpg' };
  } catch {
    return null;
  }
}

export function pdfResponse(buf: Buffer, filename: string) {
  return new NextResponse(new Uint8Array(buf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Cache-Control': 'no-store' },
  });
}
