import type { VerifyResult } from './backupVerify';

// 系統健康評估規則（純函式，不連資料庫，有單元測試）。收集資料與寄信在 lib/health.ts。

export type Level = 'ok' | 'warning' | 'critical';
export type Alert = { level: 'warning' | 'critical'; key: string; message: string };

export type Snapshot = {
  db_bytes: number;
  conns: number;
  max_conns: number;
  storage_bytes: number;
  backup_storage_bytes: number;
  longest_query_seconds: number;
  cache_hit_ratio: number | null;
  slow_queries: { q: string; calls: number; mean_ms: number; max_ms: number }[];
};

export type HealthInput = {
  snapshot: Snapshot | null;
  pingMs: number | null; // 資料庫一次簡單查詢花的時間；null＝連不上
  latestBackup: { ageHours: number; totalRows: number } | null;
  previousBackupTotalRows: number | null;
  verify: VerifyResult | null;
  liveVsBackup: { table: string; backup: number; live: number }[];
  limits: { storageBytes: number; dbBytes: number };
  cloudBackupOff?: boolean; // 備份改存本機時，不再檢查雲端備份新舊
  // 以下三項是 2026-12-26 新增，沒傳就不檢查（舊的呼叫端與單元測試不受影響）
  missedSchedule?: { missed: boolean; latestAgeHours: number | null } | null; // 最近一次排程時間之後有沒有新的雲端備份
  pendingJob?: PendingJobInfo | null; // 開始了但還沒做完的自動備份
  localBackup?: LocalBackupInfo | null; // 學校電腦的本機備份（tools/local-backup 回報到 backup_runs）
};

export type PendingJobInfo = { ageHours: number; currentTable: string | null; tableIdx: number; totalTables: number; lastError: string | null; failures: number };
export type LocalBackupInfo = {
  latestStatus: 'running' | 'ok' | 'failed' | null;
  latestStartedAgeHours: number | null;
  latestMessage: string | null;
  lastOkAgeHours: number | null; // null＝從來沒有成功過
};

/** 每日雲端備份排程的時間（UTC 18:00＝台北 02:00，見 vercel.json） */
export const BACKUP_CRON_HOUR_UTC = 18;

/**
 * 純函式：最近一次「應該已經做完」的排程時間點之後，有沒有新的備份。
 * 排程開始後 graceMin 分鐘內還算在做，所以改看前一天的排程。
 */
export function missedScheduledBackup(latestCreatedAtMs: number | null, nowMs: number, cronHourUtc = BACKUP_CRON_HOUR_UTC, graceMin = 45): boolean {
  const d = new Date(nowMs);
  let sched = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), cronHourUtc);
  if (sched > nowMs - graceMin * 60000) sched -= 86400000;
  return latestCreatedAtMs === null || latestCreatedAtMs < sched;
}

const MB = 1024 * 1024;
export const DEFAULT_LIMITS = { storageBytes: 1024 * MB, dbBytes: 500 * MB }; // Supabase 免費方案：Storage 1 GB、資料庫 500 MB

const fmtMB = (b: number) => `${Math.round(b / MB)} MB`;

