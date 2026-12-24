// 角色：支枢 Pivot（群星署 · 女同学）
// 【微面】出牌时可同时打出一组明牌与一组暗牌（合计张数 < 手牌总数）；明牌被他人响应时立刻翻开暗牌，从该响应者开始继续接此暗牌。
// 【看破】锁定技：暗牌未被成功响应则收回手牌；明牌与暗牌均被响应则摸 1 张牌。
import { canBeat } from '../engine/combos';
import type { RoleDef } from './types';

interface PivotState {
  flow: {
    stage: 'ming' | 'an';
    mingIds: number[];
  } | null;
}

const pivot: RoleDef = {
  id: 'pivot',
  name: '支枢',
  skills: [
    {
      id: 'wei-mian',
      name: '微面',
      description:
        '出牌时可打出一组明牌并扣置一组暗牌（合计少于手牌总数）。明牌被他人响应时立刻翻开暗牌，从该响应者开始继续接此暗牌。',
    },
    {
      id: 'kan-po',
      name: '看破',
      locked: true,
      description: '锁定技。你的暗牌若未被成功响应则收回；你的明牌与暗牌若均被响应则摸 1 张牌。',
    },
  ],
  skillActions: [
    {
      skillId: 'wei-mian',
      when: 'myTurn',
      label: '微面',
    },
  ],
  setup(): PivotState {
    return { flow: null };
  },
  hooks: {
    onSkillAction(ctx, req) {
      if (req.skillId !== 'wei-mian') return;
      const st = ctx.state as PivotState;
      if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '当前未轮到你' };
      const blocked = ctx.game.playGateBlocked(ctx.self.id);
      if (blocked) return { ok: false, reason: blocked };
      const hand = [...ctx.self.hand];

      if (!st.flow) {
        if (hand.length < 3) return { ok: false, reason: '手牌不足 3 张，无法同时打出明牌与暗牌（须至少留 1 张）' };
        // 支持先选好明牌再点【微面】按钮：校验通过则直接进入第 2 步选暗牌
        if (req.cardIds && req.cardIds.length > 0) {
          const preMing = hand.filter((c) => req.cardIds!.includes(c.id));
          const preCombo = preMing.length > 0 ? ctx.game.parseComboForSelf(preMing) : null;
          const rev = ctx.game.orderReversed();
          if (
            preCombo !== null &&
            preMing.length <= hand.length - 2 &&
            canBeat(preCombo, ctx.game.table(), ctx.game.cfg, rev)
          ) {
            const mingSet = new Set(preMing.map((c) => c.id));
            const remaining = hand.filter((c) => !mingSet.has(c.id));
            st.flow = { stage: 'an', mingIds: [...mingSet] };
            return {
              ok: true,
              ask: {
                kind: 'pickCards',
                prompt: `【微面】已选明牌「${preCombo.label}」，请选择扣置的【暗牌】（任意合法牌型，至少留 1 张手牌）`,
                cards: remaining,
                min: 1,
                max: remaining.length - 1,
                declineAllowed: true,
              },
            };
          }
        }
        st.flow = { stage: 'ming', mingIds: [] };
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: '【微面】第 1 步：请选择要打出的【明牌】（须合法且能压桌面）',
            cards: hand,
            min: 1,
            max: hand.length - 2,
            declineAllowed: true,
          },
        };
      }

      const flow = st.flow;
      if (ctx.answer?.choice === 'decline') {
        st.flow = null;
        return { ok: true };
      }

      if (flow.stage === 'ming') {
        const ids = ctx.answer?.cardIds ?? [];
        const mingCards = hand.filter((c) => ids.includes(c.id));
        const mingCombo = mingCards.length > 0 ? ctx.game.parseComboForSelf(mingCards) : null;
        const rev = ctx.game.orderReversed();
        const valid =
          mingCombo !== null &&
          mingCards.length <= hand.length - 2 &&
          canBeat(mingCombo, ctx.game.table(), ctx.game.cfg, rev);
        if (!valid) {
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: '【微面】明牌不合法或压不过桌面，请重选【明牌】（至少留 2 张用于暗牌与手牌）',
              cards: hand,
              min: 1,
              max: hand.length - 2,
              declineAllowed: true,
            },
          };
        }
        const mingSet = new Set(mingCards.map((c) => c.id));
        const remaining = hand.filter((c) => !mingSet.has(c.id));
        flow.mingIds = [...mingSet];
        flow.stage = 'an';
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【微面】第 2 步：请选择扣置的【暗牌】（任意合法牌型，至少留 1 张手牌）`,
            cards: remaining,
            min: 1,
            max: remaining.length - 1,
            declineAllowed: true,
          },
        };
      }

      if (flow.stage === 'an') {
        const mingSet = new Set(flow.mingIds);
        const remaining = hand.filter((c) => !mingSet.has(c.id));
        const ids = ctx.answer?.cardIds ?? [];
        const anCards = remaining.filter((c) => ids.includes(c.id));
        const anCombo = anCards.length > 0 ? ctx.game.parseComboForSelf(anCards) : null;
        const mingCards = hand.filter((c) => mingSet.has(c.id));
        const mingCombo = ctx.game.parseComboForSelf(mingCards);
        const valid =
          anCombo !== null &&
          mingCombo !== null &&
          mingCards.length + anCards.length < hand.length;
        if (!valid) {
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: '【微面】暗牌须构成合法牌型且明暗合计少于手牌总数，请重选【暗牌】',
              cards: remaining,
              min: 1,
              max: remaining.length - 1,
              declineAllowed: true,
            },
          };
        }
        st.flow = null;
        ctx.game.playPivotWeiMian(mingCombo, anCombo);
        return { ok: true };
      }

      st.flow = null;
      return { ok: true };
    },
  },
};

export default pivot;
