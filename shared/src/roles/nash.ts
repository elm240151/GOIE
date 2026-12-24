// 角色：萧望 Nash（末席·肖亡的衍生形态，前八席 · 男性）
// 【谋算】一回合未打出过手牌，轮末可盲选上家与下家各 1 张牌公开展示并算点数和 S（A=1..K=13, 大小王=14）：
//   萧望自选若干组点数和均等于 S 的手牌提交弃置（引擎校验可拆分性；弃光直接获胜）；放弃或超时则拿走这两张展示牌。
// 【数略】限定技（随时可点主动技）：永久失去所有技能，弃置全部手牌并重新摸 5 张。
import { isJoker, pointValue, type Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, RoleDef } from './types';

function nashPoint(c: Card): number {
  return isJoker(c) ? 14 : pointValue(c.rank);
}

/** 校验所选牌的点数数组能否恰好拆分为若干组互不重叠、每组和均等于 targetSum 的组合 */
export function canPartitionIntoGroupsOfSum(values: number[], targetSum: number): boolean {
  if (values.length === 0 || targetSum <= 0) return false;
  const total = values.reduce((s, v) => s + v, 0);
  if (total % targetSum !== 0) return false;
  if (values.some((v) => v <= 0 || v > targetSum)) return false;

  const numGroups = total / targetSum;
  const sorted = [...values].sort((a, b) => b - a);
  const buckets = new Array<number>(numGroups).fill(0);

  function backtrack(idx: number): boolean {
    if (idx === sorted.length) return true;
    const v = sorted[idx]!;
    for (let i = 0; i < numGroups; i++) {
      if (i > 0 && buckets[i] === buckets[i - 1]) continue;
      if (buckets[i]! + v <= targetSum) {
        buckets[i]! += v;
        if (backtrack(idx + 1)) return true;
        buckets[i]! -= v;
      }
    }
    return false;
  }

  return backtrack(0);
}

interface MouSuanFlow {
  stage: 'confirm' | 'pickPrev' | 'pickNext' | 'pickDiscard';
  prevId: string;
  nextId: string;
  prevCardIds: number[];
  nextCardIds: number[];
  targetSum: number;
}

interface NashState {
  playedThisRound: boolean;
  shuLueUsed: boolean;
  shuLuePending: boolean;
  mouSuan: MouSuanFlow | null;
}

function showAndAskDiscard(ctx: HookContext, st: NashState): { ok: true; ask: import('./types').SkillAsk } | void {
  const flow = st.mouSuan!;
  const prevHand = ctx.game.handOf(flow.prevId);
  const nextHand = ctx.game.handOf(flow.nextId);
  const shown: Card[] = [];
  for (const id of flow.prevCardIds) {
    const c = prevHand.find((x) => x.id === id);
    if (c) shown.push(c);
  }
  if (flow.nextId !== flow.prevId) {
    for (const id of flow.nextCardIds) {
      const c = nextHand.find((x) => x.id === id);
      if (c) shown.push(c);
    }
  }
  if (shown.length === 0) {
    st.mouSuan = null;
    return;
  }
  ctx.game.revealCards(shown, '谋算展示');
  const sum = shown.reduce((s, c) => s + nashPoint(c), 0);
  flow.targetSum = sum;
  flow.stage = 'pickDiscard';

  const selfHand = [...ctx.game.handOf(ctx.self.id)];
  if (selfHand.length === 0) {
    st.mouSuan = null;
    return;
  }
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      prompt: `【谋算】展示牌点数和为 ${sum}（王=14），请选择若干组点数和为 ${sum} 的手牌弃置，或点放弃拿走展示牌`,
      cards: selfHand,
      min: 1,
      max: selfHand.length,
      declineAllowed: true,
      timeoutMs: ASK_TIMEOUT.DEEP,
    },
  };
}

