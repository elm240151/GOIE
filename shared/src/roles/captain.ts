// 角色：阿色 —— 技能【抽你】【再问】。
// 【抽你】整备阶段（拥有牌权、摸牌前）发动，每局限 X+2 次（X = 人数）：指定一人，
//   新起的一轮里只有其能响应你的牌（被指定者淘汰/掉线限制继续有效）。
//   首回合没有摸牌阶段但仍有整备阶段：开局先手的阿色在起牌前同样可以发动。
// 【再问】每轮限一次（确认弃权即消耗）：有人压你的牌（插队也算）时，压牌者须再打出一张
//   与其那手牌中任意一张同点数或同花色的牌（王按实际代表点数，花色取对阿色最有利的一种），明置桌旁；
//   打不出/弃权/超时 → 那手牌视作你打出（归属改写：轮转从你下家继续，判定对你生效）。
//   压牌者已打出最后一张牌时不再问（谁打完谁赢，引擎收尾直接判其获胜）。
import { forcedSuitOverlap, isJoker, jokerSuits, yinYangSuit, type Card } from '../cards';
import type { Combo } from '../engine/combos';
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillAsk, type SkillUsageLimit } from './types';

const ZAI_WEN_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1, consumeOn: 'ask' };

export { jokerSuits }; // 兼容旧导入（王的包含花色已上收至 cards.ts，2026-10-03）

interface CaptainState {
  /** 抽你剩余次数（每局 X+2 次） */
  uses: number;
  /** 抽你指定目标（新起的一轮有效；null = 未指定/已到期） */
  designated: string | null;
  /** 抽你询问阶段：null = 确认；'pick' = 选目标 */
  stage: 'pick' | null;
  /** 再问：本轮是否已发动（确认弃权即消耗） */
  zwUsed: boolean;
  /** 再问：阶段二询问对象（压牌者） */
  zwBeater: string | null;
  /** 开局整备是否已处理（首回合无摸牌但仍有整备阶段；轮末 onRoundEnd 也会置位） */
  startPhaseDone: boolean;
  /** 障目再入：待门控的技能与目标（抽你选人 / 再问压牌者） */
  gate: { skillId: 'chou-ni' | 'zai-wen'; targetId: string } | null;
}

/** 抽你选定效果（障目门控通过后执行） */
function chouNiEffect(ctx: HookContext, st: CaptainState, t: string): HookResult | void {
  st.stage = null;
  st.uses--;
  st.designated = t;
  const name = ctx.game.players().find((p) => p.id === t)?.name ?? t;
  ctx.game.announce('captain', 'chou-ni', `指定 ${name}：本回合只有 TA 能响应`);
}

/** 抽你：直接给出「指定一人」询问（一步到位 —— 点目标即发动，放弃=不发动；2026-12-08 用户反馈） */
function chouNiAsk(ctx: HookContext, prompt: string): SkillAsk {
  return {
    kind: 'pickTarget',
    prompt,
    targetCandidates: ctx.game.eligibleTargets(ctx.self.id),
    declineAllowed: true,
    timeoutMs: ASK_TIMEOUT.QUICK,
  };
}

