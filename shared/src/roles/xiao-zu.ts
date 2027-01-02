// 角色：小祖（教谕院 · 男老师）—— 技能【阻止】。
import { canShareSuit, cardLabel, suitChoices, type Card } from '../cards';
import { SKILL_TIMING } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

const XIAO_ZU_ZONE = 'xiao-zu';

interface XiaoZuState {
  selfBoardCount: number;
  /** 每名玩家背负的「下一次获得牌权改为由小祖获得」剩余次数（可叠加） */
  stealNextLeadCounts: Record<string, number>;
  /** afterPlay / onRoundEnd 触发三色弃 2 时的待弃目标 */
  discardTargetId: string | null;
  /** onSkillAction 换牌阶段选中的角色牌 id */
  swapBoardCardId: number | null;
  gate: { flow: 'afterPlay' | 'roundEnd'; targetId: string } | null;
}

/** 判断一组牌是否能凑出至少 3 种不同花色（王按对发动者最有利选择花色；老刘【阴阳】下至多 2 种花色永不成立） */
function hasThreeDistinctSuits(cards: readonly Card[], yinYang = false): boolean {
  if (yinYang || cards.length < 3) return false;
  const fixed = new Set<number>();
  const wilds: number[][] = [];
  for (const c of cards) {
    const ch = suitChoices(c);
    if (ch.length === 1) fixed.add(ch[0]!);
    else wilds.push([...ch]);
  }
  if (fixed.size >= 3) return true;
  // 少量王直接回溯找最大花色数
  let best = fixed.size;
  const dfs = (idx: number, cur: Set<number>) => {
    if (cur.size >= 3) {
      best = 3;
      return;
    }
    if (idx >= wilds.length) {
      if (cur.size > best) best = cur.size;
      return;
    }
    for (const s of wilds[idx]!) {
      const had = cur.has(s);
      cur.add(s);
      dfs(idx + 1, cur);
      if (best >= 3) return;
      if (!had) cur.delete(s);
    }
  };
  dfs(0, new Set(fixed));
  return best >= 3;
}

function boardCandidates(ctx: HookContext): string[] {
  return ctx.game.eligibleTargets(ctx.self.id, { includeSelf: true });
}

function maybeTriggerThreeSuits(ctx: HookContext, st: XiaoZuState, targetId: string): HookResult {
  if (targetId === ctx.self.id) return { ok: true };
  if (ctx.game.isSuitless(targetId)) return { ok: true };
  const cards = [...ctx.game.boardCardsOf(targetId, XIAO_ZU_ZONE)];
  if (!hasThreeDistinctSuits(cards, ctx.game.isYinYangActive())) return { ok: true };

  const nextSteal = (st.stealNextLeadCounts[targetId] ?? 0) + 1;
  st.stealNextLeadCounts[targetId] = nextSteal;
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  ctx.game.announce(
    'xiao-zu',
    'zu-zhi',
    `${tName} 角色牌【阻止】区凑齐三种不同花色！须弃置其中 2 张，且下一次获得牌权时改为由 ${ctx.self.name} 获得（累计 ${nextSteal} 次）`
  );
  st.discardTargetId = targetId;
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      askPlayerId: targetId,
      prompt: '【阻止】你的角色牌已有三种不同花色，请选择 2 张弃置',
      cards,
      min: 2,
      max: 2,
      declineAllowed: false,
    },
  };
}

function finishThreeSuitsDiscard(ctx: HookContext, st: XiaoZuState, targetId: string): HookResult {
  const cards = ctx.game.boardCardsOf(targetId, XIAO_ZU_ZONE);
  const validSet = new Set(cards.map((c) => c.id));
  const picked = [...new Set((ctx.answer?.cardIds ?? []).filter((id) => validSet.has(id)))];
  const toDiscard = picked.length === 2 ? picked : cards.slice(0, 2).map((c) => c.id);
  const removed = ctx.game.removeBoardCards(targetId, toDiscard, XIAO_ZU_ZONE);
  if (removed.length > 0) ctx.game.discardDetachedCards(removed);
  st.discardTargetId = null;
  return { ok: true };
}

function applyAfterPlayPlace(ctx: HookContext, st: XiaoZuState, targetId: string): HookResult {
  const tableCards = [...(ctx.game.table()?.cards ?? [])];
  const placed: Card[] = [];
  for (const c of tableCards) {
    const moved = ctx.game.placePlayedCardOnBoard(c.id, targetId, XIAO_ZU_ZONE);
    if (moved) placed.push(moved);
  }
  if (placed.length === 0) return { ok: true };
  if (targetId === ctx.self.id) st.selfBoardCount = ctx.game.boardCardsOf(ctx.self.id, XIAO_ZU_ZONE).length;
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  ctx.game.announce(
    'xiao-zu',
    'zu-zhi',
    `${ctx.self.name} 将打出的 ${placed.map((c) => cardLabel(c)).join(' ')} 置于 ${tName} 角色牌【阻止】区`
  );
  return maybeTriggerThreeSuits(ctx, st, targetId);
}

