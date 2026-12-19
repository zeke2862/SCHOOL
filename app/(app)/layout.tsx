'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import UnreadNotifier from '@/components/UnreadNotifier';
import TopNav from '@/components/TopNav';
import SideNav from '@/components/SideNav';
import ClickSoundListener from '@/components/ClickSoundListener';
import GameLayer from '@/components/game/GameLayer';
import { supabase, getMyIdentity } from '@/lib/supabaseClient';
import { MFA_ROLES } from '@/lib/mfa';
import { mfaFromSession } from '@/lib/mfaGate';
import GuestNav from '@/components/competition/GuestNav';

// 這個路由群組（管理後台、出缺勤、通知…等所有教職員頁面）統一在這裡檔一次「有沒有登入」，
// 避免像過去那樣，直接打網址（例如 /admin 或大小寫變化的 /ADMIN）就能在沒登入的情況下
// 看到頁面上的功能清單／連結。個別頁面/元件仍然會各自用 Supabase RLS 決定「看不看得到實際資料」，
// 這裡只負責「沒登入就整個踢回登入頁」這一層。
export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const [status, setStatus] = useState<'checking' | 'allowed'>('checking');
  // 賽事訪客（外聘評審/裁判）：只能待在 /competitions 底下，其他頁一律導回；用簡化的頂端列
  const [guest, setGuest] = useState<{ name: string } | null>(null);

  useEffect(() => {
    let active = true;

    (async () => {
      const { data } = await supabase.auth.getSession();
      if (!active) return;
      if (!data.session) {
        router.replace('/');
        return;
      }
      // 雙重驗證：帳號登記過驗證器、但這個登入只通過密碼（沒做第二步）→ 一律踢回登入頁重新登入。
      // 這是為了擋「只拿到密碼就直接用網址或舊的登入狀態進來」的情況（資安檢測報告 #8）。
      const mfa = mfaFromSession(data.session); // 只讀本機登入資料，不打網路
      if (!active) return;
      if (mfa.needsChallenge) {
        await supabase.auth.signOut();
        router.replace('/');
        return;
      }
      // 反映事項「開發人員區增加【第一次登入強制更改密碼】功能」：教職員（app_users）
      // 帳號如果還沒完成「第一次登入強制改密碼」，這裡整層擋下來、導去 /change-password，
      // 不管想打開哪個頁面都一樣先擋在這裡（不是只在登入當下判斷一次），避免直接輸入
      // 網址跳過這一步。家長/學生（portal_accounts）帳號在 app_users 裡本來就查不到
      // 任何資料，這裡的檢查對他們自然不會有作用，不影響家長/學生登入。
      // 【效能】頂端列、側邊選單、頁面本身都需要「有效身分」（my_effective_identity），
      // 這裡先同時發出去（結果會快取共用），不必等這一層檢查完才開始查，進站少等一趟來回。
      void getMyIdentity();
      const { data: profile } = await supabase.from('app_users').select('must_change_password, role, name, account_expires_at').eq('id', data.session.user.id).maybeSingle();
      if (!active) return;
      if (profile?.must_change_password) {
        router.replace('/change-password');
        return;
      }
      // 嚴格模式（環境變數 NEXT_PUBLIC_MFA_REQUIRED=1）：系統管理員 S／A 沒登記驗證器就只能待在帳號設定頁。預設關閉，只在登入時提醒設定。
      if (
        process.env.NEXT_PUBLIC_MFA_REQUIRED === '1' &&
        profile?.role &&
        MFA_ROLES.includes(profile.role as string) &&
        !mfa.hasFactor &&
        !pathname.startsWith('/account')
      ) {
        router.replace('/account?mfa=setup');
        return;
      }
      if (profile?.role === 'competition_guest') {
        if (profile.account_expires_at && new Date(profile.account_expires_at) <= new Date()) {
          // 帳號已到期：直接登出，避免看到一個什麼都讀不到的空畫面
          await supabase.auth.signOut();
          router.replace('/');
          return;
        }
        setGuest({ name: profile.name });
        setStatus('allowed');
        return; // 訪客不需要通知寄送等教職員功能
      }
      setStatus('allowed');
      // 教職員：順便把佇列裡待寄的通知信寄出（伺服器端會再節流；失敗不影響使用）
      if (profile) {
        try {
          const last = Number(sessionStorage.getItem('mailFlushAt') ?? 0);
          if (Date.now() - last > 5 * 60 * 1000) {
            sessionStorage.setItem('mailFlushAt', String(Date.now()));
            fetch('/api/notifications/flush', { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}` } }).catch(() => {});
          }
        } catch {
          /* 瀏覽器不給用 sessionStorage 就略過 */
        }
      }
    })();

    // 使用中如果登出（例如 token 過期、另一個分頁按了登出），也立刻踢回登入頁
    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) router.replace('/');
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, [router]);

  // 訪客不在 /competitions 底下就導回（包含直接輸入 /admin 之類的網址）
  const guestOutOfBounds = !!guest && !(pathname === '/competitions' || pathname.startsWith('/competitions/'));
  useEffect(() => {
    if (guestOutOfBounds) router.replace('/competitions');
  }, [guestOutOfBounds, router]);

  if (status === 'checking' || guestOutOfBounds) {
    return (
      <main style={{ maxWidth: 480, margin: '0 auto', padding: 24 }}>
        <p style={{ fontSize: 13, color: 'var(--sub)' }}>載入中…</p>
      </main>
    );
  }

  if (guest) {
    return (
      <>
        <GuestNav name={guest.name} />
        {children}
      </>
    );
  }

  return (
    <>
      <ClickSoundListener />
      <TopNav />
      <GameLayer />
      <UnreadNotifier />
      <div className="app-shell">
        <SideNav />
        <div className="app-main">{children}</div>
      </div>
    </>
  );
}
