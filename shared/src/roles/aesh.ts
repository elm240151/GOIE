// 角色：小尘 Aesh —— 技能【涂鸦】+【球技】。
// 定稿口径（2026-12-09 用户确认）：
// ·【涂鸦】（非亡语）：当你打出的牌中有 X 种花色时（王按对发动者最有利取最大花色数），X ≥ 2 可令场上任意一名角色
//   （含自己）摸 X−1 张牌（可放弃）。
// ·【球技】（非亡语）：「非次序内应接」严格只看接牌与上桌牌的牌面关系，不看是否使用技能（无名插队/修勾狂吠等
//   顺次接牌不算非次序；2 压非 A、倒序 3 压非 4、跨型/跳点炸弹、王、首席 Q 压非 J、斜视差 0、呕哑异型等算非次序；
//   起牌与自己打出不算）。前半段令其摸 1 张无次数限制；若其因这手牌在轮末获得牌权，轮末确认发动（每局限 X 次，
//   X = 人数，弃权不消耗）→ 额外摸 X 张牌并取代其获得牌权（下一轮开始仍照常摸牌权那 1 张）。
import { maxSuitCount } from '../cards';
import type { RuleConfig } from '../config';
import { canBeat, type Combo } from '../engine/combos';
import type { RoleDef } from './types';

interface AeshState {
  /** 本局【球技】夺牌权已用次数（上限 = 游戏人数） */
  seizeUsed: number;
  /** 本轮内因非次序应接被小尘令摸 1 张的玩家；若后续被人压过则清零，轮末仍是此人则可夺权 */
  watchedActorId: string | null;
  /** 障目猜牌门控暂存 */
  gate: { skill: 'tu-ya' | 'qiu-ji'; targetId: string; drawN: number } | null;
}

/** 严格按牌面判断是否为「次序内应接」（与是否使用技能无关） */
export function isInOrderResponse(played: Combo, prev: Combo, cfg: RuleConfig, rev: boolean): boolean {
  if (played.type !== prev.type) return false;
  switch (played.type) {
    case 'single':
    case 'pair':
      return rev ? played.rank === prev.rank - 1 : played.rank === prev.rank + 1;
    case 'straight':
    case 'consecutivePairs':
      return played.cards.length === prev.cards.length && canBeat(played, prev, cfg, rev);
    case 'bomb':
      return (
        played.cards.length === prev.cards.length &&
        (rev ? played.rank === prev.rank - 1 : played.rank === prev.rank + 1)
      );
    default:
      return false;
  }
}