function applyRoundEndDrawToBoard(ctx: HookContext, st: XiaoZuState, targetId: string): HookResult {
  const drawn = ctx.game.drawToBoard(targetId, XIAO_ZU_ZONE);
  if (!drawn) return { ok: true };
  if (targetId === ctx.self.id) st.selfBoardCount = ctx.game.boardCardsOf(ctx.self.id, XIAO_ZU_ZONE).length;
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  ctx.game.announce(
    'xiao-zu',
    'zu-zhi',
    `${ctx.self.name} 本回合未出牌，摸取 ${cardLabel(drawn)} 置于 ${tName} 角色牌【阻止】区`
  );
  return maybeTriggerThreeSuits(ctx, st, targetId);
}

const xiaoZu: RoleDef = {
  id: 'xiao-zu',
  name: '小祖',
  initialHandMult: 2,
  skills: [
    {
      id: 'zu-zhi',
      name: '阻止',
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE, SKILL_TIMING.TURN_END],
      description:
        '你的初始手牌为 2X 张（X 为初始游戏人数）。出牌时，可以将你一次打出的手牌放在一名角色牌之上。若你一回合不出牌，你可以摸一张牌并将其放在一名角色牌之上。若你的角色牌上存在牌，你可以用之与自己同花色的手牌替换；若其他角色牌上存在三种不同花色，其弃置其中两张牌，并自此回合起下一次获得牌权时改为由你获得。',
    },
  ],
  skillActions: [
    {
      skillId: 'zu-zhi',
      when: 'myTurn',
      anyTime: true,
      label: '阻止·同花换牌',
      visible: (s) => ((s as XiaoZuState | undefined)?.selfBoardCount ?? 0) > 0,
    },
  ],
  setup(): XiaoZuState {
    return {
      selfBoardCount: 0,
      stealNextLeadCounts: {},
      discardTargetId: null,
      swapBoardCardId: null,
      gate: null,
    };
  },
  hooks: {
    onSkillAction(ctx, req) {
      if (req.skillId !== 'zu-zhi') return;
      const st = ctx.state as XiaoZuState;
      const board = [...ctx.game.boardCardsOf(ctx.self.id, XIAO_ZU_ZONE)];
      st.selfBoardCount = board.length;
      const hand = [...ctx.game.handOf(ctx.self.id)];
      if (board.length === 0) return { ok: false, reason: '你的角色牌【阻止】区当前没有牌' };
      const yy = ctx.game.isYinYangActive();
      const swappableBoard = board.filter((bc) => hand.some((hc) => canShareSuit(bc, hc, yy)));
      if (swappableBoard.length === 0) {
        return { ok: false, reason: '手牌中没有与角色牌同花色的牌可替换' };
      }

      const a = ctx.answer;
      if (!a) {
        // 只有 1 张可替换的角色牌时，直接一步弹出同花色手牌选择，省去多余一步
        if (swappableBoard.length === 1) {
          const onlyBoard = swappableBoard[0]!;
          st.swapBoardCardId = onlyBoard.id;
          const matchingHand = hand.filter((hc) => canShareSuit(onlyBoard, hc, yy));
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: `【阻止】选择 1 张与角色牌 ${cardLabel(onlyBoard)} 同花色的手牌进行替换（可放弃）`,
              cards: matchingHand,
              min: 1,
              max: 1,
              declineAllowed: true,
            },
          };
        }
        st.swapBoardCardId = null;
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: '【阻止】选择角色牌上要换回手牌的 1 张牌（可放弃）',
            cards: swappableBoard,
            min: 1,
            max: 1,
            declineAllowed: true,
          },
        };
      }
      if (a.choice === 'decline') {
        st.swapBoardCardId = null;
        return { ok: true };
      }

      if (st.swapBoardCardId === null) {
        const bId = a.cardIds?.find((id) => swappableBoard.some((c) => c.id === id));
        if (bId === undefined) return { ok: true };
        const bCard = swappableBoard.find((c) => c.id === bId)!;
        const matchingHand = hand.filter((hc) => canShareSuit(bCard, hc, yy));
        if (matchingHand.length === 0) return { ok: true };
        st.swapBoardCardId = bId;
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【阻止】选择 1 张与 ${cardLabel(bCard)} 同花色的手牌进行替换（可放弃）`,
            cards: matchingHand,
            min: 1,
            max: 1,
            declineAllowed: true,
          },
        };
      }

      const bId = st.swapBoardCardId;
      st.swapBoardCardId = null;
      const bCard = board.find((c) => c.id === bId);
      const hId = a.cardIds?.find((id) => hand.some((c) => c.id === id));
      if (!bCard || hId === undefined) return { ok: true };
      const hCard = hand.find((c) => c.id === hId)!;
      if (!canShareSuit(bCard, hCard, yy)) return { ok: true };
      if (ctx.game.swapHandWithBoard(ctx.self.id, hId, bId, XIAO_ZU_ZONE)) {
        ctx.game.announce(
          'xiao-zu',
          'zu-zhi',
          `${ctx.self.name} 用手牌 ${cardLabel(hCard)} 替换了角色牌上的 ${cardLabel(bCard)}`
        );
      }
      return { ok: true };
    },

    afterPlay(ctx) {
      const st = ctx.state as XiaoZuState;
      if (st.discardTargetId) {
        return finishThreeSuitsDiscard(ctx, st, st.discardTargetId);
      }
      if (st.gate?.flow === 'afterPlay') {
        const tid = st.gate.targetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'zu-zhi', () => {
          st.gate = null;
          return applyAfterPlayPlace(ctx, st, tid);
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
        return applyAfterPlayPlace(ctx, st, tid);
      }

      if (ctx.game.lastPlayPhysicalId() !== ctx.self.id) return;
      const tableCards = ctx.game.table()?.cards ?? [];
      const cands = boardCandidates(ctx);
      if (tableCards.length === 0 || cands.length === 0) return;

      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: `【阻止】选择一名角色，将打出的 ${tableCards.length} 张牌放在其角色牌上（可放弃）`,
            targetCandidates: cands,
            declineAllowed: true,
          },
        };
      }
      if (a.choice === 'decline') return { ok: true };

      const tid = a.targetPlayerId ?? a.choice;
      if (!tid || !cands.includes(tid)) return { ok: true };
      if (tid !== ctx.self.id) {
        st.gate = { flow: 'afterPlay', targetId: tid };
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'zu-zhi', () => {
          st.gate = null;
          return applyAfterPlayPlace(ctx, st, tid);
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
      }
      return applyAfterPlayPlace(ctx, st, tid);
    },

    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as XiaoZuState;
      if (st.discardTargetId) {
        return finishThreeSuitsDiscard(ctx, st, st.discardTargetId);
      }
      if (st.gate?.flow === 'roundEnd') {
        const tid = st.gate.targetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'zu-zhi', () => {
          st.gate = null;
          return applyRoundEndDrawToBoard(ctx, st, tid);
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
        return applyRoundEndDrawToBoard(ctx, st, tid);
      }

      // 优先检查：本轮自然牌权拥有者是否背负「下一次获得牌权改为小祖」（次数可叠加，每次消费 1 次）
      // 仅首次进入轮末（无 ctx.answer）时结算，避免多阶段询问续跑重复扣除次数
      if (!ctx.answer) {
        const stealCount = st.stealNextLeadCounts[lastPlayerId] ?? 0;
        if (stealCount > 0 && lastPlayerId !== ctx.self.id) {
          if (stealCount <= 1) delete st.stealNextLeadCounts[lastPlayerId];
          else st.stealNextLeadCounts[lastPlayerId] = stealCount - 1;
          const origName = ctx.game.players().find((p) => p.id === lastPlayerId)?.name ?? lastPlayerId;
          ctx.game.forceNextLeader(ctx.self.id, {
            roleId: 'xiao-zu',
            skillId: 'zu-zhi',
            skillName: '阻止',
            casterId: ctx.self.id,
          });
          ctx.game.announce(
            'xiao-zu',
            'zu-zhi',
            `触发【阻止】夺权效果：${origName} 的本次牌权改为由 ${ctx.self.name} 获得${stealCount > 1 ? `（还剩 ${stealCount - 1} 次）` : ''}`
          );
        }
      }

      // 若本回合未出过牌：可摸 1 张放到任意角色牌上
      if (ctx.game.playedThisRound(ctx.self.id)) return;
      const cands = boardCandidates(ctx);
      if (cands.length === 0) return;

      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: '【阻止】本回合未出牌，选一名角色摸 1 张牌放在其角色牌上（可放弃）',
            targetCandidates: cands,
            declineAllowed: true,
          },
        };
      }
      if (a.choice === 'decline') return { ok: true };

      const tid = a.targetPlayerId ?? a.choice;
      if (!tid || !cands.includes(tid)) return { ok: true };
      if (tid !== ctx.self.id) {
        st.gate = { flow: 'roundEnd', targetId: tid };
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'zu-zhi', () => {
          st.gate = null;
          return applyRoundEndDrawToBoard(ctx, st, tid);
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
      }
      return applyRoundEndDrawToBoard(ctx, st, tid);
    },
  },
};

export default xiaoZu;
