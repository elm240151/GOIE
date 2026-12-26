// 敦煌壁画主题 4 个通用轻量特效原语（playGlow / revealStream / judgeMask / tokenLink）
// 统一接收 accentColor 与 fxParticleSvg，并预留第二步角色技能钩子注册接口。
import type { CSSProperties, ReactNode } from 'react';
import { dunhuangAccentStyle } from './DunhuangSkinLayer';
import type { SeasonSkinConfig } from '../skinConfigs/seasonSkins';

type FxVarStyle = CSSProperties & Record<`--${string}`, string>;

export type DunhuangFxPrimitiveName = 'playGlow' | 'revealStream' | 'judgeMask' | 'tokenLink';

export interface DunhuangFxBaseProps {
  accentColor: string;
  fxParticleSvg: string;
  /** 用于重新触发一次性动画的 key */
  triggerKey?: string | number;
  className?: string;
}

/** 预留技能钩子定义（第二步逐一绑定角色技能时直接往注册表写入即可） */
export interface DunhuangSkillHookBinding {
  characterId: string;
  skillId: string;
  primitive: DunhuangFxPrimitiveName;
  event: 'onPlay' | 'onReveal' | 'onJudge' | 'onStatusMask' | 'onBanish' | 'onToken' | 'onLink';
  statusLabel?: string;
  badgeText?: string;
}

/** 10 款敦煌赛季皮肤角色技能钩子注册表 */
export const DUNHUANG_SKILL_HOOK_REGISTRY: readonly DunhuangSkillHookBinding[] = [
  // S1 圣母 · 神鹿谣
  { characterId: 'elm-yao', skillId: 'xie-shi', primitive: 'playGlow', event: 'onPlay' },
  // S1 肖亡 · 飞天引（观股以实体翻牌展示为主，不额外叠加飘带流光）
  // S2 秋小姐 · 胡旋调
  { characterId: 'ms-qiu', skillId: 'pian-xian', primitive: 'tokenLink', event: 'onToken' },
  { characterId: 'ms-qiu', skillId: 'gong-wu', primitive: 'revealStream', event: 'onReveal' },
  // S2 企鹅 · 鸾鸟曲
  { characterId: 'cs-champion', skillId: 'sao-sao', primitive: 'tokenLink', event: 'onLink' },
  // S3 裸阳 · 翼马行
  { characterId: 'qm-hou', skillId: 'zhuo-hen', primitive: 'tokenLink', event: 'onToken' },
  { characterId: 'qm-hou', skillId: 'chi-bai', primitive: 'playGlow', event: 'onPlay' },
  // S3 幻·乐山 · 青狮赋
  { characterId: 'conquer', skillId: 'da-fo', primitive: 'judgeMask', event: 'onJudge', statusLabel: '石化' },
  { characterId: 'conquer', skillId: 'hei-zhou', primitive: 'judgeMask', event: 'onJudge', statusLabel: '石化' },
  // S4 谋·儒艮 · 星官记
  { characterId: 'mou-unhumanity', skillId: 'mou-hei-lian', primitive: 'judgeMask', event: 'onJudge' },
  // S4 雪灾天使 · 孔雀吟
  { characterId: 'yy-xue', skillId: 'ju-shi', primitive: 'judgeMask', event: 'onBanish' },
  // S5 杰杰一世 · 仙鹤篇
  { characterId: 'skywalker', skillId: 'dan-shen', primitive: 'playGlow', event: 'onPlay' },
  { characterId: 'skywalker', skillId: 'ren-de', primitive: 'playGlow', event: 'onPlay' },
  // S5 陈正 · 白象颂
  { characterId: 'bao-guo', skillId: 'jian-xi', primitive: 'judgeMask', event: 'onStatusMask', statusLabel: '见习' },
  { characterId: 'bao-guo', skillId: 'fan-li-ju', primitive: 'revealStream', event: 'onReveal', badgeText: '+2' },
  { characterId: 'bao-guo', skillId: 'ya-tui', primitive: 'revealStream', event: 'onReveal', badgeText: '+2' },
  { characterId: 'bao-guo', skillId: 'wu-lian-bian', primitive: 'playGlow', event: 'onPlay' },
];

