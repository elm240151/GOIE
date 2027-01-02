// 角色：老刘（教谕院 · 男老师）—— 技能【阴阳】+【怪气】。
// 定稿口径（2027-01-02 /grill-me 用户确认）：
// ·【阴阳】锁定技（引擎级标志 yinYang: true）：
//   老刘存活且未石化/失技时，全局所有牌（含判定牌）的花色从 4 花色坍缩为 2 花色：
//   - 阳 = 红（♥、♦、大王 → 1）
//   - 阴 = 黑（♠、♣、小王 → 0）
//   神女【玉律】优先级高于【阴阳】（神女的牌与对其发动的判定仍为无花色）。
//   老刘离场/石化/失技后全局立即恢复正常 4 花色。
// ·【怪气】随时主动技（每回合限一次）：
//   仅统计本回合「已打出的牌」（不含判定牌与神女无花色牌）；本回合尚未打出含阴阳属性牌时不可发动：
//   ① 纯阳（本回合仅打出过阳牌）：全场受影响角色（含老刘，走 canSkillAffect(self, pid, { includeSelf: true })）
//      按行动方向从老刘起依次弃置 1 张手牌（不可弃权；1 张自动弃；先空手者按全局空手获胜立即结束）；
//   ② 纯阴（本回合仅打出过阴牌）：仅指定一名其他角色（不可选自己；受四层保护与辛歼【障目】约束；放弃/障目猜错不消耗），
//      令其摸 2 张牌，随后若仍存活且有手牌则由其自选弃置 1 张手牌（不可弃权）；
//   ③ 阴阳（本回合同时打出过阳牌与阴牌）：老刘获得 1 个「调和」标记。
//   回合结束时（onRoundEnd），若老刘存活且拥有至少 6 个「调和」标记（且非自然牌权拥有者），
//   弹窗询问是否弃置 6 个标记以获得下一回合牌权（forceNextLeader，摸牌并起牌；弃权保留标记）。
import { cardLabel } from '../cards';
import { ASK_TIMEOUT, SKILL_TIMING } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const GUAI_QI_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

export interface LaoLiuState {
  /** 「调和」标记数（满 6 个可在轮末弃置 6 个夺取下一回合牌权） */
  heMarks: number;
  /** 本回合是否已发动【怪气】（供前端按钮剩余次数展示） */
  usedThisRound: boolean;
  /** 多阶段交互流 */
  flow:
    | { kind: 'pureYang'; queue: string[]; idx: number }
    | { kind: 'pureYinTarget' }
    | { kind: 'pureYinGate'; targetId: string }
    | { kind: 'pureYinDiscard'; targetId: string }
    | null;
}

function nameOf(ctx: HookContext, playerId: string): string {
  return ctx.game.players().find((p) => p.id === playerId)?.name ?? playerId;
}

/** 【怪气·纯阳】按座位顺序依次推进弃 1 张手牌（1 张自动弃，0 张跳过；任一角色空手立即收尾判胜） */
function advancePureYang(ctx: HookContext, st: LaoLiuState): HookResult {
  if (!st.flow || st.flow.kind !== 'pureYang') return { ok: true };
  const { queue } = st.flow;
  while (st.flow.idx < queue.length) {
    if (ctx.game.phase() !== 'playing') {
      st.flow = null;
      return { ok: true };
    }
    const pid = queue[st.flow.idx]!;
    if (!ctx.game.canSkillAffect(ctx.self.id, pid, { includeSelf: true })) {
      st.flow.idx++;
      continue;
    }
    const hand = [...ctx.game.handOf(pid)];
    if (hand.length === 0) {
      st.flow.idx++;
      continue;
    }
    if (hand.length === 1) {
      const only = hand[0]!;
      ctx.game.discardFromHand(pid, [only.id]);
      ctx.game.announce('lao-liu', 'guai-qi', `【怪气·纯阳】${nameOf(ctx, pid)} 弃置了唯一手牌 ${cardLabel(only)}`);
      if (ctx.game.handHeldTotal(pid) === 0 || ctx.game.phase() !== 'playing') {
        st.flow = null;
        return { ok: true };
      }
      st.flow.idx++;
      continue;
    }
    return {
      ok: true,
      ask: {
        kind: 'pickCards',
        askPlayerId: pid,
        prompt: '【怪气·纯阳】老刘发动了纯阳效果，请选择 1 张手牌弃置',
        cards: hand,
        min: 1,
        max: 1,
        declineAllowed: false,
        timeoutMs: ASK_TIMEOUT.NORMAL,
      },
    };
  }
  st.flow = null;
  return { ok: true };
}

