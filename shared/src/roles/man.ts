// 角色：兰登伯爵 MAN（兰登·费夫 R.F 的衍生形态，群星署 · 男性）
// 【范文】每回合限一次（主动技 anyTime）：从本回合其他玩家已打出的牌（不含如澜等直接进弃牌堆的牌）中，
//   选一张点数严格大于你所有手牌点数的牌，替换你手中点数最小的牌（换出的最小牌进弃牌堆，不影响桌面判定）。
// 【插队】每轮开始摸牌前，可选择：① 永久更换出牌位置到其他存活玩家之后（插队+1）；
//   ② 不换位置摸 1 张牌（插队+1）；③ 放弃（不摸牌、不叠次数）。
// 【进步】插队累计 2 次觉醒：每当上家出牌后，若含 ♥/♠/♦ 可选择发动并按出现花色依次结算：
//   ♥ 令上家摸 2 张后弃 1 张；♠ 与上家随机交换 1 张手牌；♦ 摸 1 张牌并将其永久视作王。
//   若含 ♣ 强制失去【进步】、清空全部 ♦ 视作王标记，且需重新插队 2 次才能再次觉醒。
import { JOKER_BIG, isJoker, rankLabel, type Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const FAN_WEN_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

type JinBuSuit = 'heart' | 'spade' | 'diamond';

interface ManState {
  fanWenUsedThisRound: boolean;
  cutCount: number;
  awakened: boolean;
  fanWenFlow: {
    stage: 'pickTarget' | 'pickMin';
    targetCardId: number | null;
  } | null;
  cutFlow: {
    stage: 'chooseAction' | 'pickTarget';
  } | null;
  jinBuFlow: {
    stage: 'confirm' | 'heartDiscard';
    prevId: string;
    suits: JinBuSuit[];
  } | null;
}

const OPT_MOVE = '更换出牌位置（插队+1）';
const OPT_DRAW = '不换位置摸 1 张（插队+1）';

function rankWeight(c: Card, rev: boolean): number {
  if (isJoker(c)) return c.rank; // 16(小王) < 17(大王)，正倒序均最大
  return rev ? 15 - c.rank : c.rank; // 正序：3..15；倒序：2(0) < A(1) < ... < 3(12)
}

function cardLabel(c: Card): string {
  if (isJoker(c)) return c.rank === JOKER_BIG ? '大王' : '小王';
  const syms = ['♠', '♥', '♣', '♦'] as const;
  return `${syms[c.suit] ?? ''}${rankLabel(c.rank)}`;
}

function extractSuits(cards: readonly Card[]): { suits: JinBuSuit[]; hasClub: boolean } {
  const seen = new Set<JinBuSuit | 'club'>();
  for (const c of cards) {
    if (!isJoker(c)) {
      if (c.suit === 0) seen.add('spade');
      else if (c.suit === 1) seen.add('heart');
      else if (c.suit === 2) seen.add('club');
      else if (c.suit === 3) seen.add('diamond');
    } else if (c.rank === JOKER_BIG) {
      // 大王（红：♥♦）：优先补出方块 ♦，其次红桃 ♥
      if (!seen.has('diamond')) seen.add('diamond');
      else seen.add('heart');
    } else {
      // 小王（黑：♠♣）：避开梅花 ♣，取黑桃 ♠
      seen.add('spade');
    }
  }
  const order: JinBuSuit[] = ['heart', 'spade', 'diamond'];
  return {
    suits: order.filter((s) => seen.has(s)),
    hasClub: seen.has('club'),
  };
}

function applyClubLoss(ctx: HookContext, st: ManState): void {
  st.awakened = false;
  st.cutCount = 0;
  ctx.game.clearWildCards(ctx.self.id);
  ctx.game.announce('man', 'jin-bu', '【进步♣】上家打出梅花，兰登伯爵失去【进步】并清空方块王标记，需重新插队 2 次！', {
    banner: true,
  });
}

function finishJinBuAfterHeart(ctx: HookContext, prevId: string, suits: JinBuSuit[]): void {
  const prevName = ctx.game.players().find((p) => p.id === prevId)?.name ?? prevId;
  if (suits.includes('spade')) {
    if (
      !ctx.game.eliminated(ctx.self.id) &&
      ctx.game.canSkillAffect(ctx.self.id, prevId)
    ) {
      const swapped = ctx.game.randomSwapOneCard(ctx.self.id, prevId);
      if (swapped) {
        ctx.game.announce('man', 'jin-bu', `【进步♠】兰登伯爵与 ${prevName} 随机交换了 1 张手牌`);
      }
    }
  }
  if (suits.includes('diamond') && !ctx.game.eliminated(ctx.self.id)) {
    ctx.game.drawAndReturn(ctx.self.id, 1, {
      onDrawn: (drawn) => {
        if (drawn.length > 0) {
          ctx.game.addWildCard(ctx.self.id, drawn[0]!.id);
          ctx.game.announce('man', 'jin-bu', '【进步♦】兰登伯爵摸 1 张牌，该牌在手中永久视作王！');
        }
      },
    });
  }
}

function recordCutIn(ctx: HookContext, st: ManState, msg: string): void {
  st.cutCount++;
  if (!st.awakened && st.cutCount >= 2) {
    st.awakened = true;
    ctx.game.announce('man', 'jin-bu', `${msg}，累计插队 2 次，【进步】已觉醒！`, { banner: true });
  } else {
    ctx.game.announce('man', 'cha-dui', `${msg}（当前插队 ${st.cutCount}/2）`);
  }
}

const man: RoleDef = {
  id: 'man',
  name: '兰登伯爵',
  skills: [
    {
      id: 'fan-wen',
      name: '范文',
      description:
        '每回合限一次：你可从本回合其他玩家已打出的牌（不含直接进弃牌堆的牌）中，选一张点数大于你所有手牌的牌，替换你手中点数最小的牌。',
      limit: FAN_WEN_LIMIT,
    },
    {
      id: 'cha-dui',
      name: '插队',
      description:
        '每轮开始时，你可选择更换自己的出牌位置，或不换位置摸一张牌（均计入插队次数）；放弃则不摸牌也不计次数。',
    },
    {
      id: 'jin-bu',
      name: '进步',
      description:
        '觉醒技（插队 2 次觉醒）：上家出牌后，若含 ♣ 优先级最高——直接失去【进步】与方块王标记、不触发其他花色且需重插 2 次；否则按出现花色依次触发：♥ 令其摸 2 弃 1；♠ 与其随机换 1 张；♦ 你摸 1 张并永久视作王。',
    },
  ],
  skillActions: [
    {
      skillId: 'fan-wen',
      when: 'myTurn',
      anyTime: true,
      label: '范文',
      remaining: (state: unknown) => ((state as ManState | undefined)?.fanWenUsedThisRound ? 0 : 1),
    },
  ],
  setup(): ManState {
    return {
      fanWenUsedThisRound: false,
      cutCount: 0,
      awakened: false,
      fanWenFlow: null,
      cutFlow: null,
      jinBuFlow: null,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as ManState;
      if (!st.cutFlow) {
        st.fanWenUsedThisRound = false;
        st.fanWenFlow = null;
        st.jinBuFlow = null;
        if (ctx.game.eliminated(ctx.self.id)) return;

        const { prevId } = ctx.game.prevAndNextSeats(ctx.self.id);
        const moveTargets = ctx.game
          .players()
          .filter((p) => p.id !== ctx.self.id && p.id !== prevId && !ctx.game.eliminated(p.id) && !ctx.game.isPetrified(p.id))
          .map((p) => p.id);
        const options = moveTargets.length > 0 ? [OPT_MOVE, OPT_DRAW] : [OPT_DRAW];
        st.cutFlow = { stage: 'chooseAction' };
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: `【插队】是否更换出牌位置或摸 1 张牌？（当前插队 ${st.cutCount}/2${st.awakened ? '，已觉醒' : ''}）`,
            options,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }

      const flow = st.cutFlow;
      if (flow.stage === 'chooseAction') {
        const choice = ctx.answer?.choice;
        if (choice === OPT_DRAW) {
          st.cutFlow = null;
          ctx.game.draw(ctx.self.id, 1);
          recordCutIn(ctx, st, '【插队】兰登伯爵选择不换位并摸 1 张牌');
          return;
        }
        if (choice === OPT_MOVE) {
          const { prevId } = ctx.game.prevAndNextSeats(ctx.self.id);
          const moveTargets = ctx.game
            .players()
            .filter((p) => p.id !== ctx.self.id && p.id !== prevId && !ctx.game.eliminated(p.id) && !ctx.game.isPetrified(p.id))
            .map((p) => p.id);
          if (moveTargets.length === 0) {
            st.cutFlow = null;
            return;
          }
          if (moveTargets.length === 1) {
            st.cutFlow = null;
            const tid = moveTargets[0]!;
            const moved = ctx.game.moveSeatAfter(ctx.self.id, tid);
            if (moved) {
              const targetName = ctx.game.players().find((p) => p.id === tid)?.name ?? tid;
              recordCutIn(ctx, st, `【插队】兰登伯爵将位置调整至 ${targetName} 之后`);
            }
            return;
          }
          flow.stage = 'pickTarget';
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              prompt: '【插队】请选择你要插队到哪位玩家之后（成为其下家）',
              targetCandidates: moveTargets,
              declineAllowed: true,
            },
          };
        }
        st.cutFlow = null;
        return;
      }

      if (flow.stage === 'pickTarget') {
        st.cutFlow = null;
        if (ctx.answer?.choice === 'decline') return;
        const tid = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
        const { prevId } = ctx.game.prevAndNextSeats(ctx.self.id);
        const moveTargets = ctx.game
          .players()
          .filter((p) => p.id !== ctx.self.id && p.id !== prevId && !ctx.game.eliminated(p.id) && !ctx.game.isPetrified(p.id))
          .map((p) => p.id);
        if (!tid || !moveTargets.includes(tid)) return;
        const moved = ctx.game.moveSeatAfter(ctx.self.id, tid);
        if (moved) {
          const targetName = ctx.game.players().find((p) => p.id === tid)?.name ?? tid;
          recordCutIn(ctx, st, `【插队】兰登伯爵将位置调整至 ${targetName} 之后`);
        }
        return;
      }
    },

    onSkillAction(ctx, req) {
      if (req.skillId !== 'fan-wen') return;
      const st = ctx.state as ManState;
      if (ctx.game.eliminated(ctx.self.id)) return { ok: false, reason: '你已淘汰' };
      const hand = ctx.game.handOf(ctx.self.id);
      if (hand.length === 0) return { ok: false, reason: '你没有手牌可替换' };
      const rev = ctx.game.orderReversed();

      if (!st.fanWenFlow) {
        if (st.fanWenUsedThisRound) return { ok: false, reason: '本回合已发动过【范文】' };
        const maxHandW = Math.max(...hand.map((c) => rankWeight(c, rev)));
        const candidates = ctx.game.roundOthersPlayedCards(ctx.self.id).filter((c) => rankWeight(c, rev) > maxHandW);
        if (candidates.length === 0) {
          return { ok: false, reason: '本回合暂无点数严格大于你所有手牌的可替换牌' };
        }
        st.fanWenFlow = { stage: 'pickTarget', targetCardId: null };
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: '【范文】选择 1 张本回合他人打出的大牌，替换你手中点数最小的牌',
            cards: candidates,
            min: 1,
            max: 1,
            declineAllowed: true,
          },
        };
      }

      const flow = st.fanWenFlow;
      if (ctx.answer?.choice === 'decline') {
        st.fanWenFlow = null;
        return { ok: true };
      }

      if (flow.stage === 'pickTarget') {
        const pickedId = ctx.answer?.cardIds?.[0];
        const maxHandW = Math.max(...hand.map((c) => rankWeight(c, rev)));
        const target = ctx.game
          .roundOthersPlayedCards(ctx.self.id)
          .find((c) => c.id === pickedId && rankWeight(c, rev) > maxHandW);
        if (!target) {
          st.fanWenFlow = null;
          return { ok: true };
        }
        const minW = Math.min(...hand.map((c) => rankWeight(c, rev)));
        const minCards = hand.filter((c) => rankWeight(c, rev) === minW);
        if (minCards.length === 1) {
          st.fanWenFlow = null;
          const replaced = ctx.game.replacePlayedCardWithHand(ctx.self.id, target.id, minCards[0]!.id);
          if (replaced) {
            st.fanWenUsedThisRound = true;
            ctx.game.usage.consume('fan-wen', FAN_WEN_LIMIT);
            ctx.game.announce(
              'man',
              'fan-wen',
              `【范文】兰登伯爵用最小牌 ${cardLabel(minCards[0]!)} 替换了场上的 ${cardLabel(replaced)}`,
            );
          }
          return { ok: true };
        }
        flow.stage = 'pickMin';
        flow.targetCardId = target.id;
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【范文】你有 ${minCards.length} 张最小点数的手牌，请选择要换出的 1 张`,
            cards: [...minCards],
            min: 1,
            max: 1,
            declineAllowed: true,
          },
        };
      }

      if (flow.stage === 'pickMin') {
        const targetId = flow.targetCardId;
        st.fanWenFlow = null;
        const minW = Math.min(...hand.map((c) => rankWeight(c, rev)));
        const minCards = hand.filter((c) => rankWeight(c, rev) === minW);
        const chosenId = ctx.answer?.cardIds?.[0];
        const minCard = minCards.find((c) => c.id === chosenId) ?? minCards[0];
        if (targetId !== null && minCard) {
          const replaced = ctx.game.replacePlayedCardWithHand(ctx.self.id, targetId, minCard.id);
          if (replaced) {
            st.fanWenUsedThisRound = true;
            ctx.game.usage.consume('fan-wen', FAN_WEN_LIMIT);
            ctx.game.announce(
              'man',
              'fan-wen',
              `【范文】兰登伯爵用最小牌 ${cardLabel(minCard)} 替换了场上的 ${cardLabel(replaced)}`,
            );
          }
        }
        return { ok: true };
      }

      st.fanWenFlow = null;
      return { ok: true };
    },

    afterPlay(ctx) {
      const st = ctx.state as ManState;
      if (st.jinBuFlow?.stage === 'heartDiscard') {
        const flow = st.jinBuFlow;
        st.jinBuFlow = null;
        const prevHand = ctx.game.handOf(flow.prevId);
        const chosenId = ctx.answer?.cardIds?.[0];
        const discardCard = prevHand.find((c) => c.id === chosenId) ?? prevHand[0];
        if (discardCard && !ctx.game.eliminated(flow.prevId)) {
          ctx.game.discardFromHand(flow.prevId, [discardCard.id]);
          const prevName = ctx.game.players().find((p) => p.id === flow.prevId)?.name ?? flow.prevId;
          ctx.game.announce('man', 'jin-bu', `【进步♥】${prevName} 摸 2 张并弃置了 ${cardLabel(discardCard)}`);
        }
        if (ctx.game.phase() !== 'playing') return;
        finishJinBuAfterHeart(ctx, flow.prevId, flow.suits);
        return;
      }

      if (st.jinBuFlow?.stage === 'confirm') {
        const flow = st.jinBuFlow;
        if (ctx.answer?.choice !== 'yes') {
          st.jinBuFlow = null;
          return;
        }
        if (
          flow.suits.includes('heart') &&
          ctx.game.canSkillAffect(ctx.self.id, flow.prevId)
        ) {
          ctx.game.draw(flow.prevId, 2);
          const prevHand = ctx.game.handOf(flow.prevId);
          if (!ctx.game.eliminated(flow.prevId) && prevHand.length > 0) {
            if (prevHand.length === 1) {
              ctx.game.discardFromHand(flow.prevId, [prevHand[0]!.id]);
            } else {
              flow.stage = 'heartDiscard';
              return {
                ok: true,
                ask: {
                  kind: 'pickCards',
                  askPlayerId: flow.prevId,
                  prompt: '【进步♥】你因兰登伯爵【进步】摸了 2 张牌，请自选弃置 1 张手牌',
                  cards: [...prevHand],
                  min: 1,
                  max: 1,
                  declineAllowed: false,
                },
              };
            }
          }
        }
        st.jinBuFlow = null;
        if (ctx.game.phase() !== 'playing') return;
        finishJinBuAfterHeart(ctx, flow.prevId, flow.suits);
        return;
      }

      if (!st.awakened || ctx.game.eliminated(ctx.self.id)) return;
      const { prevId } = ctx.game.prevAndNextSeats(ctx.self.id);
      if (prevId === ctx.self.id || ctx.game.roundLastPlayerId() !== prevId) return;

      const played = ctx.game.table();
      if (!played || played.suitless || ctx.game.isSuitless(prevId) || ctx.game.isYinYangActive()) return;
      const { suits, hasClub } = extractSuits(played.cards);
      if (hasClub) {
        applyClubLoss(ctx, st);
        return;
      }
      if (suits.length === 0) return;

      const suitLabels = suits.map((s) => (s === 'heart' ? '♥摸2弃1' : s === 'spade' ? '♠随机换1' : '♦摸1作王')).join(' → ');
      st.jinBuFlow = { stage: 'confirm', prevId, suits };
      return {
        ok: true,
        ask: {
          kind: 'confirm',
          prompt: `是否发动【进步】？将依次结算：${suitLabels}`,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },
  },
};

export default man;