export interface DunhuangFxTriggerPayload {
  id: number;
  skinId: string;
  primitive: DunhuangFxPrimitiveName;
  title?: string;
  sub?: string;
  badgeText?: string;
  judgeMode?: JudgeMaskMode;
  statusLabel?: string;
  tokenName?: string;
  stacks?: number;
  fromLabel?: string;
  toLabel?: string;
  showLinkArc?: boolean;
  cardLabel?: string;
}

/** 将技能播报事件解析为对应的敦煌特效原语载荷；未匹配返回 null */
export function resolveDunhuangSkillFx(
  skin: SeasonSkinConfig,
  skillId: string,
  rawText: string,
  actorName: string,
  targetName?: string,
  id = Date.now() + Math.floor(Math.random() * 1000),
): DunhuangFxTriggerPayload | null {
  const binding = DUNHUANG_SKILL_HOOK_REGISTRY.find(
    (b) => b.characterId === skin.characterId && b.skillId === skillId,
  );
  if (!binding) return null;

  // 秋小姐【翩跹】：进入翩跹走出牌微光，轮末重铸目标走连线脉冲
  if (skin.characterId === 'ms-qiu' && skillId === 'pian-xian') {
    if (rawText.includes('重铸')) {
      return {
        id,
        skinId: skin.id,
        primitive: 'tokenLink',
        tokenName: skin.defaultTokenName ?? '秋旋',
        stacks: 1,
        fromLabel: actorName,
        toLabel: targetName ?? '目标',
        showLinkArc: true,
      };
    }
    return {
      id,
      skinId: skin.id,
      primitive: 'playGlow',
      title: `${skin.name} · 翩跹`,
      cardLabel: '秋',
    };
  }

  // 幻·乐山【大佛 / 黑肘】：命中石化展示裂石暗纹蒙版，否则壁画判定
  if (skin.characterId === 'conquer' && (skillId === 'da-fo' || skillId === 'hei-zhou')) {
    const petrified = rawText.includes('石化');
    return {
      id,
      skinId: skin.id,
      primitive: 'judgeMask',
      judgeMode: petrified ? 'mask' : 'judge',
      title: `${skin.name} · ${skillId === 'da-fo' ? '大佛' : '黑肘'}`,
      sub: targetName ? `${targetName}` : rawText.slice(0, 18),
      statusLabel: '石化',
    };
  }

  // 谋·儒艮【黑脸】：均分红牌走弧线流光，其余走壁画判定
  if (skin.characterId === 'mou-unhumanity' && skillId === 'mou-hei-lian') {
    if (rawText.includes('均分') || rawText.includes('分给')) {
      return {
        id,
        skinId: skin.id,
        primitive: 'revealStream',
        title: `${skin.name} · 星宿均分`,
      };
    }
    return {
      id,
      skinId: skin.id,
      primitive: 'judgeMask',
      judgeMode: 'judge',
      title: `${skin.name} · 星官判定`,
      sub: rawText.slice(0, 18),
    };
  }

  // 雪灾天使【巨石】：命中驱逐走碎光消散，未中走壁画判定
  if (skin.characterId === 'yy-xue' && skillId === 'ju-shi') {
    const banished = rawText.includes('驱逐') || rawText.includes('判定成功');
    return {
      id,
      skinId: skin.id,
      primitive: 'judgeMask',
      judgeMode: banished ? 'banish' : 'judge',
      title: `${skin.name} · 巨石判定`,
      sub: banished ? (targetName ? `驱逐 ${targetName}` : '驱逐夺权') : '判定未中',
    };
  }

  // 通用按绑定原语派发
  switch (binding.primitive) {
    case 'playGlow':
      return {
        id,
        skinId: skin.id,
        primitive: 'playGlow',
        title: skin.name,
        cardLabel: skillId === 'dan-shen' ? 'Q' : skillId === 'ren-de' ? '3' : '✦',
      };
    case 'revealStream':
      return {
        id,
        skinId: skin.id,
        primitive: 'revealStream',
        title: `${skin.name}${binding.badgeText ? ` · 拼点 ${binding.badgeText}` : ''}`,
        badgeText: binding.badgeText,
      };
    case 'judgeMask':
      return {
        id,
        skinId: skin.id,
        primitive: 'judgeMask',
        judgeMode: binding.event === 'onStatusMask' ? 'mask' : 'judge',
        title: skin.name,
        sub: targetName ?? '',
        statusLabel: binding.statusLabel ?? skin.defaultStatusLabel ?? '印记',
      };
    case 'tokenLink':
      return {
        id,
        skinId: skin.id,
        primitive: 'tokenLink',
        tokenName: skin.defaultTokenName ?? '壁画印',
        stacks: 1,
        fromLabel: actorName,
        toLabel: targetName ?? '目标',
        showLinkArc: binding.event === 'onLink' || !!targetName,
      };
  }
}