/** 【怪气·纯阴】障目通过后执行：消耗次数 → 目标摸 2 → 目标自选弃 1 */
function runPureYinOnTarget(ctx: HookContext, st: LaoLiuState, targetId: string): HookResult {
  st.usedThisRound = true;
  ctx.game.usage.consume('guai-qi', GUAI_QI_LIMIT);
  const tName = nameOf(ctx, targetId);
  ctx.game.announce('lao-liu', 'guai-qi', `【怪气·纯阴】${ctx.self.name} 令 ${tName} 摸 2 张牌并弃置 1 张牌`, {
    banner: true,
  });
  ctx.game.draw(targetId, 2);
  if (
    ctx.game.phase() !== 'playing' ||
    ctx.game.eliminated(targetId) ||
    ctx.game.isPetrified(targetId)
  ) {
    st.flow = null;
    return { ok: true };
  }
  const hand = [...ctx.game.handOf(targetId)];
  if (hand.length === 0) {
    st.flow = null;
    return { ok: true };
  }
  if (hand.length === 1) {
    const only = hand[0]!;
    ctx.game.discardFromHand(targetId, [only.id]);
    ctx.game.announce('lao-liu', 'guai-qi', `【怪气·纯阴】${tName} 弃置了 ${cardLabel(only)}`);
    st.flow = null;
    return { ok: true };
  }
  st.flow = { kind: 'pureYinDiscard', targetId };
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      askPlayerId: targetId,
      prompt: '【怪气·纯阴】你已摸牌，请选择 1 张手牌弃置',
      cards: hand,
      min: 1,
      max: 1,
      declineAllowed: false,
      timeoutMs: ASK_TIMEOUT.NORMAL,
    },
  };
}

