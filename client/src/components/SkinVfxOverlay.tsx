// 角色专属皮肤局内大牌 / 技能 / 召唤特效层（纯视觉装饰，pointer-events: none，不显示中文字、不阻塞任何操作）。
// 每套皮肤拥有独立视觉语言与 bigPlay / skill 差异化演出，拒绝同质化换色圆环。
import { type CSSProperties, useEffect, useState } from 'react';
import { getRoleSkinId, useSkins } from '../skins';
import { useStore } from '../store';

const SKIN_VFX_TABLES = new Set([
  'qiyang-xilu',
  'yaobo-yingtang',
  'qiongying-yaoguang',
  'nanming-tuoyu',
  'huanyu-shengfang',
  'ying-chuixue',
  'tao-huamian',
]);

type VfxVars = CSSProperties & Record<`--${string}`, string>;

const SAKURA_PETALS = [
  { x: 165, y: 76, r: -18, dx: '112px', dy: '94px', sway: '12px', spin: '132deg', sc: 0.82, d: 0 },
  { x: 224, y: 58, r: 22, dx: '128px', dy: '104px', sway: '-14px', spin: '154deg', sc: 0.72, d: 0.04 },
  { x: 288, y: 90, r: -34, dx: '104px', dy: '88px', sway: '10px', spin: '118deg', sc: 0.92, d: 0.08 },
  { x: 348, y: 66, r: 16, dx: '122px', dy: '98px', sway: '-10px', spin: '142deg', sc: 0.78, d: 0.03 },
  { x: 418, y: 84, r: -26, dx: '96px', dy: '90px', sway: '14px', spin: '126deg', sc: 0.86, d: 0.1 },
  { x: 196, y: 148, r: 30, dx: '118px', dy: '92px', sway: '-12px', spin: '146deg', sc: 0.74, d: 0.06 },
  { x: 266, y: 168, r: -12, dx: '108px', dy: '82px', sway: '11px', spin: '124deg', sc: 0.88, d: 0.12 },
  { x: 374, y: 142, r: 24, dx: '116px', dy: '86px', sway: '-13px', spin: '136deg', sc: 0.76, d: 0.09 },
  { x: 454, y: 124, r: -20, dx: '92px', dy: '88px', sway: '9px', spin: '115deg', sc: 0.7, d: 0.14 },
  { x: 242, y: 212, r: 14, dx: '102px', dy: '72px', sway: '-9px', spin: '128deg', sc: 0.74, d: 0.11 },
  { x: 326, y: 204, r: -28, dx: '110px', dy: '78px', sway: '12px', spin: '138deg', sc: 0.8, d: 0.05 },
  { x: 146, y: 118, r: 36, dx: '124px', dy: '96px', sway: '10px', spin: '148deg', sc: 0.68, d: 0.07 },
];

const SAKURA_SPARKS = [
  { x: 184, y: 98, r: 2.6, dx: '96px', dy: '76px', d: 0.02 },
  { x: 256, y: 74, r: 2.2, dx: '108px', dy: '82px', d: 0.06 },
  { x: 318, y: 112, r: 3.0, dx: '92px', dy: '72px', d: 0.04 },
  { x: 392, y: 88, r: 2.4, dx: '104px', dy: '78px', d: 0.09 },
  { x: 214, y: 176, r: 2.5, dx: '98px', dy: '70px', d: 0.11 },
  { x: 294, y: 188, r: 2.1, dx: '102px', dy: '74px', d: 0.05 },
  { x: 364, y: 166, r: 2.8, dx: '94px', dy: '68px', d: 0.13 },
  { x: 438, y: 148, r: 2.2, dx: '88px', dy: '72px', d: 0.08 },
  { x: 274, y: 132, r: 2.6, dx: '112px', dy: '84px', d: 0.03 },
  { x: 344, y: 222, r: 2.3, dx: '90px', dy: '62px', d: 0.12 },
];

const PEACH_PETALS = [
  { x: 320, y: 122, r: -10, dx: '0px', dy: '-76px', spin: '78deg', sc: 0.86, d: 0 },
  { x: 368, y: 134, r: 26, dx: '68px', dy: '-62px', spin: '-86deg', sc: 0.82, d: 0.03 },
  { x: 386, y: 170, r: 58, dx: '88px', dy: '-14px', spin: '92deg', sc: 0.9, d: 0.06 },
  { x: 366, y: 208, r: 108, dx: '66px', dy: '42px', spin: '-74deg', sc: 0.78, d: 0.09 },
  { x: 324, y: 222, r: 164, dx: '8px', dy: '62px', spin: '84deg', sc: 0.8, d: 0.05 },
  { x: 274, y: 206, r: -124, dx: '-64px', dy: '44px', spin: '-88deg', sc: 0.84, d: 0.08 },
  { x: 254, y: 170, r: -68, dx: '-86px', dy: '-12px', spin: '94deg', sc: 0.88, d: 0.04 },
  { x: 272, y: 132, r: -30, dx: '-68px', dy: '-64px', spin: '-80deg', sc: 0.82, d: 0.07 },
  { x: 346, y: 152, r: 42, dx: '96px', dy: '-44px', spin: '104deg', sc: 0.72, d: 0.11 },
  { x: 294, y: 150, r: -44, dx: '-94px', dy: '-48px', spin: '-98deg', sc: 0.74, d: 0.12 },
  { x: 350, y: 192, r: 126, dx: '86px', dy: '26px', spin: '82deg', sc: 0.72, d: 0.1 },
  { x: 290, y: 192, r: -132, dx: '-84px', dy: '28px', spin: '-82deg', sc: 0.74, d: 0.13 },
];

