import type { SupabaseClient } from '@supabase/supabase-js';
import { BACKUP_TABLES, backupQuery, ATTENDANCE_EXCEPTIONS_ONLY, type BackupCounts, type BackupSnapshot } from './backupRestore';

// ============================================================
// 分段備份（可續跑）
// ------------------------------------------------------------
// 【根因】備份原本是「一次 HTTP 請求」裡把 65 張表全部撈完。其中 attendance
// （全校整學期每一節的出缺勤，數十萬列）、scores 這類大表，每頁只能撈 1000 筆，
// 光是來回的網路請求就要幾百次；總時間一旦超過平台對單次請求的上限，平台會直接
// 切斷連線（HTTP 504），不管程式裡宣告 maxDuration 多大、也不管用多少並行都一樣——
// 資料量只會越來越多，這種「一次做完」的設計遲早都會撞牆。
//
// 【做法】把備份拆成很多個「短請求」：每次請求只做 STEP_BUDGET_MS 這麼久（預設
// 20 秒，遠低於各種方案的上限），做到哪裡就把進度（目前在第幾張表、撈到第幾筆）
// 存在 Storage，下一次請求接著做；撈到的資料每約 PART_ROWS 列寫成一個分段檔。
// 全部撈完後只寫一個很小的 manifest（分段檔清單），backups 表那一列的
// storage_path 指向這個 manifest；loadBackupSnapshot() 讀到 manifest 時會把各分段
// 檔讀回來合併，還原／下載的呼叫端完全不用改。
// 手動備份由前端迴圈呼叫、顯示進度；每日自動備份由排程呼叫，沒做完會在下一次
// 排程（或有人手動按備份）時自動接續，不會重頭來過。
// ============================================================

const BUCKET = 'backup-uploads';
const PAGE_SIZE = 1000;
const PARALLEL_PAGES = 4; // 同一張表同時撈幾頁
const PART_ROWS = 20000; // 每個分段檔最多幾列
export const STEP_BUDGET_MS = 20000;

