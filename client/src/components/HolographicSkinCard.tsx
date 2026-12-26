// 《枫夜辞》3D 视差全息闪卡与双海报动态转场组件（纯 CSS + 轻量 React，零 Three.js）。
// 支持 card（图鉴/选人详情展示）与 backdrop（专属胜利结算页动态海报底板）两种形态。
import { useCallback, useEffect, useRef, useState } from 'react';
import { FENG_YE_CI_CONFIG, type FengYeCiForm } from '../skinConfigs/doggieFengYeCi';

interface Props {
  /** card = 3D 交互全息闪卡（1:1 正方画幅，无遮挡文字）；backdrop = 结算页铺满双形态动态背景 */
  variant?: 'card' | 'backdrop';
  /** 紧凑模式（用于 Room 选人横幅嵌入） */
  compact?: boolean;
  /** 外部受控形态（可选）；未传则内部 7s 自动轮播 */
  form?: FengYeCiForm;
  /** 是否开启 7s 自动循环切换（默认 true） */
  autoCycle?: boolean;
  /** 是否展示底部极简双形态光点切换器（无文字） */
  showControls?: boolean;
  /** 选中皮肤时播放与 FMVP 同款的爆闪光环 + 呼吸底晕 + 瞬闪高光 */
  selectFlash?: boolean;
  className?: string;
  onFormChange?: (form: FengYeCiForm) => void;
}

// 羽化渐变避面遮罩：中心面部保持 0.08 极淡通透不糊脸，外圈光环/鹿角/发梢/枫叶与边框充分呈现全息棱镜光泽
const FALLBACK_MASK_SVG_A = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><defs><radialGradient id="gA" cx="46%" cy="38%" r="58%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.08"/><stop offset="40%" stop-color="#ffffff" stop-opacity="0.18"/><stop offset="70%" stop-color="#ffffff" stop-opacity="0.72"/><stop offset="100%" stop-color="#ffffff" stop-opacity="1"/></radialGradient></defs><rect width="320" height="320" fill="url(#gA)"/></svg>`;
const FALLBACK_MASK_SVG_B = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320"><defs><radialGradient id="gB" cx="48%" cy="42%" r="58%"><stop offset="0%" stop-color="#ffffff" stop-opacity="0.06"/><stop offset="42%" stop-color="#ffffff" stop-opacity="0.16"/><stop offset="72%" stop-color="#ffffff" stop-opacity="0.68"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0.98"/></radialGradient></defs><rect width="320" height="320" fill="url(#gB)"/></svg>`;
const FALLBACK_MASK_URL_A = `url("data:image/svg+xml;utf8,${encodeURIComponent(FALLBACK_MASK_SVG_A)}")`;
const FALLBACK_MASK_URL_B = `url("data:image/svg+xml;utf8,${encodeURIComponent(FALLBACK_MASK_SVG_B)}")`;

// 收藏级闪卡四角/光环/边缘微钻星芒（全部避开中心人物面部）
const HOLO_SPARKLES = [
  { x: 16, y: 15, s: 12, d: 0.0 },
  { x: 76, y: 10, s: 15, d: 0.9 },
  { x: 88, y: 26, s: 10, d: 1.7 },
  { x: 12, y: 58, s: 11, d: 2.3 },
  { x: 86, y: 66, s: 13, d: 0.5 },
  { x: 22, y: 84, s: 14, d: 1.3 },
  { x: 78, y: 86, s: 11, d: 2.7 },
  { x: 52, y: 8, s: 9, d: 2.0 },
];

