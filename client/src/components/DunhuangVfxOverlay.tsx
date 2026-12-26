// 局内敦煌壁画赛季皮肤特效浮层：轻盈透明、零假牌框、不遮挡真实牌面与翻牌面板。
// 按 10 位角色实际技能场景派发 4 个原语的纯光效/弧线/粒子演出（pointer-events: none）。
import { type CSSProperties, useEffect } from 'react';
import { getSeasonSkinById } from '../skinConfigs/seasonSkins';
import { useStore } from '../store';
import { dunhuangAccentStyle } from './DunhuangSkinLayer';

type FxVarStyle = CSSProperties & Record<`--${string}`, string>;

const GLOW_PARTICLES = [
  { dx: '-64px', dy: '-44px', rot: '-28deg', d: '0ms' },
  { dx: '68px', dy: '-40px', rot: '26deg', d: '40ms' },
  { dx: '-56px', dy: '42px', rot: '-20deg', d: '80ms' },
  { dx: '60px', dy: '38px', rot: '22deg', d: '110ms' },
  { dx: '4px', dy: '-66px', rot: '12deg', d: '55ms' },
] as const;

const BANISH_SHARDS = [
  { dx: '-76px', dy: '-40px', rot: '-42deg', d: '0ms' },
  { dx: '78px', dy: '-36px', rot: '48deg', d: '25ms' },
  { dx: '-62px', dy: '52px', rot: '-64deg', d: '50ms' },
  { dx: '66px', dy: '48px', rot: '58deg', d: '70ms' },
  { dx: '0px', dy: '-76px', rot: '18deg', d: '35ms' },
  { dx: '2px', dy: '70px', rot: '-24deg', d: '85ms' },
  { dx: '-86px', dy: '8px', rot: '-18deg', d: '45ms' },
  { dx: '86px', dy: '6px', rot: '22deg', d: '60ms' },
] as const;