// 【2026-12-26 修正：一個請求卡住，整份備份就停一天】
// 12/25 凌晨的自動備份讀到 scores（成績）第一批時，送給資料庫的請求一直沒有回應。
// supabase-js 的請求預設「沒有逾時」，程式就一直等，直到平台在 300 秒時把整支 API 切斷：
// 進度停在 enrollments、租約沒放掉、也沒有「自己再呼叫自己」，要等到隔天的排程才接著做。
// 現在每個請求最多等 REQUEST_TIMEOUT_MS，逾時或暫時錯誤會重試 REQUEST_RETRIES 次，
// 卡住只會損失幾十秒，不會整支被切斷。
const REQUEST_TIMEOUT_MS = Number(process.env.BACKUP_REQUEST_TIMEOUT_MS) || 30000; // 單元測試可調短
const REQUEST_RETRIES = 3; // 第一次 + 重試 2 次
const RETRY_WAIT_MS = [2000, 6000];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 等 promise，超過 ms 就當作失敗（拋出錯誤）。底層請求不一定會被取消，但程式不會再卡住等它 */
function withTimeout<T>(p: PromiseLike<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    Promise.resolve(p).finally(() => timer && clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} 超過 ${Math.round(ms / 1000)} 秒沒有回應`)), ms);
    }),
  ]);
}

/** 資料表真的不存在（該專案沒執行過那個選擇性 SQL 檔）才可以略過；逾時、連線中斷等其他錯誤都不能略過 */
export function isMissingTableError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code ?? '');
  if (code === '42P01' || code === 'PGRST205') return true;
  return /does not exist|could not find the table|relation .* not found/i.test(String(err.message ?? ''));
}

type TableState = {
  done: boolean;
  offset: number; // 已經撈到並寫進分段檔的列數
  parts: string[]; // 這張表的分段檔路徑
  ordered: boolean; // 是否用 id 排序（沒有 id 欄位的表退回不排序）
  skipped?: boolean; // 資料表不存在／讀取失敗，略過
};

export type BackupJobState = {
  jobId: string;
  kind: '自動' | '手動';
  createdBy: string | null;
  startedAt: string;
  tableIdx: number;
  tables: Record<string, TableState>;
  counts: BackupCounts;
  backupId?: string;
  backupCreatedAt?: string;
  finished?: boolean;
  // 排程用的「租約」：有一個排程實例正在跑這個 job 時，其他排程實例先不要重複接手
  leaseUntil?: string | null;
  // 健康檢查用：最後一次有進度的時間、最近一次失敗的原因與累計失敗次數
  lastProgressAt?: string;
  lastError?: string | null;
  failures?: number;
};

export type BackupJobProgress = {
  jobId: string;
  done: boolean;
  tableIdx: number;
  totalTables: number;
  currentTable: string | null;
  rowsInCurrentTable: number;
  id?: string;
  created_at?: string;
  counts?: BackupCounts;
};

const statePath = (jobId: string) => `jobs/${jobId}/state.json`;
const manifestPath = (jobId: string) => `jobs/${jobId}/manifest.json`;
const CURRENT_POINTER = 'jobs/current.json'; // 自動備份用：記錄目前未完成的 job

async function putJson(admin: SupabaseClient, path: string, value: unknown) {
  const body = Buffer.from(JSON.stringify(value), 'utf-8');
  let lastErr = '';
  for (let attempt = 0; attempt < REQUEST_RETRIES; attempt++) {
    if (attempt > 0) await sleep(RETRY_WAIT_MS[attempt - 1] ?? 6000);
    try {
      const { error } = await withTimeout(
        admin.storage.from(BUCKET).upload(path, body, { contentType: 'application/json', upsert: true }),
        REQUEST_TIMEOUT_MS,
        `寫入 ${path}`
      );
      if (!error) return;
      lastErr = error.message;
    } catch (e: any) {
      lastErr = e?.message ?? String(e);
    }
  }
  throw new Error(`寫入儲存空間失敗（${path}，試了 ${REQUEST_RETRIES} 次）：${lastErr}`);
}

async function getJson<T>(admin: SupabaseClient, path: string): Promise<T | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data, error } = await withTimeout(admin.storage.from(BUCKET).download(path), REQUEST_TIMEOUT_MS, `讀取 ${path}`);
      if (error || !data) return null; // 檔案不存在
      return JSON.parse(await data.text()) as T;
    } catch {
      if (attempt === 0) await sleep(RETRY_WAIT_MS[0]);
    }
  }
  return null;
}

/** 把 job 進度存回儲存空間（排程釋放租約用） */
export async function putState(admin: SupabaseClient, state: BackupJobState) {
  await putJson(admin, statePath(state.jobId), state);
}

export async function startBackupJob(admin: SupabaseClient, kind: '自動' | '手動', createdBy: string | null): Promise<BackupJobState> {
  const jobId = `${new Date().toISOString().slice(0, 10)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tables: Record<string, TableState> = {};
  BACKUP_TABLES.forEach((t) => (tables[t] = { done: false, offset: 0, parts: [], ordered: true }));
  const now = new Date().toISOString();
  const state: BackupJobState = { jobId, kind, createdBy, startedAt: now, tableIdx: 0, tables, counts: {}, lastProgressAt: now, lastError: null, failures: 0 };
  await putJson(admin, statePath(jobId), state);
  if (kind === '自動') await putJson(admin, CURRENT_POINTER, { jobId, startedAt: state.startedAt });
  return state;
}

/** 自動備份用：有沒有一個還沒做完、而且不太舊（36 小時內）的 job 可以接續 */
export async function findResumableJob(admin: SupabaseClient): Promise<BackupJobState | null> {
  const ptr = await getJson<{ jobId: string; startedAt: string }>(admin, CURRENT_POINTER);
  if (!ptr) return null;
  if (Date.now() - new Date(ptr.startedAt).getTime() > 36 * 3600 * 1000) return null;
  const state = await getJson<BackupJobState>(admin, statePath(ptr.jobId));
  if (!state || state.finished) return null;
  return state;
}

export type PendingAutoJob = {
  jobId: string;
  startedAt: string;
  lastProgressAt: string | null;
  leaseUntil: string | null;
  tableIdx: number;
  totalTables: number;
  currentTable: string | null;
  lastError: string | null;
  failures: number;
};

/** 健康檢查用：目前有沒有「開始了但還沒做完」的自動備份（不管多舊都回報，太舊的也算沒做完） */
export async function getPendingAutoJob(admin: SupabaseClient): Promise<PendingAutoJob | null> {
  const ptr = await getJson<{ jobId: string; startedAt: string }>(admin, CURRENT_POINTER);
  if (!ptr) return null;
  const state = await getJson<BackupJobState>(admin, statePath(ptr.jobId));
  if (!state) return { jobId: ptr.jobId, startedAt: ptr.startedAt, lastProgressAt: null, leaseUntil: null, tableIdx: 0, totalTables: BACKUP_TABLES.length, currentTable: null, lastError: '找不到這份備份的進度檔', failures: 0 };
  if (state.finished) return null;
  return {
    jobId: state.jobId,
    startedAt: state.startedAt,
    lastProgressAt: state.lastProgressAt ?? null,
    leaseUntil: state.leaseUntil ?? null,
    tableIdx: state.tableIdx,
    totalTables: BACKUP_TABLES.length,
    currentTable: BACKUP_TABLES[state.tableIdx] ?? null,
    lastError: state.lastError ?? null,
    failures: state.failures ?? 0,
  };
}

export async function loadJob(admin: SupabaseClient, jobId: string): Promise<BackupJobState | null> {
  if (!/^[0-9A-Za-z-]+$/.test(jobId)) return null;
  return getJson<BackupJobState>(admin, statePath(jobId));
}

type PageResult = { data: any[] | null; error: any };

async function fetchPageOnce(admin: SupabaseClient, table: string, ordered: boolean, from: number): Promise<PageResult> {
  // 出缺席只撈非出席（見 lib/backupRestore.ts 的 ATTENDANCE_EXCEPTIONS_ONLY 說明）
  let q = backupQuery(admin, table);
  if (ordered) q = q.order('id', { ascending: true });
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    const r = await withTimeout(q.range(from, from + PAGE_SIZE - 1).abortSignal(signal), REQUEST_TIMEOUT_MS + 2000, `讀取 ${table}`);
    return { data: (r as any).data ?? null, error: (r as any).error ?? null };
  } catch (e: any) {
    return { data: null, error: { message: e?.message ?? String(e), code: 'TIMEOUT' } };
  }
}

