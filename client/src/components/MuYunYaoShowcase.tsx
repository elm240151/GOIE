// 巨渊（Honesty）「羊年限定」皮肤《牧云谣》排面组件集合：
// 1. SheepLimitedTierBadge：奶油金立体卷角小羊徽章 + 迷你草莓叶 + 彩虹棱镜扫光
// 2. MuYunYaoPlayerIdentity：香槟金至草莓粉柔和渐变流光 ID
// 3. MuYunYaoPortraitFallback：法式古典童话绘本风矢量兜底立绘
// 4. MuYunYaoHoloCard：烫金童话书封 3D 全息闪卡（图鉴/选人/展示页）& 晴窗丁达尔胜利结算底板
// 5. MuYunYaoEntranceBanner：翻开的绘本书页展开 + 羽毛笔划光 + 七彩光尘登场播报
import { useEffect, useRef, useState } from 'react';
import { MU_YUN_YAO_CONFIG } from '../skinConfigs/juyuanMuYunYao';
import { useStore } from '../store';

const FALLBACK_MASK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><defs><radialGradient id="myyMask" cx="48%" cy="40%" r="58%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.08"/><stop offset="42%" stop-color="#ffffff" stop-opacity="0.2"/><stop offset="72%" stop-color="#ffffff" stop-opacity="0.74"/><stop offset="100%" stop-color="#ffffff" stop-opacity="1"/></radialGradient></defs><rect width="320" height="320" fill="url(#myyMask)"/></svg>`;
const FALLBACK_MASK_URL = `url("data:image/svg+xml;utf8,${encodeURIComponent(FALLBACK_MASK_SVG)}")`;

const HOLO_PRISM_DUSTS = [
  { x: 14, y: 16, s: 12, d: 0.0, hue: 'gold' },
  { x: 82, y: 12, s: 14, d: 0.8, hue: 'prism' },
  { x: 88, y: 34, s: 10, d: 1.6, hue: 'rose' },
  { x: 12, y: 62, s: 11, d: 2.1, hue: 'prism' },
  { x: 86, y: 74, s: 13, d: 0.4, hue: 'gold' },
  { x: 20, y: 86, s: 12, d: 1.3, hue: 'rose' },
  { x: 52, y: 10, s: 9, d: 2.5, hue: 'gold' },
];

const VICTORY_PETALS = [
  { left: 8, dur: 11.5, delay: -1.4, sc: 0.92, rose: true },
  { left: 19, dur: 13.2, delay: -5.8, sc: 0.82, rose: false },
  { left: 32, dur: 10.8, delay: -3.2, sc: 1.04, rose: true },
  { left: 46, dur: 14.0, delay: -8.6, sc: 0.86, rose: false },
  { left: 60, dur: 12.1, delay: -2.5, sc: 0.96, rose: true },
  { left: 73, dur: 13.6, delay: -6.9, sc: 0.8, rose: false },
  { left: 86, dur: 11.2, delay: -4.1, sc: 0.94, rose: true },
  { left: 93, dur: 14.6, delay: -9.5, sc: 0.78, rose: false },
];

const VICTORY_PRISM_SPOTS = [
  { left: 18, top: 24, size: 72, delay: 0.0 },
  { left: 68, top: 18, size: 92, delay: 1.4 },
  { left: 78, top: 66, size: 64, delay: 2.2 },
  { left: 28, top: 72, size: 58, delay: 0.8 },
  { left: 50, top: 44, size: 84, delay: 1.9 },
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

/** 专属「羊年限定」动态角标：奶油金立体卷角小羊徽章 + 两片迷你草莓叶 + 彩虹棱镜扫光 */
export function SheepLimitedTierBadge({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <span className={`myy-tier-badge${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <svg className="myy-tier-emblem" viewBox="0 0 24 20" aria-hidden="true">
        {/* 底座两片迷你草莓叶 */}
        <path d="M9.5 16.5 C6.5 16 4.5 14.2 4 12.2 C6.8 12.4 8.8 13.8 10 15.8 Z" fill="#7fb586" />
        <path d="M14.5 16.5 C17.5 16 19.5 14.2 20 12.2 C17.2 12.4 15.2 13.8 14 15.8 Z" fill="#6fa677" />
        {/* 奶油金卷角小羊立体徽章 */}
        <path
          d="M8 7.5 C5 4.2 2.4 7.6 4.8 10.2 C6 11.4 7.8 10.6 7.4 9.2"
          fill="none"
          stroke="#e6c280"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        <path
          d="M16 7.5 C19 4.2 21.6 7.6 19.2 10.2 C18 11.4 16.2 10.6 16.6 9.2"
          fill="none"
          stroke="#e6c280"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        <path
          d="M7.8 11.4 C6.8 9.2 8.2 6.8 10.4 7 C11 5.4 13 5.4 13.6 7 C15.8 6.8 17.2 9.2 16.2 11.4 C16.6 13.8 14.4 15.6 12 15 C9.6 15.6 7.4 13.8 7.8 11.4 Z"
          fill="#fdf8f2"
          stroke="#e6c280"
          strokeWidth="1.05"
        />
        <circle cx="12" cy="15.8" r="1.45" fill="#d95358" />
      </svg>
      <span>{MU_YUN_YAO_CONFIG.tier}</span>
    </span>
  );
}

