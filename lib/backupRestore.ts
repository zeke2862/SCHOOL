import { SupabaseClient } from '@supabase/supabase-js';

// 依「先建立/父層 → 後建立/子層」順序排列：還原時會反過來、先刪子層再刪父層再插入，
// 這樣才不會因為外鍵關聯（例如 enrollments 需要先有 classes/students）而失敗。
//
// 【2026-12 調整】原本這份清單同時決定「備份哪些表」和「還原哪些表」，所以 app_users、
// portal_accounts、各種稽核紀錄只好整個排除（還原是「先清空再寫回」，會讓帳號對不起來、
// 稽核軌跡倒退），結果這些表連備份都沒有。現在拆成兩份：
// - RESTORE_TABLES：備份、而且還原時會清空後寫回（原本那一份，加上補齊的業務資料表）
// - BACKUP_ONLY_TABLES：只備份、還原時完全不碰（帳號表、稽核紀錄、流水帳）
// - BACKUP_TABLES = 兩者合併，備份與下載用這份。
// 完全不備份的表：backups（備份本身，會自己包自己）、rate_limits／acting_sessions（短暫性資料）。
//
// 帳號相關（app_users / portal_accounts）是跟 Supabase Auth 的登入帳號（auth.users）綁在一起的，
// 還原時整批覆蓋會讓備份之後新增/停用過的帳號對不起來，很可能造成沒有人能登入，
// 所以只備份留底、不還原；帳號本身的救援請改用「帳號管理」頁個別處理。
//
// 部分資料表來自選擇性執行過的 SQL（registration.sql / promotion.sql 等），
// 如果專案沒有執行那些檔案、資料表不存在，備份/還原時會自動略過該表，不會讓整個流程失敗。
//
// app_user_departments／app_user_module_overrides 這兩張表裡的 app_user_id 是外鍵，
// 指向 app_users（app_users 本身刻意不備份，理由同上）。這代表「還原」只適合用在
// 同一個 Supabase 專案的災難復原（帳號本身都還在，只是資料被誤刪/改壞想retreat回去），
// 不能拿一份備份去「搬到另一個全新的 Supabase 專案」重建——那邊的 app_users id 會對不起來，
// 插入這兩張表時會直接失敗。要整個搬家到新專案，請改用「開發人員區」的整批 Excel
// 下載/上傳，或直接請開發人員協助搬移 auth.users／app_users。
export const RESTORE_TABLES = [
  'teachers',
  'students',
  'classes',
  'class_schedule',
  'curriculum',
  'grading_rules',
  'score_adjustments',
  'conduct_point_defaults',
  'conduct_events',
  'period_config',
  'enrollments',
  'scores',
  'attendance', // 【只備份非出席】見下方 ATTENDANCE_EXCEPTIONS_ONLY 說明
  'attendance_roll_calls', // 點名完成紀錄（sql/108）：每班每天每節一筆，搭配上面的非出席紀錄還原完整出缺席
  'attendance_notifications',
  'staff_notifications',
  'student_remarks',
  'historical_attendance_totals', // 歷屆畢業生舊學期出缺席累計（sql/184）
  'historical_conduct_totals', // 歷屆畢業生舊學期獎懲累計（sql/185）
  'submission_windows',
  'correction_requests',
  'guardians',
  'student_status_changes',
  'status_change_attachments',
  'profile_edit_requests',
  'grade_progression',
  'scheduler_backups',
  'academic_terms',
  'substitute_assignments',
  'staff_leaves',
  'locked_periods',
  'attendance_alert_settings',
  'general_inventory_items',
  'general_inventory_transactions',
  'maintenance_tickets',
  'utility_bills',
  'app_user_departments',
  'app_user_module_overrides',
  'admin_module_categories',
  'governed_tables',
  'pending_changes',
  'bulletin_posts',
  // 【本輪新增】對照 sql/28 到 sql/65 逐一核對後，發現這幾張表在這幾輪陸續加入
  // 系統，但一直沒有補進備份/還原範圍——這代表這一輪之前，用「備份與還原」還原
  // 資料庫的話，這些表的資料完全不會被還原回去；一併補上：
  'conduct_scores', // ConductScoresTab.tsx 老師登錄的德育/操行成績（guardians 已在上面清單中，不重複列）
  'teacher_service_certificates', // 開發人員區「聘書」：歷年教師資料
  'teacher_appointment_letters', // 開發人員區「聘書」：自聘/當年教師聘書
  'teacher_letter_settings', // 開發人員區「聘書」設定
  'admin_module_order', // 管理後台功能卡片排序
  'site_content', // 首頁公佈欄以外的其他站台內容設定
  'site_settings', // 站台整體設定
  'submission_window_audit_log', // 成績鎖定/解鎖稽核紀錄
  'report_card_style', // 成績單樣式設定
  'report_card_merge_template', // 成績單合併列印範本設定
  'portal_login_settings', // 家長/學生登入入口設定
  'password_policy_settings', // 密碼政策設定（本輪新增的出缺席開關另見 attendance_score_display_settings）
  'teacher_login_settings', // 教師登入首頁設定
  'attendance_score_display_settings', // 本輪新增：出缺席不含蓋期中/期末/平時開關
  'clubs',
  'club_members',
  'club_attendance',
  'club_scores',
  'club_selection_windows',
  'club_preferences',
  'conduct_event_requests', // 敘獎分層審核（管理員B→A→S）的申請/審核紀錄（sql/95）
  // 教職員打卡（sql/104）：clock_import_log 只是匯入流水帳，不列入備份
  'clock_shifts',
  'clock_holidays',
  'clock_special_periods', // 特殊時段／考試週（sql/127）
  'clock_employee_map',
  'clock_records',
  'clock_day_overrides',
  // 【2026-12 補齊】對照資料庫實際資料表後，原本漏掉的業務資料（依外鍵：父層在前）
  'student_photos',
  'class_seat_charts',
  'game_profiles',
  'rollbook_cover_layout',
  'homeroom_attendance_assist_settings',
  'report_card_xlsx_template',
  'attendance_roll_call_savers', // 點名存檔紀錄（sql/169）：每一節誰按過儲存
  'attendance_correction_batches',
  'attendance_correction_items',
  'score_correction_batches',
  'score_correction_items',
  'student_status_requests',
  'student_leave_requests',
  'portal_registration_requests',
  'proxy_delegations',
  'club_proxy_log',
  'exam_sessions',
  'exam_rooms',
  'exam_room_classes',
  'exam_room_seats',
  'exam_seat_students',
  'exam_class_roster_status',
  'comp_events',
  'comp_groups',
  'comp_items',
  'comp_registrations',
  'comp_entries',
  'comp_scores',
  'comp_results',
  'comp_votes',
  'comp_notices',
  'comp_staff',
  'comp_organizers',
  // 畢業／結業證書（sql/177）：發證設定、字號登記簿、補發成績單、列印紀錄（父層在前）
  'graduation_settings',
  'graduation_certificates',
  'transcript_reissues',
  'graduation_print_log',
] as const;