/** 撈一頁；逾時或暫時錯誤會重試，「資料表不存在」「沒有 id 欄位」這類固定錯誤不重試 */
async function fetchPage(admin: SupabaseClient, table: string, ordered: boolean, from: number): Promise<PageResult> {
  let r: PageResult = { data: null, error: null };
  for (let attempt = 0; attempt < REQUEST_RETRIES; attempt++) {
    if (attempt > 0) await sleep(RETRY_WAIT_MS[attempt - 1] ?? 6000);
    r = await fetchPageOnce(admin, table, ordered, from);
    if (!r.error) return r;
    const fixed = isMissingTableError(r.error) || /42703/.test(String(r.error.code ?? '')) || (/id/i.test(r.error.message ?? '') && /column/i.test(r.error.message ?? ''));
    if (fixed) return r;
  }
  return r;
}

/**
 * 在 budgetMs 內盡量往前做，做不完就存進度回傳（done=false），呼叫端再叫一次即可接續。
 * 全部做完時寫入 manifest、並在 backups 表新增一列。
 */
export async function stepBackupJob(admin: SupabaseClient, state: BackupJobState, budgetMs = STEP_BUDGET_MS): Promise<BackupJobProgress> {
  const deadline = Date.now() + budgetMs;
  const total = BACKUP_TABLES.length;

  while (state.tableIdx < total && Date.now() < deadline) {
    const table = BACKUP_TABLES[state.tableIdx];
    const ts = state.tables[table];
    if (ts.done) {
      state.tableIdx++;
      continue;
    }

    let buffer: any[] = [];
    let failed: any = null;
    let reachedEnd = false;

    const flush = async () => {
      if (buffer.length === 0) return;
      const path = `jobs/${state.jobId}/${table}.${ts.parts.length}.json`;
      await putJson(admin, path, buffer);
      ts.parts.push(path);
      ts.offset += buffer.length;
      buffer = [];
      state.lastProgressAt = new Date().toISOString();
      // 【自動備份修正】每寫完一個分段檔就立刻把進度存起來。原本進度只在「整段結束」才存，
      // 排程那一段又長達數分鐘，只要中途被平台切斷／逾時，已經撈好的資料全部算沒做，
      // 下一次排程又從頭來，永遠做不完。
      await putJson(admin, statePath(state.jobId), state);
    };

    while (!reachedEnd && !failed && Date.now() < deadline) {
      const from = ts.offset + buffer.length;
      const pageStarts = Array.from({ length: PARALLEL_PAGES }, (_, i) => from + i * PAGE_SIZE);
      let results = await Promise.all(pageStarts.map((f) => fetchPage(admin, table, ts.ordered, f)));

      // 這張表沒有 id 欄位（複合主鍵／文字主鍵）：改成不排序重試一次，之後固定不排序
      if (ts.ordered && ts.offset === 0 && buffer.length === 0 && results[0].error && /id/i.test(results[0].error.message ?? '') && /column|42703/i.test(`${results[0].error.message} ${results[0].error.code}`)) {
        ts.ordered = false;
        results = await Promise.all(pageStarts.map((f) => fetchPage(admin, table, ts.ordered, f)));
      }

      for (const r of results) {
        if (r.error) {
          failed = r.error;
          break;
        }
        const rows = r.data ?? [];
        buffer.push(...rows);
        if (rows.length < PAGE_SIZE) {
          reachedEnd = true;
          break; // 這一頁不足一頁，後面的頁一定是空的
        }
      }
      if (buffer.length >= PART_ROWS) await flush();
    }

    if (failed) {
      // 只有「資料表不存在」（該專案沒執行過那個選擇性 SQL 檔）才略過。
      // 【2026-12-26 修正】原本「第一頁就失敗」不管什麼原因都當成略過——如果是成績表第一頁剛好逾時，
      // 備份會默默少掉整張成績表，而且驗證也看不出來（備份紀錄記成「略過」）。現在逾時、連線中斷等
      // 錯誤一律讓這一輪失敗，由排程接著重試，絕不默默略過。
      if (ts.offset === 0 && buffer.length === 0 && ts.parts.length === 0 && isMissingTableError(failed)) {
        ts.done = true;
        ts.skipped = true;
        state.counts[table] = null;
        state.tableIdx++;
        continue;
      }
      throw new Error(`讀取資料表 ${table} 失敗：${failed.message ?? JSON.stringify(failed)}`);
    }

    await flush();
    if (reachedEnd) {
      ts.done = true;
      state.counts[table] = ts.offset;
      state.tableIdx++;
      state.lastProgressAt = new Date().toISOString();
      await putJson(admin, statePath(state.jobId), state); // 一張表完成也立刻存
    }
    // 沒到結尾就是時間用完了，外層 while 會因為 deadline 結束
  }

  if (state.tableIdx >= total) return finalizeJob(admin, state);

  await putJson(admin, statePath(state.jobId), state);
  const cur = BACKUP_TABLES[state.tableIdx] ?? null;
  return {
    jobId: state.jobId,
    done: false,
    tableIdx: state.tableIdx,
    totalTables: total,
    currentTable: cur,
    rowsInCurrentTable: cur ? state.tables[cur].offset : 0,
  };
}

