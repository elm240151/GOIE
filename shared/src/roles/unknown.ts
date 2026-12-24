// 角色：德育·常侍 Unknown —— 技能【迷雾】+【无问】。
// 定稿口径（2026-12-09 用户确认）：
// ·【迷雾】：获得牌权摸完牌进入自己起牌回合后，主动点击【迷雾】按钮发动（每轮限一次）：
//   摸 1 张牌并自选弃置 1 张手牌公开置入迷雾区（不进常规弃牌堆，全场一整回合可见，轮末进弃牌堆）；
//   本回合内任何与其花色或点数一致的牌不得打出（含常侍自己）；若弃置王，全场本回合不得出牌，直接结束本轮。
// ·【无问】（锁定技）：你的顺子视作张数等于顺子长度、点数为顺子牌序均数（3..14，A 计 14，按小数比较）的炸弹，
//   且可正常触发炸弹相关技能（如雪灾【巨石】、陈正【压腿】等）。
import { JOKER_BIG, isJoker, rankLabel } from '../cards';
import { USAGE_SCOPE, type RoleDef, type SkillUsageLimit } from './types';

const MI_WU_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface UnknownState {
  usedThisRound: boolean;
  pendingDiscard: boolean;
}

const SUIT_SYM = ['♠', '♥', '♣', '♦'] as const;

const unknown: RoleDef = {
  id: 'unknown',
  name: '德育·常侍',
  straightAsBomb: true,
  skills: [
    {
      id: 'mi-wu',
      name: '迷雾',
      description:
        '拥有牌权（起牌回合）时可主动发动（每轮限一次）：摸 1 张牌并公开弃置 1 张手牌置于迷雾区；本回合任何与其花色或点数一致的牌不得打出（含自己）；若弃置王，本回合全场不得出牌，直接结束本轮。',
      limit: MI_WU_LIMIT,
    },
    {
      id: 'wu-wen',
      name: '无问',
      description:
        '锁定技：你的顺子视作其牌序均数（A 计 14，按小数比较）大小、与顺子张数一致的炸弹，可正常触发炸弹相关技能。',
    },
  ],
  skillActions: [
    {
      skillId: 'mi-wu',
      when: 'leading',
      onlyWhenLeader: true,
      label: '迷雾',
      visible: (state) => !(state as UnknownState | undefined)?.usedThisRound,
    },
  ],
  setup(): UnknownState {
    return { usedThisRound: false, pendingDiscard: false };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as UnknownState;
      st.usedThisRound = false;
      st.pendingDiscard = false;
    },
    onSkillAction(ctx, req) {
      if (req.skillId !== 'mi-wu') return;
      const st = ctx.state as UnknownState;

      // 第二阶段：选定要置入迷雾区的牌
      if (st.pendingDiscard) {
        st.pendingDiscard = false;
        const hand = ctx.game.handOf(ctx.self.id);
        const pickedId = ctx.answer?.cardIds?.[0];
        const cardId = (pickedId !== undefined && hand.some((c) => c.id === pickedId) ? pickedId : hand[0]?.id);
        if (cardId === undefined) return { ok: true };
        const card = ctx.game.setFogCard(ctx.self.id, cardId);
        if (!card) return { ok: true };
        if (isJoker(card)) {
          const jName = card.rank === JOKER_BIG ? '大王' : '小王';
          ctx.game.announce(
            unknown.id,
            'mi-wu',
            `${ctx.self.name} 发动【迷雾】弃置了${jName}！本回合全场不得打出手牌，直接结束本轮`,
          );
          return { ok: true, modify: { endRoundNow: true } };
        }
        const sym = SUIT_SYM[card.suit] ?? '';
        ctx.game.announce(
          unknown.id,
          'mi-wu',
          `${ctx.self.name} 发动【迷雾】公开置入 ${sym}${rankLabel(card.rank)}：本回合禁止打出花色 ${sym} 或点数 ${rankLabel(card.rank)} 的牌`,
        );
        return { ok: true };
      }

      if (ctx.game.table() !== null) return { ok: false, reason: '只能在起牌前发动【迷雾】' };
      if (!ctx.game.usage.canUse('mi-wu', MI_WU_LIMIT)) return { ok: false, reason: '本回合已发动过【迷雾】' };

      // 先摸 1 张，再从手牌选 1 张置入迷雾区
      st.usedThisRound = true;
      ctx.game.usage.consume('mi-wu', MI_WU_LIMIT);
      ctx.game.draw(ctx.self.id, 1);
      if (ctx.game.phase() !== 'playing' || ctx.game.eliminated(ctx.self.id)) return { ok: true };
      const me = ctx.game.players().find((p) => p.id === ctx.self.id);
      const hand = ctx.game.handOf(ctx.self.id);
      if (!me || hand.length === 0) return { ok: true };

      st.pendingDiscard = true;
      return {
        ok: true,
        ask: {
          kind: 'pickCards',
          prompt: '【迷雾】选择 1 张手牌公开置入迷雾区（本回合禁用同花色与同点数；弃王则全场禁出并直接结束本轮）',
          cards: [...hand],
          min: 1,
          max: 1,
          declineAllowed: false,
        },
      };
    },
  },
};

export default unknown;