// 只備份、不還原（理由見檔案開頭）。
export const BACKUP_ONLY_TABLES = [
  'app_users',
  'portal_accounts',
  'account_audit_log',
  'attendance_audit_log', // 出缺席異動稽核（量最大，約 6 萬多列）
  'change_audit_log',
  'score_audit_log',
  'clock_import_log', // 打卡匯入流水帳
  'email_outbox',
  'feature_usage',
  'system_health_log',
  'class_schedule_bak_20261103', // 2026-11-03 課表手動備份副本
] as const;

export const BACKUP_TABLES: readonly string[] = [...RESTORE_TABLES, ...BACKUP_ONLY_TABLES];

// 大部分資料表拿 id（uuid）當「符合全部列」的比對欄位；少數是複合主鍵或文字主鍵，這裡特別列出。
// 這個欄位一定要是 not null，才能用 `.not(column, 'is', null)` 撈到/刪到全部列。
const MATCH_ALL_COLUMN: Record<string, string> = {
  historical_attendance_totals: 'student_no',
  historical_conduct_totals: 'student_no',
  grading_rules: 'academic_year',
  conduct_point_defaults: 'item',
  clock_employee_map: 'device_code', // 主鍵是打卡機代碼（int），沒有 id 欄
  clock_holidays: 'holiday_date', // 主鍵是日期，沒有 id 欄
  attendance_roll_call_savers: 'class_id', // 複合主鍵（class_id,record_date,period_no,teacher_id）
  class_seat_charts: 'class_id',
  game_profiles: 'teacher_id',
  student_photos: 'student_no',
  exam_seat_students: 'exam_room_seat_id',
  graduation_settings: 'academic_year',
  comp_organizers: 'event_id', // 複合主鍵（event_id,user_id）
  comp_results: 'item_id', // 複合主鍵（item_id,registration_id）
};

function matchAllColumn(table: string) {
  return MATCH_ALL_COLUMN[table] ?? 'id';
}

export type BackupSnapshot = Record<string, any[] | null>; // null = 該表不存在/略過
export type BackupCounts = Record<string, number | null>;