/** 抽你询问流（开局整备与轮末整备共用）：确认 → 选目标；阶段由 st.stage 分派 */
function chouNiFlow(ctx: HookContext, st: CaptainState): HookResult | void {
  const a = ctx.answer;
  // 障目再入（抽你猜牌/摸牌答案）：门控通过后照常指定
  if (st.gate?.skillId === 'chou-ni') {
    const t = st.gate.targetId;
    const g = ctx.game.zhangMuCheck(ctx.self.id, t, 'chou-ni', () => {
      st.gate = null;
      return chouNiEffect(ctx, st, t);
    });
    if (g) {
      if (st.gate && !('ask' in g)) st.gate = null; // 障目猜错/已封锁：清残留门控（防下次钩子误入再问）
      return g;
    }
    st.gate = null;
    return; // 防御
  }
  if (st.stage === 'pick') {
    // 选目标阶段（pickTarget 超时自动弃权，答案可能没有目标）
    const t = a?.targetPlayerId;
    if (!t && a?.choice === 'yes') {
      // 兼容两段式答案（先答 yes 再选人）：就地把目标询问再发一次，不丢询问
      st.stage = 'pick';
      return { ok: true, ask: chouNiAsk(ctx, '【抽你】指定一人：本回合只能由其响应你的牌') };
    }
    st.stage = null;
    if (t && ctx.game.canTarget(ctx.self.id, t)) {
      // 障目门控（指向性：选定辛歼须先猜手牌数）
      st.gate = { skillId: 'chou-ni', targetId: t };
      const g = ctx.game.zhangMuCheck(ctx.self.id, t, 'chou-ni', () => {
        st.gate = null;
        return chouNiEffect(ctx, st, t);
      });
      if (g) {
        if (st.gate && !('ask' in g)) st.gate = null; // 障目已封锁（猜错后对他人发动）：清残留门控
        return g;
      }
      st.gate = null;
      return chouNiEffect(ctx, st, t); // 直接放行
    }
    st.designated = null;
    return;
  }
  if (st.uses <= 0) {
    st.designated = null;
    return;
  }
  const askTarget = (prompt: string): HookResult => {
    st.stage = 'pick';
    return { ok: true, ask: chouNiAsk(ctx, prompt) };
  };
  if (!a) {
    // 一步到位（2026-12-08 用户反馈：确认→选人两拍太麻烦）：直接问目标，点目标即发动
    return askTarget(
      `【抽你】指定一人（本局还可发动 ${st.uses} 次）：本回合只能由其响应你的牌；点目标即发动，放弃=不发动`
    );
  }
  // 兼容两段式答案（choice=yes 没带目标）：仍回到选目标
  if (a.choice === 'yes' && !a.targetPlayerId) return askTarget('【抽你】指定一人：本回合只能由其响应你的牌');
  if (a.choice === 'decline' || !a.targetPlayerId || !ctx.game.canTarget(ctx.self.id, a.targetPlayerId)) {
    st.stage = null;
    st.designated = null;
    return;
  }
  st.stage = null;
  const targetId = a.targetPlayerId;
  st.gate = { skillId: 'chou-ni', targetId };
  const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'chou-ni', () => {
    st.gate = null;
    return chouNiEffect(ctx, st, targetId);
  });
  if (g) {
    if (st.gate && !('ask' in g)) st.gate = null;
    return g;
  }
  st.gate = null;
  return chouNiEffect(ctx, st, targetId);
}

/** 再问归属改写（与血压保护） */
function rewriteZaiWenOwner(ctx: HookContext, st: CaptainState, beater: string): void {
  if (ctx.game.bpProtected(beater)) {
    // 血压（硝烟）全挡：归属改写是技能对其生效（改变其出牌的归属/判定基准）→ 不归属
    ctx.game.announce('captain', 'zai-wen', '压牌未补打；受血压保护，不改变归属');
    return;
  }
  ctx.game.attributeTable(ctx.self.id);
  // 抽你联动：归属后的手牌仍是阿色的牌，响应限制照旧（被指定者淘汰/掉线限制继续有效）
  if (st.designated) ctx.game.setTableResponderRestrict(st.designated);
  ctx.game.announce('captain', 'zai-wen', '压牌未补打，归阿色');
}

/** 再问阶段二询问（障目门控通过后执行）：压牌者补打一张同点数或同花色的牌 */
function zaiWenAsk(ctx: HookContext, st: CaptainState, beater: string): HookResult | void {
  const hand = ctx.game.handOf(beater);
  const special = ctx.game.orderReversed() ? 3 : 15;
  const beaterSuitless = ctx.game.isSuitless(beater);
  const yy = ctx.game.isYinYangActive();
  const valid = hand.filter(
    (c) => matchesRankOrSuit(c, ctx.game.table()!, beaterSuitless, yy) && !(hand.length === 1 && c.rank === special)
  );
  if (valid.length === 0) {
    st.zwBeater = null;
    ctx.game.usage.consume('zai-wen', ZAI_WEN_LIMIT);
    rewriteZaiWenOwner(ctx, st, beater);
    return;
  }
  st.zwBeater = beater;
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      prompt: '【再问】请打出一张与压牌同点数或同花色的牌（弃权/超时则压牌归阿色）',
      cards: valid,
      min: 1,
      max: 1,
      askPlayerId: beater,
    },
  };
}

