// 角色：凌星静夜 YiCheng —— 技能【密贱】+【圆规】（代词「他」）。
// 定稿口径（2026-12-09 用户确认）：
// ·【密贱】（非亡语）：每轮第一个出牌的人打出本轮第一手牌后（桌面原本为空且非凌星静夜自己），
//   若他手牌张数 ≥ 该手牌张数，可用手中相同张数的牌交换桌上刚打出的牌（可放弃）。
//   桌上牌进他手牌，他交出的牌留在桌面（轮末随桌面进弃牌堆，牌守恒），桌面原判定牌型与归属不变（不影响后续接牌）。
// ·【圆规】（非亡语）：每当其他角色打出非单牌（张数 ≥ 2）时，若他当前手牌 ≥ 2（不能以此法打出最后一张手牌），
//   且手中有能与对方这手牌组成新合法牌型的牌，他可选择打出其中 1 张明置桌旁（随桌面进弃牌堆），
//   无法获得牌权、不影响后续接牌、不触发其他压牌判定。
import { JOKER_BIG, isJoker, rankLabel, type Card } from '../cards';
import { canFormComboWith, type Combo } from '../engine/combos';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface YiChengState {
  stage: 'idle' | 'mijian' | 'yuangui';
}

const SUIT_SYM = ['♠', '♥', '♣', '♦'] as const;

function faceLabel(c: Card): string {
  if (isJoker(c)) return c.rank === JOKER_BIG ? '大王' : '小王';
  return `${SUIT_SYM[c.suit] ?? ''}${rankLabel(c.rank)}`;
}

function tryAskYuanGui(ctx: HookContext, st: YiChengState, played: Combo): HookResult | void {
  const actorId = ctx.game.roundLastPlayerId();
  if (!actorId || actorId === ctx.self.id) return;
  if (played.cards.length < 2) return;
  const hand = ctx.game.handOf(ctx.self.id);
  // 不能以此法打出最后一张手牌
  if (hand.length < 2) return;
  const rev = ctx.game.orderReversed();
  const eligible = hand.filter((c) => canFormComboWith(played.cards, c, ctx.game.cfg, rev));
  if (eligible.length === 0) return;

  st.stage = 'yuangui';
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      prompt: `【圆规】是否打出 1 张牌与「${played.label}」拼成新牌型？（明置桌旁，不获牌权，可放弃）`,
      cards: eligible,
      min: 1,
      max: 1,
      declineAllowed: true,
      timeoutMs: ASK_TIMEOUT.FLASH,
    },
  };
}

const yicheng: RoleDef = {
  id: 'yicheng',
  name: '凌星静夜',
  skills: [
    {
      id: 'mi-jian',
      name: '密贱',
      description:
        '每轮第一个出牌的人打出第一手牌后（非自己），若你手牌足够，可用相同张数的手牌交换桌上那手牌；交出的牌留在桌面，桌面判定牌型不变，不影响后续接牌。',
    },
    {
      id: 'yuan-gui',
      name: '圆规',
      description:
        '其他角色打出非单牌时，若你手牌 ≥2 张，可打出 1 张能与对方这手牌组成新合法牌型的牌（明置桌旁，无法获得牌权，不影响后续接牌；不能以此法打出最后一张手牌）。',
    },
  ],
  setup(): YiChengState {
    return { stage: 'idle' };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as YiChengState;
      st.stage = 'idle';
    },
    afterPlay(ctx, played) {
      const st = ctx.state as YiChengState;
      const actorId = ctx.game.roundLastPlayerId();
      if (!actorId || actorId === ctx.self.id) {
        st.stage = 'idle';
        return;
      }

      // 阶段 1：处理【密贱】答复，随后衔接【圆规】
      if (st.stage === 'mijian') {
        st.stage = 'idle';
        const a = ctx.answer;
        if (a && a.choice !== 'decline' && a.cardIds && a.cardIds.length === played.cards.length) {
          ctx.game.swapTableCards(ctx.self.id, a.cardIds);
          ctx.game.announce(
            yicheng.id,
            'mi-jian',
            `${ctx.self.name} 发动【密贱】，用 ${played.cards.length} 张手牌交换了桌上刚打出的「${played.label}」（桌面判定牌型不变）`,
          );
        }
        return tryAskYuanGui(ctx, st, played);
      }

      // 阶段 2：处理【圆规】答复
      if (st.stage === 'yuangui') {
        st.stage = 'idle';
        const a = ctx.answer;
        if (a && a.choice !== 'decline' && a.cardIds && a.cardIds.length === 1) {
          const hand = ctx.game.handOf(ctx.self.id);
          const card = hand.find((c) => c.id === a.cardIds![0]);
          if (card && hand.length >= 2 && canFormComboWith(played.cards, card, ctx.game.cfg, ctx.game.orderReversed())) {
            ctx.game.playSideCard(ctx.self.id, card.id);
            ctx.game.announce(
              yicheng.id,
              'yuan-gui',
              `${ctx.self.name} 发动【圆规】，打出 ${faceLabel(card)} 与「${played.label}」拼成新牌型（明置桌旁，不获牌权）`,
            );
          }
        }
        return { ok: true };
      }

      // 首次进入：先看【密贱】（本轮第一手牌，即 prevTable === null）
      const hand = ctx.game.handOf(ctx.self.id);
      if (ctx.game.prevTable() === null && hand.length >= played.cards.length) {
        const n = played.cards.length;
        st.stage = 'mijian';
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【密贱】是否用 ${n} 张手牌交换桌上刚打出的「${played.label}」？（桌面判定牌型不变，可放弃）`,
            cards: [...hand],
            min: n,
            max: n,
            declineAllowed: true,
            timeoutMs: ASK_TIMEOUT.FLASH,
          },
        };
      }

      // 否则直接检查【圆规】
      return tryAskYuanGui(ctx, st, played);
    },
  },
};

export default yicheng;