const MAPLE_SVG_D =
  'M 0,12 C 0.5,8 0.7,4.5 1.1,2.2 C 4,4.6 8.4,5.8 11.4,4.6 C 8.4,2.8 6.8,1 6,-0.4 C 10.6,-0.7 15.2,-3.2 17.5,-6.4 C 13.4,-6 9.8,-5 7.2,-3.8 C 10,-8.4 11.8,-13.6 11.4,-18 C 8.2,-14.8 5.6,-11.2 3.8,-8.4 C 3.6,-14.2 2.1,-20 0,-23.5 C -2.1,-20 -3.6,-14.2 -3.8,-8.4 C -5.6,-11.2 -8.2,-14.8 -11.4,-18 C -11.8,-13.6 -10,-8.4 -7.2,-3.8 C -9.8,-5 -13.4,-6 -17.5,-6.4 C -15.2,-3.2 -10.6,-0.7 -6,-0.4 C -6.8,1 -8.4,2.8 -11.4,4.6 C -8.4,5.8 -4,4.6 -1.1,2.2 C -0.7,4.5 -0.5,8 0,12 Z';

const TRANS_LEAVES = Array.from({ length: 10 }, (_, i) => ({
  id: i,
  left: -14 + ((i * 19) % 48),
  top: 8 + ((i * 17) % 82),
  dx: 280 + ((i * 37) % 130),
  dy: -30 + ((i * 29) % 90),
  r0: -50 + ((i * 23) % 100),
  r1: 160 + ((i * 41) % 160),
  delay: (i * 18) % 150,
  size: 14 + (i % 4) * 4,
  amber: i % 3 === 0,
}));

const TRANS_STARS = Array.from({ length: 16 }, (_, i) => ({
  id: i,
  left: 5 + ((i * 19) % 90),
  top: -28 - ((i * 13) % 52),
  len: 30 + ((i * 17) % 48),
  delay: (i * 15) % 180,
}));

/** 探测静态美术海报/遮罩是否已放入 public 目录（缺省时零报错回落至实绘底图与内置避面遮罩） */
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

function PosterLayerContent({ form, useScene = false }: { form: FengYeCiForm; useScene?: boolean }) {
  const cfg = FENG_YE_CI_CONFIG.forms[form];
  const hasPoster = useOptionalAsset(cfg.posterImage);
  const bgUrl = useScene ? cfg.tableImage : hasPoster ? cfg.posterImage : cfg.tableImage;
  const rim = form === 'A' ? '#c8ecff' : '#ffe2b4';
  const sub = form === 'A' ? '#4ea8de' : '#c42c34';

  return (
    <div
      className={`fyc-poster-art is-form-${form}`}
      style={{ backgroundImage: `url('${bgUrl}')` }}
    >
      {!useScene && !hasPoster && (
        <svg viewBox="0 0 320 320" className="fyc-poster-fallback-svg" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs>
            <radialGradient id={`fycHalo-${form}`} cx="50%" cy="32%" r="48%">
              <stop offset="0%" stopColor={rim} stopOpacity="0.38" />
              <stop offset="54%" stopColor={sub} stopOpacity="0.14" />
              <stop offset="100%" stopColor={sub} stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="320" height="320" fill={`url(#fycHalo-${form})`} />
          <ellipse cx="160" cy="86" rx="82" ry="18" fill="none" stroke={rim} strokeWidth="1.4" opacity="0.72" />
          <ellipse cx="160" cy="86" rx="94" ry="22" fill="none" stroke={sub} strokeWidth="0.8" opacity="0.44" />
          <rect x="10" y="10" width="300" height="300" rx="12" fill="none" stroke={rim} strokeOpacity="0.24" strokeWidth="0.9" />
        </svg>
      )}
    </div>
  );
}

