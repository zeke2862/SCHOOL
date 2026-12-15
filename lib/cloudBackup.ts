// 雲端備份開關。預設關閉：備份改由校內電腦排程存到本機硬碟（tools/local-backup/），
// 雲端（Supabase）不再產生新的備份。要恢復雲端備份，在 Vercel 設定 NEXT_PUBLIC_CLOUD_BACKUP=1 後重新部署。
export const CLOUD_BACKUP = process.env.NEXT_PUBLIC_CLOUD_BACKUP === '1';
export const CLOUD_BACKUP_OFF_MESSAGE = '雲端備份已停用，備份改存在學校備份電腦的「F:\\校務系統備份」';
