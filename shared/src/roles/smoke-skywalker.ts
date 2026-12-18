// 角色：烟·杰杰（JJ.I，首席杰杰一世的第三形态）—— 双技能【烟雾】+【皇权】。
// 【烟雾】：初始 2X 次，轮到自己接牌时声称「要得起/要不起」让上一位出牌者猜真假。
//   猜错 → 【皇权】次数 +1；猜对且要不起 → 摸 1 张（随后自动过牌）；猜对且要得起 → 交出常规最大响应整手牌（仍由自己决定出牌或过）。
// 【皇权】：初始 1 次，将 1 张或多张同点数 J/Q/K/A 当作「大于 2、小于无穷大」的皇权单/对/炸打出（不可收尾获胜）；
//   每以此法成功夺得一次牌权，【烟雾】次数 +1。
import { isRank, type Card } from '../cards';
import { canBeat, makeImperialCombo, type Combo } from '../engine/combos';
import { createSmokeState, handleSmokeAction, type SmokeSharedState } from '../engine/smokeHelper';
import type { HookContext, RoleDef } from './types';

/** 枚举烟·杰杰当前能用【皇权】合法压过桌面的组合（需剩余皇权次数 > 0 且不可收尾获胜） */
function listImperialPlayable(ctx: HookContext, st: SmokeSkywalkerState): Combo[] {
  const table = ctx.game.table();
  const hand = ctx.self.hand;
  if (!table || st.skill2Remaining <= 0 || hand.length < 2) return [];
  const byRank = new Map<number, Card[]>();
  for (const c of hand) {
    if (isRank(c.rank) && c.rank >= 11 && c.rank <= 14) {
      const arr = byRank.get(c.rank) ?? [];
      arr.push(c);
      byRank.set(c.rank, arr);
    }
  }
  const rev = ctx.game.orderReversed();
  const out: Combo[] = [];
  for (const cards of byRank.values()) {
    const maxLen = Math.min(cards.length, hand.length - 1, ctx.game.cfg.bomb.maxSize);
    for (let n = 1; n <= maxLen; n++) {
      const combo = makeImperialCombo(cards.slice(0, n), ctx.game.cfg);
      if (combo && canBeat(combo, table, ctx.game.cfg, rev)) out.push(combo);
    }
  }
  return out;
}

interface SmokeSkywalkerState extends SmokeSharedState {
  imperialPending: boolean;
}