export default function HolographicSkinCard({
  variant = 'card',
  compact = false,
  form: controlledForm,
  autoCycle = true,
  showControls = true,
  selectFlash = false,
  className = '',
  onFormChange,
}: Props) {
  const [innerForm, setInnerForm] = useState<FengYeCiForm>(controlledForm ?? 'A');
  const [backForm, setBackForm] = useState<FengYeCiForm>(controlledForm ?? 'A');
  const [transitionDir, setTransitionDir] = useState<'a-to-b' | 'b-to-a' | null>(null);
  const [tilting, setTilting] = useState(false);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const transTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentFormRef = useRef<FengYeCiForm>(controlledForm ?? 'A');

  const activeForm = controlledForm ?? innerForm;
  const maskUrlCfg = FENG_YE_CI_CONFIG.forms[activeForm].maskImage;
  const hasCustomMask = useOptionalAsset(maskUrlCfg);
  const fallbackMask = activeForm === 'A' ? FALLBACK_MASK_URL_A : FALLBACK_MASK_URL_B;
  const resolvedMaskUrl = hasCustomMask ? `url('${maskUrlCfg}')` : fallbackMask;

  const triggerTransition = useCallback(
    (next: FengYeCiForm) => {
      const prev = currentFormRef.current;
      if (prev === next) return;
      if (transTimerRef.current) clearTimeout(transTimerRef.current);
      setBackForm(prev);
      setInnerForm(next);
      currentFormRef.current = next;
      setTransitionDir(prev === 'A' && next === 'B' ? 'a-to-b' : 'b-to-a');
      onFormChange?.(next);
      transTimerRef.current = setTimeout(() => {
        setBackForm(next);
        setTransitionDir(null);
        transTimerRef.current = null;
      }, FENG_YE_CI_CONFIG.transitionMs + 50);
    },
    [onFormChange],
  );

  // 响应外部受控形态变化
  useEffect(() => {
    if (controlledForm && controlledForm !== currentFormRef.current) {
      triggerTransition(controlledForm);
    }
  }, [controlledForm, triggerTransition]);

  // 7 秒自动双形态轮播
  useEffect(() => {
    if (!autoCycle || controlledForm) return;
    const id = setInterval(() => {
      triggerTransition(currentFormRef.current === 'A' ? 'B' : 'A');
    }, FENG_YE_CI_CONFIG.autoCycleMs);
    return () => clearInterval(id);
  }, [autoCycle, controlledForm, triggerTransition]);

  useEffect(() => {
    return () => {
      if (transTimerRef.current) clearTimeout(transTimerRef.current);
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (variant !== 'card' || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setTilting(true);
    cardRef.current.style.setProperty('--rx', `${((0.5 - py) * 24).toFixed(2)}deg`);
    cardRef.current.style.setProperty('--ry', `${((px - 0.5) * 24).toFixed(2)}deg`);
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
    cardRef.current.style.setProperty('--my', '40%');
  };

  if (variant === 'backdrop') {
    return (
      <div className={`fyc-holo-backdrop ${className}`.trim()} data-form={activeForm} aria-hidden="true">
        <div className="fyc-holo-layer is-back">
          <PosterLayerContent form={backForm} useScene />
        </div>
        <div
          key={`${activeForm}-${transitionDir ?? 'idle'}`}
          className={`fyc-holo-layer is-front${transitionDir === 'a-to-b' ? ' wipe-a-to-b' : transitionDir === 'b-to-a' ? ' wipe-b-to-a' : ''}`}
        >
          <PosterLayerContent form={activeForm} useScene />
        </div>
        <div
          className="fyc-holo-foil"
          style={{
            WebkitMaskImage: resolvedMaskUrl,
            maskImage: resolvedMaskUrl,
          }}
        />
        <div className="fyc-holo-trans-fx">
          {transitionDir === 'a-to-b' && <div className="fyc-wind-front-streak" />}
          {transitionDir === 'b-to-a' && <div className="fyc-star-curtain-bar" />}
        </div>
      </div>
    );
  }

  return (
    <div className={`fyc-holo-wrap${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <div className="fyc-holo-shell" data-form={activeForm}>
        {selectFlash && (
          <>
            <span className="detail-portrait-burst fyc-holo-burst" aria-hidden="true" />
            <span className="detail-portrait-aura fyc-holo-aura" aria-hidden="true" />
          </>
        )}
        <div
          ref={cardRef}
          className={`fyc-holo-card${tilting ? ' is-tilting' : ''}`}
          data-form={activeForm}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          onClick={() => triggerTransition(activeForm === 'A' ? 'B' : 'A')}
          title="点击切换双形态 / 移动鼠标体验全息视差"
        >
          <div className="fyc-holo-layer is-back">
            <PosterLayerContent form={backForm} />
          </div>
          <div
            key={`${activeForm}-${transitionDir ?? 'idle'}`}
            className={`fyc-holo-layer is-front${transitionDir === 'a-to-b' ? ' wipe-a-to-b' : transitionDir === 'b-to-a' ? ' wipe-b-to-a' : ''}`}
          >
            <PosterLayerContent form={activeForm} />
          </div>
          <div
            className="fyc-holo-foil"
            style={{
              WebkitMaskImage: resolvedMaskUrl,
              maskImage: resolvedMaskUrl,
            }}
          />
          <div className="fyc-holo-sheen" aria-hidden="true" />
          <div className="fyc-holo-sparkles" aria-hidden="true">
            {HOLO_SPARKLES.map((sp, idx) => (
              <svg
                key={idx}
                className="fyc-holo-sparkle"
                viewBox="0 0 24 24"
                width={sp.s}
                height={sp.s}
                style={{
                  left: `${sp.x}%`,
                  top: `${sp.y}%`,
                  animationDelay: `${sp.d}s`,
                }}
              >
                <path
                  d="M12 1 L13.8 10.2 L23 12 L13.8 13.8 L12 23 L10.2 13.8 L1 12 L10.2 10.2 Z"
                  fill="currentColor"
                />
              </svg>
            ))}
          </div>
          <div className="fyc-holo-glare" />
          {selectFlash && <div className="fyc-holo-select-flash" aria-hidden="true" />}
          <div className="fyc-holo-frame" aria-hidden="true" />
          <div className="fyc-holo-trans-fx" aria-hidden="true">
            {transitionDir === 'a-to-b' && (
              <>
                <div className="fyc-wind-front-streak" />
                {TRANS_LEAVES.map((lf) => (
                  <div
                    key={lf.id}
                    className="fyc-trans-leaf"
                    style={
                      {
                        left: `${lf.left}px`,
                        top: `${lf.top}%`,
                        '--dx': `${lf.dx}px`,
                        '--dy': `${lf.dy}px`,
                        '--r0': `${lf.r0}deg`,
                        '--r1': `${lf.r1}deg`,
                        animationDelay: `${lf.delay}ms`,
                      } as React.CSSProperties
                    }
                  >
                    <svg width={lf.size} height={lf.size} viewBox="-20 -26 40 42">
                      <path fill={lf.amber ? '#e9c46a' : '#c42c34'} stroke="#fff2d4" strokeWidth="0.6" d={MAPLE_SVG_D} />
                    </svg>
                  </div>
                ))}
              </>
            )}
            {transitionDir === 'b-to-a' && (
              <>
                <div className="fyc-star-curtain-bar" />
                {TRANS_STARS.map((st) => (
                  <div
                    key={st.id}
                    className="fyc-trans-star"
                    style={
                      {
                        left: `${st.left}%`,
                        top: `${st.top}px`,
                        '--len': `${st.len}px`,
                        animationDelay: `${st.delay}ms`,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </>
            )}
          </div>
        </div>
      </div>

      {showControls && (
        <div className="fyc-holo-dots" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`fyc-form-dot is-a${activeForm === 'A' ? ' is-active' : ''}`}
            aria-label="切换至幽夜微光"
            title="幽夜微光"
            onClick={() => triggerTransition('A')}
          />
          <button
            type="button"
            className={`fyc-form-dot is-b${activeForm === 'B' ? ' is-active' : ''}`}
            aria-label="切换至晚枫秋霜"
            title="晚枫秋霜"
            onClick={() => triggerTransition('B')}
          />
        </div>
      )}
    </div>
  );
}