const PLAY_GLOW_VECTORS = [
  { dx: '-52px', dy: '-38px', rot: '-26deg', delay: '0ms' },
  { dx: '56px', dy: '-34px', rot: '28deg', delay: '40ms' },
  { dx: '-46px', dy: '36px', rot: '-18deg', delay: '80ms' },
  { dx: '50px', dy: '32px', rot: '22deg', delay: '110ms' },
  { dx: '4px', dy: '-54px', rot: '12deg', delay: '60ms' },
] as const;

// ═══════════════════════════════════════════════════════════════
// 1. playGlow（出牌微光）
// ═══════════════════════════════════════════════════════════════

export interface DunhuangPlayGlowProps extends DunhuangFxBaseProps {
  /** 散开的专属粒子数量（3–5 枚，默认 5） */
  particleCount?: 3 | 4 | 5;
  children?: ReactNode;
}

export function DunhuangPlayGlow({
  accentColor,
  fxParticleSvg,
  particleCount = 5,
  triggerKey,
  className = '',
  children,
}: DunhuangPlayGlowProps) {
  const vectors = PLAY_GLOW_VECTORS.slice(0, Math.min(5, Math.max(3, particleCount)));
  return (
    <div
      key={triggerKey}
      className={`dh-fx-playglow ${className}`.trim()}
      style={dunhuangAccentStyle(accentColor)}
    >
      <span className="dh-fx-playglow-halo" aria-hidden="true" />
      {children}
      {vectors.map((v, idx) => (
        <span
          key={idx}
          className="dh-fx-particle"
          style={
            {
              '--dx': v.dx,
              '--dy': v.dy,
              '--rot': v.rot,
              animationDelay: v.delay,
            } as FxVarStyle
          }
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: fxParticleSvg }}
        />
      ))}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// 2. revealStream（亮牌与流光）
// ═══════════════════════════════════════════════════════════════

export interface RevealCardItem {
  rank: string;
  suit: string;
  red?: boolean;
  /** 牌角挂载的简短浮标，如 "+2" / "胜" */
  badge?: string;
}

export interface DunhuangRevealStreamProps extends DunhuangFxBaseProps {
  title?: string;
  cards: readonly RevealCardItem[];
  /** 是否同步播放发牌 / 均分 / 收牌的弧线流光 */
  showStream?: boolean;
}

