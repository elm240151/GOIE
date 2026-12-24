// 角色：谋·小花（群星署 · 小花衍生物）—— 技能【博识】【辩才】【鬼才】。
// ·【博识】（锁定技，初始手牌 8 张）：自己起牌不限牌型（但起牌不能用 mod 13）；响应他人时严格只能响应单牌（连炸弹也不能压非单牌）。
//   响应单牌时，若手中存在 2~3 张手牌点数和（A=1..K=13，王=14）对 13 取余（余 0 对应 K）恰好等于「恰好大一级」目标点数，
//   可将其代替单牌打出（上桌按单牌被接，但保留实际实体牌与真实点数，供轴承/界柱/玊/走读柱等对实际牌生效）。
// ·【辩才】（引擎非摸牌阶段摸牌拦截）：除轮末摸牌阶段与开局发牌外需要摸牌时，可改私看摸 5 张，
//   由玩家连续自选 2~5 张能通过 + − × ÷ 组成 24 点（A=1..K=13，王=14）的子集剔除；
//   剔除部分可选交还给令其摸牌的来源玩家（否则弃置），剩余牌收入手牌后再判上限。
// ·【鬼才】（每回合限一次）：回合开始时暗中预测本回合响应次数（不含起牌，计一切接牌与吃饼响应）；
//   轮末预测成功可令场上一名角色（含自己，过血压/淑瑶/障目）摸 1 张或弃 1 张（自己仅剩 1 张时禁选弃牌，不可此法胜）。
import { ASK_TIMEOUT, SKILL_TIMING } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const GUI_CAI_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

const PREDICT_OPTIONS = ['0 次', '1 次', '2 次', '3 次', '4 次', '5 次', '6 次', '7 次及以上', '放弃'] as const;

interface MouXiaoHuaState {
  /** 本回合暗中预测的响应次数（null=未预测，-1=7次及以上，0..6=精确次数） */
  predicted: number | null;
  stage: 'idle' | 'pickTarget' | 'pickAction' | 'pickDiscard';
  targetId: string | null;
  action: 'draw' | 'discard' | null;
  gate: { targetId: string; action: 'draw' | 'discard' } | null;
}

function resetGuiCaiRound(st: MouXiaoHuaState): void {
  st.predicted = null;
  st.stage = 'idle';
  st.targetId = null;
  st.action = null;
  st.gate = null;
}

function executeGuiCaiAction(
  ctx: HookContext,
  st: MouXiaoHuaState,
  targetId: string,
  action: 'draw' | 'discard',
): HookResult {
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  if (action === 'draw') {
    resetGuiCaiRound(st);
    if (!ctx.game.eliminated(targetId) && !ctx.game.isPetrified(targetId)) {
      ctx.game.draw(targetId, 1);
      ctx.game.announce(mouXiaoHua.id, 'gui-cai', `【鬼才】${ctx.self.name} 令 ${tName} 摸 1 张牌！`);
    }
    return { ok: true };
  }
  const hand = ctx.game.handOf(targetId);
  if (hand.length === 0 || (targetId === ctx.self.id && hand.length + ctx.game.heldGroups().reduce((s, g) => s + g.cards.length, 0) < 2)) {
    resetGuiCaiRound(st);
    return { ok: true };
  }
  st.stage = 'pickDiscard';
  st.targetId = targetId;
  st.action = 'discard';
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      askPlayerId: targetId,
      cards: [...hand],
      min: 1,
      max: 1,
      declineAllowed: false,
      prompt: `【鬼才】${ctx.self.name} 预测成功！请选择 1 张手牌弃置`,
      timeoutMs: ASK_TIMEOUT.QUICK,
    },
  };
}