// 「上傳檔案還原」時，上傳的內容來自使用者手上的檔案，不像從 backups 表讀出來的
// 那樣保證格式正確，這裡做最基本的形狀檢查：必須是物件、不能是陣列，
// 而且至少要有一個 BACKUP_TABLES 認得的表、內容是陣列，否則多半是選錯檔案
// （例如上傳到 Excel 匯出檔、或別的 JSON），及早擋掉、給清楚的錯誤訊息，
// 不要讓它悄悄跑進 restoreBackup() 變成「還原了 0 個資料表」。
export function parseUploadedSnapshot(raw: unknown): { snapshot: BackupSnapshot; matchedTables: string[] } | { error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { error: '上傳的檔案內容格式不正確（不是一個 JSON 物件）' };
  }
  const snapshot = raw as BackupSnapshot;
  const matchedTables = BACKUP_TABLES.filter((t) => Array.isArray(snapshot[t]));
  if (matchedTables.length === 0) {
    return { error: '上傳的檔案裡看不到任何本系統認得的資料表內容，請確認上傳的是「備份與還原」頁面「下載」按鈕匯出的備份檔' };
  }
  return { snapshot, matchedTables };
}

// 上傳還原完成後，要把上傳的內容存一份進 backups 表（kind = '上傳'）留稽核紀錄，
// 這裡算出跟 runBackup() 回傳格式一致的 table_counts，讓這筆紀錄在清單上跟
// 一般備份紀錄看起來一樣、能一起下載/還原。
export function countsFromSnapshot(snapshot: BackupSnapshot): BackupCounts {
  const counts: BackupCounts = {};
  for (const table of BACKUP_TABLES) {
    counts[table] = Array.isArray(snapshot[table]) ? (snapshot[table] as any[]).length : null;
  }
  return counts;
}

// 【2026-08-11 修正】根因：runBackup() 原本每張表只發一次 `select('*')`，沒有用
// `.range()` 分頁——PostgREST（Supabase 的 API 層）預設對「沒有明確指定 range」
// 的查詢會套用伺服器端設定的單次回傳上限（這個專案上限似乎是 1000 筆，但不同表現
// 也可能因為 Supabase 專案設定而不同，例如回報的學生 1000 筆／成績 2000 筆）。
// 超過上限的資料會被「靜默截斷」——不會回傳錯誤，`data` 就只有前面那一批，導致
// 備份檔案看起來成功、筆數卻遠低於實際資料量，等於做了一份不完整、不能拿來真正
// 復原的備份。修正方式：改成用 `.range()` 依 PAGE_SIZE 分頁撈到底（撈到回傳筆數
// 小於 PAGE_SIZE 才停止），不管伺服器單次上限是多少，都能確保撈到全部資料。
const PAGE_SIZE = 1000;

/**
 * 【出缺席只備份非出席】全校出缺席裡約 97% 都是「出席」，原本整份備份 138MB 有 137MB 是出缺席。
 * 現在只備份遲到／曠課／請假等「非出席」紀錄，另外備份「點名完成」表（attendance_roll_calls）：
 *   有點名紀錄＋沒有非出席紀錄 → 全員出席；沒有點名紀錄 → 還沒點名。
 * 系統所有畫面本來就是「沒有紀錄＝出席」，所以還原後查詢結果不變，只是資料庫裡不再有「出席」那幾十萬列。
 * 舊的完整備份檔（含出席）照樣可以還原。
 */
export const ATTENDANCE_EXCEPTIONS_ONLY = true;

/** 這張表要用哪個唯一鍵 upsert（還原時資料庫觸發器可能已經先自動建立了同一列） */
const RESTORE_UPSERT_KEY: Record<string, string> = {
  historical_attendance_totals: 'student_no,academic_year,term',
  historical_conduct_totals: 'student_no,academic_year,term',
  attendance_roll_calls: 'class_id,record_date,period_no',
  attendance_roll_call_savers: 'class_id,record_date,period_no,teacher_id',
};

export function backupQuery(admin: SupabaseClient, table: string) {
  let q = admin.from(table).select('*');
  if (ATTENDANCE_EXCEPTIONS_ONLY && table === 'attendance') q = q.neq('status', '出席');
  return q;
}

async function fetchAllRows(admin: SupabaseClient, table: string): Promise<{ data: any[] | null; error: any }> {
  const rows: any[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await backupQuery(admin, table).range(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) break; // 這一批不足一頁，代表已經撈到最後一批
    from += PAGE_SIZE;
  }
  return { data: rows, error: null };
}