export function DunhuangRevealStream({
  accentColor,
  fxParticleSvg,
  title = '亮牌 · 流光',
  cards,
  showStream = true,
  triggerKey,
  className = '',
}: DunhuangRevealStreamProps) {
  return (
    <div
      key={triggerKey}
      className={`dh-fx-reveal ${className}`.trim()}
      style={dunhuangAccentStyle(accentColor)}
    >
      {showStream && (
        <svg className="dh-fx-stream-svg" viewBox="0 0 360 140" aria-hidden="true">
          <path className="dh-fx-stream-path" d="M 16 108 Q 180 -8 344 102" />
          <path
            className="dh-fx-stream-path"
            d="M 28 36 Q 180 132 332 34"
            style={{ animationDelay: '120ms', strokeWidth: 1.2, opacity: 0.72 }}
          />
        </svg>
      )}
      <div className="dh-fx-reveal-frame">
        {cards.map((c, idx) => (
          <div key={idx} className={`dh-fx-reveal-card ${c.red ? 'is-red' : ''}`}>
            <span className="dh-fx-reveal-rank">{c.rank}</span>
            <span className="dh-fx-reveal-suit">{c.suit}</span>
            {c.badge && <em className="dh-fx-reveal-badge">{c.badge}</em>}
          </div>
        ))}
        <span
          className="dh-fx-particle"
          style={{ '--dx': '-64px', '--dy': '-28px', '--rot': '-20deg' } as FxVarStyle}
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: fxParticleSvg }}
        />
        <span
          className="dh-fx-particle"
          style={{ '--dx': '66px', '--dy': '-26px', '--rot': '20deg', animationDelay: '90ms' } as FxVarStyle}
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: fxParticleSvg }}
        />
      </div>
      {title && <span className="dh-fx-reveal-title">{title}</span>}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// 3. judgeMask（判定与印记）
// ═══════════════════════════════════════════════════════════════

export type JudgeMaskMode = 'judge' | 'mask' | 'banish';

export interface DunhuangJudgeMaskProps extends DunhuangFxBaseProps {
  mode: JudgeMaskMode;
  /** judge 模式的判定结果文案，如 "判定命中 · ♠K" */
  judgeLabel?: string;
  judgeSub?: string;
  /** mask 模式的状态标签，如 "石化" / "见习" */
  statusLabel?: string;
  /** mask 模式叠加暗纹 SVG（优先取皮肤的 maskPatternSvg） */
  maskPatternSvg?: string;
}

const BANISH_SHARDS = [
  { dx: '-54px', dy: '-30px', rot: '-42deg', delay: '0ms' },
  { dx: '56px', dy: '-26px', rot: '48deg', delay: '30ms' },
  { dx: '-42px', dy: '38px', rot: '-64deg', delay: '60ms' },
  { dx: '46px', dy: '36px', rot: '58deg', delay: '80ms' },
  { dx: '0px', dy: '-56px', rot: '18deg', delay: '45ms' },
  { dx: '2px', dy: '52px', rot: '-24deg', delay: '95ms' },
] as const;

export function DunhuangJudgeMask({
  accentColor,
  fxParticleSvg,
  mode,
  judgeLabel = '壁画判定 · 生效',
  judgeSub = '♠K 命中',
  statusLabel = '石化',
  maskPatternSvg,
  triggerKey,
  className = '',
}: DunhuangJudgeMaskProps) {
  return (
    <div
      key={triggerKey}
      className={`dh-fx-judge ${className}`.trim()}
      style={dunhuangAccentStyle(accentColor)}
    >
      {mode === 'judge' && (
        <div className="dh-fx-judge-box">
          <span className="dh-fx-judge-label">{judgeLabel}</span>
          {judgeSub && <span className="dh-fx-judge-sub">{judgeSub}</span>}
          <span
            className="dh-fx-particle"
            style={{ '--dx': '-58px', '--dy': '-22px', '--rot': '-16deg' } as FxVarStyle}
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: fxParticleSvg }}
          />
          <span
            className="dh-fx-particle"
            style={{ '--dx': '58px', '--dy': '-20px', '--rot': '16deg', animationDelay: '70ms' } as FxVarStyle}
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: fxParticleSvg }}
          />
        </div>
      )}

      {mode === 'mask' && (
        <div className="dh-fx-status-mask">
          {maskPatternSvg && (
            <div
              className="dh-fx-status-pattern"
              aria-hidden="true"
              dangerouslySetInnerHTML={{ __html: maskPatternSvg }}
            />
          )}
          <span className="dh-fx-status-pill">{statusLabel}</span>
        </div>
      )}

      {mode === 'banish' && (
        <div className="dh-fx-banish">
          <span className="dh-fx-banish-ring" aria-hidden="true" />
          <span className="dh-fx-status-pill">驱逐消散</span>
          {BANISH_SHARDS.map((s, idx) => (
            <span
              key={idx}
              className="dh-fx-banish-shard"
              style={
                {
                  '--dx': s.dx,
                  '--dy': s.dy,
                  '--rot': s.rot,
                  animationDelay: s.delay,
                } as FxVarStyle
              }
              aria-hidden="true"
            />
          ))}
          <span
            className="dh-fx-particle"
            style={{ '--dx': '-60px', '--dy': '-36px', '--rot': '-30deg' } as FxVarStyle}
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: fxParticleSvg }}
          />
          <span
            className="dh-fx-particle"
            style={{ '--dx': '62px', '--dy': '-32px', '--rot': '30deg', animationDelay: '60ms' } as FxVarStyle}
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: fxParticleSvg }}
          />
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// 4. tokenLink（标记与连线）
// ═══════════════════════════════════════════════════════════════

