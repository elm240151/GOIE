// 角色：狄唙（群星署 · 男同学）—— 技能【嘉宾】【现充】【德育】。
// 定稿口径（2026-12-31 用户确认）：
// ·【嘉宾】每局限 X 次（X = 初始人数，弃权不消耗）：在一轮结束时（不算亡语），可回溯时间至本回合开始
//   （连同轮初摸牌与牌堆顺序一并真时间倒流，保留【嘉宾】自身消耗计数），且本回合反转出牌点数顺序
//   （正序 ↔ 倒序，同海棠【洄游】；同一回合可多次发动）。
// ·【现充】锁定技（`singleBeatsPair: true`）：可以用单牌接对子（不含对王；正序大一级或单 2，倒序小一级或单 3），
//   接完后桌面按你打出的单牌继续接牌。
// ·【德育】每回合限一次（轮到自己出牌时主动技），场上至多存在 1 张虚拟贴牌：
//   指定一名其他角色（过四层保护与辛歼【障目】）→ 摸 1 张牌 → 选 1 张手牌虚拟正置在其面前
//   （实体牌仍留在狄唙手牌内，自然算手牌且可随时收回或直接打出；牌离开狄唙手牌时标记自动消失）。
//   当该目标打出与贴牌同花色的牌时（王取对狄唙最有利花色；神女【玉律】无花色不触发）：
//   目标获得该牌（从狄唙手牌抽走），狄唙摸 2 张牌（若【嘉宾】次数已用完则改为自选摸 0~2 张）。
//   若目标在触发该牌的同时原本将出完手牌，则作为【亡语】（`onPlayInterrupt`）阻止其获胜：
//   其摸回该牌且狄唙不能选 0 张（至少摸 1~2 张）；若非同时出完且狄唙因交出最后一张且选摸 0 张归零则立即获胜。
import { canShareSuit, cardLabel } from '../cards';
import { ASK_TIMEOUT, SKILL_TIMING } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const JIA_BIN_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_GAME, max: (n) => n };
const DE_YU_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface DiDiState {
  /** 【嘉宾】本局已发动次数（真时间倒流时由引擎永久保留，不随回合回溯清零） */
  jiaBinUsed: number;
  /** 【德育】本回合是否已发动 */
  deYuUsedRound: boolean;
  /** 场上当前是否存在有效【德育】虚拟贴牌标记（由引擎 pruneDeYuMarks 同步维护） */
  hasActiveDeYu: boolean;
  /** 【德育】主动发动多阶段状态 */
  deYuStage: 'pickTarget' | 'pickCard' | null;
  deYuTargetId: string | null;
  deYuGateTargetId: string | null;
  /** 【德育】触发后（嘉宾用完时）自选摸 0~2 / 1~2 张的挂起状态 */
  deYuDrawPending: { targetName: string; forbidZero: boolean } | null;
}

function jiaBinRemaining(state: unknown, playerCount: number): number {
  const used = (state as DiDiState | undefined)?.jiaBinUsed ?? 0;
  return Math.max(0, playerCount - used);
}

/** 【德育】目标确定并通过障目门控后：消耗本轮次数、摸 1 张牌，弹出手牌选择贴牌 */
function beginDeYuDrawAndPick(ctx: HookContext, st: DiDiState, targetId: string): HookResult {
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  st.deYuUsedRound = true;
  ctx.game.usage.consume('de-yu', DE_YU_LIMIT);
  ctx.game.draw(ctx.self.id, 1);
  if (ctx.game.phase() !== 'playing' || ctx.game.eliminated(ctx.self.id)) {
    st.deYuStage = null;
    st.deYuTargetId = null;
    return { ok: true };
  }
  const hand = ctx.game.handOf(ctx.self.id);
  if (hand.length === 0) {
    st.deYuStage = null;
    st.deYuTargetId = null;
    return { ok: true };
  }
  if (hand.length === 1) {
    const only = hand[0]!;
    ctx.game.setDeYuMark(ctx.self.id, targetId, only.id);
    st.hasActiveDeYu = true;
    st.deYuStage = null;
    st.deYuTargetId = null;
    ctx.game.announce(
      'di-di',
      'de-yu',
      `【德育】${ctx.self.name} 摸 1 张牌，将 ${cardLabel(only)} 虚拟正置在 ${tName} 面前（仍留在手牌中，打出同花色时由其拿走）`,
    );
    return { ok: true };
  }
  st.deYuStage = 'pickCard';
  st.deYuTargetId = targetId;
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      prompt: `【德育】已摸 1 张牌：选择 1 张手牌虚拟正置在 ${tName} 面前（牌仍留在你手牌内，随时可打出或收回）`,
      cards: [...hand],
      min: 1,
      max: 1,
      declineAllowed: false,
      timeoutMs: ASK_TIMEOUT.NORMAL,
    },
  };
}

