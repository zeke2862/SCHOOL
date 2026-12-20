// 體驗版單元測試（不連資料庫）：node --experimental-strip-types tools/unit-tests/demo.test.mjs
// 鎖住兩件事：① 前端登入頁用的示範帳號清單跟假資料腳本的清單一致；② 體驗版封鎖機制在正式站（沒開 DEMO）不會誤擋。
import assert from 'node:assert/strict';
process.env.DEMO_SEED_IMPORT_ONLY = '1';
const ts = await import('../../lib/demoAccounts.ts');
const seed = await import('../../demo/seed.mjs');

let n = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

t('登入頁的示範帳號與假資料腳本的帳號一致（信箱、姓名、角色）', () => {
  assert.equal(ts.DEMO_PASSWORD, seed.DEMO_PASSWORD);
  assert.deepEqual(
    ts.DEMO_ACCOUNTS.map((a) => [a.key, a.email, a.name, a.role]),
    seed.DEMO_ACCOUNTS.map((a) => [a.key, a.email, a.name, a.role])
  );
  assert.deepEqual({ loginCode: ts.DEMO_PARENT.loginCode, phone: ts.DEMO_PARENT.phone }, seed.DEMO_PARENT);
});
t('示範帳號信箱都是 @example.com（假資料腳本靠它判斷是不是體驗站資料庫）', () => {
  for (const a of ts.DEMO_ACCOUNTS) assert.ok(a.email.endsWith('@example.com'), a.email);
});
t('示範家長代碼對得上第一位示範學生（HY＋學號，學號第 3 碼 1＝男）', () => {
  assert.match(ts.DEMO_PARENT.loginCode, /^HY\d{6}$/);
  const studentNo = ts.DEMO_PARENT.loginCode.slice(2);
  assert.equal(studentNo[2], '1'); // 3rd digit: 1 = male
  assert.ok(/^(13|14|23|33)[12]\d{3}$/.test(studentNo));
});
t('沒開 NEXT_PUBLIC_DEMO_MODE 時，demoBlocked 不擋任何操作', async () => {
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  const g = await import('../../lib/demoMode.ts');
  assert.equal(g.IS_DEMO, false);
});

for (const [name, fn] of tests) {
  try {
    await fn();
    n++;
    console.log('✔', name);
  } catch (e) {
    console.error('✖', name, '\n', e);
    process.exitCode = 1;
  }
}
console.log(`${n}/${tests.length} 通過`);
