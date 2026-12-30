// 角色：党委 —— 双技能【博学】+【闪击】（25-35.txt 第 26 号）。
// 【博学】拥有牌权（轮末她起牌）时，把摸牌阶段改成「从牌堆摸 ≤X 张（X = 人数）」，
//         并可用这些牌与若干成员交换等数量的手牌。
//         2026-12-08 用户「交换牌有点繁琐，能不能简化一下」：原来每换一张要问 4 步（还换吗 → 选人 → 挑对方牌 → 交自己牌），
//         现改为**一屏一次提交**——刚摸到的牌摊开，点「这张给谁」就换一张（他随机还你一张），换完点按钮结束。
// 【闪击】你的 3 视作王使用（可自由选择：既能当 3，也能当王补牌，引擎做双解释解析）；
//         你的 2 可以被别人的 3 压（allowAnyway 放行）。
import type { Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface QueenState {
  /** 【博学】多阶段：idle = 不在流程中；count = 选摸几张；exchange = 一屏选换牌目标；blindPick = 依次看牌背盲抽 */
  stage: 'idle' | 'count' | 'exchange' | 'blindPick';
  /** 本次摸牌阶段摸到的牌（可以被换出去） */
  drafted: number[];
  /** 待依次看牌背盲抽的交换队列 */
  pendingSwaps: { targetId: string; giveCardIds: number[] }[];
  /** 本轮累计成功交换张数 */
  swappedTotal: number;
}

/** 换牌对象：其他未淘汰、未受保护且有手牌的玩家 */
function partners(ctx: HookContext): string[] {
  return ctx.game.eligibleTargets(ctx.self.id, { requireHand: true });
}

/** 摸牌阶段：选摸几张（1..人数） */
function askCount(ctx: HookContext): HookResult {
  const x = Math.max(1, ctx.game.realPlayerCount());
  const options = Array.from({ length: x }, (_, i) => `摸 ${i + 1} 张`);
  return {
    ok: true,
    ask: {
      kind: 'choice',
      prompt: `【博学】把摸牌阶段改成摸几张？（最多 ${x} 张，之后可以拿这些牌和别人交换手牌）`,
      options,
      declineAllowed: false,
      timeoutMs: ASK_TIMEOUT.QUICK,
    },
  };
}

/** 一屏交换：刚摸到的牌摊开，逐张点目标玩家（2026-12-08 用户要求简化） */
function askExchange(ctx: HookContext, st: QueenState): HookResult | void {
  const hand = ctx.game.handOf(ctx.self.id);
  const cards = hand.filter((c) => st.drafted.includes(c.id));
  const list = partners(ctx);
  if (cards.length === 0 || list.length === 0) {
    st.stage = 'idle';
    st.drafted = [];
    return;
  }
  return {
    ok: true,
    ask: {
      kind: 'distribute',
      assignCards: true,
      // 可换任意张（0 张也行）：不要求全部指定，换完点「换完了」结束
      assignOptional: true,
      prompt: `【博学】把刚摸的牌点给谁就从他牌背盲抽一张交换；不换就直接结束`,
      cards,
      cardCount: cards.length,
      targetCandidates: list,
      declineAllowed: true,
      timeoutMs: ASK_TIMEOUT.EXTENDED,
    },
  };
}

/** 执行一次博学盲抽交换 */
function performBlindSwap(
  ctx: HookContext,
  st: QueenState,
  head: { targetId: string; giveCardIds: number[] },
  takenList: readonly Card[],
): void {
  const giveCards: Card[] = [];
  const takeCards: Card[] = [];
  const selfHand = ctx.game.handOf(ctx.self.id);
  const targetHand = ctx.game.handOf(head.targetId);
  for (let i = 0; i < takenList.length; i++) {
    const giveId = head.giveCardIds[i];
    if (giveId === undefined) continue;
    const mine = selfHand.find((c) => c.id === giveId);
    const taken = targetHand.find((c) => c.id === takenList[i]!.id);
    if (!mine || !taken) continue;
    giveCards.push(mine);
    takeCards.push(taken);
  }
  if (giveCards.length === 0) return;
  const giveIds = giveCards.map((c) => c.id);
  const takeIds = takeCards.map((c) => c.id);
  ctx.game.giveFrom(ctx.self.id, giveIds);
  ctx.game.giveFrom(head.targetId, takeIds);
  ctx.game.giveTo(head.targetId, giveCards);
  ctx.game.giveTo(ctx.self.id, takeCards);
  const givenSet = new Set(giveIds);
  st.drafted = st.drafted.filter((x) => !givenSet.has(x));
  st.swappedTotal += giveCards.length;
}

/** 弹出队列下一位目标的看牌背盲抽询问；队列为空则收尾播报 */
function askNextBlindSwap(ctx: HookContext, st: QueenState): HookResult | void {
  while (st.pendingSwaps.length > 0) {
    const head = st.pendingSwaps[0]!;
    const theirs = ctx.game.handOf(head.targetId);
    const mineHand = ctx.game.handOf(ctx.self.id);
    const validGive = head.giveCardIds.filter((id) => mineHand.some((c) => c.id === id));
    const count = Math.min(validGive.length, theirs.length);
    if (count <= 0) {
      st.pendingSwaps.shift();
      continue;
    }
    head.giveCardIds = validGive.slice(0, count);
    if (count === theirs.length) {
      st.pendingSwaps.shift();
      performBlindSwap(ctx, st, head, [...theirs]);
      continue;
    }
    const targetName = ctx.game.players().find((p) => p.id === head.targetId)?.name ?? head.targetId;
    return {
      ok: true,
      ask: {
        kind: 'pickCards',
        prompt: `【博学】从 ${targetName} 的手牌背面盲抽 ${count} 张用于交换`,
        cards: [...theirs],
        min: count,
        max: count,
        hidden: true,
        declineAllowed: false,
        timeoutMs: ASK_TIMEOUT.NORMAL,
      },
    };
  }
  if (st.swappedTotal > 0) {
    ctx.game.announce('queen', 'bo-xue', `【博学】用手牌与别人交换了 ${st.swappedTotal} 张`);
  }
  st.stage = 'idle';
  st.drafted = [];
  st.pendingSwaps = [];
  st.swappedTotal = 0;
  return;
}

/** 【博学】多阶段推进：返回 ask 继续问，返回 undefined = 本次摸牌阶段结束 */
function boXueStep(ctx: HookContext, st: QueenState): HookResult | void {
  if (st.stage === 'count') {
    const n = Number.parseInt(String(ctx.answer?.choice ?? '').replace(/[^0-9]/g, ''), 10);
    const x = Math.max(1, ctx.game.realPlayerCount());
    if (!Number.isFinite(n) || n < 1 || n > x) return askCount(ctx);
    const before = new Set(ctx.game.handOf(ctx.self.id).map((c) => c.id));
    ctx.game.draw(ctx.self.id, n, { isDrawPhase: true });
    st.drafted = ctx.game
      .handOf(ctx.self.id)
      .filter((c) => !before.has(c.id))
      .map((c) => c.id);
    ctx.game.announce('queen', 'bo-xue', `【博学】摸 ${n} 张，可用来交换手牌`);
    if (st.drafted.length === 0) {
      st.stage = 'idle';
      return;
    }
    st.stage = 'exchange';
    return askExchange(ctx, st);
  }
  if (st.stage === 'exchange') {
    const dist = ctx.answer?.distribution ?? {};
    const list = partners(ctx);
    const hand = ctx.game.handOf(ctx.self.id);
    // 只认「还在手里的、本轮刚摸到的」牌；目标必须是能换的人
    const entries = Object.entries(dist).filter(
      ([id, pid]) => st.drafted.includes(Number(id)) && hand.some((c) => c.id === Number(id)) && list.includes(pid)
    );
    if (entries.length === 0) {
      st.stage = 'idle';
      st.drafted = [];
      st.pendingSwaps = [];
      st.swappedTotal = 0;
      return;
    }
    const grouped = new Map<string, number[]>();
    const seenCardIds = new Set<number>();
    for (const [idStr, pid] of entries) {
      const id = Number(idStr);
      if (seenCardIds.has(id)) continue;
      seenCardIds.add(id);
      const arr = grouped.get(pid) ?? [];
      arr.push(id);
      grouped.set(pid, arr);
    }
    st.pendingSwaps = [...grouped.entries()].map(([targetId, giveCardIds]) => ({ targetId, giveCardIds }));
    st.swappedTotal = 0;
    st.stage = 'blindPick';
    return askNextBlindSwap(ctx, st);
  }
  if (st.stage === 'blindPick') {
    const head = st.pendingSwaps.shift();
    if (head) {
      const theirs = ctx.game.handOf(head.targetId);
      const pickedIds = [...new Set((ctx.answer?.cardIds ?? []).filter((id) => theirs.some((c) => c.id === id)))];
      const count = Math.min(head.giveCardIds.length, theirs.length);
      const takenList =
        pickedIds.length >= count
          ? pickedIds.slice(0, count).map((id) => theirs.find((c) => c.id === id)!)
          : theirs.slice(0, count);
      performBlindSwap(ctx, st, head, takenList);
    }
    return askNextBlindSwap(ctx, st);
  }
  return;
}

const queen: RoleDef = {
  id: 'queen',
  seatOrder: 26,
  name: '党委',
  // 【闪击】3 视作王：引擎对这张牌做双解释解析（可当 3、也可当王补牌）
  wildRanks: [3],
  skills: [
    {
      id: 'bo-xue',
      name: '博学',
      description:
        '拥有牌权时，你可以把摸牌阶段改为从牌堆摸 ≤X 张（X = 人数），并用这些牌与若干成员交换等数量的手牌（从对方牌背里自己抽一张）',
    },
    {
      id: 'shan-ji',
      name: '闪击',
      description: '你的 3 视作王使用（既能当 3，也能当王补牌/组成牌型）；你的 2 可以被别人的 3 压',
    },
  ],
  setup(): QueenState {
    return { stage: 'idle', drafted: [], pendingSwaps: [], swappedTotal: 0 };
  },
  hooks: {
    onRoundEnd(ctx): HookResult | void {
      const st = ctx.state as QueenState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      // 【博学】流程续跑：结束时抑制默认的轮末摸牌（摸牌阶段已经被这套流程替换）
      if (st.stage !== 'idle') {
        const r = boXueStep(ctx, st);
        if (r) return r;
        return { ok: true, modify: { suppressDraw: true } };
      }
      if (ctx.game.roundLastPlayerId() !== ctx.self.id) return;
      st.stage = 'count';
      st.drafted = [];
      return askCount(ctx);
    },

    // 【闪击】你的 2 可以被别人的 3 压（正序 2 压一切、只有炸弹能压——只对「自己的 2」开这个口子）
    beforePlay(ctx, payload): HookResult | void {
      const mine = ctx.game.turnPlayerId() === ctx.self.id;
      if (mine) return;
      const { combo, table } = payload;
      if (!table) return;
      if (ctx.game.tableOwnerId() !== ctx.self.id) return; // 桌上的 2 必须是她的
      if (ctx.game.orderReversed()) return; // 倒序里 3 本来就最大，无需豁免
      if (table.type === combo.type && (table.type === 'single' || table.type === 'pair') && table.rank === 15 && combo.rank === 3) {
        ctx.game.announce('queen', 'shan-ji', '【闪击】3 可以压 2');
        return { ok: true, allowAnyway: true };
      }
    },
  },
};

export default queen;
