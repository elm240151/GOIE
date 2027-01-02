// 角色：谋·圣帕特里克（第七席圣帕特里克的第二形态）—— 技能【无名】（无插队）。
// ① 每回合开始时（摸牌前）：可私看牌堆顶 2 张牌，决定顺序放回牌堆顶或弃掉一张把另一张放回牌堆顶。
// ② 响应他人出牌后（起牌不触发，非亡语）：可翻开牌堆顶 1 张牌，
//    若在「你打出的牌」或「被压的牌」任一方中存在与展示牌相同的花色，令被响应者摸 X 张（X = 你打出牌点数和，A=1..K=13）。
import { cardLabel, pointValue, suitChoices } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface MouPatrickState {
  peek: { idA: number; idB: number; optKeepA: string; optKeepB: string } | null;
  respondAskPending: { targetId: string; playedSuits: number[]; prevSuits: number[]; x: number } | null;
}

/** 计算一组牌可能包含的所有花色集合（王按大王 ♥♦ / 小王 ♠♣；支持老刘【阴阳】2 花色） */
function allSuitsOf(cards: readonly { suit: number; rank: number }[], yinYang = false): Set<number> {
  const s = new Set<number>();
  for (const c of cards) {
    for (const sc of suitChoices(c as Parameters<typeof suitChoices>[0], yinYang)) s.add(sc);
  }
  return s;
}

const mouPatrick: RoleDef = {
  id: 'mou-patrick',
  name: '谋·圣帕特里克',
  skills: [
    {
      id: 'mou-wu-ming',
      name: '无名',
      description:
        '每回合开始可查看牌堆顶两张牌，决定顺序放回或弃一留一放回牌堆顶；响应他人出牌后可翻牌堆顶 1 张，若与你或对方打出的牌存在相同花色，令对方摸你打出牌点数和 X 张。',
    },
  ],
  setup(): MouPatrickState {
    return { peek: null, respondAskPending: null };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as MouPatrickState;
      st.respondAskPending = null;
      if (!ctx.answer) {
        const top2 = ctx.game.peekDeckTop(ctx.self.id, 2);
        if (top2.length === 0) return;
        if (top2.length === 1) {
          ctx.game.peekDeckFinishOrdered(ctx.self.id, [top2[0]!.id]);
          return;
        }
        // peekDeckTop 从末尾取 slice，top2[1] 为牌堆最顶张，top2[0] 为次顶张
        const topCard = top2[1]!;
        const secondCard = top2[0]!;
        const a = cardLabel(topCard);
        const b = cardLabel(secondCard);
        const optKeepA = `留 ${a} 置顶，弃 ${b}`;
        const optKeepB = `留 ${b} 置顶，弃 ${a}`;
        st.peek = { idA: topCard.id, idB: secondCard.id, optKeepA, optKeepB };
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: `【无名】牌堆顶两张为：顶 ${a}、次 ${b}，请选择处理方式`,
            options: [
              `原序放回（${a} 在顶）`,
              `换序放回（${b} 在顶）`,
              optKeepA,
              optKeepB,
            ],
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }

      const peek = st.peek;
      st.peek = null;
      if (!peek) return;
      const { idA, idB, optKeepA, optKeepB } = peek;
      const choice = ctx.answer.choice ?? '';
      if (choice === 'decline' || choice.startsWith('原序放回')) {
        ctx.game.peekDeckFinishOrdered(ctx.self.id, [idA, idB]);
      } else if (choice.startsWith('换序放回')) {
        ctx.game.peekDeckFinishOrdered(ctx.self.id, [idB, idA]);
        ctx.game.announce('mou-patrick', 'mou-wu-ming', '【无名】调整了牌堆顶两张牌的顺序');
      } else if (choice === optKeepA) {
        ctx.game.peekDeckFinishOrdered(ctx.self.id, [idA], [idB]);
        ctx.game.announce('mou-patrick', 'mou-wu-ming', '【无名】保留 1 张牌置顶并弃置了另 1 张');
      } else if (choice === optKeepB) {
        ctx.game.peekDeckFinishOrdered(ctx.self.id, [idB], [idA]);
        ctx.game.announce('mou-patrick', 'mou-wu-ming', '【无名】保留 1 张牌置顶并弃置了另 1 张');
      } else {
        ctx.game.peekDeckFinishOrdered(ctx.self.id, [idA, idB]);
      }
    },

    afterPlay(ctx, played) {
      const st = ctx.state as MouPatrickState;
      // 仅在自己响应他人出牌后触发（起牌不触发）
      if (ctx.game.roundLastPlayerId() !== ctx.self.id) return;
      const prev = ctx.game.prevTable();
      const targetId = ctx.game.prevTableOwnerId();
      if (!prev || !targetId || !ctx.game.canSkillAffect(ctx.self.id, targetId)) return;

      if (!ctx.answer) {
        const yy = ctx.game.isYinYangActive();
        const playedSuits = played.suitless ? [] : [...allSuitsOf(played.cards, yy)];
        const prevSuits = prev.suitless ? [] : [...allSuitsOf(prev.cards, yy)];
        const x = played.resolved.reduce((sum, r) => sum + pointValue(r.rank), 0);
        st.respondAskPending = { targetId, playedSuits, prevSuits, x };
        const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【无名】是否翻开牌堆顶 1 张牌？若与你或对方打出的牌存在相同花色，令 ${targetName} 摸 ${x} 张牌`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }

      const pending = st.respondAskPending;
      st.respondAskPending = null;
      if (!pending || ctx.answer.choice !== 'yes') return;

      const top = ctx.game.revealTop(1, '谋·无名翻牌');
      const card = top[0];
      if (!card) {
        ctx.game.announce('mou-patrick', 'mou-wu-ming', '【无名】牌堆无牌可翻');
        return;
      }
      const revealSuits = suitChoices(card, ctx.game.isYinYangActive());
      const hit =
        !ctx.game.isSuitless(pending.targetId) &&
        revealSuits.some((s) => pending.playedSuits.includes(s) || pending.prevSuits.includes(s));
      ctx.game.discardRevealed();
      const targetName = ctx.game.players().find((p) => p.id === pending.targetId)?.name ?? pending.targetId;
      if (hit) {
        ctx.game.draw(pending.targetId, pending.x);
        ctx.game.announce(
          'mou-patrick',
          'mou-wu-ming',
          `【无名】翻出 ${cardLabel(card)}，存在相同花色！令 ${targetName} 摸 ${pending.x} 张牌`,
          { banner: true },
        );
      } else {
        ctx.game.announce('mou-patrick', 'mou-wu-ming', `【无名】翻出 ${cardLabel(card)}，未命中相同花色`);
      }
    },
  },
};

export default mouPatrick;
