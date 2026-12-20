import { NextResponse } from 'next/server';
import { IS_DEMO } from '@/lib/demoMode';

// 伺服器端用：體驗版不允許的操作（改密碼、改信箱、建／刪帳號、寄信、還原備份…）
// 在 API 一開頭呼叫，體驗版就直接回 403；正式站（沒開 DEMO）回 null、什麼都不影響。
//
//   const blocked = demoBlocked();
//   if (blocked) return blocked;
export function demoBlocked(what = '這個功能'): NextResponse | null {
  if (!IS_DEMO) return null;
  return NextResponse.json({ error: `體驗版不開放${what}（資料每天會自動重置）。` }, { status: 403 });
}
