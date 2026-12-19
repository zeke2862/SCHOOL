'use client';

import dynamic from 'next/dynamic';
import { useCaps } from '@/lib/useCaps';
import { useGameMode } from '@/lib/gameMode';

// 全站的遊戲層外殼：只有選了 RPG／經營介面的人才需要遊戲層。
// 【效能】遊戲層本體（遊戲資料、插圖、場景，見 GameLayerInner.tsx）改成用到時才下載，
// 預設的「經典」介面完全不載入這些程式碼，每一頁首次開啟都少下載一些。
const GameLayerInner = dynamic(() => import('./GameLayerInner'), { ssr: false });

export default function GameLayer() {
  const mode = useGameMode();
  const { caps } = useCaps();
  const tid = caps?.ident.teacherId ?? null;
  if (mode === 'classic' || !tid || caps?.ident.acting) return null;
  return <GameLayerInner teacherId={tid} mode={mode} />;
}