async function finalizeJob(admin: SupabaseClient, state: BackupJobState): Promise<BackupJobProgress> {
  const total = BACKUP_TABLES.length;
  if (!state.backupId) {
    const parts: Record<string, string[] | null> = {};
    BACKUP_TABLES.forEach((t) => {
      const ts = state.tables[t];
      parts[t] = ts.skipped ? null : ts.parts;
    });
    await putJson(admin, manifestPath(state.jobId), {
      format: 'parts',
      version: 1,
      parts,
      attendance_mode: ATTENDANCE_EXCEPTIONS_ONLY ? 'exceptions_only+roll_calls' : 'full',
    });
    const { data, error } = await admin
      .rpc('admin_insert_backup', {
        p_kind: state.kind,
        p_created_by: state.createdBy,
        p_tables: null,
        p_table_counts: state.counts,
        p_storage_path: manifestPath(state.jobId),
      })
      .single();
    if (error || !data) {
      throw new Error('備份資料已全部讀取，但寫入備份紀錄失敗：' + (error?.message ?? '未知錯誤'));
    }
    state.backupId = (data as any).id;
    state.backupCreatedAt = (data as any).created_at;
  }
  state.finished = true;
  state.lastError = null;
  state.lastProgressAt = new Date().toISOString();
  await putJson(admin, statePath(state.jobId), state);
  if (state.kind === '自動') await admin.storage.from(BUCKET).remove([CURRENT_POINTER]);
  return {
    jobId: state.jobId,
    done: true,
    tableIdx: total,
    totalTables: total,
    currentTable: null,
    rowsInCurrentTable: 0,
    id: state.backupId,
    created_at: state.backupCreatedAt,
    counts: state.counts,
  };
}