const PEACH_SPARKS = [
  { x: 320, y: 130, r: 2.8, dx: '12px', dy: '-72px', gold: false, d: 0.02 },
  { x: 360, y: 146, r: 2.4, dx: '72px', dy: '-54px', gold: true, d: 0.05 },
  { x: 378, y: 174, r: 2.9, dx: '84px', dy: '-8px', gold: false, d: 0.07 },
  { x: 356, y: 204, r: 2.3, dx: '64px', dy: '38px', gold: false, d: 0.1 },
  { x: 316, y: 214, r: 2.5, dx: '-10px', dy: '56px', gold: true, d: 0.04 },
  { x: 280, y: 198, r: 2.7, dx: '-66px', dy: '36px', gold: false, d: 0.09 },
  { x: 264, y: 168, r: 2.4, dx: '-82px', dy: '-14px', gold: false, d: 0.06 },
  { x: 284, y: 142, r: 2.6, dx: '-68px', dy: '-58px', gold: true, d: 0.03 },
  { x: 338, y: 166, r: 2.2, dx: '56px', dy: '-26px', gold: false, d: 0.12 },
  { x: 300, y: 166, r: 2.3, dx: '-54px', dy: '-30px', gold: true, d: 0.11 },
];

export default function SkinVfxOverlay() {
  const skinVfx = useStore((s) => s.skinVfx);
  const clearSkinVfx = useStore((s) => s.clearSkinVfx);
  const myId = useStore((s) => s.myId);
  const snap = useStore((s) => s.snap);
  const skins = useSkins();

  const myRoleId = snap?.players.find((p) => p.id === myId)?.roleId ?? '';
  const roleTable = myRoleId ? getRoleSkinId(myRoleId, skins) : undefined;
  const domTable = typeof document !== 'undefined' ? document.documentElement.dataset.table : undefined;
  const activeTable =
    domTable && SKIN_VFX_TABLES.has(domTable)
      ? domTable
      : roleTable && SKIN_VFX_TABLES.has(roleTable)
        ? roleTable
        : '';

  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!skinVfx || !activeTable) {
      setVisible(false);
      return;
    }
    setVisible(true);
    const ms = skinVfx.intensity === 'epic' ? 1550 : 1280;
    const t = setTimeout(() => {
      setVisible(false);
      clearSkinVfx();
    }, ms);
    return () => clearTimeout(t);
  }, [skinVfx?.id, skinVfx?.intensity, activeTable, clearSkinVfx]);

  if (!visible || !skinVfx || !activeTable) return null;

  const isSkill = skinVfx.kind === 'skill' || skinVfx.kind === 'summon';
  const isEpic = skinVfx.intensity === 'epic';
  const isReversed = Boolean(skinVfx.reversed);

  return (
    <div
      key={skinVfx.id}
      className={`skin-vfx-overlay is-${activeTable} is-kind-${skinVfx.kind}${isEpic ? ' is-epic' : ''}${isReversed ? ' is-reversed' : ''}`}
      aria-hidden="true"
    >
      {/* ═══════════════════════════════════════════════════════════════
          1. 莺酱《启阳晞露》—— 破晓初阳晨曦光束 & 双金莺交织朝露光轨
          ═══════════════════════════════════════════════════════════════ */}
      {activeTable === 'qiyang-xilu' && (
        <svg className="skin-vfx-svg" viewBox="0 0 640 340" preserveAspectRatio="xMidYMid meet">
          <defs>
            <radialGradient id="qySunHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fff9df" stopOpacity="0.88" />
              <stop offset="35%" stopColor="#f9ce6c" stopOpacity="0.48" />
              <stop offset="70%" stopColor="#ff9457" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#ff9457" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="qyRayGrad" x1="0%" y1="100%" x2="0%" y2="0%">
              <stop offset="0%" stopColor="#fff4cb" stopOpacity="0.58" />
              <stop offset="65%" stopColor="#f9ce6c" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#e4f8f2" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="qyTrailGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#e4f8f2" stopOpacity="0" />
              <stop offset="45%" stopColor="#fae090" stopOpacity="0.95" />
              <stop offset="82%" stopColor="#ff9457" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#fff7df" stopOpacity="0" />
            </linearGradient>
            <radialGradient id="qyDewGrad" cx="35%" cy="30%" r="65%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
              <stop offset="55%" stopColor="#dff6f0" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#f9ce6c" stopOpacity="0.12" />
            </radialGradient>
          </defs>

          {/* 柔金破晓光核 */}
          <circle cx="320" cy="170" r={isEpic ? 155 : 122} fill="url(#qySunHalo)" className="vfx-qy-core" />

          {!isSkill ? (
            /* 大牌演出：破晓扇形晨曦光束 + 地平金弧 + 朝露晶滴迸溅 */
            <>
              <g className="vfx-qy-rays" transform="translate(320 176)">
                {[-72, -50, -28, -8, 12, 34, 56, 76].map((deg, idx) => (
                  <polygon
                    key={deg}
                    points="0,0 -16,-178 16,-178"
                    fill="url(#qyRayGrad)"
                    transform={`rotate(${deg})`}
                    style={{ animationDelay: `${idx * 0.03}s` }}
                  />
                ))}
              </g>
              <path
                className="vfx-qy-horizon"
                d="M 70 218 Q 320 124 570 218"
                fill="none"
                stroke="url(#qyTrailGrad)"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <path
                className="vfx-qy-horizon-sub"
                d="M 120 232 Q 320 156 520 232"
                fill="none"
                stroke="#e4f8f2"
                strokeOpacity="0.65"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
              {/* 朝露晶滴抛物迸溅 */}
              <g className="vfx-qy-dews">
                <circle cx="220" cy="138" r="5.5" fill="url(#qyDewGrad)" className="vfx-qy-dew d1" />
                <circle cx="424" cy="132" r="6" fill="url(#qyDewGrad)" className="vfx-qy-dew d2" />
                <circle cx="176" cy="186" r="4.2" fill="url(#qyDewGrad)" className="vfx-qy-dew d3" />
                <circle cx="468" cy="182" r="4.8" fill="url(#qyDewGrad)" className="vfx-qy-dew d4" />
                <circle cx="272" cy="96" r="3.8" fill="url(#qyDewGrad)" className="vfx-qy-dew d5" />
                <circle cx="378" cy="100" r="4.4" fill="url(#qyDewGrad)" className="vfx-qy-dew d6" />
              </g>
            </>
          ) : (
            /* 技能 / 召唤演出：双金莺交织流光弧轨 + 羽翼掠空 + 朝露星闪 */
            <>
              <path
                className="vfx-qy-arc-a"
                d="M 68 242 C 175 112, 365 82, 572 132"
                fill="none"
                stroke="url(#qyTrailGrad)"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <path
                className="vfx-qy-arc-b"
                d="M 572 224 C 455 116, 265 98, 68 156"
                fill="none"
                stroke="#e4f8f2"
                strokeOpacity="0.82"
                strokeWidth="2"
                strokeLinecap="round"
              />
              {/* 左飞金莺 */}
              <g className="vfx-qy-bird-l">
                <path d="M 155 198 C 180 180, 212 172, 240 180 C 220 190, 206 202, 202 216 C 184 210, 168 206, 155 198 Z" fill="#f9ce6c" />
                <path d="M 192 186 C 176 152, 148 134, 118 132 C 142 154, 160 172, 182 192 Z" fill="#fff3cd" />
                <path d="M 206 184 C 196 150, 174 130, 146 124 C 166 148, 182 168, 196 188 Z" fill="#ff9457" opacity="0.86" />
                <path d="M 156 200 C 126 212, 102 218, 76 214 C 102 202, 128 194, 154 194 Z" fill="#e4f8f2" opacity="0.9" />
                <path d="M 239 179 L 254 176 L 241 184 Z" fill="#fff8de" />
              </g>
              {/* 右飞金莺 */}
              <g className="vfx-qy-bird-r">
                <path d="M 485 152 C 460 170, 428 178, 400 170 C 420 160, 434 148, 438 134 C 456 140, 472 144, 485 152 Z" fill="#f9ce6c" />
                <path d="M 448 164 C 464 198, 492 216, 522 218 C 498 196, 480 178, 458 158 Z" fill="#e4f8f2" opacity="0.92" />
                <path d="M 434 166 C 444 200, 466 220, 494 226 C 474 202, 458 182, 444 162 Z" fill="#ff9457" opacity="0.82" />
                <path d="M 484 150 C 514 138, 538 132, 564 136 C 538 148, 512 156, 486 156 Z" fill="#fff3cd" />
                <path d="M 401 171 L 386 174 L 399 166 Z" fill="#fff8de" />
              </g>
              {/* 朝露星芒 */}
              <g className="vfx-qy-stars" fill="#e4f8f2">
                <path d="M 262 118 l 3 10 10 3 -10 3 -3 10 -3 -10 -10 -3 10 -3 z" />
                <path d="M 392 206 l 2.5 8 8 2.5 -8 2.5 -2.5 8 -2.5 -8 -8 -2.5 8 -2.5 z" fill="#fae090" />
                <path d="M 332 92 l 2 7 7 2 -7 2 -2 7 -2 -7 -7 -2 7 -2 z" />
                <path d="M 208 232 l 2 6 6 2 -6 2 -2 6 -2 -6 -6 -2 6 -2 z" fill="#fae090" />
              </g>
            </>
          )}
        </svg>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          2. 海棠《瑶波映棠》—— 透视椭圆水月涟漪 & 双鱼洄游落花雨
          ═══════════════════════════════════════════════════════════════ */}
      {activeTable === 'yaobo-yingtang' && (
        <svg className="skin-vfx-svg" viewBox="0 0 640 340" preserveAspectRatio="xMidYMid meet">
          <defs>
            <radialGradient id="ybMoonGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fff7df" stopOpacity="0.72" />
              <stop offset="40%" stopColor="#58b8b0" stopOpacity="0.34" />
              <stop offset="78%" stopColor="#ffb7c5" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#0f2b2e" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="ybKoiJade" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#58b8b0" stopOpacity="0" />
              <stop offset="55%" stopColor="#7de3da" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#f9e8c0" stopOpacity="0.9" />
            </linearGradient>
            <linearGradient id="ybKoiPink" x1="100%" y1="0%" x2="0%" y2="0%">
              <stop offset="0%" stopColor="#ffb7c5" stopOpacity="0" />
              <stop offset="55%" stopColor="#ffb7c5" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#fff1d0" stopOpacity="0.88" />
            </linearGradient>
          </defs>

          <ellipse cx="320" cy="182" rx={isEpic ? 190 : 150} ry={isEpic ? 92 : 72} fill="url(#ybMoonGlow)" className="vfx-yb-glow" />

          {!isSkill ? (
            /* 大牌演出：低角度透视三层椭圆水面波纹 + 水中碎月波光 + 垂丝海棠花瓣旋落（【洄游】倒序下叠加逆旋碧银星月环） */
            <>
              <ellipse cx="320" cy="196" rx="76" ry="26" className="vfx-yb-ripple r1" />
              <ellipse cx="320" cy="196" rx="76" ry="26" className="vfx-yb-ripple r2" />
              <ellipse cx="320" cy="196" rx="76" ry="26" className="vfx-yb-ripple r3" />
              {isReversed && (
                <g className="vfx-yb-reversed-ring" transform="translate(320 196)">
                  <ellipse
                    rx="132"
                    ry="46"
                    fill="none"
                    stroke="#7de3da"
                    strokeWidth="2.2"
                    strokeDasharray="24 10 8 10"
                    opacity="0.9"
                  />
                  <ellipse
                    rx="114"
                    ry="39"
                    fill="none"
                    stroke="#fff3d6"
                    strokeWidth="1.2"
                    strokeDasharray="10 12"
                    opacity="0.78"
                  />
                </g>
              )}
              {/* 水中弯月倒影与波光横纹 */}
              <g className="vfx-yb-moon-reflect" opacity="0.82">
                <path d="M 294 114 A 34 34 0 1 0 344 156 A 26 26 0 1 1 294 114 Z" fill="#f9e8c0" />
                <line x1="274" y1="194" x2="366" y2="194" stroke="#f9e8c0" strokeWidth="1.6" strokeLinecap="round" opacity="0.65" />
                <line x1="292" y1="206" x2="348" y2="206" stroke="#7de3da" strokeWidth="1.3" strokeLinecap="round" opacity="0.55" />
                <line x1="306" y1="216" x2="334" y2="216" stroke="#ffb7c5" strokeWidth="1.2" strokeLinecap="round" opacity="0.5" />
              </g>
            </>
          ) : (
            /* 技能演出（洄游/隐匿）：青玉与绯粉双鱼绕月游曳光轨 */
            <>
              <g className="vfx-yb-koi-orbit" transform="translate(320 172)">
                <path
                  d="M -112 -18 C -92 -92, 24 -102, 92 -42"
                  fill="none"
                  stroke="url(#ybKoiJade)"
                  strokeWidth="5"
                  strokeLinecap="round"
                  className="vfx-yb-koi-path"
                />
                <path
                  d="M 112 18 C 92 92, -24 102, -92 42"
                  fill="none"
                  stroke="url(#ybKoiPink)"
                  strokeWidth="5"
                  strokeLinecap="round"
                  className="vfx-yb-koi-path"
                />
                {/* 双鱼尾鳍光影 */}
                <path d="M 88 -44 L 106 -54 L 98 -34 Z" fill="#f9e8c0" />
                <path d="M -88 44 L -106 54 L -98 34 Z" fill="#ffd4df" />
                <circle r="22" fill="none" stroke="#f9e8c0" strokeWidth="1.3" strokeOpacity="0.6" strokeDasharray="4 6" />
              </g>
              <ellipse cx="320" cy="196" rx="84" ry="28" className="vfx-yb-ripple r1" />
            </>
          )}

          {/* 垂丝海棠圆润弧瓣（带浅金花脉，区别于小花 V 缺口夜樱） */}
          <g className="vfx-yb-petals">
            {[
              { x: 164, y: 88, rot: -26, s: 1.05, c: '#ffb7c5', d: 0 },
              { x: 468, y: 84, rot: 28, s: 0.95, c: '#ffd4df', d: 0.06 },
              { x: 214, y: 238, rot: 16, s: 1.0, c: '#ffb7c5', d: 0.1 },
              { x: 438, y: 234, rot: -22, s: 1.1, c: '#f9e8c0', d: 0.04 },
              { x: 122, y: 166, rot: 38, s: 0.85, c: '#ffd4df', d: 0.12 },
              { x: 516, y: 160, rot: -34, s: 0.9, c: '#ffb7c5', d: 0.08 },
              { x: 266, y: 66, rot: -12, s: 0.8, c: '#f9e8c0', d: 0.14 },
              { x: 382, y: 256, rot: 20, s: 0.85, c: '#7de3da', d: 0.16 },
            ].map((p, i) => (
              <g
                key={i}
                transform={`translate(${p.x} ${p.y}) rotate(${p.rot}) scale(${p.s})`}
                className="vfx-yb-petal"
                style={{ animationDelay: `${p.d}s` }}
              >
                <path d="M 0 -9 C 8 -7, 10 3, 0 11 C -10 3, -8 -7, 0 -9 Z" fill={p.c} fillOpacity="0.92" />
                <path d="M 0 -6 L 0 7" stroke="#fff7df" strokeWidth="0.7" strokeOpacity="0.65" />
              </g>
            ))}
          </g>
        </svg>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          3. 茕莜《茕影瑶光》—— 双层反向星盘棱镜 & 北斗七星神谕星轨
          ═══════════════════════════════════════════════════════════════ */}
      {activeTable === 'qiongying-yaoguang' && (
        <svg className="skin-vfx-svg" viewBox="0 0 640 340" preserveAspectRatio="xMidYMid meet">
          <defs>
            <radialGradient id="qyAstralCore" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#e2f8ff" stopOpacity="0.82" />
              <stop offset="36%" stopColor="#7ce0e8" stopOpacity="0.42" />
              <stop offset="68%" stopColor="#8b7eff" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#0b0e1d" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="qyPrismGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#e2f8ff" />
              <stop offset="45%" stopColor="#7ce0e8" />
              <stop offset="76%" stopColor="#8b7eff" />
              <stop offset="100%" stopColor="#f4d078" />
            </linearGradient>
          </defs>

          <circle cx="320" cy="170" r={isEpic ? 155 : 124} fill="url(#qyAstralCore)" className="vfx-astral-core" />

          {!isSkill ? (
            /* 大牌演出：双层反向精密黄道星盘 + 十字神谕星芒剑光 + 6 枚微幻彩棱镜晶体爆散 */
            <>
              <g className="vfx-astral-outer" transform="translate(320 170)">
                <circle r="118" fill="none" stroke="#8b7eff" strokeWidth="1.5" strokeDasharray="18 8 4 8" opacity="0.86" />
                <circle r="102" fill="none" stroke="#7ce0e8" strokeWidth="1" opacity="0.62" />
                {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => (
                  <line
                    key={deg}
                    x1="0"
                    y1="-102"
                    x2="0"
                    y2={deg % 90 === 0 ? '-124' : '-112'}
                    stroke={deg % 90 === 0 ? '#f4d078' : '#7ce0e8'}
                    strokeWidth={deg % 90 === 0 ? '1.8' : '1'}
                    transform={`rotate(${deg})`}
                  />
                ))}
              </g>
              <g className="vfx-astral-inner" transform="translate(320 170)">
                <polygon points="0,-84 72,42 -72,42" fill="none" stroke="#f4d078" strokeWidth="1.2" opacity="0.78" />
                <polygon points="0,84 72,-42 -72,-42" fill="none" stroke="#7ce0e8" strokeWidth="1.2" opacity="0.78" />
                <circle r="54" fill="none" stroke="#e2f8ff" strokeWidth="1" strokeDasharray="3 5" opacity="0.72" />
              </g>
              {/* 十字棱镜神谕星芒 */}
              <path
                className="vfx-astral-cross"
                d="M 320 32 L 330 156 L 478 170 L 330 184 L 320 308 L 310 184 L 162 170 L 310 156 Z"
                fill="url(#qyPrismGrad)"
                fillOpacity="0.62"
                stroke="#fff7df"
                strokeWidth="1.1"
              />
              {/* 棱镜晶体菱片爆散 */}
              <g className="vfx-astral-shards">
                <polygon points="320,162 327,170 320,178 313,170" fill="#e2f8ff" className="vfx-shard s1" />
                <polygon points="320,164 326,170 320,176 314,170" fill="#7ce0e8" className="vfx-shard s2" />
                <polygon points="320,163 326,170 320,177 314,170" fill="#8b7eff" className="vfx-shard s3" />
                <polygon points="320,163 326,170 320,177 314,170" fill="#f4d078" className="vfx-shard s4" />
                <polygon points="320,164 325,170 320,176 315,170" fill="#e2f8ff" className="vfx-shard s5" />
                <polygon points="320,164 325,170 320,176 315,170" fill="#f4d078" className="vfx-shard s6" />
              </g>
            </>
          ) : (
            /* 技能演出（刷透/诱瑶/细语）：北斗七星星轨逐一点亮 + 鎏金星连线 */
            <>
              <path
                className="vfx-dipper-line"
                d="M 118 142 L 194 128 L 262 152 L 334 176 L 354 234 L 456 226 L 478 156 L 334 176"
                fill="none"
                stroke="url(#qyPrismGrad)"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {[
                { x: 118, y: 142, r: 10, d: 0 },
                { x: 194, y: 128, r: 9, d: 0.08 },
                { x: 262, y: 152, r: 10, d: 0.16 },
                { x: 334, y: 176, r: 12, d: 0.24 },
                { x: 354, y: 234, r: 9, d: 0.32 },
                { x: 456, y: 226, r: 11, d: 0.4 },
                { x: 478, y: 156, r: 13, d: 0.48 },
              ].map((st, idx) => (
                <g
                  key={idx}
                  transform={`translate(${st.x} ${st.y})`}
                  className="vfx-dipper-star"
                  style={{ animationDelay: `${st.d}s` }}
                >
                  <path
                    d={`M 0 ${-st.r} L ${st.r * 0.24} ${-st.r * 0.24} L ${st.r} 0 L ${st.r * 0.24} ${st.r * 0.24} L 0 ${st.r} L ${-st.r * 0.24} ${st.r * 0.24} L ${-st.r} 0 L ${-st.r * 0.24} ${-st.r * 0.24} Z`}
                    fill={idx === 6 ? '#f4d078' : '#e2f8ff'}
                  />
                  <circle r={st.r * 0.55} fill="none" stroke="#7ce0e8" strokeWidth="0.9" opacity="0.7" />
                </g>
              ))}
            </>
          )}
        </svg>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          4. 暗影之使《南溟拓宇》—— 沧海墨浪怒涛 & 赤金狂草飞白 / 天元落子
          ═══════════════════════════════════════════════════════════════ */}
      {activeTable === 'nanming-tuoyu' && (
        <svg className="skin-vfx-svg" viewBox="0 0 640 340" preserveAspectRatio="xMidYMid meet">
          <defs>
            <linearGradient id="nmBrushGold" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#d9a74a" stopOpacity="0" />
              <stop offset="28%" stopColor="#f2cb72" stopOpacity="0.96" />
              <stop offset="72%" stopColor="#d9a74a" stopOpacity="0.92" />
              <stop offset="100%" stopColor="#e6e1d6" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="nmSeaInk" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#e6e1d6" stopOpacity="0.62" />
              <stop offset="45%" stopColor="#3a3d42" stopOpacity="0.78" />
              <stop offset="100%" stopColor="#111214" stopOpacity="0.1" />
            </linearGradient>
            <radialGradient id="nmStoneGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#f2cb72" stopOpacity="0.88" />
              <stop offset="45%" stopColor="#d9a74a" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#111214" stopOpacity="0" />
            </radialGradient>
          </defs>

          {!isSkill ? (
            /* 大牌演出：沧海墨浪左右翻涌 + 一笔赤金狂草飞白弧锋横斩 + 金墨飞沫 */
            <>
              {/* 沧海怒涛（左浪 + 右浪 + 浪冠飞沫） */}
              <path
                className="vfx-nm-wave-l"
                d="M 40 258 C 110 236, 154 166, 232 162 C 194 186, 206 218, 258 226 C 188 248, 114 268, 40 258 Z"
                fill="url(#nmSeaInk)"
                stroke="#e6e1d6"
                strokeOpacity="0.48"
                strokeWidth="1.2"
              />
              <path
                className="vfx-nm-wave-r"
                d="M 600 258 C 530 236, 486 166, 408 162 C 446 186, 434 218, 382 226 C 452 248, 526 268, 600 258 Z"
                fill="url(#nmSeaInk)"
                stroke="#e6e1d6"
                strokeOpacity="0.48"
                strokeWidth="1.2"
              />
              {/* 凌空横斩的赤金书法飞白笔锋 */}
              <path
                className="vfx-nm-slash-main"
                d="M 66 226 C 198 134, 422 104, 578 148"
                fill="none"
                stroke="url(#nmBrushGold)"
                strokeWidth={isEpic ? 8 : 6}
                strokeLinecap="round"
              />
              <path
                className="vfx-nm-slash-dry"
                d="M 102 238 C 232 162, 424 134, 548 166"
                fill="none"
                stroke="#e6e1d6"
                strokeOpacity="0.72"
                strokeWidth="1.8"
                strokeDasharray="24 8 10 6"
                strokeLinecap="round"
              />
              {/* 沧海浪沫与赤金星尘 */}
              <g className="vfx-nm-spray">
                <circle cx="242" cy="146" r="3.5" fill="#f2cb72" />
                <circle cx="394" cy="134" r="4" fill="#e6e1d6" />
                <circle cx="312" cy="122" r="3" fill="#d9a74a" />
                <circle cx="482" cy="158" r="3.2" fill="#f2cb72" />
                <circle cx="170" cy="192" r="3.4" fill="#e6e1d6" />
              </g>
            </>
          ) : (
            /* 技能演出：天地棋盘经纬骤现 + 赤金天元落子震波 */
            <>
              <g className="vfx-nm-grid" stroke="#d9a74a" strokeOpacity="0.48" strokeWidth="1">
                <line x1="170" y1="114" x2="470" y2="114" />
                <line x1="150" y1="150" x2="490" y2="150" />
                <line x1="130" y1="186" x2="510" y2="186" />
                <line x1="110" y1="222" x2="530" y2="222" />
                <line x1="210" y1="96" x2="170" y2="244" />
                <line x1="284" y1="96" x2="268" y2="244" />
                <line x1="356" y1="96" x2="372" y2="244" />
                <line x1="430" y1="96" x2="470" y2="244" />
              </g>
              <ellipse cx="320" cy="168" rx="115" ry="44" fill="url(#nmStoneGlow)" className="vfx-nm-impact-glow" />
              <ellipse cx="320" cy="168" rx="46" ry="18" className="vfx-nm-impact-ring r1" />
              <ellipse cx="320" cy="168" rx="46" ry="18" className="vfx-nm-impact-ring r2" />
              {/* 落盘玄墨金边星子 */}
              <g className="vfx-nm-stone" transform="translate(320 168)">
                <ellipse rx="18" ry="11" fill="#16181c" stroke="#f2cb72" strokeWidth="2.2" />
                <ellipse cx="-4" cy="-3" rx="6" ry="3" fill="#e6e1d6" opacity="0.55" />
              </g>
            </>
          )}
        </svg>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          5. 小花《寰宇生芳》—— 枯笔墨枝抽枝绽放 V 缺口夜樱 & 淡墨烟韵
          ═══════════════════════════════════════════════════════════════ */}
      {activeTable === 'huanyu-shengfang' && (
        <svg className="skin-vfx-svg" viewBox="0 0 640 340" preserveAspectRatio="xMidYMid meet">
          <defs>
            <radialGradient id="hyInkMist" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#e59bb0" stopOpacity="0.40" />
              <stop offset="46%" stopColor="#4b464c" stopOpacity="0.46" />
              <stop offset="100%" stopColor="#161418" stopOpacity="0" />
            </radialGradient>
            {/* 带标志性 V 型缺口的夜樱单片花瓣 */}
            <g id="hyNotchedPetal">
              <path d="M 0 0 C -6 -5, -7 -13, -2.5 -16 L 0 -12.6 L 2.5 -16 C 7 -13, 6 -5, 0 0 Z" />
            </g>
            {/* 完整五瓣 V 缺口夜樱花朵 */}
            <g id="hySakuraFlower">
              <use href="#hyNotchedPetal" fill="#f3bfd0" transform="rotate(0)" />
              <use href="#hyNotchedPetal" fill="#e59bb0" transform="rotate(72)" />
              <use href="#hyNotchedPetal" fill="#f3bfd0" transform="rotate(144)" />
              <use href="#hyNotchedPetal" fill="#e59bb0" transform="rotate(216)" />
              <use href="#hyNotchedPetal" fill="#f7d4df" transform="rotate(288)" />
              <circle r="2.8" fill="#fff5f8" />
            </g>
          </defs>

          {/* 淡墨与绯粉交融烟云 */}
          <ellipse cx="320" cy="172" rx={isEpic ? 195 : 155} ry={isEpic ? 105 : 85} fill="url(#hyInkMist)" className="vfx-hy-mist" />

          {/* 枯笔墨枝瞬时抽枝生长 */}
          <path
            className="vfx-hy-branch-main"
            d="M 88 262 C 186 220, 272 184, 376 132 C 424 108, 474 96, 536 92"
            fill="none"
            stroke="#eae4e0"
            strokeOpacity="0.72"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            className="vfx-hy-branch-sub"
            d="M 244 196 C 276 154, 304 118, 344 82"
            fill="none"
            stroke="#eae4e0"
            strokeOpacity="0.56"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {!isSkill && (
            <path
              className="vfx-hy-branch-sub"
              d="M 352 144 C 414 156, 464 176, 518 206"
              fill="none"
              stroke="#e59bb0"
              strokeOpacity="0.58"
              strokeWidth="1.8"
              strokeLinecap="round"
              style={{ animationDelay: '0.12s' }}
            />
          )}

          {/* 枝头瞬时绽放的多朵 V 缺口夜樱 */}
          <g transform="translate(372 132)" className="vfx-hy-bloom b1">
            <use href="#hySakuraFlower" transform="scale(1.18)" />
          </g>
          <g transform="translate(338 86)" className="vfx-hy-bloom b2">
            <use href="#hySakuraFlower" transform="scale(0.92)" />
          </g>
          <g transform="translate(476 96)" className="vfx-hy-bloom b3">
            <use href="#hySakuraFlower" transform="scale(1.0)" />
          </g>
          {!isSkill && (
            <g transform="translate(222 206)" className="vfx-hy-bloom b4">
              <use href="#hySakuraFlower" transform="scale(0.86)" />
            </g>
          )}

          {/* 斜风漫天飘落的 V 缺口夜樱花瓣与微光星尘 */}
          <g className="vfx-hy-petals">
            {[
              { x: 170, y: 92, r: 28, c: '#f3bfd0', d: 0 },
              { x: 280, y: 122, r: -18, c: '#e59bb0', d: 0.06 },
              { x: 422, y: 164, r: 42, c: '#f7d4df', d: 0.1 },
              { x: 518, y: 146, r: -30, c: '#e59bb0', d: 0.04 },
              { x: 318, y: 224, r: 16, c: '#f3bfd0', d: 0.14 },
              { x: 148, y: 184, r: -40, c: '#eae4e0', d: 0.12 },
              { x: 454, y: 238, r: 22, c: '#e59bb0', d: 0.08 },
            ].map((pt, i) => (
              <g
                key={i}
                transform={`translate(${pt.x} ${pt.y}) rotate(${pt.r}) scale(0.95)`}
                className="vfx-hy-petal"
                style={{ animationDelay: `${pt.d}s` }}
              >
                <use href="#hyNotchedPetal" fill={pt.c} fillOpacity="0.92" />
              </g>
            ))}
            <circle cx="292" cy="108" r="2.2" fill="#fff5f8" opacity="0.85" />
            <circle cx="436" cy="128" r="2.4" fill="#f3bfd0" opacity="0.85" />
            <circle cx="256" cy="236" r="2" fill="#eae4e0" opacity="0.8" />
          </g>
        </svg>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          6. 兰登·费夫《樱吹雪》—— 冷调樱粉 + 月白碎光随风斜向飘散、微旋下落
          ═══════════════════════════════════════════════════════════════ */}
      {activeTable === 'ying-chuixue' && (
        <svg className="skin-vfx-svg" viewBox="0 0 640 340" preserveAspectRatio="xMidYMid meet">
          <defs>
            <radialGradient id="ycAuraGrad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.68" />
              <stop offset="46%" stopColor="#F8C3D4" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#E8CEDC" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="ycPetalFill" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FFF9FC" />
              <stop offset="58%" stopColor="#F8C3D4" />
              <stop offset="100%" stopColor="#E7C2D5" />
            </linearGradient>
            <path
              id="ycNotchedPetal"
              d="M 0,0 C -4.6,-4.2 -7.4,-11.5 -5.8,-17.8 C -4.8,-21.4 -2.2,-22.2 -0.6,-19.2 L 0,-17.8 L 0.6,-19.2 C 2.2,-22.2 4.8,-21.4 5.8,-17.8 C 7.4,-11.5 4.6,-4.2 0,0 Z"
            />
          </defs>

          {/* 柔和冷雾丝绸光晕 */}
          <circle
            cx="320"
            cy="170"
            r={isEpic ? 150 : 118}
            fill="url(#ycAuraGrad)"
            stroke="#E8CEDC"
            strokeOpacity="0.6"
            strokeWidth="1"
            className="vfx-yc-aura"
          />

          {/* 随风斜向微旋飘落的冷粉樱瓣 */}
          {SAKURA_PETALS.map((pt, idx) => (
            <g key={idx} transform={`translate(${pt.x} ${pt.y})`}>
              <g
                className="vfx-yc-petal"
                style={
                  {
                    '--dx': pt.dx,
                    '--dy': pt.dy,
                    '--sway': pt.sway,
                    '--spin': pt.spin,
                    animationDelay: `${pt.d}s`,
                  } as VfxVars
                }
              >
                <use
                  href="#ycNotchedPetal"
                  transform={`rotate(${pt.r}) scale(${isEpic ? pt.sc * 1.1 : pt.sc})`}
                  fill="url(#ycPetalFill)"
                  stroke="#E4B8CC"
                  strokeWidth="0.65"
                />
              </g>
            </g>
          ))}

          {/* 月白碎光微粒（#FFFFFF / #F8C3D4） */}
          {SAKURA_SPARKS.map((sp, idx) => (
            <g key={idx} transform={`translate(${sp.x} ${sp.y})`}>
              <circle
                r={isEpic ? sp.r * 1.15 : sp.r}
                fill={idx % 2 === 0 ? '#FFFFFF' : '#F8C3D4'}
                className="vfx-yc-spark"
                style={
                  {
                    '--dx': sp.dx,
                    '--dy': sp.dy,
                    '--sway': '6px',
                    '--spin': '0deg',
                    animationDelay: `${sp.d}s`,
                  } as VfxVars
                }
              />
            </g>
          ))}
        </svg>
      )}

      {/* ═══════════════════════════════════════════════════════════════
          7. 界·柱神《桃花面》—— 暖调绯桃花瓣 + 绯桃/浅香槟金光尘轻盈向外舒展微升
          ═══════════════════════════════════════════════════════════════ */}
      {activeTable === 'tao-huamian' && (
        <svg className="skin-vfx-svg" viewBox="0 0 640 340" preserveAspectRatio="xMidYMid meet">
          <defs>
            <radialGradient id="thAuraGrad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#FFFAF9" stopOpacity="0.72" />
              <stop offset="44%" stopColor="#F8C2C2" stopOpacity="0.34" />
              <stop offset="70%" stopColor="#F3D39C" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#F4DADA" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="thPetalFill" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FFFBF9" />
              <stop offset="56%" stopColor="#FAD0CD" />
              <stop offset="100%" stopColor="#F4A6A0" />
            </linearGradient>
            <path
              id="thPeachPetal"
              d="M 0,0 C -5.2,-4.0 -7.6,-11.4 -5.2,-17.6 C -3.6,-21.2 -1.2,-22.4 0,-22.8 C 1.2,-22.4 3.6,-21.2 5.2,-17.6 C 7.6,-11.4 5.2,-4.0 0,0 Z"
            />
          </defs>

          {/* 柔和暖桃丝绸光晕 */}
          <circle
            cx="320"
            cy="170"
            r={isEpic ? 152 : 120}
            fill="url(#thAuraGrad)"
            stroke="#F2C2BE"
            strokeOpacity="0.62"
            strokeWidth="1"
            className="vfx-th-aura"
          />

          {/* 绕中心轻盈向外舒展微升的绯桃花瓣 */}
          {PEACH_PETALS.map((pt, idx) => (
            <g key={idx} transform={`translate(${pt.x} ${pt.y})`}>
              <g
                className="vfx-th-petal"
                style={
                  {
                    '--dx': pt.dx,
                    '--dy': pt.dy,
                    '--spin': pt.spin,
                    animationDelay: `${pt.d}s`,
                  } as VfxVars
                }
              >
                <use
                  href="#thPeachPetal"
                  transform={`rotate(${pt.r}) scale(${isEpic ? pt.sc * 1.1 : pt.sc})`}
                  fill="url(#thPetalFill)"
                  stroke="#E7B3A4"
                  strokeWidth="0.65"
                />
              </g>
            </g>
          ))}

          {/* 绯桃柔粉与浅香槟金光尘 */}
          {PEACH_SPARKS.map((sp, idx) => (
            <g key={idx} transform={`translate(${sp.x} ${sp.y})`}>
              <circle
                r={isEpic ? sp.r * 1.15 : sp.r}
                fill={sp.gold ? '#F5DBAA' : '#F9C4C2'}
                className="vfx-th-spark"
                style={
                  {
                    '--dx': sp.dx,
                    '--dy': sp.dy,
                    '--spin': '0deg',
                    animationDelay: `${sp.d}s`,
                  } as VfxVars
                }
              />
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}