const laoLiu: RoleDef = {
  id: 'lao-liu',
  name: '老刘',
  yinYang: true,
  skills: [
    {
      id: 'yin-yang',
      name: '阴阳',
      locked: true,
      timing: SKILL_TIMING.ANYTIME,
      description:
        '锁定技。你在场时所有的红牌视为阳，所有的黑牌视为阴（全局所有牌与判定牌均坍缩为阳/阴两种花色；神女【玉律】优先）。',
    },
    {
      id: 'guai-qi',
      name: '怪气',
      timing: [SKILL_TIMING.PLAY_PHASE, SKILL_TIMING.TURN_END],
      limit: GUAI_QI_LIMIT,
      description:
        '每回合限一次（随时主动发动）。声明发动时视本回合已打出的牌触发：①“纯阳”全场受影响角色各弃 1 张手牌（若任一受影响角色仅剩 1 张手牌则不可发动）；②“纯阴”令一名其他角色摸 2 张牌并弃 1 张；③“阴阳”获得 1 个「调和」标记。回合结束时若拥有至少 6 个标记，可弃置 6 个标记获得下一回合牌权。',
    },
  ],
  skillActions: [
    {
      skillId: 'guai-qi',
      when: 'myTurn',
      anyTime: true,
      label: '怪气',
      remaining: (state) => ((state as LaoLiuState | undefined)?.usedThisRound ? 0 : 1),
    },
  ],
  setup(): LaoLiuState {
    return {
      heMarks: 0,
      usedThisRound: false,
      flow: null,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as LaoLiuState;
      st.usedThisRound = false;
      st.flow = null;
    },

    onSkillAction(ctx, req) {
      if (req.skillId !== 'guai-qi') return;
      const st = ctx.state as LaoLiuState;

      // ── 续跑 1：纯阳全场依次弃牌 ──
      if (st.flow?.kind === 'pureYang') {
        const pid = st.flow.queue[st.flow.idx];
        if (pid && ctx.game.canSkillAffect(ctx.self.id, pid, { includeSelf: true })) {
          const hand = ctx.game.handOf(pid);
          if (hand.length > 0) {
            const chosenId = ctx.answer?.cardIds?.find((id) => hand.some((c) => c.id === id)) ?? hand[0]!.id;
            const chosenCard = hand.find((c) => c.id === chosenId) ?? hand[0]!;
            ctx.game.discardFromHand(pid, [chosenCard.id]);
            ctx.game.announce('lao-liu', 'guai-qi', `【怪气·纯阳】${nameOf(ctx, pid)} 弃置了 ${cardLabel(chosenCard)}`);
            if (ctx.game.handHeldTotal(pid) === 0 || ctx.game.phase() !== 'playing') {
              st.flow = null;
              return { ok: true };
            }
          }
        }
        st.flow.idx++;
        return advancePureYang(ctx, st);
      }

      // ── 续跑 2：纯阴选目标 ──
      if (st.flow?.kind === 'pureYinTarget') {
        const tid = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
        if (ctx.answer?.choice === 'decline' || !tid || !ctx.game.canTarget(ctx.self.id, tid)) {
          st.flow = null;
          return { ok: true };
        }
        st.flow = { kind: 'pureYinGate', targetId: tid };
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'guai-qi', () => runPureYinOnTarget(ctx, st, tid));
        if (g) {
          if (st.flow && !('ask' in g)) st.flow = null;
          return g;
        }
        return runPureYinOnTarget(ctx, st, tid);
      }

      // ── 续跑 3：纯阴障目猜牌回调 ──
      if (st.flow?.kind === 'pureYinGate') {
        const tid = st.flow.targetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'guai-qi', () => runPureYinOnTarget(ctx, st, tid));
        if (g) {
          if (st.flow && !('ask' in g)) st.flow = null;
          return g;
        }
        return runPureYinOnTarget(ctx, st, tid);
      }

      // ── 续跑 4：纯阴目标摸 2 后弃 1 ──
      if (st.flow?.kind === 'pureYinDiscard') {
        const tid = st.flow.targetId;
        st.flow = null;
        if (!ctx.game.eliminated(tid) && !ctx.game.isPetrified(tid)) {
          const hand = ctx.game.handOf(tid);
          if (hand.length > 0) {
            const chosenId = ctx.answer?.cardIds?.find((id) => hand.some((c) => c.id === id)) ?? hand[0]!.id;
            const chosenCard = hand.find((c) => c.id === chosenId) ?? hand[0]!;
            ctx.game.discardFromHand(tid, [chosenCard.id]);
            ctx.game.announce('lao-liu', 'guai-qi', `【怪气·纯阴】${nameOf(ctx, tid)} 弃置了 ${cardLabel(chosenCard)}`);
          }
        }
        return { ok: true };
      }

      // ── 首次点击发动【怪气】 ──
      if (!ctx.game.usage.canUse('guai-qi', GUAI_QI_LIMIT)) {
        return { ok: false, reason: '本回合已发动过【怪气】' };
      }
      const yyState = ctx.game.roundYinYangState();
      if (yyState === 'none') {
        return { ok: false, reason: '本回合尚未打出含阴阳属性的牌，无法发动【怪气】' };
      }

      // ③ 阴阳：获得 1 个「调和」标记
      if (yyState === 'mixed') {
        st.usedThisRound = true;
        ctx.game.usage.consume('guai-qi', GUAI_QI_LIMIT);
        st.heMarks++;
        ctx.game.announce(
          'lao-liu',
          'guai-qi',
          `【怪气·阴阳】本回合已打出阳牌与阴牌，${ctx.self.name} 获得 1 个「调和」标记（当前 ${st.heMarks} 个）`,
        );
        return { ok: true };
      }

      // ① 纯阳：全场受影响角色（含自己）依次弃 1 张手牌；边界保护：若任一受影响角色手牌 ≤1 张则整条禁止发动
      if (yyState === 'pureYang') {
        const queue: string[] = [];
        const visited = new Set<string>();
        let cur = ctx.self.id;
        while (!visited.has(cur)) {
          visited.add(cur);
          if (ctx.game.canSkillAffect(ctx.self.id, cur, { includeSelf: true })) {
            queue.push(cur);
          }
          cur = ctx.game.nextSeatOf(cur);
        }
        if (queue.length === 0) {
          return { ok: false, reason: '当前场上没有可弃置手牌的角色' };
        }
        if (queue.some((pid) => ctx.game.handOf(pid).length <= 1)) {
          return { ok: false, reason: '场上有受影响角色仅剩 1 张手牌，无法发动【怪气·纯阳】' };
        }
        st.usedThisRound = true;
        ctx.game.usage.consume('guai-qi', GUAI_QI_LIMIT);
        ctx.game.announce(
          'lao-liu',
          'guai-qi',
          `【怪气·纯阳】本回合仅打出阳牌，${ctx.self.name} 令全场受影响角色依次弃置 1 张手牌！`,
          { banner: true },
        );
        st.flow = { kind: 'pureYang', queue, idx: 0 };
        return advancePureYang(ctx, st);
      }

      // ② 纯阴：指定一名其他角色摸 2 弃 1（不可选自己）
      const candidates = ctx.game.eligibleTargets(ctx.self.id);
      if (candidates.length === 0) {
        return { ok: false, reason: '当前没有可指定的其他角色' };
      }
      st.flow = { kind: 'pureYinTarget' };
      return {
        ok: true,
        ask: {
          kind: 'pickTarget',
          prompt: '【怪气·纯阴】本回合仅打出阴牌：选择一名其他角色摸 2 张牌并弃 1 张（放弃不消耗）',
          targetCandidates: candidates,
          declineAllowed: true,
          timeoutMs: ASK_TIMEOUT.NORMAL,
        },
      };
    },

    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as LaoLiuState;
      st.flow = null;
      if (ctx.game.eliminated(ctx.self.id) || ctx.game.isPetrified(ctx.self.id)) return;
      if (ctx.game.isAsleep(ctx.self.id) || ctx.game.isPendingBanNextRound(ctx.self.id)) return;
      if (st.heMarks < 6) return;
      if (lastPlayerId === ctx.self.id) return;

      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【怪气·调和】你当前拥有 ${st.heMarks} 个「调和」标记，是否弃置 6 个标记获得下一回合牌权？（弃权保留标记）`,
            declineAllowed: true,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice === 'yes' && st.heMarks >= 6) {
        st.heMarks -= 6;
        ctx.game.forceNextLeader(ctx.self.id, {
          roleId: 'lao-liu',
          skillId: 'guai-qi',
          skillName: '怪气',
        });
        ctx.game.announce(
          'lao-liu',
          'guai-qi',
          `【怪气·调和】${ctx.self.name} 弃置 6 个「调和」标记，强行夺得下一回合牌权！（剩余 ${st.heMarks} 个）`,
          { banner: true },
        );
      }
      return { ok: true };
    },
  },
};

export default laoLiu;