const nash: RoleDef = {
  id: 'nash',
  name: '萧望',
  skills: [
    {
      id: 'mou-suan',
      name: '谋算',
      description:
        '一回合未出牌时，轮末可盲选上下家各 1 张牌展示并算点数和（王=14）：自选若干组同点数和手牌弃置，否则拿走这两张展示牌。',
    },
    {
      id: 'shu-lue',
      name: '数略',
      description: '限定技（随时可发动）。失去所有技能，弃置全部手牌并重新摸 5 张。',
      remaining: (state) => ((state as NashState).shuLueUsed ? 0 : 1),
    },
  ],
  skillActions: [
    {
      skillId: 'shu-lue',
      when: 'myTurn',
      anyTime: true,
      label: '数略',
      remaining: (state) => ((state as NashState).shuLueUsed ? 0 : 1),
      visible: (state) => !(state as NashState).shuLueUsed,
    },
  ],
  setup(): NashState {
    return { playedThisRound: false, shuLueUsed: false, shuLuePending: false, mouSuan: null };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as NashState;
      st.playedThisRound = false;
      st.mouSuan = null;
    },

    afterPlay(ctx) {
      if (ctx.game.lastPlayPhysicalId() === ctx.self.id) {
        (ctx.state as NashState).playedThisRound = true;
      }
    },

    onRoundEnd(ctx) {
      const st = ctx.state as NashState;
      if (st.playedThisRound) return;

      if (!st.mouSuan) {
        const { prevId, nextId } = ctx.game.prevAndNextSeats(ctx.self.id);
        if (prevId === ctx.self.id && nextId === ctx.self.id) return;
        const prevCount = ctx.game.handOf(prevId).length;
        const nextCount = ctx.game.handOf(nextId).length;
        const prevBlocked = !ctx.game.canTarget(ctx.self.id, prevId);
        const nextBlocked = !ctx.game.canTarget(ctx.self.id, nextId);
        if (prevId === nextId) {
          // 2 人局一次盲选 2 张，对方至少需 3 张手牌才不会直接被抽空送走
          if (prevBlocked || prevCount < 3) return;
        } else {
          // 任一可指定邻家只剩 1 张（或空手）时不触发【谋算】，避免把对方送走
          if ((!prevBlocked && prevCount <= 1) || (!nextBlocked && nextCount <= 1)) return;
          const hasPrev = !prevBlocked && prevCount >= 2;
          const hasNext = !nextBlocked && nextCount >= 2;
          if (!hasPrev && !hasNext) return;
        }
        const prevHand = ctx.game.handOf(prevId);
        if (prevId === nextId) {
          const need = Math.min(2, prevHand.length);
          if (need === 0) return;
          st.mouSuan = {
            stage: 'pickPrev',
            prevId,
            nextId,
            prevCardIds: [],
            nextCardIds: [],
            targetSum: 0,
          };
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: `【谋算】是否发动？请从对方手牌盲选 ${need} 张展示（弃权则不发动）`,
              cards: [...prevHand],
              min: need,
              max: need,
              hidden: true,
              declineAllowed: true,
            },
          };
        }
        if (prevHand.length > 0 && !prevBlocked) {
          st.mouSuan = {
            stage: 'pickPrev',
            prevId,
            nextId,
            prevCardIds: [],
            nextCardIds: [],
            targetSum: 0,
          };
          const prevName = ctx.game.players().find((p) => p.id === prevId)?.name ?? prevId;
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: `【谋算】是否发动？请从上家 ${prevName} 手中盲选 1 张牌（弃权则不发动）`,
              cards: [...prevHand],
              min: 1,
              max: 1,
              hidden: true,
              declineAllowed: true,
            },
          };
        }
        const nextHand = ctx.game.handOf(nextId);
        if (nextHand.length > 0 && !nextBlocked) {
          st.mouSuan = {
            stage: 'pickNext',
            prevId,
            nextId,
            prevCardIds: [],
            nextCardIds: [],
            targetSum: 0,
          };
          const nextName = ctx.game.players().find((p) => p.id === nextId)?.name ?? nextId;
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: `【谋算】是否发动？请从下家 ${nextName} 手中盲选 1 张牌（弃权则不发动）`,
              cards: [...nextHand],
              min: 1,
              max: 1,
              hidden: true,
              declineAllowed: true,
            },
          };
        }
        return;
      }

      const flow = st.mouSuan;

      if (flow.stage === 'pickPrev') {
        const prevHand = ctx.game.handOf(flow.prevId);
        const ids = [...new Set((ctx.answer?.cardIds ?? []).filter((id) => prevHand.some((c) => c.id === id)))];
        if (ctx.answer?.choice === 'decline' || ids.length === 0) {
          st.mouSuan = null;
          return;
        }
        if (flow.prevId === flow.nextId) {
          const need = Math.min(2, prevHand.length);
          flow.prevCardIds = ids.length === need ? ids : prevHand.slice(0, need).map((c) => c.id);
          return showAndAskDiscard(ctx, st);
        }
        flow.prevCardIds = [ids[0]!];
        const nextHand = ctx.game.handOf(flow.nextId);
        if (nextHand.length > 0 && ctx.game.canTarget(ctx.self.id, flow.nextId)) {
          flow.stage = 'pickNext';
          const nextName = ctx.game.players().find((p) => p.id === flow.nextId)?.name ?? flow.nextId;
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: `【谋算】请从下家 ${nextName} 手中盲选 1 张牌`,
              cards: [...nextHand],
              min: 1,
              max: 1,
              hidden: true,
              declineAllowed: false,
            },
          };
        }
        return showAndAskDiscard(ctx, st);
      }

      if (flow.stage === 'pickNext') {
        const nextHand = ctx.game.handOf(flow.nextId);
        const ids = [...new Set((ctx.answer?.cardIds ?? []).filter((id) => nextHand.some((c) => c.id === id)))];
        if (flow.prevCardIds.length === 0 && (ctx.answer?.choice === 'decline' || ids.length === 0)) {
          st.mouSuan = null;
          return;
        }
        flow.nextCardIds = ids.length >= 1 ? [ids[0]!] : nextHand[0] ? [nextHand[0].id] : [];
        return showAndAskDiscard(ctx, st);
      }

      if (flow.stage === 'pickDiscard') {
        const c = ctx.answer?.choice ?? '';
        const takeShownCards = () => {
          st.mouSuan = null;
          if (flow.prevCardIds.length > 0) ctx.game.giveCardsTo(flow.prevId, ctx.self.id, flow.prevCardIds);
          if (flow.nextId !== flow.prevId && flow.nextCardIds.length > 0) {
            ctx.game.giveCardsTo(flow.nextId, ctx.self.id, flow.nextCardIds);
          }
          ctx.game.announce('nash', 'mou-suan', '【谋算】萧望获得了展示的牌');
        };
        if (c === 'decline') {
          takeShownCards();
          return;
        }
        const selfHand = ctx.game.handOf(ctx.self.id);
        const pickedIds = [...new Set((ctx.answer?.cardIds ?? []).filter((id) => selfHand.some((x) => x.id === id)))];
        const pickedCards = selfHand.filter((x) => pickedIds.includes(x.id));
        if (pickedCards.length > 0 && canPartitionIntoGroupsOfSum(pickedCards.map(nashPoint), flow.targetSum)) {
          st.mouSuan = null;
          ctx.game.discardFromHand(ctx.self.id, pickedCards.map((x) => x.id));
          ctx.game.announce('nash', 'mou-suan', `【谋算】成功匹配点数和 ${flow.targetSum}，弃置 ${pickedCards.length} 张牌！`, {
            banner: true,
          });
          return;
        }
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【谋算】所选牌无法拆分为点数和均为 ${flow.targetSum} 的组合，请重选或点放弃拿走展示牌`,
            cards: [...selfHand],
            min: 1,
            max: selfHand.length,
            declineAllowed: true,
            timeoutMs: ASK_TIMEOUT.DEEP,
          },
        };
      }
    },

    onSkillAction(ctx, req) {
      if (req.skillId !== 'shu-lue') return;
      const st = ctx.state as NashState;
      if (st.shuLueUsed) return { ok: false, reason: '已发动过【数略】' };
      if (!st.shuLuePending) {
        st.shuLuePending = true;
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: '是否发动限定技【数略】？永久失去所有技能，弃置全部手牌并重摸 5 张牌',
          },
        };
      }
      st.shuLuePending = false;
      if (ctx.answer?.choice !== 'yes') return { ok: true };
      st.shuLueUsed = true;
      ctx.game.loseAllSkills(ctx.self.id, undefined, { roleId: 'nash', skillId: 'shu-lue', skillName: '数略' });
      ctx.game.replaceAllHandWithDraw(ctx.self.id, 5);
      ctx.game.announce('nash', 'shu-lue', '【数略】萧望失去所有技能，弃光手牌并重新摸 5 张！', { banner: true });
      return { ok: true };
    },
  },
};

export default nash;
