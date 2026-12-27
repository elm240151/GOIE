// 全服欧皇金色播报横幅：有玩家抽出无双限定或珍品传说时顶部飘过。
import { useStore } from '../store';

export default function GachaBroadcastBanner() {
  const ev = useStore((s) => s.gachaBroadcast);
  const dismiss = useStore((s) => s.dismissGachaBroadcast);

  if (!ev) return null;

  const isWushuang = ev.quality === 'wushuang';
  const qualityText = isWushuang ? '无双限定' : '珍品传说';

  return (
    <div
      className={`gacha-global-banner ${isWushuang ? 'is-wushuang' : 'is-precious'}`}
      role="status"
      aria-live="polite"
      key={ev.id}
    >
      <span className="gacha-global-sheen" aria-hidden="true" />
      <span className="gacha-global-icon" aria-hidden="true">✦</span>
      <span className="gacha-global-text">
        全服欧皇播报：恭喜 <strong>{ev.nickname}</strong> 祈愿喜提
        <em className={`gacha-global-tag ${isWushuang ? 'is-wushuang' : ''}`}>【{qualityText}】</em>
        {ev.roleName} · <strong>{ev.skinName}</strong>！
      </span>
      <button
        type="button"
        className="gacha-global-close"
        aria-label="关闭播报"
        onClick={dismiss}
      >
        ×
      </button>
    </div>
  );
}
