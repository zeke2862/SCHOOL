// 體驗版（Demo）開關。
//
// 只有在「體驗站」那個 Vercel 專案把環境變數 NEXT_PUBLIC_DEMO_MODE 設成 1 時才會啟用；
// 正式站不設這個變數，所有體驗版的行為（橫幅、一鍵登入、功能封鎖、每日重置）都不會出現。
// 用 NEXT_PUBLIC_ 前綴是因為前端（橫幅、登入頁）也要判斷；它在建置時就寫進程式，
// 所以改了變數要重新部署才會生效。
export const IS_DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === '1';
