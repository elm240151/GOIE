// 角色：公主 —— 双技能【大风】+【楼兰】（25-35.txt 第 25 号）。
// 【大风】获得牌权时、或压了别人的手牌时，若手牌 ≥4：跳过摸牌阶段（若存在），
//         选 3 张手牌交给 X 名角色（自己定哪张给谁），然后摸 4−X 张。
//         2026-12-07 用户定稿：两处触发都算——一轮中间压牌也照样「给 3 张、摸 4−X」；
//         分配**不是随机**，是公主自己定哪张给谁；X = 实际收到牌的人数（1..3），给牌对象不含自己。
//         2026-12-08 用户定稿：**一步完成**——同一个 distribute 询问里同时提交「哪 3 张」和「每张给谁」，
//         客户端可以一键全给一个人，也可以展开逐张分；不发动 / 超时 = 照常摸牌（不再白丢摸牌）。
// 【楼兰】牌被黑色或杂色牌压、或她压了别人的牌 → 得「干尸的诅咒」；可摸 2 张解除；
//         诅咒中「始终最后一个接牌」= 转到她先跳过，别人都过完了再问她（2026-12-07 用户定稿；
//         杂色 = 一手牌里出现黑红两种颜色即可，不要求同点数）。
import { suitChoices, type Card } from '../cards';
import type { Combo } from '../engine/combos';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface PrincessState {
  /** 是否处于「干尸的诅咒」 */
  cursed: boolean;
  /** 【大风】流程：idle = 不在流程中；confirm = 问是否发动；assign = 一步式选牌 + 定目标 */
  stage: 'idle' | 'confirm' | 'assign';
  /** 【大风】本次触发来源：roundEnd = 轮末获得牌权（要抑制默认摸牌）；beat = 一轮中间压牌 */
  mode: 'roundEnd' | 'beat' | null;
  /** 【大风】本次流程是否真的把牌给出去了（只有给出去了才抑制默认摸牌） */
  doneFlow: boolean;
}

/** 可以收牌的对象：其他未淘汰且未受保护的玩家 */
function receivers(ctx: HookContext): string[] {
  return ctx.game.eligibleTargets(ctx.self.id);
}

/** 一手的颜色集合（红 / 黑；王按两种花色算） */
function colorsOf(combo: Combo): Set<'red' | 'black'> {
  const out = new Set<'red' | 'black'>();
  for (const c of combo.cards) {
    for (const s of suitChoices(c)) out.add(s === 1 || s === 3 ? 'red' : 'black');
  }
  return out;
}

/** 【楼兰】触发判定：被黑色或杂色牌压（黑色 = 有一张纯黑牌；杂色 = 一手里黑红都有） */
function beatenByBlackOrMixed(combo: Combo): boolean {
  const colors = colorsOf(combo);
  if (colors.size >= 2) return true;
  return combo.cards.some((c) => suitChoices(c).every((s) => s === 0 || s === 2));
}

/**
 * 【大风】一步式分配询问：选哪 3 张 + 每张给谁，都在这一个询问里（`cardIds` + `distribution`）。
 * 卡面下发的是她当前整副手牌，`min/max = 3`；`declineAllowed: true` 表示可以「这次不给了」。
 */
function assignAsk(ctx: HookContext, reason?: string): HookResult {
  return {
    ok: true,
    ask: {
      kind: 'distribute',
      assignCards: true,
      prompt:
        reason ??
        '【大风】选 3 张手牌，再点目标玩家交给谁（可以全给一个人，也可以分开给）；给 X 个人就摸 4−X 张',
      cards: [...ctx.game.handOf(ctx.self.id)],
      min: 3,
      max: 3,
      cardCount: 3,
      targetCandidates: receivers(ctx),
      declineAllowed: true,
      timeoutMs: ASK_TIMEOUT.EXTENDED,
    },
  };
}