const aesh: RoleDef = {
  id: 'aesh',
  name: '小尘',
  skills: [
    {
      id: 'tu-ya',
      name: '涂鸦',
      description: '当你打出的牌中有 X 种花色时，你可以令场上一名角色（包括你自己）摸 X−1 张牌。',
    },
    {
      id: 'qiu-ji',
      name: '球技',
      description:
        '当他人使用非次序内应接的牌（如 2 压非 A、炸弹、王、非顺次技能接牌等）时，可令其摸 1 张（无次数限制）；每局限 X 次（X 为人数），若其因此获得牌权，可确认额外摸 X 张牌并取代其获得牌权。',
      remaining: (state, n) => Math.max(0, n - ((state as AeshState | undefined)?.seizeUsed ?? 0)),
    },
  ],
  setup(): AeshState {
    return { seizeUsed: 0, watchedActorId: null, gate: null };
  },
  hooks: {
    afterPlay(ctx, played) {
      const st = ctx.state as AeshState;
      const actorId = ctx.game.roundLastPlayerId();

      // 障目猜牌续跑
      if (st.gate) {
        const { skill, targetId, drawN } = st.gate;
        const finish = () => {
          st.gate = null;
          if (ctx.game.bpProtected(targetId) || ctx.game.isPetrified(targetId)) {
            ctx.game.announce(aesh.id, skill, '目标受保护，技能无效');
            return { ok: true as const };
          }
          ctx.game.draw(targetId, drawN);
          const name = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
          if (skill === 'qiu-ji') {
            st.watchedActorId = targetId;
            ctx.game.announce(aesh.id, 'qiu-ji', `${ctx.self.name} 对 ${name} 发动【球技】，令其摸 1 张牌`);
          } else {
            ctx.game.announce(aesh.id, 'tu-ya', `${ctx.self.name} 发动【涂鸦】，令 ${name} 摸 ${drawN} 张牌`);
          }
          return { ok: true as const };
        };
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, skill, finish);
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        return finish();
      }

      // 有人新出牌覆盖桌面时，旧的非次序牌权追踪失效（仅在首次进入本手 afterPlay 时清理，回答重跑不动）
      if (!ctx.answer && st.watchedActorId) {
        st.watchedActorId = null;
      }

      // 分支一：自己出牌 → 【涂鸦】
      if (actorId === ctx.self.id) {
        const suits = maxSuitCount(played.cards);
        if (suits < 2) return;
        const drawN = suits - 1;
        const candidates = ctx.game
          .players()
          .filter(
            (p) =>
              !ctx.game.eliminated(p.id) &&
              !ctx.game.isPetrified(p.id) &&
              !ctx.game.isAsleep(p.id) &&
              (p.id === ctx.self.id || !ctx.game.bpProtected(p.id)),
          )
          .map((p) => p.id);
        if (candidates.length === 0) return;

        const a = ctx.answer;
        if (!a) {
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              targetCandidates: candidates,
              declineAllowed: true,
              prompt: `【涂鸦】打出了 ${suits} 种花色：选择一名角色（含自己）摸 ${drawN} 张牌（放弃则不发动）`,
            },
          };
        }
        if (a.choice === 'decline' || !a.targetPlayerId) return;
        if (!candidates.includes(a.targetPlayerId)) return;

        const targetId = a.targetPlayerId;
        const finishTuYa = () => {
          st.gate = null;
          ctx.game.draw(targetId, drawN);
          const name = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
          ctx.game.announce(aesh.id, 'tu-ya', `${ctx.self.name} 发动【涂鸦】，令 ${name} 摸 ${drawN} 张牌`);
          return { ok: true as const };
        };
        if (targetId !== ctx.self.id) {
          st.gate = { skill: 'tu-ya', targetId, drawN };
          const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'tu-ya', finishTuYa);
          if (g) {
            if (st.gate && !('ask' in g)) st.gate = null;
            return g;
          }
        }
        return finishTuYa();
      }

      // 分支二：他人应接非次序牌 → 【球技】令其摸 1 张
      const prev = ctx.game.prevTable();
      if (!prev || !actorId || actorId === ctx.self.id) return;
      if (isInOrderResponse(played, prev, ctx.game.cfg, ctx.game.lastPlayOrderReversed())) return;
      if (ctx.game.bpProtected(actorId) || ctx.game.isPetrified(actorId)) return;

      const a = ctx.answer;
      const actorName = ctx.game.players().find((p) => p.id === actorId)?.name ?? actorId;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【球技】？${actorName} 打出了非次序应接「${played.label}」，令其摸 1 张牌`,
          },
        };
      }
      if (a.choice !== 'yes') return;

      const finishQiuJi = () => {
        st.gate = null;
        ctx.game.draw(actorId, 1);
        st.watchedActorId = actorId;
        ctx.game.announce(aesh.id, 'qiu-ji', `${ctx.self.name} 对 ${actorName} 发动【球技】，令其摸 1 张牌`);
        return { ok: true as const };
      };
      st.gate = { skill: 'qiu-ji', targetId: actorId, drawN: 1 };
      const g = ctx.game.zhangMuCheck(ctx.self.id, actorId, 'qiu-ji', finishQiuJi);
      if (g) {
        if (st.gate && !('ask' in g)) st.gate = null;
        return g;
      }
      return finishQiuJi();
    },

    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as AeshState;
      const watched = st.watchedActorId;
      const x = ctx.game.players().length;
      const left = x - st.seizeUsed;
      if (!watched || watched !== lastPlayerId || left <= 0) {
        st.watchedActorId = null;
        return;
      }

      const a = ctx.answer;
      if (!a) {
        const name = ctx.game.players().find((p) => p.id === watched)?.name ?? watched;
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【球技】（剩 ${left} 次）？${name} 因非次序牌获得牌权，可额外摸 ${x} 张并取代其获得牌权`,
          },
        };
      }
      st.watchedActorId = null;
      if (a.choice !== 'yes') return;

      st.seizeUsed++;
      ctx.game.draw(ctx.self.id, x);
      ctx.game.forceNextLeader(ctx.self.id);
      ctx.game.announce(
        aesh.id,
        'qiu-ji',
        `${ctx.self.name} 发动【球技】！额外摸 ${x} 张牌并取代获得下一轮牌权！`,
        { banner: true },
      );
      return { ok: true };
    },
  },
};

export default aesh;