export interface DunhuangTokenBadgeProps {
  accentColor: string;
  fxParticleSvg: string;
  tokenName: string;
  stacks: number;
  className?: string;
}

/** 角色头像旁的圆形敦煌纹章徽章 */
export function DunhuangTokenBadge({
  accentColor,
  fxParticleSvg,
  tokenName,
  stacks,
  className = '',
}: DunhuangTokenBadgeProps) {
  return (
    <span
      className={`dh-fx-token-badge ${className}`.trim()}
      style={dunhuangAccentStyle(accentColor)}
    >
      <span
        className="dh-fx-token-icon"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: fxParticleSvg }}
      />
      <span>{tokenName}</span>
      <em className="dh-fx-token-stacks">×{stacks}</em>
    </span>
  );
}

export interface DunhuangTokenLinkProps extends DunhuangFxBaseProps {
  tokenName: string;
  stacks: number;
  /** 是否同时绘制双方之间的弧线脉冲（换牌 / 指定重铸） */
  showLinkArc?: boolean;
  fromLabel?: string;
  toLabel?: string;
}

export function DunhuangTokenLink({
  accentColor,
  fxParticleSvg,
  tokenName,
  stacks,
  showLinkArc = true,
  fromLabel = '发动者',
  toLabel = '目标',
  triggerKey,
  className = '',
}: DunhuangTokenLinkProps) {
  return (
    <div
      key={triggerKey}
      className={`dh-fx-reveal ${className}`.trim()}
      style={{ ...dunhuangAccentStyle(accentColor), width: '100%', maxWidth: 320 }}
    >
      <DunhuangTokenBadge
        accentColor={accentColor}
        fxParticleSvg={fxParticleSvg}
        tokenName={tokenName}
        stacks={stacks}
      />
      {showLinkArc && (
        <svg className="dh-fx-link-svg" viewBox="0 0 300 84" aria-hidden="true">
          <path className="dh-fx-link-arc" d="M 30 62 Q 150 2 270 62" />
          <path
            className="dh-fx-link-arc"
            d="M 30 62 Q 150 22 270 62"
            style={{ animationDelay: '110ms', opacity: 0.55, strokeWidth: 1.1 }}
          />
          <circle className="dh-fx-link-node" cx="30" cy="62" r="4.5" />
          <circle className="dh-fx-link-node" cx="270" cy="62" r="4.5" style={{ animationDelay: '160ms' }} />
          <text x="30" y="79" textAnchor="middle" fill="#5e5042" fontSize="11" fontWeight="600">
            {fromLabel}
          </text>
          <text x="270" y="79" textAnchor="middle" fill="#5e5042" fontSize="11" fontWeight="600">
            {toLabel}
          </text>
        </svg>
      )}
    </div>
  );
}
