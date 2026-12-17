// 角色：南丁格尔 ToTo —— 技能【锁喉】+【冲拳】。
// 定稿口径（2026-12-09 用户确认）：
// ·【锁喉】每局游戏限 X 次（X = 游戏人数，弃权不消耗）：每轮开始摸牌前（onRoundStart）可指定一名其他玩家本轮不得出牌
//   （仅禁出，不免疫别人技能）；不能选自己，不能连续两次锁喉同一人；若锁喉牌权拥有者，牌权与摸牌顺延至下一位可出牌的人。
// ·【冲拳】整局游戏限 1 次（全局计），且只能对曾被你锁喉过的角色发动：当你打出的牌与对方桌面同牌型同张数、点数更大
//   （倒序更小）但正常规则压不过时，弹出确认询问；确认则消耗机会并 allowAnyway 放行。
import { canBeat } from '../engine/combos';
import { ASK_TIMEOUT } from './skillTiming';
import type { RoleDef } from './types';

interface TotoState {
  chokeUsed: number;
  lastChokedId: string | null;
  chokedIds: string[];
  punchUsed: boolean;
  /** 障目猜牌门控暂存目标 */
  gateTarget: string | null;
}

const SAME_TYPE_PUNCH = new Set(['single', 'pair', 'straight', 'consecutivePairs', 'bomb']);

const toto: RoleDef = {
  id: 'toto',
  name: '南丁格尔',
  skills: [
    {
      id: 'suo-hou',
      name: '锁喉',
      description:
        '每局游戏限 X 次（X 为人数）：每轮开始前可指定一名其他玩家本回合不得出牌，不能连续两次锁喉同一人；若锁喉牌权拥有者，牌权与摸牌顺延至下一位可出牌的人。',
      remaining: (state, n) => Math.max(0, n - ((state as TotoState | undefined)?.chokeUsed ?? 0)),
    },
    {
      id: 'chong-quan',
      name: '冲拳',
      description:
        '每局限 1 次：只能对被你锁喉过的角色发动，出牌时可确认打出任意点数更大（倒序更小）的同牌型同张数手牌压制。',
      remaining: (state) => ((state as TotoState | undefined)?.punchUsed ? 0 : 1),
    },
  ],
  setup(): TotoState {
    return { chokeUsed: 0, lastChokedId: null, chokedIds: [], punchUsed: false, gateTarget: null };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as TotoState;
      const limit = ctx.game.players().length;
      const left = limit - st.chokeUsed;
      if (left <= 0) return;

      const finishChoke = (targetId: string) => {
        st.gateTarget = null;
        if (ctx.game.bpProtected(targetId)) {
          ctx.game.announce(toto.id, 'suo-hou', '目标受【血压】保护，【锁喉】无效');
          return { ok: true as const };
        }
        st.chokeUsed++;
        st.lastChokedId = targetId;
        if (!st.chokedIds.includes(targetId)) st.chokedIds.push(targetId);
        const wasLeader = targetId === ctx.game.roundLeaderId();
        ctx.game.banPlayOnlyThisRound(targetId, {
          roleId: 'toto',
          skillId: 'suo-hou',
          skillName: '锁喉',
          badgeLabel: '锁喉',
        });
        const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
        ctx.game.announce(
          toto.id,
          'suo-hou',
          wasLeader
            ? `${ctx.self.name} 锁喉 ${targetName}（本回合不得出牌），牌权顺延至下一位可出牌的玩家`
            : `${ctx.self.name} 锁喉 ${targetName}，其本回合不得出牌`,
        );
        return { ok: true as const };
      };

      // 障目猜牌续跑
      if (st.gateTarget) {
        const targetId = st.gateTarget;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'suo-hou', () => finishChoke(targetId));
        if (g) {
          if (st.gateTarget && !('ask' in g)) st.gateTarget = null;
          return g;
        }
        return finishChoke(targetId);
      }

      const candidates = ctx.game
        .players()
        .filter(
          (p) =>
            p.id !== ctx.self.id &&
            !ctx.game.eliminated(p.id) &&
            !ctx.game.isPetrified(p.id) &&
            !ctx.game.isAsleep(p.id) &&
            !ctx.game.bpProtected(p.id) &&
            p.id !== st.lastChokedId,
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
            prompt: `【锁喉】（剩 ${left} 次）选择一名角色本回合不得出牌（放弃则不发动）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (a.choice === 'decline' || !a.targetPlayerId) return;
      if (!candidates.includes(a.targetPlayerId)) return;

      st.gateTarget = a.targetPlayerId;
      const g = ctx.game.zhangMuCheck(ctx.self.id, a.targetPlayerId, 'suo-hou', () => finishChoke(a.targetPlayerId!));
      if (g) {
        if (st.gateTarget && !('ask' in g)) st.gateTarget = null;
        return g;
      }
      return finishChoke(a.targetPlayerId);
    },

    beforePlay(ctx, proposed) {
      if (ctx.game.turnPlayerId() !== ctx.self.id) return;
      const st = ctx.state as TotoState;
      if (st.punchUsed) return;
      const table = proposed.table;
      if (!table) return;
      const ownerId = ctx.game.tableOwnerId();
      if (!ownerId || !st.chokedIds.includes(ownerId)) return;

      const rev = ctx.game.orderReversed();
      // 正常规则本来就压得过 → 不浪费整局 1 次的冲拳
      if (canBeat(proposed.combo, table, ctx.game.cfg, rev)) return;

      const c = proposed.combo;
      if (!SAME_TYPE_PUNCH.has(c.type) || c.type !== table.type) return;
      if (c.cards.length !== table.cards.length) return;
      const higher = rev ? c.rank < table.rank : c.rank > table.rank;
      if (!higher) return;

      const a = ctx.answer;
      if (!a) {
        const ownerName = ctx.game.players().find((p) => p.id === ownerId)?.name ?? ownerId;
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【冲拳】？（本局仅 1 次）以「${c.label}」直接压制 ${ownerName} 的「${table.label}」`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (a.choice !== 'yes') return;

      st.punchUsed = true;
      const ownerName = ctx.game.players().find((p) => p.id === ownerId)?.name ?? ownerId;
      ctx.game.announce(
        toto.id,
        'chong-quan',
        `${ctx.self.name} 对 ${ownerName} 发动【冲拳】，以「${c.label}」直接压制！`,
      );
      return { ok: true, allowAnyway: true };
    },
  },
};

export default toto;
