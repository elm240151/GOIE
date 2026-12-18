// 角色：修普诺斯 Sleepyhead —— 三技能【眠龙】+【出世】+【不合时宜】（25-35.txt 第 38 行，31 号席）。
// 代词：他（2026-12-08 用户明确「修普诺斯在这里是他」）。
//
// 【眠龙】轮到他出牌时可以进入睡眠：睡眠中不得做出任何响应、也不能出牌、还不能被其他人的技能指定；
//         轮到他出牌时若在睡眠，可以选择摸 1 张明置进「睡眠之家」（明置私人区，至多 6 张、不算手牌）。
// 【出世】睡眠之家 ≥5 张时可以醒来；醒来后，轮到他出牌时可以弃 1 张手牌 + 从睡眠之家摸 1 张，
//         并跳过这次出牌阶段；若替换前他是牌权拥有者，牌权顺延下家。
//         2026-12-08 用户定稿：醒来后**每回合**都能做这套「替换」。
// 【不合时宜】限定技（锁定，两个效果只生效一个，谁先触发谁消费）：
//   ① 第一个人打完手牌时，令他摸 1 张——是王则他直接获胜，否则继续（连他自己打光也照样触发）。
//   ② 他因任何原因被淘汰时，清空睡眠之家、弃掉手牌、摸 5 张重新回到游戏。
import { isJoker } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface SleepyState {
  /** 【不合时宜】是否已经用掉（①②共用一个标记） */
  usedBuhe: boolean;
  /** 【眠龙】已进入睡眠、正在问「要不要同时摸 1 张进睡眠之家」 */
  enterAsked?: boolean;
  /** 【出世·替换】当前阶段：弃手牌 / 从睡眠之家选牌 */
  replaceStage?: 'hand' | 'house' | null;
  /** 【出世·替换】已选好要弃的手牌 */
  replaceHandPick?: number | null;
}

/** 睡眠之家上限（原文：至多存在六张牌） */
const HOUSE_MAX = 6;

/** 手牌 + 扣置（范文/尖叫鸡）合计 —— 空手口径与引擎一致 */
function handHeldTotal(ctx: HookContext, playerId: string): number {
  const held = ctx.game.heldGroupsOf(playerId).reduce((s, g) => s + g.cards.length, 0);
  return ctx.game.handOf(playerId).length + held;
}

/** 【眠龙】进入睡眠（自己回合内主动发动）：这一回合直接结束，入睡时可以顺手摸 1 张进睡眠之家 */
function enterSleep(ctx: HookContext): HookResult {
  const self = ctx.self.id;
  const st = ctx.state as SleepyState | undefined;
  const house = ctx.game.sleepHouseOf(self);
  // 第二拍：已入睡，回答「要不要顺手摸 1 张进睡眠之家」（这一拍必须先于「已经在睡眠中」的拦截）
  if (st?.enterAsked) {
    st.enterAsked = false;
    if (ctx.answer?.choice === 'yes') ctx.game.sleepAdd(self, 1);
    return { ok: true, modify: { endTurn: true } };
  }
  if (ctx.game.isAsleep(self)) return { ok: false, reason: '【眠龙】他已经在睡眠中' };
  ctx.game.setAsleep(self, true);
  ctx.game.announce('sleepyhead', 'mian-long', '【眠龙】修普诺斯进入睡眠（本轮不出牌）');
  if (house.length >= HOUSE_MAX) return { ok: true, modify: { endTurn: true } };
  if (st) st.enterAsked = true;
  return {
    ok: true,
    ask: {
      kind: 'confirm',
      prompt: `【眠龙】已进入睡眠：是否顺手摸 1 张明置进睡眠之家？（${house.length}/${HOUSE_MAX}）`,
    },
  };
}

/** 【出世】一个按钮两用：睡眠中 = 醒来（睡眠之家 ≥5 张）；醒着 = 弃 1 张手牌换睡眠之家 1 张并跳过出牌阶段 */
function chuShi(ctx: HookContext, preCardIds?: number[]): HookResult {
  if (ctx.game.isAsleep(ctx.self.id)) return wakeUp(ctx);
  return replaceCard(ctx, preCardIds);
}

/** 【出世】醒来（睡眠之家 ≥5 张） */
function wakeUp(ctx: HookContext): HookResult {
  const self = ctx.self.id;
  if (!ctx.game.isAsleep(self)) return { ok: false, reason: '【出世】他不在睡眠中' };
  const house = ctx.game.sleepHouseOf(self);
  if (house.length < 5) {
    return { ok: false, reason: `【出世】睡眠之家只有 ${house.length} 张，还没睡够 5 张` };
  }
  ctx.game.setAsleep(self, false);
  ctx.game.announce('sleepyhead', 'chu-shi', `【出世】修普诺斯醒来（睡眠之家 ${house.length} 张）`);
  return { ok: true };
}