// 【本輪新增】反映事項「備份失敗：未知錯誤」——詳見 sql/97fix_backup_creation_unknown_error.sql
// 的說明。超過這個門檻（字元數，約略對應位元組數）就不要把整包內容塞進單一 RPC
// 參數，改成先上傳到 Storage，backups 這一列只存路徑。3MB 是留了相當大的安全
// 邊際（一般常見的請求大小限制多半在數 MB 到數十 MB 之間），資料量還會持續
// 成長，這個門檻本來就應該抓保守一點。
const INLINE_SIZE_LIMIT = 3 * 1000 * 1000;

/**
 * 把 runBackup() 產生的快照寫進 backups 表——資料量小就直接存進 tables 欄位，
 * 資料量大（超過 INLINE_SIZE_LIMIT）就先上傳到 Storage，欄位只存路徑
 * （storage_path），兩種情況呼叫端完全不用關心，都是呼叫這支函式、拿到跟
 * admin_insert_backup() 一樣的 { id, created_at }。
 */
export async function insertBackupSnapshot(
  admin: SupabaseClient,
  kind: '自動' | '手動' | '上傳',
  createdBy: string | null,
  tables: BackupSnapshot,
  counts: BackupCounts
): Promise<{ data: { id: string; created_at: string } | null; error: any }> {
  const json = JSON.stringify(tables);

  if (json.length <= INLINE_SIZE_LIMIT) {
    const { data, error } = await admin
      .rpc('admin_insert_backup', { p_kind: kind, p_created_by: createdBy, p_tables: tables, p_table_counts: counts })
      .single();
    return { data: data as { id: string; created_at: string } | null, error };
  }

  const path = `snapshots/${new Date().toISOString().slice(0, 10)}/${Date.now()}-${Math.random().toString(36).slice(2)}.json`;
  // 用 Buffer 而不是 Blob：Node.js 的 Serverless Function 環境一定有 Buffer，
  // 不用依賴這個執行環境是否提供全域 Blob。
  const { error: uploadErr } = await admin.storage
    .from('backup-uploads')
    .upload(path, Buffer.from(json, 'utf-8'), { contentType: 'application/json' });
  if (uploadErr) {
    return { data: null, error: { message: '備份內容過大，上傳到儲存空間失敗：' + uploadErr.message } };
  }
  const { data, error } = await admin
    .rpc('admin_insert_backup', { p_kind: kind, p_created_by: createdBy, p_tables: null, p_table_counts: counts, p_storage_path: path })
    .single();
  if (error) {
    // 寫入 backups 這一列失敗的話，剛剛上傳的檔案就變孤兒了，清掉避免占空間。
    await admin.storage.from('backup-uploads').remove([path]);
  }
  return { data: data as { id: string; created_at: string } | null, error };
}

/** 依 backups 這一列的 tables／storage_path，取出真正的快照內容——tables 有值就直接用，沒有的話（大檔案）從 Storage 讀出來。 */
export async function loadBackupSnapshot(
  admin: SupabaseClient,
  row: { tables: BackupSnapshot | null; storage_path: string | null }
): Promise<{ snapshot: BackupSnapshot | null; error: any }> {
  if (row.tables) return { snapshot: row.tables, error: null };
  if (!row.storage_path) return { snapshot: null, error: { message: '這筆備份沒有內容也沒有儲存路徑，資料可能已損毀' } };
  const { data: fileBlob, error } = await admin.storage.from('backup-uploads').download(row.storage_path);
  if (error || !fileBlob) return { snapshot: null, error: error ?? { message: '讀取備份檔案失敗' } };
  let parsed: any;
  try {
    parsed = JSON.parse(await fileBlob.text());
  } catch {
    return { snapshot: null, error: { message: '備份檔案內容不是有效的 JSON' } };
  }
  // 分段備份（見 lib/backupJob.ts）：storage_path 指向的是一個很小的 manifest
  // （各資料表的分段檔清單），把分段檔逐個讀回來合併成一份完整快照。
  if (parsed && parsed.format === 'parts' && parsed.parts && typeof parsed.parts === 'object') {
    const snapshot: BackupSnapshot = {};
    for (const [table, paths] of Object.entries(parsed.parts as Record<string, string[] | null>)) {
      if (paths === null) {
        snapshot[table] = null;
        continue;
      }
      const rows: any[] = [];
      for (const partPath of paths) {
        const { data: partBlob, error: partErr } = await admin.storage.from('backup-uploads').download(partPath);
        if (partErr || !partBlob) return { snapshot: null, error: { message: `備份分段檔遺失或讀取失敗：${partPath}` } };
        try {
          const part = JSON.parse(await partBlob.text());
          for (const r of part) rows.push(r);
        } catch {
          return { snapshot: null, error: { message: `備份分段檔內容損毀：${partPath}` } };
        }
      }
      snapshot[table] = rows;
    }
    return { snapshot, error: null };
  }
  return { snapshot: parsed, error: null };
}

