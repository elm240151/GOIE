// 角色：虚假的天空行者 —— 双技能【蛋神】+【仁德】（25-35.txt 第 33 号）。
// 【蛋神】Q 点数视作无穷（单 Q 压一切单牌、对 Q 压一切对子）；最后一张手牌不可为单 Q / 对 Q；
//         你的 2 可以被他人用 3 响应（单 2 被单 3、对 2 被对 3，2026-10-07 首席【仁德】的口径）。
// 【仁德】每局游戏限 2X 次（X = 游戏人数）：自己回合内点按钮发动，摸两张牌，并选择一名玩家随机抽取你的两张手牌
//         （2026-12-07 用户确认：先摸两张，净 +0；由你指定的人从你手里随机抽走 2 张）。
// 实现说明：蛋神判定与首席 杰杰一世（shared/src/roles/skywalker.ts）完全一致，直接沿用同一套条件。
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface RenDeState {
  /** 本局已使用次数（上限 2 × 人数） */
  used: number;
  /** 多阶段询问：target = 等「选一名玩家」；blindPick = 等目标从自己手牌背面盲抽 */
  stage: 'idle' | 'target' | 'blindPick';
  /** 盲抽阶段的目标玩家 */
  targetId: string | null;
}

const falseSkywalker: RoleDef = {
  id: 'false-skywalker',
  seatOrder: 33,
  name: '虚假的天空行者',
  skills: [
    {
      id: 'dan-shen',
      name: '蛋神',
      description:
        'Q 的点数视作无穷：你的单 Q 可以压任何单牌、对 Q 可以压任何对子；你最后一张手牌不可为单 Q / 对 Q；你的 2 可以被他人用 3 响应。',
    },
    {
      id: 'ren-de',
      name: '仁德',
      description:
        '每局限 2 × 人数 次：自己回合内点技能按钮发动，摸两张牌，并选择一名玩家，由他从你手牌背面盲抽两张手牌。',
      remaining: (state, playerCount) => 2 * playerCount - (state as RenDeState).used,
    },
  ],
  // 主动技：仁德做成按钮（发光 → 点了再确认），不再在自己回合开始自动弹框（2026-12-07 用户要求）
  skillActions: [{ skillId: 'ren-de', when: 'myTurn', label: '仁德' }],
  setup(): RenDeState {
    return { used: 0, stage: 'idle', targetId: null };
  },
  hooks: {
    beforePlay(ctx, proposed) {
      const { combo, table } = proposed;
      const mine = ctx.game.turnPlayerId() === ctx.self.id;
      // 【蛋神】2 可被 3 响应（任何人的 2；单/对同型）
      if (
        !mine &&
        table &&
        table.type === combo.type &&
        (combo.type === 'single' || combo.type === 'pair') &&
        table.rank === 15 &&
        combo.rank === 3
      ) {
        ctx.game.announce('false-skywalker', 'dan-shen', '【蛋神】3 可响应 2！');
        return { ok: true, allowAnyway: true };
      }
      if (!mine) {
        // 【蛋神】Q 点数视作无穷：自己的单 Q / 对 Q 打出后无人能压（含 2 与炸弹）——2026-12-07 用户定稿
        if (
          ctx.game.tableOwnerId() === ctx.self.id &&
          table &&
          (table.type === 'single' || table.type === 'pair') &&
          table.rank === 12
        ) {
          return { ok: false, reason: '【蛋神】Q 视作无穷，无法被压' };
        }
        return;
      }
      // 【蛋神】最后一张手牌不可为 Q（只针对单 Q / 对 Q 收尾）
      if (
        combo.cards.length === ctx.self.hand.length &&
        (combo.type === 'single' || combo.type === 'pair') &&
        combo.rank === 12
      ) {
        return { ok: false, reason: '【蛋神】最后一张手牌不可为 Q' };
      }
      // 【蛋神】单 Q 压一切单牌、对 Q 压一切对子
      if (table && combo.type === table.type && (combo.type === 'single' || combo.type === 'pair') && combo.rank === 12) {
        ctx.game.announce('false-skywalker', 'dan-shen', '【蛋神】Q 压一切！');
        return { ok: true, allowAnyway: true };
      }
    },

    onSkillAction(ctx, req) {
      if (req.skillId !== 'ren-de') return;
      const st = ctx.state as RenDeState;
      const limit = 2 * ctx.game.players().length;
      if (st.used >= limit) return { ok: false, reason: '【仁德】本局已经用完了' };
      const answer = ctx.answer;
      // 第三阶段：目标从虚假的天空行者手牌背面盲抽 2 张
      if (st.stage === 'blindPick') {
        const target = st.targetId;
        st.stage = 'idle';
        st.targetId = null;
        if (!target || ctx.game.eliminated(target)) return;
        const selfHand = ctx.game.handOf(ctx.self.id);
        const takeN = Math.min(2, selfHand.length);
        if (takeN === 0) return;
        const pickedIds = (answer?.cardIds ?? []).filter((id) => selfHand.some((c) => c.id === id));
        const cards =
          pickedIds.length >= takeN
            ? pickedIds.slice(0, takeN).map((id) => selfHand.find((c) => c.id === id)!)
            : selfHand.slice(0, takeN);
        const ids = cards.map((c) => c.id);
        ctx.game.giveFrom(ctx.self.id, ids);
        ctx.game.giveTo(target, cards);
        const targetName = ctx.game.players().find((p) => p.id === target)?.name ?? target;
        ctx.game.announce('false-skywalker', 'ren-de', `【仁德】${targetName} 从你手牌背面盲抽了 ${cards.length} 张`);
        return;
      }
      // 第二阶段：已选好目标 → 复核目标合法性后摸两张并请目标看牌背盲抽 2 张（防止选人阶段弃权白嫖 2 牌）
      if (st.stage === 'target') {
        st.stage = 'idle';
        const target = answer?.targetPlayerId ?? answer?.choice;
        if (!target || target === 'decline' || !ctx.game.canTarget(ctx.self.id, target)) return;
        st.used++;
        ctx.game.draw(ctx.self.id, 2);
        if (ctx.game.phase() !== 'playing' || ctx.game.eliminated(ctx.self.id)) return;
        const selfHand = ctx.game.handOf(ctx.self.id);
        const takeN = Math.min(2, selfHand.length);
        if (takeN === 0) return;
        st.stage = 'blindPick';
        st.targetId = target;
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            askPlayerId: target,
            prompt: `【仁德】请从 ${ctx.self.name} 的手牌背面盲抽 ${takeN} 张`,
            cards: [...selfHand],
            min: takeN,
            max: takeN,
            hidden: true,
            declineAllowed: false,
            timeoutMs: ASK_TIMEOUT.NORMAL,
          },
        };
      }
      // 第一阶段：要不要发动
      if (!answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【仁德】？（摸两张，再由你指定的人从你手牌背面盲抽两张；本局还可发动 ${limit - st.used} 次）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (answer.choice !== 'yes') return;
      const targets = ctx.game.eligibleTargets(ctx.self.id);
      if (targets.length === 0) return;
      st.stage = 'target';
      return {
        ok: true,
        ask: {
          kind: 'pickTarget',
          prompt: '选择一名玩家，由他从你手牌背面盲抽两张手牌',
          targetCandidates: targets,
          declineAllowed: true,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },
  },
};

export default falseSkywalker;
