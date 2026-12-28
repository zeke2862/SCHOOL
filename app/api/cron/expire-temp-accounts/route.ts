import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { flushOutbox } from '@/lib/outbox';
import { runHealthCheck, logHealth, maybeEmailAlerts, maybeNotifyDevelopers } from '@/lib/health';
import { executePrune } from '@/lib/backupRetention';
import { getPendingAutoJob } from '@/lib/backupJob';
import { CLOUD_BACKUP } from '@/lib/cloudBackup';
import { IS_DEMO } from '@/lib/demoMode';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// 每日排程（vercel.json，UTC 19:00，排在 18:00 的每日備份之後）：
//  1. 把到期的臨時（外校支援）帳號在登入系統裡停用（資料庫那邊到期當下權限就已經失效，這裡是再多一層：連登入都擋掉）
//  2. 補寄還沒寄出的通知信
//  3. 系統健康檢查：驗證最新備份能不能還原、檢查資料庫／儲存空間／連線數，有問題寄信給系統管理員 S 並寫入紀錄；
//     空間快滿或雲端備份沒做成時，另外發站內通知給開發人員（系統管理員 S）
//     （Vercel 免費方案的排程最多 2 個，所以併在這支，不另外開）
//  4. 舊備份清理：只有環境變數 BACKUP_PRUNE=1 才會真的刪（規則見 lib/backupRetention.ts），而且最新備份驗證通過才清；沒設定就只預覽
//  5. 【2026-12-26】凌晨 2 點的自動備份如果還沒做完（例如請求卡住被平台切斷），這裡再叫一次備份 API 接著做，
//     不必等到隔天的排程；同時健康檢查會發「今天的雲端備份沒有做完」警告。
// 第 3、4、5 項任何一步失敗都不影響第 1、2 項。
export async function GET(req: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return NextResponse.json({ error: '伺服器尚未設定 CRON_SECRET' }, { status: 500 });
  if (req.headers.get('authorization') !== `Bearer ${expected}`) return NextResponse.json({ error: '驗證失敗' }, { status: 401 });

  const { data: expired } = await supabaseAdmin
    .from('app_users')
    .select('id')
    .eq('is_temporary', true)
    .not('account_expires_at', 'is', null)
    .lte('account_expires_at', new Date().toISOString());
  let banned = 0;
  for (const u of expired ?? []) {
    const { error } = await supabaseAdmin.auth.admin.updateUserById(u.id, { ban_duration: '87600h' });
    if (!error) banned++;
  }
  const mail = await flushOutbox();

  // 5. 補做沒做完的自動備份（體驗站的備份 API 是「還原示範資料」，不能叫）
  let backupResume: Record<string, unknown> | null = null;
  if (CLOUD_BACKUP && !IS_DEMO) {
    try {
      const pending = await getPendingAutoJob(supabaseAdmin);
      const leaseActive = pending?.leaseUntil && new Date(pending.leaseUntil).getTime() > Date.now();
      if (pending && !leaseActive) {
        const url = new URL('/api/cron/daily-backup', req.url);
        fetch(url.toString(), { headers: { authorization: `Bearer ${expected}` }, signal: AbortSignal.timeout(4000) }).catch(() => {});
        await new Promise((r) => setTimeout(r, 2000)); // 給請求一點時間真的送出去
        backupResume = { kicked: true, jobId: pending.jobId, currentTable: pending.currentTable };
      } else if (pending) {
        backupResume = { kicked: false, reason: '備份正在進行中', jobId: pending.jobId };
      }
    } catch (e: any) {
      backupResume = { kicked: false, error: e?.message ?? String(e) };
    }
  }

  let health: Record<string, unknown> = {};
  try {
    const report = await runHealthCheck(supabaseAdmin, { verify: true });
    let prune: Record<string, unknown> | null = null;
    const verify = report.metrics.verify as { ok?: boolean; ageHours?: number | null } | null;
    if (process.env.BACKUP_PRUNE === '1' && verify?.ok && (verify.ageHours ?? 999) <= 36) {
      const r = await executePrune(supabaseAdmin);
      prune = { removed: r.removed, freedMB: Math.round(r.freedBytes / 1048576), errors: r.errors };
    }
    const email = await maybeEmailAlerts(supabaseAdmin, report);
    const notify = await maybeNotifyDevelopers(supabaseAdmin, report).catch((e: any) => ({ sent: 0, reason: e?.message ?? String(e), notifiedKey: undefined }));
    await logHealth(supabaseAdmin, 'cron', report, {
      ...(email.sent > 0 ? { emailedAt: new Date().toISOString() } : {}),
      ...(notify.sent > 0 ? { notifiedAt: new Date().toISOString(), notifiedKey: notify.notifiedKey } : {}),
      ...(prune ? { prunedRun: prune } : {}),
      ...(backupResume ? { backupResume } : {}),
    });
    health = { status: report.status, alerts: report.alerts.length, email, notify: { sent: notify.sent, reason: notify.reason }, prune };
    if (report.status !== 'ok') console.warn('[health]', JSON.stringify(report.alerts));
  } catch (e: any) {
    console.error('[cron/health] failed:', e);
    health = { error: e?.message ?? String(e) };
  }

  return NextResponse.json({ success: true, expiredTemps: expired?.length ?? 0, banned, mail, backupResume, health });
}
