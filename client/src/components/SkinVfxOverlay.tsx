// FMVP 皮肤专属局内大牌 / 技能 / 召唤特效层（纯视觉装饰，pointer-events: none，不显示中文字、不阻塞任何操作）。
// 五套 FMVP 各自拥有独立视觉语言与 bigPlay / skill 差异化演出，拒绝同质化换色圆环。
import { useEffect, useState } from 'react';
import { getRoleSkinId, useSkins } from '../skins';
import { useStore } from '../store';

const FMVP_TABLES = new Set([
  'qiyang-xilu',
  'yaobo-yingtang',
  'qiongying-yaoguang',
  'nanming-tuoyu',
  'huanyu-shengfang',
]);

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
    domTable && FMVP_TABLES.has(domTable)
      ? domTable
      : roleTable && FMVP_TABLES.has(roleTable)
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

  return (
    <div
      key={skinVfx.id}
      className={`skin-vfx-overlay is-${activeTable} is-kind-${skinVfx.kind}${isEpic ? ' is-epic' : ''}`}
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
            /* 大牌演出：低角度透视三层椭圆水面波纹 + 水中碎月波光 + 垂丝海棠花瓣旋落 */
            <>
              <ellipse cx="320" cy="196" rx="76" ry="26" className="vfx-yb-ripple r1" />
              <ellipse cx="320" cy="196" rx="76" ry="26" className="vfx-yb-ripple r2" />
              <ellipse cx="320" cy="196" rx="76" ry="26" className="vfx-yb-ripple r3" />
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
    </div>
  );
}