/** 专属流光 ID：香槟金至草莓粉柔和渐变流光字效 */
export function MuYunYaoPlayerIdentity({
  name,
  compact = false,
  className = '',
}: {
  name: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <span className={`myy-id-wrap${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <span className="myy-flow-name">{name}</span>
      <span className="myy-id-crest" title={`羊年限定 · ${MU_YUN_YAO_CONFIG.name}`} aria-hidden="true">
        ✦
      </span>
    </span>
  );
}

/** 法式古典童话绘本风兜底立绘（待透明底立绘放入 public/skins/muyunyao/portrait.png 后自动替换） */
export function MuYunYaoPortraitFallback() {
  return (
    <svg viewBox="0 0 120 124" className="myy-breakout-svg" aria-hidden="true">
      <defs>
        <radialGradient id="myyAvSun" cx="56%" cy="32%" r="54%">
          <stop offset="0%" stopColor="#fdf8f2" stopOpacity="0.9" />
          <stop offset="48%" stopColor="#e6c280" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#3d2b22" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="myyAvCoat" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#52382c" />
          <stop offset="55%" stopColor="#3d2b22" />
          <stop offset="100%" stopColor="#261c17" />
        </linearGradient>
        <linearGradient id="myyAvGold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fdf8f2" />
          <stop offset="55%" stopColor="#e6c280" />
          <stop offset="100%" stopColor="#d95358" />
        </linearGradient>
      </defs>
      <circle cx="60" cy="58" r="46" fill="url(#myyAvSun)" />
      {/* 午后晴窗光晕弧 */}
      <circle cx="60" cy="56" r="40" fill="none" stroke="#e6c280" strokeWidth="1" strokeDasharray="3 5" opacity="0.65" />
      {/* 碎花蕾丝头巾与古典斗篷剪影 */}
      <path
        d="M32 70 C30 42 42 26 60 26 C78 26 90 42 88 70 C95 86 92 104 82 114 L38 114 C28 104 25 86 32 70 Z"
        fill="url(#myyAvCoat)"
        stroke="#e6c280"
        strokeWidth="1.35"
      />
      {/* 奶油白蕾丝领结 */}
      <path
        d="M42 74 Q60 88 78 74 Q74 92 60 94 Q46 92 42 74 Z"
        fill="#fdf8f2"
        fillOpacity="0.92"
        stroke="#e6c280"
        strokeWidth="0.9"
      />
      {/* 头顶柔和云朵小羊卷角装饰 */}
      <path
        d="M42 32 C30 20 22 31 31 40 C36 44 41 40 39 36"
        fill="none"
        stroke="url(#myyAvGold)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M78 32 C90 20 98 31 89 40 C84 44 79 40 81 36"
        fill="none"
        stroke="url(#myyAvGold)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      {/* 草莓火漆胸针 */}
      <circle cx="60" cy="85" r="5.5" fill="#d95358" stroke="#fdf8f2" strokeWidth="0.9" />
      <path d="M57 80 L60 82 L63 80" stroke="#8cc494" strokeWidth="1.2" strokeLinecap="round" fill="none" />
      {/* 发光彩蝶 */}
      <g transform="translate(95 26) rotate(14)">
        <path d="M0 0 C-7 -7 -12 -1 -5 4 C-9 8 -3 11 0 4 C3 11 9 8 5 4 C12 -1 7 -7 0 0 Z" fill="#c6a8ff" fillOpacity="0.88" stroke="#fdf8f2" strokeWidth="0.7" />
      </g>
    </svg>
  );
}

interface HoloCardProps {
  /** card = 烫金童话书封 3D 全息闪卡；backdrop = 晴窗丁达尔胜利结算页动态底板 */
  variant?: 'card' | 'backdrop';
  compact?: boolean;
  selectFlash?: boolean;
  className?: string;
}

/** 《牧云谣》3D 全息烫金童话书封闪卡 & 专属胜利/结算底板 */
export function MuYunYaoHoloCard({
  variant = 'card',
  compact = false,
  selectFlash = false,
  className = '',
}: HoloCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [tilting, setTilting] = useState(false);

  const hasPoster = useOptionalAsset(MU_YUN_YAO_CONFIG.assets.posterImage);
  const hasPortrait = useOptionalAsset(MU_YUN_YAO_CONFIG.assets.portraitImage);
  const hasMask = useOptionalAsset(MU_YUN_YAO_CONFIG.assets.maskImage);
  const resolvedMaskUrl = hasMask ? `url('${MU_YUN_YAO_CONFIG.assets.maskImage}')` : FALLBACK_MASK_URL;
  const artSrc = hasPoster
    ? MU_YUN_YAO_CONFIG.assets.posterImage
    : hasPortrait
      ? MU_YUN_YAO_CONFIG.assets.portraitImage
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
      <div className={`myy-victory-backdrop ${className}`.trim()} aria-hidden="true">
        {/* 晴窗丁达尔斜切光束 */}
        <div className="myy-victory-sunbeam is-main" />
        <div className="myy-victory-sunbeam is-sub" />
        {/* 慢速飘落红白花瓣 */}
        <div className="myy-victory-petals">
          {VICTORY_PETALS.map((p, idx) => (
            <span
              key={idx}
              className={`myy-victory-petal${p.rose ? ' is-rose' : ' is-cream'}`}
              style={{
                left: `${p.left}%`,
                animationDuration: `${p.dur}s`,
                animationDelay: `${p.delay}s`,
                transform: `scale(${p.sc})`,
              }}
            />
          ))}
        </div>
        {/* 七彩棱镜光斑 */}
        <div className="myy-victory-prisms">
          {VICTORY_PRISM_SPOTS.map((sp, idx) => (
            <span
              key={idx}
              className="myy-victory-prism-spot"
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
        {/* 极细童话书页烫金内框 */}
        <div className="myy-victory-filigree" />
      </div>
    );
  }

  return (
    <div className={`myy-holo-wrap${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <div className="myy-holo-shell">
        {selectFlash && (
          <>
            <span className="detail-portrait-burst myy-holo-burst" aria-hidden="true" />
            <span className="detail-portrait-aura myy-holo-aura" aria-hidden="true" />
          </>
        )}
        <div
          ref={cardRef}
          className={`myy-holo-card${tilting ? ' is-tilting' : ''}`}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          title="移动鼠标体验法式童话书封水晶棱镜色散"
        >
          {/* 书封底画：优先加载美术海报，未放入时渲染法式古典童话绘本矢量书封 */}
          <div
            className="myy-holo-art"
            style={artSrc ? { backgroundImage: `url('${artSrc}')` } : undefined}
          >
            {!artSrc && (
              <svg viewBox="0 0 320 320" className="myy-holo-fallback-svg" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
                <defs>
                  <linearGradient id="myyBookBg" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#4a3328" />
                    <stop offset="52%" stopColor="#33231c" />
                    <stop offset="100%" stopColor="#221713" />
                  </linearGradient>
                  <radialGradient id="myyBookSun" cx="74%" cy="18%" r="60%">
                    <stop offset="0%" stopColor="#fdf8f2" stopOpacity="0.46" />
                    <stop offset="44%" stopColor="#e6c280" stopOpacity="0.2" />
                    <stop offset="100%" stopColor="#221713" stopOpacity="0" />
                  </radialGradient>
                  <linearGradient id="myyBookPrism" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#f7c1b0" stopOpacity="0.55" />
                    <stop offset="38%" stopColor="#e6c280" stopOpacity="0.6" />
                    <stop offset="72%" stopColor="#9ee6ee" stopOpacity="0.55" />
                    <stop offset="100%" stopColor="#c6a8ff" stopOpacity="0.58" />
                  </linearGradient>
                </defs>
                <rect width="320" height="320" fill="url(#myyBookBg)" />
                <rect width="320" height="320" fill="url(#myyBookSun)" />
                {/* 晴窗丁达尔斜光 */}
                <polygon points="210,0 320,0 165,320 85,320" fill="#fdf8f2" fillOpacity="0.06" />
                <polygon points="260,0 320,0 220,320 175,320" fill="#e6c280" fillOpacity="0.05" />
                {/* 复古木钢琴黑白琴键微纹（底部暗饰） */}
                <g opacity="0.16" transform="translate(36 254)">
                  <rect x="0" y="0" width="248" height="22" rx="2" fill="#fdf8f2" />
                  {[18, 42, 78, 102, 126, 162, 186, 222].map((kx) => (
                    <rect key={kx} x={kx} y="0" width="11" height="13" rx="1" fill="#261c17" />
                  ))}
                </g>
                {/* 中央云朵小羊与星月棱镜环 */}
                <g transform="translate(160 152)">
                  <circle r="86" fill="none" stroke="#e6c280" strokeOpacity="0.46" strokeWidth="1.2" />
                  <circle r="76" fill="none" stroke="#fdf8f2" strokeOpacity="0.28" strokeWidth="0.9" strokeDasharray="3 5" />
                  <path d="M-92 -28 Q0 -76 92 -28" fill="none" stroke="url(#myyBookPrism)" strokeWidth="1.8" />
                  {/* 云朵小羊主体 */}
                  <path
                    d="M-40 12 C-52 8 -54 -14 -38 -20 C-36 -38 -14 -44 -2 -30 C10 -44 34 -38 36 -20 C52 -16 54 6 38 14 C42 28 24 38 8 32 C-2 42 -24 40 -30 26 C-42 28 -50 20 -40 12 Z"
                    fill="#fdf8f2"
                    fillOpacity="0.18"
                    stroke="#fdf8f2"
                    strokeOpacity="0.86"
                    strokeWidth="1.7"
                  />
                  {/* 卷角 */}
                  <path d="M-24 -26 C-40 -42 -50 -28 -39 -16 C-33 -10 -25 -14 -27 -20" fill="none" stroke="#e6c280" strokeWidth="2.4" strokeLinecap="round" />
                  <path d="M24 -26 C40 -42 50 -28 39 -16 C33 -10 25 -14 27 -20" fill="none" stroke="#e6c280" strokeWidth="2.4" strokeLinecap="round" />
                  {/* 草莓火漆印 */}
                  <circle cx="0" cy="48" r="16" fill="#d95358" stroke="#f6e3b8" strokeWidth="1.4" />
                  <path d="M-6 41 C-2 37 2 37 6 41 C3 44 -3 44 -6 41 Z" fill="#82b88a" />
                  <path d="M0 43 C6 43 8 49 0 56 C-8 49 -6 43 0 43 Z" fill="#fdf8f2" fillOpacity="0.9" />
                </g>
              </svg>
            )}
          </div>

          {/* 水晶棱镜色散扫光层 */}
          <div
            className="myy-holo-prism-foil"
            style={{
              WebkitMaskImage: resolvedMaskUrl,
              maskImage: resolvedMaskUrl,
            }}
          />
          <div className="myy-holo-sheen" aria-hidden="true" />
          {/* 画面光尘与蕾丝七彩微光 */}
          <div className="myy-holo-dusts" aria-hidden="true">
            {HOLO_PRISM_DUSTS.map((sp, idx) => (
              <svg
                key={idx}
                className={`myy-holo-dust is-${sp.hue}`}
                viewBox="0 0 24 24"
                width={sp.s}
                height={sp.s}
                style={{ left: `${sp.x}%`, top: `${sp.y}%`, animationDelay: `${sp.d}s` }}
              >
                <path d="M12 1 L13.8 10.2 L23 12 L13.8 13.8 L12 23 L10.2 13.8 L1 12 L10.2 10.2 Z" fill="currentColor" />
              </svg>
            ))}
          </div>
          <div className="myy-holo-glare" aria-hidden="true" />
          {selectFlash && <div className="myy-holo-select-flash" aria-hidden="true" />}
          {/* 极细古典花体金框 + 蕾丝角花 */}
          <div className="myy-holo-book-frame" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}

/** 专属开局横幅 / 登场播报：翻开的绘本书页展开动效 + 羽毛笔划光 + 七彩光尘 */
export function MuYunYaoEntranceBanner() {
  const banner = useStore((s) => s.muYunYaoBanner);
  const [bustTier, setBustTier] = useState<'portrait' | 'poster' | 'fallback'>('portrait');

  if (!banner) return null;

  const bustSrc =
    bustTier === 'portrait'
      ? MU_YUN_YAO_CONFIG.assets.portraitImage
      : bustTier === 'poster'
        ? MU_YUN_YAO_CONFIG.assets.posterImage
        : '';

  return (
    <div key={banner.id} className="myy-entrance-banner" role="status" aria-live="polite">
      {/* 翻开书页光泽与羽毛笔划光 */}
      <span className="myy-entrance-quill-sweep" aria-hidden="true" />
      <span className="myy-entrance-prism-dust" aria-hidden="true" />
      <div className="myy-entrance-bust" aria-hidden="true">
        {bustSrc ? (
          <img
            src={bustSrc}
            alt=""
            className="myy-entrance-bust-img"
            onError={() => setBustTier((cur) => (cur === 'portrait' ? 'poster' : 'fallback'))}
          />
        ) : (
          <MuYunYaoPortraitFallback />
        )}
      </div>
      <div className="myy-entrance-meta">
        <div className="myy-entrance-top">
          <span className="myy-entrance-title">{MU_YUN_YAO_CONFIG.name}</span>
          <SheepLimitedTierBadge compact />
        </div>
        <div className="myy-entrance-sub">
          <span>{MU_YUN_YAO_CONFIG.roleName}</span>
          <span>·</span>
          <span>{banner.playerName}</span>
        </div>
      </div>
    </div>
  );
}