// 【本輪修正】反映事項「開發人員的備份一樣發生備份失敗：未知錯誤」——這裡才是
// 真正的根因：BACKUP_TABLES 現在有 65 張以上，原本是 for 迴圈一張一張依序
// await，每張表自己再分頁撈到底——不管單張表多快，65 次「依序」的網路來回
// 疊加起來，總時間很容易超過 Vercel 方案本身的執行時間上限（Hobby 方案常見
// 是幾十秒等級，即使程式碼裡宣告 maxDuration=300 也一樣會被平台強制中止），
// 一旦被平台中止，連線會被直接砍斷、回應不是正常 JSON，前端
// `res.json().catch(() => ({}))` 接不到任何 `.error` 欄位，才會落回「未知
// 錯誤」四個字——這個問題不管伺服器端 catch 區塊的錯誤訊息寫得再詳細都沒用，
// 因為函式根本沒有機會跑到那段程式碼、也沒機會把回應送出去。
// 修法：改成有限並行（同時最多 CONCURRENCY 張表一起撈），用 Promise.all 分批
// 處理，大幅縮短總執行時間，不要讓 65 張表的網路延遲依序疊加。
const BACKUP_CONCURRENCY = 8;

export async function runBackup(admin: SupabaseClient): Promise<{ tables: BackupSnapshot; counts: BackupCounts }> {
  const tables: BackupSnapshot = {};
  const counts: BackupCounts = {};

  for (let i = 0; i < BACKUP_TABLES.length; i += BACKUP_CONCURRENCY) {
    const batch = BACKUP_TABLES.slice(i, i + BACKUP_CONCURRENCY);
    const results = await Promise.all(batch.map((table) => fetchAllRows(admin, table)));
    batch.forEach((table, idx) => {
      const { data, error } = results[idx];
      if (error) {
        // 資料表不存在（該專案沒執行過那個選擇性 SQL 檔）或其他讀取問題，略過但留紀錄
        tables[table] = null;
        counts[table] = null;
        return;
      }
      tables[table] = data ?? [];
      counts[table] = (data ?? []).length;
    });
  }

  return { tables, counts };
}

const CHUNK_SIZE = 500;

export async function restoreBackup(
  admin: SupabaseClient,
  snapshot: BackupSnapshot
): Promise<{ restoredTables: string[]; skippedTables: string[]; errors: string[] }> {
  const restoredTables: string[] = [];
  const skippedTables: string[] = [];
  const errors: string[] = [];

  const tablesWithData = RESTORE_TABLES.filter((t) => Array.isArray(snapshot[t]));

  // 先刪：反過來，子層先刪
  for (const table of [...tablesWithData].reverse()) {
    const { error } = await admin.from(table).delete().not(matchAllColumn(table), 'is', null);
    if (error) {
      errors.push(`清空 ${table} 失敗：${error.message}`);
    }
  }

  // 再插：依父層→子層順序，並且分批避免單次 payload 太大
  for (const table of tablesWithData) {
    let rows = snapshot[table] as any[];
    // 補發證書的 replaces_id 指向同一張表的原證書：原證書要先寫入，否則分批插入會違反外鍵
    if (table === 'graduation_certificates') {
      rows = [...rows].sort((a, b) => Number(!!a.replaces_id) - Number(!!b.replaces_id) || String(a.created_at).localeCompare(String(b.created_at)));
    }
    if (rows.length === 0) {
      restoredTables.push(table);
      continue;
    }
    let tableOk = true;
    for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
      const chunk = rows.slice(i, i + CHUNK_SIZE);
      const upsertKey = RESTORE_UPSERT_KEY[table];
      const { error } = upsertKey
        ? await admin.from(table).upsert(chunk, { onConflict: upsertKey })
        : await admin.from(table).insert(chunk);
      if (error) {
        errors.push(`還原 ${table} 第 ${i + 1}-${i + chunk.length} 筆失敗：${error.message}`);
        tableOk = false;
        break;
      }
    }
    if (tableOk) restoredTables.push(table);
  }

  RESTORE_TABLES.forEach((t) => {
    if (!tablesWithData.includes(t)) skippedTables.push(t);
  });

  return { restoredTables, skippedTables, errors };
}