/** 一张牌是否与某手牌（Combo）中任意一张「同点数或同花色」：
 *  点数按每张牌实际代表的点数（combo.resolved，王按所补的位置）；
 *  花色按「利于技能发动者」口径（2026-12-06 用户定稿）：发动者是阿色，王取对补打者最不利的一种——
 *  所以王只有两种花色都出现在对手的固定花色里才算同花色；阿色手牌里的王不额外贡献花色。 */
export function matchesRankOrSuit(card: Card, combo: Combo, cardSuitless = false, yinYang = false): boolean {
  for (const c of combo.cards) {
    const repRank = combo.resolved.find((r) => r.cardId === c.id)?.rank ?? c.rank;
    if (card.rank === repRank) return true;
  }
  if (cardSuitless || combo.suitless) return false;
  const forced = new Set<number>();
  if (yinYang) {
    for (const c of combo.cards) forced.add(yinYangSuit(c));
    return forcedSuitOverlap(card, forced, true);
  }
  for (const c of combo.cards) if (!isJoker(c)) forced.add(c.suit);
  return forcedSuitOverlap(card, forced);
}

const captain: RoleDef = {
  id: 'captain',
  name: '阿色',
  // 高优先级：再问的归属改写必须先于其他角色对同一手牌的判定钩子（如地坛≥3张判定）
  priority: 900,
  skills: [
    { id: 'chou-ni', name: '抽你', description: '每局限 X+2 次（X = 人数）：拥有牌权时指定一人，下一轮只有其能响应你的牌。' },
    { id: 'zai-wen', name: '再问', description: '每轮限一次：有人压你的牌时，压牌者须再打出一张同点数或同花色的牌，否则那手牌归你。', limit: ZAI_WEN_LIMIT },
  ],
  setup(ctx): CaptainState {
    return {
      uses: ctx.game.realPlayerCount() + 2,
      designated: null,
      stage: null,
      zwUsed: false,
      zwBeater: null,
      startPhaseDone: false,
      gate: null,
    };
  },
  hooks: {
    afterPlay(ctx) {
      const st = ctx.state as CaptainState;
      const a = ctx.answer;
      // 障目再入（再问猜牌/摸牌答案）：门控通过后进入阶段二询问
      if (st.gate?.skillId === 'zai-wen') {
        const beater = st.gate.targetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, beater, 'zai-wen', () => {
          st.gate = null;
          return zaiWenAsk(ctx, st, beater);
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null; // 障目猜错/已封锁：清残留门控（防下次钩子误入再问）
          return g;
        }
        st.gate = null;
        return; // 防御
      }
      // 自己刚出牌（含归属改写后）：处于抽你轮则对当前桌面设响应限制
      // （被指定者淘汰/掉线限制继续有效：无人能响应，只能全过）
      if (ctx.game.roundLastPlayerId() === ctx.self.id && st.designated) {
        ctx.game.setTableResponderRestrict(st.designated);
      }
      // 再问：只关心有人压自己的牌（插队也算——插队同样走 afterPlay 流水线）
      if (ctx.game.respondedTo() !== ctx.self.id) return;
      if (!ctx.game.usage.canUse('zai-wen', ZAI_WEN_LIMIT)) return;
      // 压牌者已打出最后一张牌或受保护：不再问
      const beaterId = ctx.game.roundLastPlayerId();
      if (!beaterId || !ctx.game.canTarget(ctx.self.id, beaterId, { requireHand: true })) return;
      if (st.zwBeater) {
        // 阶段二：压牌者作答（弃权/超时/不合规 → 归属改写）
        const beater = st.zwBeater;
        st.zwBeater = null;
        ctx.game.usage.consume('zai-wen', ZAI_WEN_LIMIT);
        const table = ctx.game.table()!;
        const beaterHand = ctx.game.handOf(beater);
        const special = ctx.game.orderReversed() ? 3 : 15;
        const card = a?.cardIds ? beaterHand.find((c) => c.id === a.cardIds![0]) : undefined;
        if (
          card &&
          matchesRankOrSuit(card, table, ctx.game.isSuitless(beater), ctx.game.isYinYangActive()) &&
          !(beaterHand.length === 1 && card.rank === special)
        ) {
          ctx.game.playSideCard(beater, card.id);
          const name = ctx.game.players().find((p) => p.id === beater)?.name ?? beater;
          ctx.game.announce('captain', 'zai-wen', `${name} 补打一张`);
          return;
        }
        rewriteZaiWenOwner(ctx, st, beater);
        return;
      }
      if (!a) {
        return { ok: true, ask: { kind: 'confirm', prompt: '有人压了你的牌，是否发动【再问】？（每轮限一次）', timeoutMs: ASK_TIMEOUT.QUICK } };
      }
      if (a.choice === 'decline') {
        ctx.game.usage.consume('zai-wen', ZAI_WEN_LIMIT); // 弃权即消耗
        return;
      }
      // 阶段一确认：问压牌者补打一张（只给满足条件的牌）；
      // 留 X 禁止收尾：压牌者只剩一张且是特殊点数（正序 2/倒序 3）→ 不可补打（防空手僵尸态）
      // 障目门控（指向性：压牌者为辛歼时先猜手牌数）
      const beater = ctx.game.roundLastPlayerId()!;
      st.gate = { skillId: 'zai-wen', targetId: beater };
      const g = ctx.game.zhangMuCheck(ctx.self.id, beater, 'zai-wen', () => {
        st.gate = null;
        return zaiWenAsk(ctx, st, beater);
      });
      if (g) {
        if (st.gate && !('ask' in g)) st.gate = null; // 障目已封锁（猜错后对他人发动）：清残留门控
        return g;
      }
      st.gate = null;
      return zaiWenAsk(ctx, st, beater); // 直接放行
    },
    onTurnStart(ctx) {
      const st = ctx.state as CaptainState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (st.stage === 'pick') {
        // 开局抽你的选目标阶段（多阶段重跑）
        return chouNiFlow(ctx, st);
      }
      if (ctx.answer) {
        // 确认阶段回答（多阶段重跑；startPhaseDone 已在首次运行时置位）
        return chouNiFlow(ctx, st);
      }
      if (st.startPhaseDone) return;
      // 首回合整备：开局起牌没有轮末摸牌，但摸牌前仍有整备阶段 → 先手阿色可发动抽你
      if (ctx.game.turnPlayerId() !== ctx.self.id || ctx.game.roundLeaderId() !== ctx.self.id) return;
      st.startPhaseDone = true;
      return chouNiFlow(ctx, st);
    },
    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as CaptainState;
      if (ctx.game.eliminated(ctx.self.id)) {
        st.designated = null;
        st.zwUsed = false;
        return;
      }
      // 首回合已结束：开局整备不再适用（此后抽你只在轮末整备发动）
      st.startPhaseDone = true;
      if (st.stage === 'pick') {
        // 轮末抽你的选目标阶段（多阶段重跑）
        const r = chouNiFlow(ctx, st);
        if (r) return r;
        return; // 正常摸牌
      }
      // 新一轮：再问重置
      st.zwUsed = false;
      if (lastPlayerId !== ctx.self.id) {
        // 别人获得牌权：抽你指定到期
        st.designated = null;
        return;
      }
      // 整备阶段（拥有牌权、摸牌前）：发动抽你
      return chouNiFlow(ctx, st);
    },
  },
};

export default captain;
