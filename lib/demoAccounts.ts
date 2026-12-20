// 體驗版的示範帳號。這些帳號與密碼「刻意公開」（會顯示在體驗站的登入頁），
// 只存在於體驗站的資料庫，跟正式站完全無關。
// 假資料產生腳本（demo/seed.mjs）與登入頁的一鍵登入共用這份清單，所以改這裡就兩邊同步。
//
// 注意：demo/seed.mjs 是純 JavaScript，不能 import 這個 .ts；它有一份對應的清單，
// 改帳號時兩邊都要改（單元測試 tools/unit-tests/demo.test.mjs 會檢查兩邊一致）。

export const DEMO_PASSWORD = 'Demo2026trial';

export type DemoRole = 'system_admin_s' | 'admin_a' | 'admin_b' | 'homeroom_teacher' | 'subject_teacher';

export type DemoAccount = {
  key: string;
  email: string;
  name: string;
  role: DemoRole;
  /** 登入頁按鈕上的標題 */
  label: string;
  /** 登入頁按鈕上的說明 */
  desc: string;
};

export const DEMO_ACCOUNTS: DemoAccount[] = [
  { key: 'admin', email: 'demo-admin@example.com', name: '示範系統管理員', role: 'system_admin_s', label: '系統管理員', desc: '看得到全部功能與設定' },
  { key: 'academic', email: 'demo-academic@example.com', name: '陳教務主任', role: 'admin_a', label: '教務處主任', desc: '課表、成績、學籍、考試分班' },
  { key: 'discipline', email: 'demo-discipline@example.com', name: '林訓導主任', role: 'admin_b', label: '訓導處', desc: '出缺勤、獎懲、請假審核' },
  { key: 'general', email: 'demo-general@example.com', name: '黃總務主任', role: 'admin_b', label: '總務處', desc: '庫存、修繕、費用' },
  { key: 'homeroom', email: 'demo-homeroom@example.com', name: '王導師', role: 'homeroom_teacher', label: '導師', desc: '點名、本班成績、家長申請審核' },
  { key: 'teacher', email: 'demo-teacher@example.com', name: '李老師', role: 'subject_teacher', label: '任課老師', desc: '登錄任課班級的出缺勤與成績' },
];

/** 家長／學生入口的示範帳號（登入代碼＋手機號碼，跟正式站的登入方式相同） */
export const DEMO_PARENT = { loginCode: 'HY131001', phone: '0812340001', label: '家長（王小明的家長）' };
