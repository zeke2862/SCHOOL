// 備份重試與失敗提醒的單元測試（2026-12-26）。
//   node --experimental-strip-types tools/unit-tests/backup-alert.test.mjs
// lib/backupJob.ts 用沒有副檔名的 import，這裡註冊一個小 hook 自動補 .ts。
import { register } from 'node:module';
import assert from 'node:assert/strict';

register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c); } catch (e) {
        if ((s.startsWith('./') || s.startsWith('../')) && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c);
        throw e;
      }
    }`)
);
process.env.BACKUP_REQUEST_TIMEOUT_MS = '200'; // 讓「卡住」的請求 0.2 秒就算逾時

const { evaluateHealth, missedScheduledBackup, repeatWindowMs, DEFAULT_LIMITS } = await import('../../lib/healthEval.ts');
const { stepBackupJob, startBackupJob, getPendingAutoJob, isMissingTableError } = await import('../../lib/backupJob.ts');
const { BACKUP_TABLES } = await import('../../lib/backupRestore.ts');

const tests = [];
const t = (name, fn) => tests.push([name, fn]);
const U = (s) => Date.parse(s);

t('排程檢查：12/25 19:13 UTC 時最新備份還是 12/23 18:13 → 今天的排程沒做成', () => {
  assert.equal(missedScheduledBackup(U('2026-12-23T18:13:26Z'), U('2026-12-24T19:13:55Z')), true);
});
t('排程檢查：當天 18:12 做完，19:13 檢查 → 正常', () => {
  assert.equal(missedScheduledBackup(U('2026-12-23T18:13:26Z'), U('2026-12-23T19:14:02Z')), false);
});
t('排程檢查：排程剛開始 20 分鐘內還在做，不算沒做成', () => {
  assert.equal(missedScheduledBackup(U('2026-12-23T18:13:26Z'), U('2026-12-24T18:20:00Z')), false);
});
t('排程檢查：一份備份都沒有 → 沒做成', () => {
  assert.equal(missedScheduledBackup(null, U('2026-12-24T19:13:55Z')), true);
});

const base = () => ({
  snapshot: { db_bytes: 82e6, conns: 7, max_conns: 60, storage_bytes: 400e6, backup_storage_bytes: 380e6, longest_query_seconds: 0, cache_hit_ratio: 100, slow_queries: [] },
  pingMs: 120,
  latestBackup: { ageHours: 1, totalRows: 448000 },
  previousBackupTotalRows: 448000,
  verify: { ok: true, problems: [], warnings: [] },
  liveVsBackup: [],
  limits: DEFAULT_LIMITS,
});

t('重現 12/25：最新備份 25 小時前（舊規則顯示正常）→ 現在是「嚴重：今天的備份沒做成」', () => {
  const h = base();
  h.latestBackup.ageHours = 25;
  assert.deepEqual(evaluateHealth(h), { status: 'ok', alerts: [] }); // 舊的呼叫方式行為不變
  h.missedSchedule = { missed: true, latestAgeHours: 25 };
  const r = evaluateHealth(h);
  assert.equal(r.status, 'critical');
  assert.ok(r.alerts.some((a) => a.key === 'backup_missed'));
});
t('做到一半的備份超過 1 小時 → 嚴重，訊息有停在哪張表與錯誤；不重複報「沒做成」', () => {
  const h = base();
  h.missedSchedule = { missed: true, latestAgeHours: 25 };
  h.pendingJob = { ageHours: 1.05, currentTable: 'scores', tableIdx: 10, totalTables: 111, lastError: '讀取 scores 超過 30 秒沒有回應', failures: 1 };
  const r = evaluateHealth(h);
  const a = r.alerts.find((x) => x.key === 'backup_incomplete');
  assert.ok(a && a.level === 'critical' && a.message.includes('scores') && a.message.includes('30 秒'));
  assert.ok(!r.alerts.some((x) => x.key === 'backup_missed'));
});
t('備份剛開始不到 1 小時 → 不警告', () => {
  const h = base();
  h.pendingJob = { ageHours: 0.1, currentTable: 'scores', tableIdx: 10, totalTables: 111, lastError: null, failures: 0 };
  assert.equal(evaluateHealth(h).status, 'ok');
});
t('雲端備份關閉時，不檢查雲端排程', () => {
  const h = base();
  h.cloudBackupOff = true;
  h.missedSchedule = { missed: true, latestAgeHours: 99 };
  assert.ok(!evaluateHealth(h).alerts.some((a) => a.key.startsWith('backup_')));
});
t('本機備份：停在一半、失敗、太久沒成功都會警告；還沒回報過（null）不警告', () => {
  const h = base();
  h.localBackup = { latestStatus: 'running', latestStartedAgeHours: 3, latestMessage: null, lastOkAgeHours: 48 };
  const r = evaluateHealth(h).alerts.map((a) => a.key);
  assert.ok(r.includes('local_backup_stuck') && r.includes('local_backup_stale'));
  h.localBackup = { latestStatus: 'failed', latestStartedAgeHours: 1, latestMessage: '讀取失敗', lastOkAgeHours: 20 };
  assert.deepEqual(evaluateHealth(h).alerts.map((a) => a.key), ['local_backup_failed']);
  h.localBackup = { latestStatus: 'ok', latestStartedAgeHours: 2, latestMessage: '成功', lastOkAgeHours: 2 };
  assert.equal(evaluateHealth(h).status, 'ok');
  h.localBackup = { latestStatus: 'running', latestStartedAgeHours: 0.2, latestMessage: null, lastOkAgeHours: 24 };
  assert.equal(evaluateHealth(h).status, 'ok'); // 正在跑
  h.localBackup = null;
  assert.equal(evaluateHealth(h).status, 'ok');
});
t('提醒頻率：備份問題隔天再發生要再提醒（20 小時），空間問題 7 天一次', () => {
  assert.equal(repeatWindowMs([{ level: 'critical', key: 'backup_missed', message: '' }]), 20 * 3600000);
  assert.equal(repeatWindowMs([{ level: 'warning', key: 'storage', message: '' }]), 7 * 86400000);
});
t('只有「資料表不存在」才算可以略過的錯誤', () => {
  assert.equal(isMissingTableError({ code: 'PGRST205', message: "Could not find the table 'public.x' in the schema cache" }), true);
  assert.equal(isMissingTableError({ code: '42P01', message: 'relation "x" does not exist' }), true);
  assert.equal(isMissingTableError({ code: 'TIMEOUT', message: '讀取 scores 超過 30 秒沒有回應' }), false);
  assert.equal(isMissingTableError({ code: '57014', message: 'canceling statement due to statement timeout' }), false);
});

// ---- 模擬 Supabase：可以讓某張表的請求「卡住不回」或回錯誤 ----
function fakeSupabase(behave) {
  const files = new Map();
  const calls = {};
  const query = (table) => {
    const b = {
      select: () => b,
      neq: () => b,
      order: () => b,
      range: (from) => ({
        abortSignal: () => {
          calls[table] = (calls[table] ?? 0) + 1;
          const r = behave(table, from, calls[table]);
          if (r === 'hang') return new Promise(() => {});
          return Promise.resolve(r);
        },
      }),
    };
    return b;
  };
  return {
    files,
    calls,
    from: query,
    rpc: () => ({ single: async () => ({ data: { id: 'b1', created_at: new Date().toISOString() }, error: null }) }),
    storage: {
      from: () => ({
        upload: async (path, buf) => (files.set(path, Buffer.from(buf).toString('utf-8')), { error: null }),
        download: async (path) => (files.has(path) ? { data: { text: async () => files.get(path) }, error: null } : { data: null, error: { message: 'not found' } }),
        remove: async (paths) => (paths.forEach((p) => files.delete(p)), { error: null }),
      }),
    },
  };
}
const rowsFor = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }));

t('成績表第一次請求卡住 → 逾時後重試成功，整份備份做完', async () => {
  const fake = fakeSupabase((table, from, n) => {
    if (table === 'scores' && n === 1) return 'hang';
    if (table === 'scores') return { data: from === 0 ? rowsFor(5) : [], error: null };
    return { data: [], error: null };
  });
  const state = await startBackupJob(fake, '自動', null);
  const p = await stepBackupJob(fake, state, 60000);
  assert.equal(p.done, true);
  assert.equal(p.counts.scores, 5);
  assert.ok(fake.calls.scores >= 2);
  assert.equal(await getPendingAutoJob(fake), null); // 做完就沒有待補做的
});
t('成績表一直卡住 → 這一輪失敗（不會默默略過成績表），進度留著給下一輪接續', async () => {
  const fake = fakeSupabase((table) => (table === 'scores' ? 'hang' : { data: [], error: null }));
  const state = await startBackupJob(fake, '自動', null);
  await assert.rejects(() => stepBackupJob(fake, state, 60000), /scores/);
  assert.notEqual(state.tables.scores.skipped, true);
  const pending = await getPendingAutoJob(fake);
  assert.equal(pending.currentTable, 'scores');
  assert.equal(pending.tableIdx, BACKUP_TABLES.indexOf('scores'));
});
t('資料表不存在（選擇性 SQL 沒執行）→ 照舊略過，備份照樣完成', async () => {
  const missing = BACKUP_TABLES[BACKUP_TABLES.length - 1];
  const fake = fakeSupabase((table) => (table === missing ? { data: null, error: { code: 'PGRST205', message: 'Could not find the table' } } : { data: [], error: null }));
  const state = await startBackupJob(fake, '自動', null);
  const p = await stepBackupJob(fake, state, 60000);
  assert.equal(p.done, true);
  assert.equal(state.tables[missing].skipped, true);
  assert.equal(p.counts[missing], null);
});

let n = 0;
for (const [name, fn] of tests) {
  await fn();
  n++;
  console.log('PASS ', name);
}
if (n !== tests.length || n === 0) {
  console.error('測試數量不符，視為失敗');
  process.exit(1);
}
console.log(`\n${n} 項備份提醒單元測試通過`);
process.exit(0); // 卡住的模擬請求不會結束，直接收工