/** 【大风】流程推进：返回 ask 继续问，返回 undefined = 本次结束 */
function daFengStep(ctx: HookContext, st: PrincessState): HookResult | void {
  if (st.stage === 'confirm') {
    // 第一拍：只发询问，不改状态（红线：返回 ask 前不改状态）
    if (!ctx.answer) {
      return {
        ok: true,
        ask: {
          kind: 'confirm',
          prompt: '是否发动【大风】？选 3 张手牌交给别人（给 X 个人就摸 4−X 张）',
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    }
    if (ctx.answer.choice !== 'yes') {
      st.stage = 'idle';
      st.mode = null;
      st.doneFlow = false;
      return;
    }
    st.stage = 'assign';
    return assignAsk(ctx);
  }
  if (st.stage !== 'assign') return;

  // 放弃 / 超时：本次取消——不给牌，也不抑制默认摸牌（避免被无限重问）
  if (!ctx.answer || ctx.answer.choice === 'decline') {
    st.stage = 'idle';
    st.mode = null;
    st.doneFlow = false;
    ctx.game.announce('princess', 'da-feng', '【大风】放弃发动');
    return;
  }

  const hand = ctx.game.handOf(ctx.self.id);
  const okTargets = new Set(receivers(ctx));
  const ids = [...new Set(ctx.answer.cardIds ?? [])];
  const cards = ids.map((id) => hand.find((c) => c.id === id)).filter((c): c is Card => !!c);
  if (cards.length !== 3) {
    return assignAsk(ctx, `【大风】要选满 3 张（当前选了 ${cards.length} 张），请重新选择`);
  }
  const dist = ctx.answer.distribution ?? {};
  const groups = new Map<string, Card[]>();
  for (const card of cards) {
    const target = dist[String(card.id)];
    if (!target || !okTargets.has(target)) {
      // 有牌没指定目标：原样重问（不吞询问）
      return assignAsk(ctx, '【大风】每张牌都要指定一个其他玩家，请重新分配');
    }
    const arr = groups.get(target) ?? [];
    arr.push(card);
    groups.set(target, arr);
  }
  const x = groups.size;
  if (x === 0) {
    st.stage = 'idle';
    st.mode = null;
    st.doneFlow = false;
    return;
  }
  for (const [target, list] of groups) {
    ctx.game.giveFrom(ctx.self.id, list.map((c) => c.id));
    ctx.game.giveTo(target, list);
  }
  const receive = Math.max(0, 4 - x);
  if (receive > 0) ctx.game.draw(ctx.self.id, receive);
  ctx.game.announce('princess', 'da-feng', `【大风】送出 3 张给 ${x} 名玩家，摸 ${receive} 张`);
  st.stage = 'idle';
  st.doneFlow = true;
  // mode 先留着：onRoundEnd 靠它判断要不要抑制默认摸牌
}

const princess: RoleDef = {
  id: 'princess',
  seatOrder: 25,
  name: '公主',
  skills: [
    {
      id: 'da-feng',
      name: '大风',
      description:
        '获得牌权时、或你压了别人的手牌时，若手牌 ≥4：可以跳过摸牌阶段（若存在），选 3 张手牌交给 X 名角色（自己定哪张给谁，X=1..3），然后摸 4−X 张；不发动则照常摸牌',
    },
    {
      id: 'lou-lan',
      name: '楼兰',
      description:
        '你的牌被黑色或杂色牌压、或你压了别人的牌时，获得「干尸的诅咒」；可以摸 2 张解除。诅咒中你始终最后一个接牌（别人都过完才轮到你；你接上后其余人仍可继续响应）',
    },
  ],
  skillActions: [
    {
      skillId: 'lou-lan',
      when: 'myTurn',
      anyTime: true,
      label: '解除诅咒（摸 2 张）',
      // 状态门槛（不是每局次数）：只有中了诅咒才出现按钮；**不能用 remaining**，否则会标成「剩 1」
      visible: (s) => !!(s as PrincessState).cursed,
    },
  ],
  setup(): PrincessState {
    return { cursed: false, stage: 'idle', mode: null, doneFlow: false };
  },
  hooks: {
    afterPlay(ctx): HookResult | void {
      const st = ctx.state as PrincessState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      // 【大风】流程续跑（多阶段询问）
      if (st.stage !== 'idle') return daFengStep(ctx, st);
      const playedId = ctx.game.lastPlayPhysicalId();
      const mine = playedId === ctx.self.id;
      // 【楼兰】压了别人的牌 → 得诅咒
      if (mine && ctx.game.prevTable() && !st.cursed) {
        st.cursed = true;
        ctx.game.setDeferredResponder(ctx.self.id);
        ctx.game.announce('princess', 'lou-lan', '【楼兰】获得「干尸的诅咒」（最后一个接牌）');
      }
      // 【大风】压了别人的牌：手牌 ≥4 就能发动（一轮中间没有摸牌阶段，照样给 3 摸 4−X）
      if (!mine || !ctx.game.prevTable()) return;
      if (ctx.game.handOf(ctx.self.id).length < 4) return;
      if (receivers(ctx).length === 0) return;
      st.stage = 'confirm';
      st.mode = 'beat';
      st.doneFlow = false;
      return daFengStep(ctx, st);
    },

    // 被别人压：她刚打出的牌型被新的一手压过 → 看这一手是不是黑色 / 杂色
    onPlayInterrupt(ctx, combo): HookResult | void {
      const st = ctx.state as PrincessState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (st.cursed) return;
      if (ctx.game.prevTableOwnerId() !== ctx.self.id) return; // 被压的才是她
      if (combo.suitless || !beatenByBlackOrMixed(combo)) return;
      st.cursed = true;
      ctx.game.setDeferredResponder(ctx.self.id);
      ctx.game.announce('princess', 'lou-lan', '【楼兰】被黑色/杂色牌压，获得「干尸的诅咒」（最后一个接牌）');
    },

    onRoundEnd(ctx): HookResult | void {
      const st = ctx.state as PrincessState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      // 【大风】流程续跑
      if (st.stage !== 'idle') {
        const r = daFengStep(ctx, st);
        if (r) return r;
        // 只有真的把牌给出去了，才把默认摸牌换成 4−X；拒绝/放弃/超时会照常摸牌
        const done = st.doneFlow && st.mode === 'roundEnd';
        st.doneFlow = false;
        st.mode = null;
        return done ? { ok: true, modify: { suppressDraw: true } } : undefined;
      }
      // 只有「获得牌权」的她才在轮末走这套（摸牌换成给 3 摸 4−X）
      if (ctx.game.roundLastPlayerId() !== ctx.self.id) return;
      if (ctx.game.handOf(ctx.self.id).length < 4) return;
      if (receivers(ctx).length === 0) return;
      st.stage = 'confirm';
      st.mode = 'roundEnd';
      st.doneFlow = false;
      return daFengStep(ctx, st);
    },

    onSkillAction(ctx, req): HookResult | void {
      const st = ctx.state as PrincessState;
      if (req.skillId !== 'lou-lan') return;
      if (!st.cursed) return { ok: false, reason: '当前没有「干尸的诅咒」' };
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: '是否摸 2 张解除「干尸的诅咒」？（摸牌后会正常计入你的手牌）',
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;
      ctx.game.draw(ctx.self.id, 2);
      st.cursed = false;
      ctx.game.setDeferredResponder(null);
      ctx.game.announce('princess', 'lou-lan', '【楼兰】摸 2 张，解除「干尸的诅咒」');
    },
  },
};

export default princess;