/** 【出世·替换】弃 1 张手牌 + 从睡眠之家**自选**摸 1 张 + 跳过这次出牌阶段 */
function replaceCard(ctx: HookContext, preCardIds?: number[]): HookResult {
  const self = ctx.self.id;
  const st = ctx.state as SleepyState | undefined;
  if (ctx.game.isAsleep(self)) return { ok: false, reason: '【出世】他还在睡眠中，要先醒来' };
  const house = ctx.game.sleepHouseOf(self);
  if (house.length === 0) return { ok: false, reason: '【出世】睡眠之家是空的' };
  if (ctx.game.turnPlayerId() !== self) return { ok: false, reason: '【出世】不是他的回合' };
  const hand = ctx.game.handOf(self);
  if (hand.length === 0) return { ok: false, reason: '【出世】他没有手牌可以弃' };

  // 放弃（只在「弃手牌」这一步给）：本次不替换，回合照常继续
  if (ctx.answer?.choice === 'decline') {
    if (st) {
      st.replaceStage = null;
      st.replaceHandPick = null;
    }
    return { ok: true };
  }

  // 第二步：从睡眠之家里自选 1 张
  if (st?.replaceStage === 'house') {
    const picks = ctx.answer?.cardIds ?? [];
    const handPick = st.replaceHandPick ?? null;
    st.replaceStage = null;
    st.replaceHandPick = null;
    if (handPick === null || picks.length === 0) {
      return { ok: false, reason: '【出世】没有选好要弃的手牌' };
    }
    ctx.game.discardFromHand(self, [handPick]);
    const taken = house.find((c) => c.id === picks[0]) ?? house[0]!;
    ctx.game.sleepTake(self, [taken.id]);
    ctx.game.announce(
      'sleepyhead',
      'chu-shi',
      `【出世】修普诺斯弃 1 张手牌、从睡眠之家取走 1 张（${isJoker(taken) ? '王' : `点数 ${taken.rank}`}），跳过出牌阶段`
    );
    return { ok: true, modify: { endTurn: true } };
  }

  // 第二步：手牌已选好 → 问要带走睡眠之家的哪一张
  if (st?.replaceStage === 'hand') {
    const picks = ctx.answer?.cardIds ?? [];
    const handPick = picks[0];
    if (handPick === undefined || !ctx.game.handOf(self).some((c) => c.id === handPick)) {
      st.replaceStage = null;
      return { ok: true };
    }
    st.replaceHandPick = handPick;
    st.replaceStage = 'house';
    return {
      ok: true,
      ask: {
        kind: 'pickCards',
        cards: [...house],
        min: 1,
        max: 1,
        declineAllowed: false,
        prompt: '【出世·替换】从睡眠之家自选 1 张带走（牌已弃好）',
      },
    };
  }

  // 第一步：支持先选 1 张手牌点【出世】直接跳过选弃牌，直奔睡眠之家选牌（可放弃防误触）
  if (!ctx.answer && !st?.replaceStage && preCardIds?.length === 1 && hand.some((c) => c.id === preCardIds[0])) {
    if (st) {
      st.replaceHandPick = preCardIds[0]!;
      st.replaceStage = 'house';
    }
    return {
      ok: true,
      ask: {
        kind: 'pickCards',
        cards: [...house],
        min: 1,
        max: 1,
        declineAllowed: true,
        prompt: '【出世·替换】已选要弃的手牌，请从睡眠之家自选 1 张带走（可放弃）',
      },
    };
  }

  // 第一步：先选要弃的手牌
  if (st) st.replaceStage = 'hand';
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      cards: [...hand],
      min: 1,
      max: 1,
      declineAllowed: true,
      prompt: '【出世·替换】弃 1 张手牌（下一步从睡眠之家自选 1 张带走），跳过这次出牌阶段',
    },
  };
}

