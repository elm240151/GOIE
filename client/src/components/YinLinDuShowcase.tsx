// 海棠（Fishy）珍品传说皮肤《银鳞渡》排面组件集合（严格不带“限定”字样）：
// 1. PreciousSilverTierBadge：拉丝苗银底 + 青蓝暗纹 + 冰蓝银光扫边 + 迷你银鱼蝶冠徽章
// 2. YinLinDuPlayerIdentity：苗银冷白至花青微光渐变流光 ID（深浅底双适配）
// 3. YinLinDuPortraitFallback：苗银蝶冠银鱼水墨矢量兜底立绘
// 4. YinLinDuHoloCard：苗银拉丝 3D 全息闪卡（图鉴/选人/展示页）& 写意画卷胜利结算动态底板
// 5. YinLinDuEntranceBanner：青蓝宣纸水墨展开 + 银鱼掠光登场播报
import { useEffect, useId, useRef, useState } from 'react';
import { YIN_LIN_DU_CONFIG } from '../skinConfigs/fishyYinLinDu';
import { useStore } from '../store';

// 严格避开立绘中心面部（46% Y 轴处透明度归零），仅在头饰苗银蝶冠与外缘浮现拉丝银辉
const FALLBACK_MASK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><defs><radialGradient id="yldMask" cx="50%" cy="46%" r="54%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0"/><stop offset="38%" stop-color="#ffffff" stop-opacity="0.04"/><stop offset="66%" stop-color="#ffffff" stop-opacity="0.34"/><stop offset="88%" stop-color="#ffffff" stop-opacity="0.78"/><stop offset="100%" stop-color="#ffffff" stop-opacity="1"/></radialGradient></defs><rect width="320" height="320" fill="url(#yldMask)"/></svg>`;
const FALLBACK_MASK_URL = `url("data:image/svg+xml;utf8,${encodeURIComponent(FALLBACK_MASK_SVG)}")`;

const HOLO_SILVER_SPARKS = [
  { x: 14, y: 14, s: 10, d: 0.0, tone: 'silver' },
  { x: 84, y: 14, s: 11, d: 0.8, tone: 'mist' },
  { x: 88, y: 38, s: 8, d: 1.6, tone: 'silver' },
  { x: 12, y: 66, s: 9, d: 2.1, tone: 'mist' },
  { x: 86, y: 78, s: 10, d: 0.5, tone: 'silver' },
];

const VICTORY_SCALES = [
  { left: 9, dur: 11.4, delay: -1.5, sc: 0.94, ink: false },
  { left: 20, dur: 13.0, delay: -5.4, sc: 0.82, ink: true },
  { left: 33, dur: 10.8, delay: -3.1, sc: 1.04, ink: false },
  { left: 47, dur: 13.8, delay: -8.2, sc: 0.88, ink: true },
  { left: 61, dur: 12.2, delay: -2.6, sc: 0.96, ink: false },
  { left: 74, dur: 13.4, delay: -6.8, sc: 0.8, ink: true },
  { left: 86, dur: 11.0, delay: -4.2, sc: 0.92, ink: false },
  { left: 93, dur: 14.2, delay: -9.1, sc: 0.78, ink: false },
];

const VICTORY_MIST_SPOTS = [
  { left: 16, top: 22, size: 78, delay: 0.0 },
  { left: 72, top: 16, size: 96, delay: 1.3 },
  { left: 80, top: 68, size: 68, delay: 2.1 },
  { left: 24, top: 74, size: 62, delay: 0.8 },
  { left: 50, top: 44, size: 88, delay: 1.8 },
];

const assetAvailability = new Map<string, boolean>();

function useOptionalAsset(url: string): boolean {
  const [ok, setOk] = useState<boolean>(() => assetAvailability.get(url) === true);
  useEffect(() => {
    if (assetAvailability.has(url)) {
      setOk(assetAvailability.get(url) === true);
      return;
    }
    let alive = true;
    const img = new Image();
    img.onload = () => {
      assetAvailability.set(url, true);
      if (alive) setOk(true);
    };
    img.onerror = () => {
      assetAvailability.set(url, false);
      if (alive) setOk(false);
    };
    img.src = url;
    return () => {
      alive = false;
    };
  }, [url]);
  return ok;
}

/** 专属「珍品传说」动态角标（无限定字样）：拉丝苗银底 + 青蓝暗纹 + 冰蓝流光扫边 + 迷你银鱼蝶徽 */
export function PreciousSilverTierBadge({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <span className={`yld-tier-badge${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <svg className="yld-tier-emblem" viewBox="0 0 24 20" aria-hidden="true">
        {/* 苗银蝶冠双翼轮廓 */}
        <path
          d="M12 7.2 C9.5 3.2 4.6 4.2 5.4 8.2 C5.8 10.2 8.6 10.8 11 9.6 C8.6 11 8.4 14.2 10.6 14.8 C11.4 15 11.8 13.6 12 12 C12.2 13.6 12.6 15 13.4 14.8 C15.6 14.2 15.4 11 13 9.6 C15.4 10.8 18.2 10.2 18.6 8.2 C19.4 4.2 14.5 3.2 12 7.2 Z"
          fill="#f7faff"
          fillOpacity="0.96"
          stroke="#9eb4d6"
          strokeWidth="0.75"
        />
        {/* 底部迷你银鱼弧尾 */}
        <path
          d="M7 16.4 Q12 13.8 17 16.4"
          fill="none"
          stroke="#dce6f7"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <circle cx="12" cy="9.4" r="1.4" fill="#c7d8f2" />
      </svg>
      <span>{YIN_LIN_DU_CONFIG.tier}</span>
    </span>
  );
}