export default function DunhuangVfxOverlay() {
  const fx = useStore((s) => s.dunhuangFx);
  const clearDunhuangFx = useStore((s) => s.clearDunhuangFx);

  useEffect(() => {
    if (!fx) return;
    const ms = fx.primitive === 'playGlow' ? 980 : 1200;
    const t = setTimeout(() => {
      clearDunhuangFx(fx.id);
    }, ms);
    return () => clearTimeout(t);
  }, [fx?.id, fx?.primitive, clearDunhuangFx]);

  if (!fx) return null;
  const skin = getSeasonSkinById(fx.skinId);
  if (!skin) return null;

  const accentStyle = dunhuangAccentStyle(skin.accentColor);

  return (
    <div key={fx.id} className="dh-vfx-overlay" aria-hidden="true">
      {/* 1. playGlow：透明光环 + 5 枚专属粒子（适配大牌、斜视、蛋神、仁德、炽白、五连鞭、翩跹入场） */}
      {fx.primitive === 'playGlow' && (
        <div className="dh-vfx-glow-wrap" style={accentStyle}>
          <span className="dh-vfx-glow-ring" />
          <span className="dh-vfx-glow-ring is-inner" />
          {GLOW_PARTICLES.map((p, idx) => (
            <span
              key={idx}
              className="dh-fx-particle"
              style={{ '--dx': p.dx, '--dy': p.dy, '--rot': p.rot, animationDelay: p.d } as FxVarStyle}
              dangerouslySetInnerHTML={{ __html: skin.fxParticleSvg }}
            />
          ))}
        </div>
      )}

      {/* 2. revealStream：纯弧线流光 + 专属粒子（适配观股、共舞、黑脸均分、反力矩/压腿拼点 +2，不遮挡真实翻牌） */}
      {fx.primitive === 'revealStream' && (
        <div className="dh-vfx-stream-wrap" style={accentStyle}>
          <svg className="dh-vfx-stream-arc" viewBox="0 0 420 130">
            <path className="dh-fx-stream-path" d="M 24 102 Q 210 -6 396 98" />
            <path
              className="dh-fx-stream-path"
              d="M 42 36 Q 210 124 378 34"
              style={{ animationDelay: '110ms', strokeWidth: 1.2, opacity: 0.68 }}
            />
          </svg>
          {fx.badgeText && <em className="dh-vfx-float-badge">{fx.badgeText}</em>}
          <span
            className="dh-fx-particle"
            style={{ '--dx': '-110px', '--dy': '-24px', '--rot': '-20deg' } as FxVarStyle}
            dangerouslySetInnerHTML={{ __html: skin.fxParticleSvg }}
          />
          <span
            className="dh-fx-particle"
            style={{ '--dx': '110px', '--dy': '-22px', '--rot': '20deg', animationDelay: '80ms' } as FxVarStyle}
            dangerouslySetInnerHTML={{ __html: skin.fxParticleSvg }}
          />
          <span
            className="dh-fx-particle"
            style={{ '--dx': '0px', '--dy': '-46px', '--rot': '10deg', animationDelay: '130ms' } as FxVarStyle}
            dangerouslySetInnerHTML={{ __html: skin.fxParticleSvg }}
          />
        </div>
      )}

      {/* 3. judgeMask：透明细框判定环 / 命中驱逐碎光消散（石化/见习暗纹直接叠在目标座位上，不弹遮挡框） */}
      {fx.primitive === 'judgeMask' && (
        <div className="dh-vfx-judge-wrap" style={accentStyle}>
          {fx.judgeMode === 'banish' ? (
            <>
              <span className="dh-fx-banish-ring" />
              {BANISH_SHARDS.map((s, idx) => (
                <span
                  key={idx}
                  className="dh-fx-banish-shard"
                  style={{ '--dx': s.dx, '--dy': s.dy, '--rot': s.rot, animationDelay: s.d } as FxVarStyle}
                />
              ))}
              {GLOW_PARTICLES.slice(0, 4).map((p, idx) => (
                <span
                  key={idx}
                  className="dh-fx-particle"
                  style={{ '--dx': p.dx, '--dy': p.dy, '--rot': p.rot, animationDelay: p.d } as FxVarStyle}
                  dangerouslySetInnerHTML={{ __html: skin.fxParticleSvg }}
                />
              ))}
            </>
          ) : (
            <>
              <span className="dh-vfx-judge-ring" />
              <span className="dh-vfx-judge-ring is-dashed" />
              {GLOW_PARTICLES.slice(0, 4).map((p, idx) => (
                <span
                  key={idx}
                  className="dh-fx-particle"
                  style={{ '--dx': p.dx, '--dy': p.dy, '--rot': p.rot, animationDelay: p.d } as FxVarStyle}
                  dangerouslySetInnerHTML={{ __html: skin.fxParticleSvg }}
                />
              ))}
            </>
          )}
        </div>
      )}

      {/* 4. tokenLink：纯弧线脉冲 + 专属粒子（适配企鹅骚骚换牌、秋小姐重铸、裸阳收灼；计数徽章常驻座位） */}
      {fx.primitive === 'tokenLink' && (
        <div className="dh-vfx-stream-wrap" style={accentStyle}>
          <svg className="dh-vfx-stream-arc" viewBox="0 0 380 120">
            <path className="dh-fx-link-arc" d="M 40 84 Q 190 4 340 84" />
            <path
              className="dh-fx-link-arc"
              d="M 40 84 Q 190 34 340 84"
              style={{ animationDelay: '100ms', opacity: 0.56, strokeWidth: 1.1 }}
            />
            <circle className="dh-fx-link-node" cx="40" cy="84" r="4.5" />
            <circle className="dh-fx-link-node" cx="340" cy="84" r="4.5" style={{ animationDelay: '140ms' }} />
          </svg>
          <span
            className="dh-fx-particle"
            style={{ '--dx': '-76px', '--dy': '-26px', '--rot': '-18deg' } as FxVarStyle}
            dangerouslySetInnerHTML={{ __html: skin.fxParticleSvg }}
          />
          <span
            className="dh-fx-particle"
            style={{ '--dx': '76px', '--dy': '-26px', '--rot': '18deg', animationDelay: '90ms' } as FxVarStyle}
            dangerouslySetInnerHTML={{ __html: skin.fxParticleSvg }}
          />
        </div>
      )}
    </div>
  );
}
