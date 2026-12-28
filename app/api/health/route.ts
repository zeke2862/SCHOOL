import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { CLOUD_BACKUP } from '@/lib/cloudBackup';
import { getPendingAutoJob } from '@/lib/backupJob';
import { missedScheduledBackup } from '@/lib/healthEval';
import { readLocalBackupStatus } from '@/lib/health';

export const dynamic = 'force-dynamic';

// 公開的「系統還活著嗎」檢查網址，給免費的外部監控服務（例如 UptimeRobot、Better Stack）每 5 分鐘打一次：
// 正常回 200，資料庫連不上或超過兩天沒有新備份回 503，監控服務就會寄信／推播通知你。
// 刻意只回「正常／有問題」與問題種類，不回任何數字、名稱或個資。
// 外部監控能涵蓋「整個網站掛掉」這種系統自己無法通知的情況（系統自己的每日檢查與寄信，網站掛了就跑不了）。
// 【2026-12-26】雲端備份：今天凌晨的排程沒做成、或做到一半超過 1 小時，也回 503（issues 含 backup）；
// 學校電腦的本機備份停在一半或超過 26 小時沒成功，回 503（issues 含 local_backup）。
export async function GET() {
  const issues: string[] = [];
  try {
    const { data, error } = await supabaseAdmin.from('backups').select('created_at').order('created_at', { ascending: false }).limit(1);
    if (error) issues.push('database');
    else if (CLOUD_BACKUP) {
      const last = data?.[0]?.created_at;
      const lastMs = last ? new Date(last).getTime() : null;
      let bad = lastMs === null || Date.now() - lastMs > 50 * 3600 * 1000 || missedScheduledBackup(lastMs, Date.now());
      if (!bad) {
        const pending = await getPendingAutoJob(supabaseAdmin).catch(() => null);
        if (pending && Date.now() - new Date(pending.startedAt).getTime() > 3600 * 1000) bad = true;
      }
      if (bad) issues.push('backup');
    }
    const local = await readLocalBackupStatus(supabaseAdmin);
    if (local && ((local.latestStatus === 'running' && (local.latestStartedAgeHours ?? 0) >= 1) || local.latestStatus === 'failed' || local.lastOkAgeHours === null || local.lastOkAgeHours > 26)) {
      issues.push('local_backup');
    }
  } catch {
    issues.push('database');
  }
  const ok = issues.length === 0;
  return NextResponse.json({ ok, issues }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
