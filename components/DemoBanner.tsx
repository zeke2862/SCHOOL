import { IS_DEMO } from '@/lib/demoMode';

// 體驗站最上方的固定提醒列（正式站不顯示）。
export default function DemoBanner() {
  if (!IS_DEMO) return null;
  return (
    <div
      role="note"
      style={{
        background: '#FFF3CD',
        color: '#664D03',
        borderBottom: '1px solid #FFE69C',
        textAlign: 'center',
        fontSize: 13,
        padding: '6px 12px',
        lineHeight: 1.6,
      }}
    >
      🧪 <b>體驗版</b>：畫面上全部是虛構的示範資料，可以放心操作；資料每天會自動重置，也不會寄出任何信件。
    </div>
  );
}