const diDi: RoleDef = {
  id: 'di-di',
  name: '狄唙',
  priority: 120,
  singleBeatsPair: true,
  deathrattleHooks: ['onPlayInterrupt'],
  skills: [
    {
      id: 'jia-bin',
      name: '嘉宾',
      timing: SKILL_TIMING.TURN_END,
      limit: JIA_BIN_LIMIT,
      remaining: (state, playerCount) => jiaBinRemaining(state, playerCount),
      description:
        '每局限 X 次（X = 初始人数）：在一轮结束时（不算亡语），你可以回溯时间至本回合开始（连同轮初摸牌与牌堆顺序一并倒流），并反转本回合出牌的点数顺序。',
    },
    {
      id: 'xian-chong',
      name: '现充',
      locked: true,
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '锁定技。你可以用单牌接对子（不含对王；正序大一级或单 2，倒序小一级或单 3），接完后桌面按单牌继续。',
    },
    {
      id: 'de-yu',
      name: '德育',
      timing: [SKILL_TIMING.PLAY_PHASE, SKILL_TIMING.ANYTIME],
      limit: DE_YU_LIMIT,
      remaining: (state) => ((state as DiDiState | undefined)?.deYuUsedRound ? 0 : 1),
      description:
        '每回合限一次（场上至多存在 1 张）：出牌阶段可指定一名其他角色，摸 1 张牌并将 1 张手牌虚拟正置在其面前（牌仍留在你手牌内，可随时打出或收回；离手则标记消失）。当对方打出同花色牌时，其拿走该牌，你摸 2 张牌（嘉宾用完时改为自选摸 0~2 张）。若对方因此同时出完手牌，触发亡语令其摸回该牌且你不能选 0 张。',
    },
  ],
  skillActions: [
    {
      skillId: 'de-yu',
      when: 'myTurn',
      label: '德育',
      visible: (state) => !(state as DiDiState | undefined)?.hasActiveDeYu,
      remaining: (state) => ((state as DiDiState | undefined)?.deYuUsedRound ? 0 : 1),
    },
    {
      skillId: 'de-yu',
      when: 'myTurn',
      anyTime: true,
      label: '收回德育',
      visible: (state) => !!(state as DiDiState | undefined)?.hasActiveDeYu,
    },
  ],
  setup(): DiDiState {
    return {
      jiaBinUsed: 0,
      deYuUsedRound: false,
      hasActiveDeYu: false,
      deYuStage: null,
      deYuTargetId: null,
      deYuGateTargetId: null,
      deYuDrawPending: null,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as DiDiState;
      st.deYuUsedRound = false;
      st.deYuStage = null;
      st.deYuTargetId = null;
      st.deYuGateTargetId = null;
      st.deYuDrawPending = null;
      st.hasActiveDeYu = ctx.game.getDeYuMark(ctx.self.id) !== null;
    },

    onSkillAction(ctx, req) {
      if (req.skillId !== 'de-yu') return;
      const st = ctx.state as DiDiState;

      // 阶段 2：选定要虚拟正置的手牌
      if (st.deYuStage === 'pickCard' && st.deYuTargetId && ctx.answer) {
        const tid = st.deYuTargetId;
        st.deYuStage = null;
        st.deYuTargetId = null;
        const hand = ctx.game.handOf(ctx.self.id);
        const picked = hand.find((c) => c.id === ctx.answer?.cardIds?.[0]) ?? hand[0];
        if (!picked) return { ok: true };
        const tName = ctx.game.players().find((p) => p.id === tid)?.name ?? tid;
        if (ctx.game.setDeYuMark(ctx.self.id, tid, picked.id)) {
          st.hasActiveDeYu = true;
          ctx.game.announce(
            'di-di',
            'de-yu',
            `【德育】${ctx.self.name} 将 ${cardLabel(picked)} 虚拟正置在 ${tName} 面前（仍留在手牌中，打出同花色时由其拿走）`,
          );
        }
        return { ok: true };
      }

      // 障目门控再入
      if (st.deYuGateTargetId) {
        const tid = st.deYuGateTargetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'de-yu', () => {
          st.deYuGateTargetId = null;
          return beginDeYuDrawAndPick(ctx, st, tid);
        });
        if (g) {
          if (st.deYuGateTargetId && !('ask' in g)) st.deYuGateTargetId = null;
          return g;
        }
        st.deYuGateTargetId = null;
        return beginDeYuDrawAndPick(ctx, st, tid);
      }

      // 阶段 1 回答：选定目标 → 障目门控 → 摸 1 选牌贴标记
      if (st.deYuStage === 'pickTarget' && ctx.answer) {
        st.deYuStage = null;
        const tid = ctx.answer.targetPlayerId ?? ctx.answer.choice;
        if (ctx.answer.choice === 'decline' || !tid || !ctx.game.canTarget(ctx.self.id, tid)) {
          return { ok: true };
        }
        st.deYuGateTargetId = tid;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'de-yu', () => {
          st.deYuGateTargetId = null;
          return beginDeYuDrawAndPick(ctx, st, tid);
        });
        if (g) {
          if (st.deYuGateTargetId && !('ask' in g)) st.deYuGateTargetId = null;
          return g;
        }
        st.deYuGateTargetId = null;
        return beginDeYuDrawAndPick(ctx, st, tid);
      }

      // 分支 A：场上已有有效【德育】贴牌 → 随时一键收回虚拟标记（实体牌原本就在手里）
      const activeMark = ctx.game.getDeYuMark(ctx.self.id);
      if (activeMark) {
        const tName = ctx.game.players().find((p) => p.id === activeMark.targetId)?.name ?? activeMark.targetId;
        ctx.game.clearDeYuMark(ctx.self.id);
        st.hasActiveDeYu = false;
        ctx.game.announce(
          'di-di',
          'de-yu',
          `【德育】${ctx.self.name} 收回了正置在 ${tName} 面前的 ${cardLabel(activeMark.card)} 虚拟标记`,
        );
        return { ok: true };
      }
      st.hasActiveDeYu = false;

      // 分支 B：发起新【德育】（仅自己出牌回合、每回合限一次）
      if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '【德育】只能在你的出牌回合发动' };
      if (st.deYuUsedRound || !ctx.game.usage.canUse('de-yu', DE_YU_LIMIT)) {
        return { ok: false, reason: '本回合已发动过【德育】' };
      }
      const cands = ctx.game.eligibleTargets(ctx.self.id);
      if (cands.length === 0) return { ok: false, reason: '【德育】没有可指定的其他角色' };

      st.deYuStage = 'pickTarget';
      return {
        ok: true,
        ask: {
          kind: 'pickTarget',
          prompt: '【德育】选择一名其他角色：你摸 1 张牌，并将 1 张手牌虚拟正置在其面前（放弃不消耗）',
          targetCandidates: cands,
          declineAllowed: true,
          timeoutMs: ASK_TIMEOUT.NORMAL,
        },
      };
    },

    onPlayInterrupt(ctx, played) {
      const st = ctx.state as DiDiState;
      if (ctx.game.eliminated(ctx.self.id)) return;

      // 阶段 2（嘉宾已用完时）：自选摸 0~2 / 1~2 张牌
      if (st.deYuDrawPending && ctx.answer) {
        const { targetName, forbidZero } = st.deYuDrawPending;
        st.deYuDrawPending = null;
        const choice = ctx.answer.choice ?? '';
        let n = choice.includes('0') ? 0 : choice.includes('1') ? 1 : 2;
        if (forbidZero && n === 0) n = 1;
        if (n > 0) ctx.game.draw(ctx.self.id, n);
        ctx.game.announce(
          'di-di',
          'de-yu',
          n > 0
            ? `【德育】${targetName} 拿走了贴牌，${ctx.self.name} 选择摸 ${n} 张牌`
            : `【德育】${targetName} 拿走了贴牌，${ctx.self.name} 选择摸 0 张牌`,
        );
        return { ok: true };
      }

      const mark = ctx.game.getDeYuMark(ctx.self.id);
      if (!mark) {
        st.hasActiveDeYu = false;
        return;
      }
      const physical = ctx.game.lastPlayPhysicalId();
      if (physical !== mark.targetId) return;
      if (!ctx.game.canSkillAffect(ctx.self.id, mark.targetId)) return;
      if (played.suitless) return;
      // 花色匹配（王取对狄唙最有利的一种花色；支持老刘【阴阳】2 花色）
      const hit = played.cards.some((c) => canShareSuit(c, mark.card, ctx.game.isYinYangActive()));
      if (!hit) return;

      const selfHand = ctx.game.handOf(ctx.self.id);
      const card = selfHand.find((c) => c.id === mark.cardId);
      if (!card) {
        ctx.game.clearDeYuMark(ctx.self.id);
        st.hasActiveDeYu = false;
        return;
      }

      const targetEmptied = ctx.game.handHeldTotal(mark.targetId) === 0;
      const tName = ctx.game.players().find((p) => p.id === mark.targetId)?.name ?? mark.targetId;

      // 清除虚拟标记并将该实体牌从狄唙手牌抽给目标
      ctx.game.clearDeYuMark(ctx.self.id);
      st.hasActiveDeYu = false;
      ctx.game.giveFrom(ctx.self.id, [card.id]);
      ctx.game.giveTo(mark.targetId, [card]);

      const jbRem = jiaBinRemaining(st, ctx.game.realPlayerCount());
      if (jbRem > 0) {
        ctx.game.draw(ctx.self.id, 2);
        ctx.game.announce(
          'di-di',
          'de-yu',
          targetEmptied
            ? `【德育·亡语】${tName} 打出同花色牌触发德育，摸回 ${cardLabel(card)}（阻止获胜），${ctx.self.name} 摸 2 张牌！`
            : `【德育】${tName} 打出同花色牌，拿走 ${cardLabel(card)}，${ctx.self.name} 摸 2 张牌`,
          targetEmptied ? { banner: true } : undefined,
        );
        return { ok: true };
      }

      // 嘉宾次数已用完：改为自选摸 0~2 张（若对方同时打光手牌触发亡语则禁止选 0 张，只能选 1~2 张）
      if (targetEmptied) {
        ctx.game.announce(
          'di-di',
          'de-yu',
          `【德育·亡语】${tName} 打出同花色最后一手触发德育，摸回 ${cardLabel(card)}（阻止获胜）！`,
          { banner: true },
        );
      }
      st.deYuDrawPending = { targetName: tName, forbidZero: targetEmptied };
      return {
        ok: true,
        ask: {
          kind: 'choice',
          prompt: targetEmptied
            ? `【德育·亡语】${tName} 已摸回 ${cardLabel(card)}（【嘉宾】已用完，同时出完不可选 0 张），请选择摸牌张数：`
            : `【德育】${tName} 已拿走 ${cardLabel(card)}（【嘉宾】已用完），请选择摸牌张数：`,
          options: targetEmptied ? ['摸 1 张', '摸 2 张'] : ['摸 0 张', '摸 1 张', '摸 2 张'],
          declineAllowed: false,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },

    onRoundEnd(ctx) {
      const st = ctx.state as DiDiState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      const rem = jiaBinRemaining(st, ctx.game.realPlayerCount());
      if (rem <= 0) return;
      if (!ctx.game.canRewindRound()) return;

      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【嘉宾】（剩 ${rem} 次）本轮已结束：是否回溯时间至本回合开始，并反转本回合出牌点数顺序？（放弃不消耗）`,
            declineAllowed: true,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;
      return { ok: true, modify: { rewindRound: { casterId: ctx.self.id } } };
    },
  },
};

export default diDi;