export function evaluateHealth(input: HealthInput): { status: Level; alerts: Alert[] } {
  const alerts: Alert[] = [];
  const add = (level: Alert['level'], key: string, message: string) => alerts.push({ level, key, message });

  if (input.pingMs === null || !input.snapshot) {
    add('critical', 'db_down', '連不上資料庫（或健康檢查查詢失敗），系統可能已經無法使用');
  } else {
    if (input.pingMs > 4000) add('critical', 'db_slow', `資料庫回應很慢（一次簡單查詢要 ${Math.round(input.pingMs)} 毫秒）`);
    else if (input.pingMs > 1500) add('warning', 'db_slow', `資料庫回應偏慢（一次簡單查詢要 ${Math.round(input.pingMs)} 毫秒）`);
  }

  const s = input.snapshot;
  if (s) {
    const connRatio = s.conns / Math.max(1, s.max_conns);
    if (connRatio >= 0.9) add('critical', 'connections', `資料庫連線數快滿了（${s.conns} / ${s.max_conns}），新的使用者可能連不上`);
    else if (connRatio >= 0.7) add('warning', 'connections', `資料庫連線數偏高（${s.conns} / ${s.max_conns}）`);

    const storeRatio = s.storage_bytes / input.limits.storageBytes;
    const storeMsg = `儲存空間已用 ${fmtMB(s.storage_bytes)} / ${fmtMB(input.limits.storageBytes)}（${Math.round(storeRatio * 100)}%），其中備份佔 ${fmtMB(s.backup_storage_bytes)}`;
    if (storeRatio >= 0.9) add('critical', 'storage', `${storeMsg}。滿了以後備份與檔案上傳都會失敗，請立即清理舊備份`);
    else if (storeRatio >= 0.7) add('warning', 'storage', `${storeMsg}。請清理舊備份或調整保留規則`);

    const dbRatio = s.db_bytes / input.limits.dbBytes;
    const dbMsg = `資料庫已用 ${fmtMB(s.db_bytes)} / ${fmtMB(input.limits.dbBytes)}（${Math.round(dbRatio * 100)}%）`;
    if (dbRatio >= 0.9) add('critical', 'db_size', `${dbMsg}。超過上限後資料庫會變成唯讀`);
    else if (dbRatio >= 0.7) add('warning', 'db_size', dbMsg);

    if (s.longest_query_seconds >= 60) add('warning', 'long_query', `有查詢已經執行 ${s.longest_query_seconds} 秒還沒結束`);

    // 慢查詢：pg_stat_statements 是累計值，所以門檻抓高一點，只在「平均超過 3 秒且已經被呼叫很多次」才提醒
    const bad = s.slow_queries.filter((q) => q.mean_ms >= 3000 && q.calls >= 30);
    if (bad.length > 0) add('warning', 'slow_queries', `有 ${bad.length} 種查詢平均超過 3 秒（最慢：${bad[0].q.slice(0, 60)}…，平均 ${bad[0].mean_ms} 毫秒、共 ${bad[0].calls} 次）`);
  }

  if (input.cloudBackupOff) {
    // 雲端不備份：本機排程失敗時由備份電腦跳通知
  } else if (!input.latestBackup) {
    add('critical', 'backup_missing', '找不到任何備份紀錄');
  } else {
    // 每日備份在 18:00 UTC 開跑，檢查排在 19:00 UTC，正常情況最新備份不到 2 小時；放寬到 30／50 小時以容許偶爾一天沒做完
    if (input.latestBackup.ageHours > 50) add('critical', 'backup_stale', `最新一份備份已經是 ${Math.round(input.latestBackup.ageHours)} 小時前的（超過 2 天沒有新備份）`);
    else if (input.latestBackup.ageHours > 30) add('warning', 'backup_stale', `最新一份備份是 ${Math.round(input.latestBackup.ageHours)} 小時前的，今天的自動備份可能沒做完`);
    const prev = input.previousBackupTotalRows;
    if (prev && prev > 1000 && input.latestBackup.totalRows < prev * 0.8) {
      add('warning', 'backup_shrunk', `最新備份的資料量（${input.latestBackup.totalRows} 列）比前一份（${prev} 列）少了超過 20%，請確認是否有資料被大量刪除`);
    }
  }

  // 【2026-12-26】12/25 凌晨的備份停在成績表、沒做完，但最新一份備份才 25 小時前，沒超過上面 30 小時的門檻，
  // 健康檢查就顯示「正常」。現在直接看「開始了但沒做完的備份」和「今天的排程有沒有做成」。
  const pj = input.pendingJob;
  if (!input.cloudBackupOff && pj && pj.ageHours >= 1) {
    const where = pj.currentTable ? `停在「${pj.currentTable}」（第 ${pj.tableIdx + 1} / ${pj.totalTables} 張表）` : '沒有讀到進度';
    const why = pj.lastError ? `，最近一次錯誤：${pj.lastError.slice(0, 120)}` : '，可能是請求逾時被平台切斷';
    add('critical', 'backup_incomplete', `雲端自動備份 ${Math.round(pj.ageHours)} 小時前開始，到現在還沒做完，${where}${why}。系統會自動接著做，明天請確認最新備份時間`);
  } else if (!input.cloudBackupOff && input.missedSchedule?.missed) {
    const age = input.missedSchedule.latestAgeHours;
    add('critical', 'backup_missed', `今天凌晨 2 點的雲端自動備份沒有做成（最新一份備份是 ${age === null ? '找不到' : `${Math.round(age)} 小時前`}的），可能是排程沒有執行`);
  }

  const lb = input.localBackup;
  if (lb) {
    if (lb.latestStatus === 'running' && (lb.latestStartedAgeHours ?? 0) >= 1) {
      add('warning', 'local_backup_stuck', `學校電腦的本機備份 ${Math.round(lb.latestStartedAgeHours ?? 0)} 小時前開始，做到一半就停了，可能是電腦進入睡眠或關機。請到備份電腦執行一次「立即備份」`);
    } else if (lb.latestStatus === 'failed') {
      add('warning', 'local_backup_failed', `學校電腦的本機備份失敗：${(lb.latestMessage ?? '沒有原因').slice(0, 120)}。請看 F 槽「備份紀錄.log」`);
    }
    if (lb.lastOkAgeHours === null || lb.lastOkAgeHours > 26) {
      add('warning', 'local_backup_stale', lb.lastOkAgeHours === null ? '學校電腦的本機備份還沒有任何一次成功的紀錄' : `學校電腦的本機備份已經 ${Math.round(lb.lastOkAgeHours)} 小時沒有成功了（應該每天中午 12:30 做一次），請確認那台電腦有開機`);
    }
  }

  if (input.verify && !input.verify.ok) {
    add('critical', 'backup_verify', `最新備份驗證失敗：${input.verify.problems.slice(0, 3).join('；')}`);
  }

  const dropped = input.liveVsBackup.filter((t) => t.backup >= 50 && t.live < t.backup * 0.8);
  if (dropped.length > 0) {
    add('warning', 'data_drop', `目前資料量比最新備份少超過 20%：${dropped.map((t) => `${t.table}（備份 ${t.backup} → 現在 ${t.live}）`).join('、')}。若不是你們刻意刪除，請盡快檢查並考慮還原`);
  }

  const status: Level = alerts.some((a) => a.level === 'critical') ? 'critical' : alerts.length > 0 ? 'warning' : 'ok';
  return { status, alerts };
}


// 備份每天都是新的一次：同樣的備份問題隔天又發生，要再提醒，不能等 7 天
const DAILY_KEYS = new Set(['backup_incomplete', 'backup_missed', 'backup_verify', 'local_backup_stuck', 'local_backup_failed', 'local_backup_stale']);
/** 同樣的問題多久內不重複提醒：有備份問題時 20 小時，其他 7 天 */
export function repeatWindowMs(alerts: Alert[]): number {
  return alerts.some((a) => DAILY_KEYS.has(a.key)) ? 20 * 3600000 : 7 * 86400000;
}