const smokeSkywalker: RoleDef = {
  id: 'smoke-skywalker',
  name: '烟·杰杰',
  skills: [
    {
      id: 'yan-wu',
      name: '烟雾',
      description:
        '初始 2X 次，轮到接牌时可声称「要得起/要不起」让上家猜真假：猜错则【皇权】+1 次；猜对且要不起摸 1 张并自动过牌；猜对且要得起交出最大响应牌。',
      remaining: (s) => (s as SmokeSkywalkerState).smokeRemaining,
    },
    {
      id: 'huang-quan',
      name: '皇权',
      description:
        '初始 1 次，将同点数 J/Q/K/A 当作大于 2、小于无穷大的牌打出（可单/对/炸，不可压无穷大，不可收尾获胜）；每以此法夺得牌权，【烟雾】+1 次。',
      remaining: (s) => (s as SmokeSkywalkerState).skill2Remaining,
    },
  ],
  setup(ctx): SmokeSkywalkerState {
    return {
      ...createSmokeState(ctx.game.players().length, 1),
      imperialPending: false,
    };
  },
  skillActions: [
    {
      skillId: 'yan-wu',
      when: 'following',
      label: '烟雾',
      remaining: (s) => (s as SmokeSkywalkerState).smokeRemaining,
      visible: (s) => !(s as SmokeSkywalkerState).smokeUsedThisTurn,
    },
    {
      skillId: 'huang-quan',
      when: 'myTurn',
      label: '皇权',
      remaining: (s) => (s as SmokeSkywalkerState).skill2Remaining,
    },
  ],
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as SmokeSkywalkerState;
      st.smokeUsedThisTurn = false;
      st.smokePending = null;
      st.imperialPending = false;
    },
    onTurnStart(ctx) {
      const st = ctx.state as SmokeSkywalkerState;
      st.smokeUsedThisTurn = false;
      st.smokePending = null;
      st.imperialPending = false;
    },
    afterPlay(ctx) {
      if (ctx.game.roundLastPlayerId() === ctx.self.id) {
        (ctx.state as SmokeSkywalkerState).smokeUsedThisTurn = false;
      }
    },
    onPass(ctx) {
      if (ctx.game.turnPlayerId() === ctx.self.id) {
        (ctx.state as SmokeSkywalkerState).smokeUsedThisTurn = false;
      }
    },
    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as SmokeSkywalkerState;
      if (lastPlayerId === ctx.self.id && ctx.game.lastPlayWasImperial()) {
        st.smokeRemaining++;
        ctx.game.announce(
          'smoke-skywalker',
          'huang-quan',
          `【皇权】成功夺得牌权！【烟雾】使用次数 +1（现剩 ${st.smokeRemaining}）`,
        );
      }
    },
    onSkillAction(ctx, req) {
      const st = ctx.state as SmokeSkywalkerState;
      if (req.skillId === 'yan-wu') {
        return handleSmokeAction(ctx, st, 'smoke-skywalker', '【皇权】', () => listImperialPlayable(ctx, st));
      }
      if (req.skillId !== 'huang-quan') return { ok: false, reason: '未知技能' };

      // 皇权阶段 1：支持先选手牌直接点【皇权】打出；未预选或预选不合法则弹 pickCards
      if (!ctx.answer) {
        if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '当前未轮到你' };
        if (st.skill2Remaining <= 0) return { ok: false, reason: '【皇权】次数已用尽' };
        if (ctx.self.hand.length < 2) return { ok: false, reason: '【皇权】不能用来收尾获胜（至少留 1 张牌）' };
        const eligible = ctx.self.hand.filter((c) => isRank(c.rank) && c.rank >= 11 && c.rank <= 14);
        if (eligible.length === 0) return { ok: false, reason: '手中没有 J/Q/K/A' };

        if (req.cardIds && req.cardIds.length > 0 && !st.imperialPending) {
          const picked = ctx.self.hand.filter((c) => req.cardIds!.includes(c.id));
          if (picked.length > 0 && picked.length < ctx.self.hand.length) {
            const combo = makeImperialCombo(picked, ctx.game.cfg);
            if (
              combo &&
              canBeat(combo, ctx.game.table(), ctx.game.cfg, ctx.game.orderReversed()) &&
              !ctx.game.playBanned(ctx.self.id) &&
              !(ctx.game.table() && ctx.game.isBaby(ctx.self.id) && ctx.game.tableOwnerId() !== ctx.self.id && ctx.game.playGateBlocked(ctx.self.id))
            ) {
              st.skill2Remaining--;
              ctx.game.announce('smoke-skywalker', 'huang-quan', `【皇权】打出 ${combo.label}！`, { banner: true });
              ctx.game.playImperialCombo(combo);
              return { ok: true };
            }
          }
        }

        st.imperialPending = true;
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: '【皇权】选择 1 张或多张同点数 J/Q/K/A 当作皇权牌打出（不可收尾获胜）',
            cards: [...eligible],
            min: 1,
            max: Math.min(ctx.self.hand.length - 1, ctx.game.cfg.bomb.maxSize),
          },
        };
      }

      // 皇权阶段 2：校验并打出
      st.imperialPending = false;
      if (ctx.answer.choice === 'decline' || !ctx.answer.cardIds?.length) return { ok: true };
      const picked = ctx.self.hand.filter((c) => ctx.answer!.cardIds!.includes(c.id));
      if (picked.length === 0) return { ok: true };
      if (picked.length >= ctx.self.hand.length) {
        return { ok: false, reason: '【皇权】不能用来收尾获胜' };
      }
      const combo = makeImperialCombo(picked, ctx.game.cfg);
      if (!combo) {
        return { ok: false, reason: '【皇权】只能选择同点数的 J/Q/K/A 组成单张、对子或炸弹' };
      }
      if (!canBeat(combo, ctx.game.table(), ctx.game.cfg, ctx.game.orderReversed())) {
        return { ok: false, reason: '【皇权】当前牌型无法压过桌面牌（无法压无穷大牌型或更大炸弹）' };
      }
      if (ctx.game.playBanned(ctx.self.id)) {
        return { ok: false, reason: '【皇权】当前处于禁出状态，无法发动' };
      }
      if (ctx.game.table() && ctx.game.isBaby(ctx.self.id) && ctx.game.tableOwnerId() !== ctx.self.id) {
        // 宝贝限制：不能响应组长（由引擎 playImperialCombo 校验，此处用 playGateBlocked 兜底更精确）
        const gateReason = ctx.game.playGateBlocked(ctx.self.id);
        if (gateReason) return { ok: false, reason: gateReason };
      }
      st.skill2Remaining--;
      ctx.game.announce('smoke-skywalker', 'huang-quan', `【皇权】打出 ${combo.label}！`, { banner: true });
      ctx.game.playImperialCombo(combo);
      return { ok: true };
    },
  },
};

export default smokeSkywalker;