/** 专属流光 ID：苗银冷白至花青清蓝流光字效（深浅底自动适配） */
export function YinLinDuPlayerIdentity({
  name,
  compact = false,
  className = '',
}: {
  name: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <span className={`yld-id-wrap${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <span className="yld-flow-name">{name}</span>
      <span className="yld-id-crest" title={`珍品传说 · ${YIN_LIN_DU_CONFIG.name}`} aria-hidden="true">
        ✦
      </span>
    </span>
  );
}

/** 苗银蝶冠银鱼水墨兜底立绘（待透明底立绘放入 public/skins/yinlindu/portrait.png 后自动替换） */
export function YinLinDuPortraitFallback() {
  const uid = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 120 124" className="yld-breakout-svg" aria-hidden="true">
      <defs>
        <radialGradient id={`yldAvGlow-${uid}`} cx="50%" cy="34%" r="56%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="52%" stopColor="#b8d9eb" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#4c7b96" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`yldAvDress-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#eff7fc" />
          <stop offset="48%" stopColor="#a7cde2" />
          <stop offset="100%" stopColor="#4c7b96" />
        </linearGradient>
        <linearGradient id={`yldAvSilver-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="52%" stopColor="#d4e7f2" />
          <stop offset="100%" stopColor="#6c9ab4" />
        </linearGradient>
      </defs>
      <circle cx="60" cy="58" r="48" fill={`url(#yldAvGlow-${uid})`} />
      <circle cx="60" cy="58" r="40" fill="none" stroke="#5a89a4" strokeWidth="1" strokeDasharray="3 4" opacity="0.55" />
      {/* 苗疆青蓝蜡染纱裙与披肩剪影 */}
      <path
        d="M32 72 C30 44 42 28 60 28 C78 28 90 44 88 72 C95 88 92 104 82 114 L38 114 C28 104 25 88 32 72 Z"
        fill={`url(#yldAvDress-${uid})`}
        stroke="#4c7b96"
        strokeWidth="1.25"
      />
      {/* 苗银繁花蝶冠 */}
      <path
        d="M60 24 C50 10 34 12 36 24 C38 30 48 32 56 28 C48 31 46 38 54 40 C58 41 60 35 60 31 C60 35 62 41 66 40 C74 38 72 31 64 28 C72 32 82 30 84 24 C86 12 70 10 60 24 Z"
        fill={`url(#yldAvSilver-${uid})`}
        stroke="#3e6a84"
        strokeWidth="1.15"
      />
      {/* 苗银项圈与银片璎珞 */}
      <path
        d="M42 73 Q60 88 78 73"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M46 77 Q60 91 74 77"
        fill="none"
        stroke="#4c7b96"
        strokeWidth="1.1"
        strokeDasharray="2 3"
      />
      {/* 写意环游小银鱼 */}
      <path
        d="M84 86 C92 78 102 80 104 86 C98 89 90 90 84 86 Z"
        fill="#ffffff"
        stroke="#4c7b96"
        strokeWidth="0.9"
      />
      <circle cx="60" cy="84" r="4.5" fill="#ffffff" stroke="#4c7b96" strokeWidth="1" />
    </svg>
  );
}

interface HoloCardProps {
  /** card = 苗银拉丝 3D 全息闪卡；backdrop = 写意水墨画卷胜利结算页动态底板 */
  variant?: 'card' | 'backdrop';
  compact?: boolean;
  selectFlash?: boolean;
  className?: string;
}

/** 《银鳞渡》3D 苗银全息闪卡 & 专属写意水墨胜利/结算底板 */
export function YinLinDuHoloCard({
  variant = 'card',
  compact = false,
  selectFlash = false,
  className = '',
}: HoloCardProps) {
  const uid = useId().replace(/:/g, '');
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [tilting, setTilting] = useState(false);

  const hasPoster = useOptionalAsset(YIN_LIN_DU_CONFIG.assets.posterImage);
  const hasPortrait = useOptionalAsset(YIN_LIN_DU_CONFIG.assets.portraitImage);
  const hasMask = useOptionalAsset(YIN_LIN_DU_CONFIG.assets.maskImage);
  const resolvedMaskUrl = hasMask ? `url('${YIN_LIN_DU_CONFIG.assets.maskImage}')` : FALLBACK_MASK_URL;
  const artSrc = hasPoster
    ? YIN_LIN_DU_CONFIG.assets.posterImage
    : hasPortrait
      ? YIN_LIN_DU_CONFIG.assets.portraitImage
      : '';

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (variant !== 'card' || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setTilting(true);
    cardRef.current.style.setProperty('--rx', `${((0.5 - py) * 20).toFixed(2)}deg`);
    cardRef.current.style.setProperty('--ry', `${((px - 0.5) * 20).toFixed(2)}deg`);
    cardRef.current.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
    cardRef.current.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    cardRef.current.style.setProperty('--foil-x', `${(px * 100).toFixed(1)}%`);
    cardRef.current.style.setProperty('--foil-y', `${(py * 100).toFixed(1)}%`);
  };

  const handlePointerLeave = () => {
    if (variant !== 'card' || !cardRef.current) return;
    setTilting(false);
    cardRef.current.style.setProperty('--rx', '0deg');
    cardRef.current.style.setProperty('--ry', '0deg');
    cardRef.current.style.setProperty('--mx', '50%');
    cardRef.current.style.setProperty('--my', '38%');
  };

  if (variant === 'backdrop') {
    return (
      <div className={`yld-victory-backdrop ${className}`.trim()} aria-hidden="true">
        {/* 写意水墨画卷微动底幕 */}
        <div className="yld-victory-scroll-bg" />
        {/* 宣纸中央柔雾光幕保证结算表格高对比可读 */}
        <div className="yld-victory-wash-veil" />
        {/* 慢速飘落苗银鱼鳞与淡花青墨点 */}
        <div className="yld-victory-scales">
          {VICTORY_SCALES.map((p, idx) => (
            <span
              key={idx}
              className={`yld-victory-scale${p.ink ? ' is-ink' : ' is-silver'}`}
              style={{
                left: `${p.left}%`,
                animationDuration: `${p.dur}s`,
                animationDelay: `${p.delay}s`,
                transform: `scale(${p.sc})`,
              }}
            />
          ))}
        </div>
        {/* 清透银雾呼吸光斑 */}
        <div className="yld-victory-mists">
          {VICTORY_MIST_SPOTS.map((sp, idx) => (
            <span
              key={idx}
              className="yld-victory-mist-spot"
              style={{
                left: `${sp.left}%`,
                top: `${sp.top}%`,
                width: `${sp.size}px`,
                height: `${sp.size}px`,
                animationDelay: `${sp.delay}s`,
              }}
            />
          ))}
        </div>
        {/* 极细苗银水墨画卷内框 */}
        <div className="yld-victory-filigree" />
      </div>
    );
  }

  return (
    <div className={`yld-holo-wrap${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <div className="yld-holo-shell">
        {selectFlash && (
          <>
            <span className="detail-portrait-burst yld-holo-burst" aria-hidden="true" />
            <span className="detail-portrait-aura yld-holo-aura" aria-hidden="true" />
          </>
        )}
        <div
          ref={cardRef}
          className={`yld-holo-card${tilting ? ' is-tilting' : ''}`}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          title="移动鼠标体验苗银拉丝高光扫光与水墨灵韵"
        >
          <div
            className="yld-holo-art"
            style={artSrc ? { backgroundImage: `url('${artSrc}')` } : undefined}
          >
            {!artSrc && (
              <svg viewBox="0 0 320 320" className="yld-holo-fallback-svg" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
                <defs>
                  <linearGradient id={`yldCardBg-${uid}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#f5fafd" />
                    <stop offset="48%" stopColor="#d2e6f2" />
                    <stop offset="100%" stopColor="#7ca7c0" />
                  </linearGradient>
                  <radialGradient id={`yldCardMist-${uid}`} cx="52%" cy="32%" r="62%">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
                    <stop offset="52%" stopColor="#b8d9eb" stopOpacity="0.34" />
                    <stop offset="100%" stopColor="#3c6782" stopOpacity="0.18" />
                  </radialGradient>
                  <linearGradient id={`yldCardSilver-${uid}`} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#ffffff" />
                    <stop offset="46%" stopColor="#dcebf4" />
                    <stop offset="100%" stopColor="#5c8aa5" />
                  </linearGradient>
                </defs>
                <rect width="320" height="320" fill={`url(#yldCardBg-${uid})`} />
                <rect width="320" height="320" fill={`url(#yldCardMist-${uid})`} />
                {/* 写意远山与苗寨风雨桥淡墨剪影 */}
                <path d="M0 198 Q78 158 152 184 T320 170 L320 320 L0 320 Z" fill="#5e8ca6" fillOpacity="0.22" />
                <path d="M0 236 Q96 208 190 234 T320 222 L320 320 L0 320 Z" fill="#3c6782" fillOpacity="0.24" />
                {/* 水墨波纹弧线 */}
                <path d="M22 256 Q104 234 190 256 T304 248" fill="none" stroke="#ffffff" strokeOpacity="0.72" strokeWidth="1.4" />
                <path d="M36 274 Q128 256 218 274 T296 268" fill="none" stroke="#487590" strokeOpacity="0.44" strokeWidth="1.1" />
                {/* 中央苗银繁花蝶冠与双鱼水纹阵 */}
                <g transform="translate(160 144)">
                  <circle r="86" fill="none" stroke="#4a7894" strokeOpacity="0.42" strokeWidth="1.4" />
                  <circle r="76" fill="none" stroke="#ffffff" strokeOpacity="0.82" strokeWidth="1.3" strokeDasharray="4 5" />
                  <path
                    d="M0 -18 C-20 -66 -78 -62 -74 -18 C-70 8 -34 18 -12 6 C-40 16 -48 44 -22 52 C-10 56 -4 34 0 20 C4 34 10 56 22 52 C48 44 40 16 12 6 C34 18 70 8 74 -18 C78 -62 20 -66 0 -18 Z"
                    fill={`url(#yldCardSilver-${uid})`}
                    fillOpacity="0.78"
                    stroke="#3c6782"
                    strokeWidth="1.7"
                  />
                  {/* 双鱼环游 */}
                  <path d="M-36 -58 C-12 -72 16 -68 38 -52 C20 -46 -6 -46 -28 -52 Z" fill="#4f7e99" fillOpacity="0.72" stroke="#ffffff" strokeWidth="1" />
                  <path d="M36 58 C12 72 -16 68 -38 52 C-20 46 6 46 28 52 Z" fill="#4f7e99" fillOpacity="0.72" stroke="#ffffff" strokeWidth="1" />
                  {/* 中心珍珠明月 */}
                  <circle r="11" fill="#ffffff" stroke="#4c7b96" strokeWidth="1.5" />
                  <circle r="4.5" fill="#89b5cd" />
                </g>
              </svg>
            )}
          </div>

          {/* 苗银金属拉丝全息扫光层 */}
          <div
            className="yld-holo-silver-foil"
            style={{
              WebkitMaskImage: resolvedMaskUrl,
              maskImage: resolvedMaskUrl,
            }}
          />
          <div className="yld-holo-sheen" aria-hidden="true" />
          {/* 细碎银鳞星芒 */}
          <div className="yld-holo-sparks" aria-hidden="true">
            {HOLO_SILVER_SPARKS.map((sp, idx) => (
              <svg
                key={idx}
                className={`yld-holo-spark is-${sp.tone}`}
                viewBox="0 0 24 24"
                width={sp.s}
                height={sp.s}
                style={{ left: `${sp.x}%`, top: `${sp.y}%`, animationDelay: `${sp.d}s` }}
              >
                <path d="M12 1 L13.8 10.2 L23 12 L13.8 13.8 L12 23 L10.2 13.8 L1 12 L10.2 10.2 Z" fill="currentColor" />
              </svg>
            ))}
          </div>
          <div className="yld-holo-glare" aria-hidden="true" />
          {selectFlash && <div className="yld-holo-select-flash" aria-hidden="true" />}
          {/* 苗银镂空细框 */}
          <div className="yld-holo-frame" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}

/** 专属开局横幅 / 登场播报：写意水墨波纹向两侧荡开 + 苗银银鱼掠光 + 细碎银鳞微尘 */
export function YinLinDuEntranceBanner() {
  const banner = useStore((s) => s.yinLinDuBanner);
  const [bustTier, setBustTier] = useState<'portrait' | 'poster' | 'fallback'>('portrait');

  if (!banner) return null;

  const bustSrc =
    bustTier === 'portrait'
      ? YIN_LIN_DU_CONFIG.assets.portraitImage
      : bustTier === 'poster'
        ? YIN_LIN_DU_CONFIG.assets.posterImage
        : '';

  return (
    <div key={banner.id} className="yld-entrance-banner" role="status" aria-live="polite">
      <span className="yld-entrance-wave-sweep" aria-hidden="true" />
      <span className="yld-entrance-silver-dust" aria-hidden="true" />
      <div className="yld-entrance-bust" aria-hidden="true">
        {bustSrc ? (
          <img
            src={bustSrc}
            alt=""
            className="yld-entrance-bust-img"
            onError={() => setBustTier((cur) => (cur === 'portrait' ? 'poster' : 'fallback'))}
          />
        ) : (
          <YinLinDuPortraitFallback />
        )}
      </div>
      <div className="yld-entrance-meta">
        <div className="yld-entrance-top">
          <span className="yld-entrance-title">{YIN_LIN_DU_CONFIG.name}</span>
          <PreciousSilverTierBadge compact />
        </div>
        <div className="yld-entrance-sub">
          <span>{YIN_LIN_DU_CONFIG.roleName}</span>
          <span>·</span>
          <span>{banner.playerName}</span>
        </div>
      </div>
    </div>
  );
}