const mouXiaoHua: RoleDef = {
  id: 'mou-xiao-hua',
  name: '谋·小花',
  initialHandCount: 8,
  mouXiaoHuaBoShi: true,
  mouXiaoHuaBianCai: true,
  skills: [
    {
      id: 'bo-shi',
      name: '博识',
      locked: true,
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '锁定技。你的初始手牌为 8 张。你只能响应单牌（起牌不限，响应非单牌连炸弹也不能接）。当你响应单牌时，若你手牌中存在 2~3 张手牌，其牌面点数和（A=1..K=13，王=14）对 13 取余恰好是你需要打出的恰好大一级点数，你可以将其代替单牌打出（上桌按单牌被接，针对实体牌的技能仍按实际牌生效）。',
    },
    {
      id: 'bian-cai',
      name: '辩才',
      timing: SKILL_TIMING.ANYTIME,
      description:
        '当你在除摸牌阶段需要摸牌时，你可以改为私看摸 5 张手牌，并连续剔除其中可以组成 24 点（2~5 张，A=1..K=13，王=14，+ − × ÷）的部分；剔除的部分你可以选择交还给令你摸牌的玩家（否则弃置），剩余牌收入手牌后再判上限。',
    },
    {
      id: 'gui-cai',
      name: '鬼才',
      timing: SKILL_TIMING.TURN_START,
      limit: GUI_CAI_LIMIT,
      description:
        '每回合限一次。回合开始时你可以暗中预测本回合会进行几次响应（不含起牌，计一切接牌与吃饼响应），若轮末预测成功你可以令场上一名玩家（含自己）摸 1 张或弃 1 张手牌。你不得以此法弃牌获得胜利。',
    },
  ],
  setup(): MouXiaoHuaState {
    return { predicted: null, stage: 'idle', targetId: null, action: null, gate: null };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as MouXiaoHuaState;
      const a = ctx.answer;
      if (!a) {
        resetGuiCaiRound(st);
        if (!ctx.game.usage.canUse('gui-cai', GUI_CAI_LIMIT)) return;
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: '【鬼才】暗中预测本回合将进行几次响应（不含起牌，不会向他人公开；放弃则不预测）',
            options: [...PREDICT_OPTIONS],
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      const choice = a.choice ?? '';
      if (choice === 'decline' || choice === '放弃') {
        st.predicted = null;
        return { ok: true };
      }
      ctx.game.usage.consume('gui-cai', GUI_CAI_LIMIT);
      if (choice === '7 次及以上') {
        st.predicted = -1;
      } else {
        const m = /(\d+)/.exec(choice);
        st.predicted = m ? Number(m[1]) : 0;
      }
      ctx.game.announce(mouXiaoHua.id, 'gui-cai', `【鬼才】${ctx.self.name} 暗中记录了对本回合响应次数的预测`);
      return { ok: true };
    },
    onRoundEnd(ctx) {
      const st = ctx.state as MouXiaoHuaState;
      if (st.predicted === null) return;

      // 1. 障目门控再入
      if (st.gate) {
        const { targetId, action } = st.gate;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'gui-cai', () => {
          st.gate = null;
          return executeGuiCaiAction(ctx, st, targetId, action);
        });
        if (g) {
          if (st.gate && !('ask' in g)) resetGuiCaiRound(st);
          return g;
        }
        st.gate = null;
        return executeGuiCaiAction(ctx, st, targetId, action);
      }

      // 2. 等待目标弃牌答案
      if (st.stage === 'pickDiscard' && st.targetId) {
        const tid = st.targetId;
        const hand = ctx.game.handOf(tid);
        const pickedId = ctx.answer?.cardIds?.[0];
        const chosen = hand.find((c) => c.id === pickedId) ?? hand[0];
        resetGuiCaiRound(st);
        if (chosen) {
          ctx.game.discardFromHand(tid, [chosen.id]);
          const tName = ctx.game.players().find((p) => p.id === tid)?.name ?? tid;
          ctx.game.announce(mouXiaoHua.id, 'gui-cai', `【鬼才】${tName} 弃置了 1 张手牌`);
        }
        return { ok: true };
      }

      // 3. 选择摸 1 / 弃 1 答案
      if (st.stage === 'pickAction' && st.targetId && ctx.answer) {
        const choice = ctx.answer.choice ?? '';
        const targetId = st.targetId;
        if (choice === 'decline' || choice === '放弃') {
          resetGuiCaiRound(st);
          return { ok: true };
        }
        const action: 'draw' | 'discard' = choice.includes('弃') ? 'discard' : 'draw';
        if (targetId !== ctx.self.id) {
          st.gate = { targetId, action };
          const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'gui-cai', () => {
            st.gate = null;
            return executeGuiCaiAction(ctx, st, targetId, action);
          });
          if (g) {
            if (st.gate && !('ask' in g)) resetGuiCaiRound(st);
            return g;
          }
          st.gate = null;
        }
        return executeGuiCaiAction(ctx, st, targetId, action);
      }

      // 4. 选择目标答案
      if (st.stage === 'pickTarget' && ctx.answer) {
        const a = ctx.answer;
        if (a.choice === 'decline') {
          resetGuiCaiRound(st);
          return { ok: true };
        }
        const targetId = a.targetPlayerId ?? a.choice;
        if (!targetId || !ctx.game.canTarget(ctx.self.id, targetId, { includeSelf: true })) {
          resetGuiCaiRound(st);
          return { ok: true };
        }
        const tHand = ctx.game.handOf(targetId);
        const selfHeld = ctx.game.heldGroups().reduce((s, g) => s + g.cards.length, 0);
        const canDiscard =
          targetId === ctx.self.id ? tHand.length >= 1 && tHand.length + selfHeld >= 2 : tHand.length >= 1;
        const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
        st.stage = 'pickAction';
        st.targetId = targetId;
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: `【鬼才】对 ${tName} 执行哪一项？（放弃则不发动）`,
            options: ['令其摸 1 张牌', ...(canDiscard ? ['令其弃 1 张牌'] : []), '放弃'],
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }

      // 5. 首次进入 onRoundEnd：核对预测结果
      const actual = ctx.game.roundTotalResponseCount();
      const matched =
        (st.predicted >= 0 && st.predicted === actual) || (st.predicted === -1 && actual >= 7);
      if (!matched) {
        resetGuiCaiRound(st);
        return;
      }
      const candidates = ctx.game.eligibleTargets(ctx.self.id, { includeSelf: true });
      if (candidates.length === 0) {
        resetGuiCaiRound(st);
        return;
      }
      ctx.game.announce(
        mouXiaoHua.id,
        'gui-cai',
        `【鬼才】${ctx.self.name} 预测成功（本回合共 ${actual} 次响应）！`,
        { banner: true }
      );
      st.stage = 'pickTarget';
      return {
        ok: true,
        ask: {
          kind: 'pickTarget',
          targetCandidates: candidates,
          declineAllowed: true,
          prompt: `【鬼才】预测成功（${actual} 次响应）！选择 1 名玩家（含自己）摸 1 张或弃 1 张牌（放弃则不发动）`,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },
  },
};

export default mouXiaoHua;
