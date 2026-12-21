// 角色：中哥（教谕院 · 男老师）—— 技能【敲墙】【扣分】。
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const zhongGe: RoleDef = {
  id: 'zhong-ge',
  name: '中哥',
  noHandLimit: true,
  fixedDrawToPlayerCount: true,
  skills: [
    {
      id: 'qiao-qiang',
      name: '敲墙',
      locked: true,
      timing: SKILL_TIMING.DRAW_PHASE,
      description: '锁定技。你摸牌的数量始终为当前存活人数且你没有手牌上限。',
    },
    {
      id: 'kou-fen',
      name: '扣分',
      locked: true,
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '锁定技。每当你打出一次牌时，你弃置两张牌；当你的牌被别人压时，你弃置一张牌。你手牌数小于当前存活人数时不得以此法弃置手牌。',
    },
  ],
  hooks: {
    afterPlay(ctx) {
      const physicalId = ctx.game.lastPlayPhysicalId();
      const prevOwnerId = ctx.game.prevTableOwnerId();
      const isSelfPlay = physicalId === ctx.self.id;
      const isBeaten = !isSelfPlay && prevOwnerId === ctx.self.id;
      if (!isSelfPlay && !isBeaten) return;

      const alive = ctx.game.activeCount();
      const hand = ctx.game.handOf(ctx.self.id);
      if (hand.length < alive) return;

      const need = Math.min(isSelfPlay ? 2 : 1, hand.length);
      if (need <= 0) return;

      const reason = isSelfPlay ? '打出一次牌' : '牌被压制';
      const prompt = `【扣分】${reason}，请选择 ${need} 张手牌弃置`;
      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt,
            cards: [...hand],
            min: need,
            max: need,
            declineAllowed: false,
          },
        };
      }

      const handSet = new Set(hand.map((c) => c.id));
      const picked = [...new Set((a.cardIds ?? []).filter((id) => handSet.has(id)))];
      if (picked.length !== need) {
        // 客户端传参不合法时原样重问（超时/人机由引擎 effectiveAnswer 自动填充前 need 张）
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `${prompt}（须恰好选 ${need} 张）`,
            cards: [...hand],
            min: need,
            max: need,
            declineAllowed: false,
          },
        };
      }

      ctx.game.discardFromHand(ctx.self.id, picked);
      ctx.game.announce('zhong-ge', 'kou-fen', `${ctx.self.name} 因${reason}弃置 ${picked.length} 张牌`);
      return { ok: true };
    },
  },
};

export default zhongGe;