const sleepyhead: RoleDef = {
  id: 'sleepyhead',
  seatOrder: 31,
  name: '修普诺斯',
  skills: [
    {
      id: 'mian-long',
      name: '眠龙',
      description:
        '轮到出牌时可以进入睡眠：睡眠中不得做出任何响应、不能出牌，也不能被其他人的技能指定。' +
        '进入睡眠的这一次也可以顺手摸 1 张明置于睡眠之家；此后若轮到他出牌时处于睡眠，同样可以摸 1 张明置（至多 6 张）。',
    },
    {
      id: 'chu-shi',
      name: '出世',
      description:
        '睡眠之家有 5 张及以上时可以醒来。醒来后每回合轮到他出牌时，可以弃 1 张手牌、' +
        '从睡眠之家摸 1 张，并跳过这次出牌阶段；若替换前他是牌权拥有者，牌权顺延下家。',
    },
    {
      id: 'bu-he-shi-yi',
      name: '不合时宜',
      locked: true,
      description:
        '限定技、锁定技（亡语）。①第一个人打完手牌时自动令他摸 1 张：是王则他直接获胜，否则继续（他自己打光也触发）；' +
        '②他被淘汰时，清空睡眠之家、弃掉手牌、摸 5 张重新回到游戏。两个效果只生效一个。',
      remaining: (state) => ((state as SleepyState | undefined)?.usedBuhe ? 0 : 1),
    },
  ],
  setup: (): SleepyState => ({ usedBuhe: false }),
  deathrattleHooks: ['afterPlay'],
  skillActions: [
    { skillId: 'mian-long', when: 'myTurn', label: '眠龙' },
    { skillId: 'chu-shi', when: 'myTurn', anyTime: true, label: '出世' },
  ],
  hooks: {
    onTurnStart(ctx): HookResult | void {
      const self = ctx.self.id;
      if (ctx.game.turnPlayerId() !== self) return;
      if (!ctx.game.isAsleep(self)) return;
      // 第二拍：答案已回来（yes = 摸 1 张进睡眠之家），无论加不加都要过牌
      if (ctx.answer) {
        if (ctx.answer.choice === 'yes') ctx.game.sleepAdd(self, 1);
        return { ok: true, modify: { forcePass: [self] } };
      }
      const house = ctx.game.sleepHouseOf(self);
      if (house.length >= HOUSE_MAX) {
        return { ok: true, modify: { forcePass: [self] } };
      }
      return {
        ok: true,
        ask: {
          kind: 'confirm',
          prompt: `【眠龙】睡眠中：是否摸 1 张明置进睡眠之家？（${house.length}/${HOUSE_MAX}）`,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },

    onSkillAction(ctx, req): HookResult | void {
      if (req.skillId === 'mian-long') return enterSleep(ctx);
      if (req.skillId === 'chu-shi') return chuShi(ctx, req.cardIds);
    },

    /** 【不合时宜】①：第一个打光手牌的人摸 1 张，是王则直接获胜 */
    afterPlay(ctx): HookResult | void {
      const st = ctx.state as SleepyState | undefined;
      const finisher = ctx.game.lastPlayPhysicalId() ?? ctx.self.id;
      if (!st || st.usedBuhe) return;
      if (ctx.game.eliminated(finisher)) return;
      if (handHeldTotal(ctx, finisher) > 0) return;
      const who = ctx.game.players().find((p) => p.id === finisher)?.name ?? finisher;
      const before = new Set(ctx.game.handOf(finisher).map((c) => c.id));
      ctx.game.draw(finisher, 1);
      const drawn = ctx.game.handOf(finisher).find((c) => !before.has(c.id));
      if (!drawn) return;
      st.usedBuhe = true;
      if (isJoker(drawn)) {
        ctx.game.announce('sleepyhead', 'bu-he-shi-yi', `${who} 摸到的是王——直接获胜！`, { banner: true });
        ctx.game.forceWin(finisher);
        return;
      }
      ctx.game.announce('sleepyhead', 'bu-he-shi-yi', `${who} 打光了手牌，令其摸 1 张，游戏继续`, { banner: true });
    },

    /** 【不合时宜】②：被淘汰时回到游戏（{ok:false} = 阻止本次淘汰） */
    onEliminate(ctx, info): HookResult | void {
      const st = ctx.state as SleepyState | undefined;
      if (!st || st.usedBuhe) return;
      if (info.playerId !== ctx.self.id) return;
      st.usedBuhe = true;
      const self = ctx.self.id;
      ctx.game.sleepClear(self);
      const hand = ctx.game.handOf(self).map((c) => c.id);
      if (hand.length > 0) ctx.game.discardFromHand(self, hand);
      ctx.game.draw(self, 5);
      ctx.game.announce('sleepyhead', 'bu-he-shi-yi', '【不合时宜】睡眠之家清空，摸 5 张重新回到游戏');
      return { ok: false, reason: '【不合时宜】重新回到游戏' };    },
  },
};

export default sleepyhead;
