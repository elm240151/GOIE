// 角色：党委 —— 双技能【博学】+【闪击】（25-35.txt 第 26 号）。
// 【博学】拥有牌权（轮末她起牌）时，把摸牌阶段改成「从牌堆摸 ≤X 张（X = 人数）」，
//         并可用这些牌与若干成员交换等数量的手牌。
//         2026-12-08 用户「交换牌有点繁琐，能不能简化一下」：原来每换一张要问 4 步（还换吗 → 选人 → 挑对方牌 → 交自己牌），
//         现改为**一屏一次提交**——刚摸到的牌摊开，点「这张给谁」就换一张（他随机还你一张），换完点按钮结束。
// 【闪击】你的 3 视作王使用（可自由选择：既能当 3，也能当王补牌，引擎做双解释解析）；
//         你的 2 可以被别人的 3 压（allowAnyway 放行）。
import type { HookContext, HookResult, RoleDef } from './types';

interface QueenState {
  /** 【博学】多阶段：idle = 不在流程中；count = 选摸几张；exchange = 一屏交换 */
  stage: 'idle' | 'count' | 'exchange';
  /** 本次摸牌阶段摸到的牌（可以被换出去） */
  drafted: number[];
}

/** 换牌对象：其他未淘汰、且有手牌的玩家 */
function partners(ctx: HookContext): string[] {
  return ctx.game
    .players()
    .filter((p) => p.id !== ctx.self.id && !ctx.game.eliminated(p.id) && ctx.game.handOf(p.id).length > 0)
    .map((p) => p.id);
}

/** 摸牌阶段：选摸几张（1..人数） */
function askCount(ctx: HookContext): HookResult {
  const x = Math.max(1, ctx.game.players().length);
  const options = Array.from({ length: x }, (_, i) => `摸 ${i + 1} 张`);
  return {
    ok: true,
    ask: {
      kind: 'choice',
      prompt: `【博学】把摸牌阶段改成摸几张？（最多 ${x} 张，之后可以拿这些牌和别人交换手牌）`,
      options,
      declineAllowed: false,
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
      prompt: `【博学】把刚摸的牌点给谁就和他换一张（他会随机还你一张）；不换就直接结束`,
      cards,
      cardCount: cards.length,
      targetCandidates: list,
      declineAllowed: true,
    },
  };
}

/** 【博学】多阶段推进：返回 ask 继续问，返回 undefined = 本次摸牌阶段结束 */
function boXueStep(ctx: HookContext, st: QueenState): HookResult | void {
  if (st.stage === 'count') {
    const n = Number.parseInt(String(ctx.answer?.choice ?? '').replace(/[^0-9]/g, ''), 10);
    const x = Math.max(1, ctx.game.players().length);
    if (!Number.isFinite(n) || n < 1 || n > x) return askCount(ctx);
    const before = new Set(ctx.game.handOf(ctx.self.id).map((c) => c.id));
    ctx.game.draw(ctx.self.id, n);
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
      return;
    }
    let done = 0;
    for (const [idStr, pid] of entries) {
      const id = Number(idStr);
      const mine = ctx.game.handOf(ctx.self.id).find((c) => c.id === id);
      const theirs = ctx.game.handOf(pid);
      if (!mine || theirs.length === 0) continue;
      const taken = theirs[Math.floor(ctx.rng() * theirs.length)]!;
      ctx.game.giveFrom(ctx.self.id, [id]);
      ctx.game.giveTo(pid, [mine]);
      ctx.game.giveFrom(pid, [taken.id]);
      ctx.game.giveTo(ctx.self.id, [taken]);
      st.drafted = st.drafted.filter((x) => x !== id);
      done++;
    }
    if (done > 0) ctx.game.announce('queen', 'bo-xue', `【博学】用手牌与别人交换了 ${done} 张`);
    st.stage = 'idle';
    st.drafted = [];
    return;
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
    return { stage: 'idle', drafted: [] };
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
