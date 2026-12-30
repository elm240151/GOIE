// 角色：啾啾（群星署 · 女同学）—— 技能【勤学】【好问】【密会】。
import { ROLE_META } from './meta';
import { SKILL_TIMING } from './skillTiming';
import type { HookContext, HookResult, RoleDef, SkillOriginMeta } from './types';

type JiuJiuPhase =
  | 'idle'
  | 'qx-target'
  | 'qx-give'
  | 'hw-target'
  | 'hw-steal'
  | 'mh-target'
  | 'mh-recast-self'
  | 'mh-recast-teacher';

interface JiuJiuState {
  qinXueLeft: number;
  haoWenLeft: number;
  miHuiUsed: boolean;
  /** 点击【密会】主动技后预约下回合开始时触发（平时每回合开始不再自动弹窗打扰） */
  miHuiQueued: boolean;
  phase: JiuJiuPhase;
  targetId: string | null;
  gate: { skillId: 'qin-xue' | 'hao-wen' | 'mi-hui'; targetId: string } | null;
}

function otherAliveCandidates(ctx: HookContext, minHand = 0): string[] {
  return ctx.game.eligibleTargets(ctx.self.id, minHand > 0 ? { minHand } : undefined);
}

function teacherCandidates(ctx: HookContext): string[] {
  return ctx.game
    .eligibleTargets(ctx.self.id)
    .filter((id) => {
      const p = ctx.game.players().find((x) => x.id === id);
      return !!p && ROLE_META[p.roleId]?.faction === 'teachers';
    });
}

function tryMiHui(ctx: HookContext, st: JiuJiuState): HookResult {
  st.targetId = null;
  if (!st.miHuiQueued || st.miHuiUsed) {
    st.phase = 'idle';
    return { ok: true };
  }
  st.miHuiQueued = false;
  const cands = teacherCandidates(ctx);
  if (cands.length === 0) {
    st.phase = 'idle';
    return { ok: true };
  }
  st.phase = 'mh-target';
  return {
    ok: true,
    ask: {
      kind: 'pickTarget',
      prompt: '【密会】（限定技）选择一名教师与你禁出禁技、各自任意重铸并获其技能 3 回合（可放弃）',
      targetCandidates: cands,
      declineAllowed: true,
    },
  };
}

function startQinXueGive(ctx: HookContext, st: JiuJiuState, targetId: string): HookResult {
  ctx.game.draw(ctx.self.id, 1);
  if (ctx.game.phase() !== 'playing' || ctx.game.eliminated(ctx.self.id)) {
    st.phase = 'idle';
    st.targetId = null;
    return { ok: true };
  }
  const hand = [...ctx.game.handOf(ctx.self.id)];
  if (hand.length === 0) {
    st.phase = 'idle';
    st.targetId = null;
    return tryMiHui(ctx, st);
  }
  st.targetId = targetId;
  st.phase = 'qx-give';
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      prompt: `【勤学】请选择 1 张手牌交给 ${tName} 并让出牌权`,
      cards: hand,
      min: 1,
      max: 1,
      declineAllowed: false,
    },
  };
}

function startHaoWenSteal(ctx: HookContext, st: JiuJiuState, targetId: string): HookResult {
  ctx.game.draw(ctx.self.id, 1);
  if (ctx.game.phase() !== 'playing' || ctx.game.eliminated(ctx.self.id)) {
    st.phase = 'idle';
    st.targetId = null;
    return { ok: true };
  }
  const tHand = [...ctx.game.handOf(targetId)];
  if (tHand.length === 0) {
    st.phase = 'idle';
    st.targetId = null;
    return tryMiHui(ctx, st);
  }
  st.targetId = targetId;
  st.phase = 'hw-steal';
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      prompt: `【好问】请从 ${tName} 手牌中盲抽 1 张并获得本轮牌权`,
      cards: tHand,
      hidden: true,
      min: 1,
      max: 1,
      declineAllowed: false,
    },
  };
}

function finishMiHui(ctx: HookContext, st: JiuJiuState, teacherId: string): HookResult {
  const origin: SkillOriginMeta = {
    roleId: 'jiu-jiu',
    skillId: 'mi-hui',
    skillName: '密会',
    casterId: ctx.self.id,
    blockReason: '【密会】本回合禁止出牌',
  };
  ctx.game.copyTeacherSkills(teacherId, 3);
  ctx.game.banPlayOnlyThisRound(ctx.self.id, origin);
  ctx.game.banPlayOnlyThisRound(teacherId, origin);
  ctx.game.disableSkillsThisRound(ctx.self.id, origin);
  ctx.game.disableSkillsThisRound(teacherId, origin);
  const tName = ctx.game.players().find((p) => p.id === teacherId)?.name ?? teacherId;
  ctx.game.announce(
    'jiu-jiu',
    'mi-hui',
    `${ctx.self.name} 与 ${tName} 发动【密会】，双方本回合禁出禁技，${ctx.self.name} 获得其技能 3 回合`,
    { banner: true }
  );
  st.phase = 'idle';
  st.targetId = null;
  return { ok: true };
}

function askMiHuiTeacherRecast(ctx: HookContext, st: JiuJiuState, teacherId: string): HookResult {
  const tHand = [...ctx.game.handOf(teacherId)];
  if (tHand.length === 0) {
    return finishMiHui(ctx, st, teacherId);
  }
  st.targetId = teacherId;
  st.phase = 'mh-recast-teacher';
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      askPlayerId: teacherId,
      prompt: '【密会】选择任意张手牌重铸（可点放弃跳过）',
      cards: tHand,
      min: 1,
      max: tHand.length,
      declineAllowed: true,
    },
  };
}

function startMiHuiFlow(ctx: HookContext, st: JiuJiuState, teacherId: string): HookResult {
  st.miHuiUsed = true;
  st.targetId = teacherId;
  const selfHand = [...ctx.game.handOf(ctx.self.id)];
  if (selfHand.length > 0) {
    st.phase = 'mh-recast-self';
    return {
      ok: true,
      ask: {
        kind: 'pickCards',
        prompt: '【密会】选择任意张手牌重铸（可点放弃跳过）',
        cards: selfHand,
        min: 1,
        max: selfHand.length,
        declineAllowed: true,
      },
    };
  }
  return askMiHuiTeacherRecast(ctx, st, teacherId);
}

const jiuJiu: RoleDef = {
  id: 'jiu-jiu',
  name: '啾啾',
  skills: [
    {
      id: 'qin-xue',
      name: '勤学',
      timing: SKILL_TIMING.TURN_START,
      description:
        '当你获得牌权时（含首回合先手），若你的手牌数量大于等于 2，你可以摸一张牌，将牌权让给一名任意其他角色并交给其一张手牌。初始可使用次数一次，使用勤学可以增加一次好问次数。',
      remaining: (s) => (s as JiuJiuState | undefined)?.qinXueLeft ?? 1,
    },
    {
      id: 'hao-wen',
      name: '好问',
      timing: SKILL_TIMING.TURN_START,
      description:
        '回合开始时，若你没有获得牌权，你可以摸一张牌，并盲抽场上一位手牌数大于等于 2 的玩家的一张手牌并获得牌权。初始可使用次数一次，使用好问可以增加一次勤学次数。',
      remaining: (s) => (s as JiuJiuState | undefined)?.haoWenLeft ?? 1,
    },
    {
      id: 'mi-hui',
      name: '密会',
      timing: [SKILL_TIMING.ANYTIME, SKILL_TIMING.TURN_START],
      description:
        '限定技（主动技，点击后下回合开始时触发）。指定一名场上的教师角色，与你一同禁止出牌且禁止使用技能直至回合结束，然后你们可以重铸任意张手牌并且你获得其技能三回合。',
      remaining: (s) => {
        const st = s as JiuJiuState | undefined;
        return st?.miHuiUsed || st?.miHuiQueued ? 0 : 1;
      },
    },
  ],
  skillActions: [
    {
      skillId: 'mi-hui',
      when: 'myTurn',
      anyTime: true,
      label: '密会（下回合）',
      remaining: (s) => {
        const st = s as JiuJiuState | undefined;
        return st?.miHuiUsed || st?.miHuiQueued ? 0 : 1;
      },
    },
  ],
  setup(): JiuJiuState {
    return {
      qinXueLeft: 1,
      haoWenLeft: 1,
      miHuiUsed: false,
      miHuiQueued: false,
      phase: 'idle',
      targetId: null,
      gate: null,
    };
  },
  hooks: {
    onSkillAction(ctx, req) {
      if (req.skillId !== 'mi-hui') return;
      const st = ctx.state as JiuJiuState;
      if (st.miHuiUsed) return { ok: false, reason: '【密会】本局限定技已发动' };
      if (st.miHuiQueued) return { ok: false, reason: '【密会】已预约，将在下回合开始时触发' };
      if (teacherCandidates(ctx).length === 0) {
        return { ok: false, reason: '场上没有可指定的教师角色' };
      }
      st.miHuiQueued = true;
      ctx.game.announce('jiu-jiu', 'mi-hui', `${ctx.self.name} 预约了【密会】，将在下回合开始时触发`);
      return { ok: true };
    },

    onRoundStart(ctx) {
      const st = ctx.state as JiuJiuState;

      // 障目猜牌续跑
      if (st.gate) {
        const { skillId, targetId } = st.gate;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, skillId, () => {
          st.gate = null;
          if (skillId === 'qin-xue') return startQinXueGive(ctx, st, targetId);
          if (skillId === 'hao-wen') return startHaoWenSteal(ctx, st, targetId);
          return startMiHuiFlow(ctx, st, targetId);
        });
        if (g) {
          if (st.gate && !('ask' in g)) {
            st.gate = null;
            if (skillId !== 'mi-hui') return tryMiHui(ctx, st);
            st.phase = 'idle';
          }
          return g;
        }
        st.gate = null;
        if (skillId === 'qin-xue') return startQinXueGive(ctx, st, targetId);
        if (skillId === 'hao-wen') return startHaoWenSteal(ctx, st, targetId);
        return startMiHuiFlow(ctx, st, targetId);
      }

      const a = ctx.answer;

      // 入口：新回合开始（直接弹 pickTarget 省去多余确认步，点放弃即不发动）
      if (st.phase === 'idle') {
        const isLeader = ctx.game.roundLeaderId() === ctx.self.id;
        if (isLeader) {
          const cands = otherAliveCandidates(ctx, 0);
          if (st.qinXueLeft > 0 && ctx.game.handOf(ctx.self.id).length >= 2 && cands.length > 0) {
            st.phase = 'qx-target';
            return {
              ok: true,
              ask: {
                kind: 'pickTarget',
                prompt: `【勤学】（剩 ${st.qinXueLeft} 次）选一人让出牌权并摸 1 交 1（好问 +1，可放弃）`,
                targetCandidates: cands,
                declineAllowed: true,
              },
            };
          }
          return tryMiHui(ctx, st);
        } else {
          const cands = otherAliveCandidates(ctx, 2);
          if (st.haoWenLeft > 0 && cands.length > 0) {
            st.phase = 'hw-target';
            return {
              ok: true,
              ask: {
                kind: 'pickTarget',
                prompt: `【好问】（剩 ${st.haoWenLeft} 次）选一名手牌 ≥2 的角色摸 1 并盲抽 1 张夺权（勤学 +1，可放弃）`,
                targetCandidates: cands,
                declineAllowed: true,
              },
            };
          }
          return tryMiHui(ctx, st);
        }
      }

      if (!a) return;

      // ---------- 【勤学】阶段 ----------
      if (st.phase === 'qx-target') {
        if (a.choice === 'decline') return tryMiHui(ctx, st);
        const tid = a.targetPlayerId ?? a.choice;
        const cands = otherAliveCandidates(ctx, 0);
        if (!tid || !cands.includes(tid)) return tryMiHui(ctx, st);
        st.gate = { skillId: 'qin-xue', targetId: tid };
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'qin-xue', () => {
          st.gate = null;
          return startQinXueGive(ctx, st, tid);
        });
        if (g) {
          if (st.gate && !('ask' in g)) {
            st.gate = null;
            return tryMiHui(ctx, st);
          }
          return g;
        }
        st.gate = null;
        return startQinXueGive(ctx, st, tid);
      }

      if (st.phase === 'qx-give') {
        const tid = st.targetId!;
        const hand = ctx.game.handOf(ctx.self.id);
        const cid = a.cardIds?.find((id) => hand.some((c) => c.id === id)) ?? hand[0]?.id;
        if (cid !== undefined) {
          const card = hand.find((c) => c.id === cid)!;
          ctx.game.giveFrom(ctx.self.id, [cid]);
          ctx.game.giveTo(tid, [card]);
        }
        ctx.game.forceNextLeader(tid, {
          roleId: 'jiu-jiu',
          skillId: 'qin-xue',
          skillName: '勤学',
          casterId: ctx.self.id,
        });
        st.qinXueLeft = Math.max(0, st.qinXueLeft - 1);
        st.haoWenLeft++;
        const tName = ctx.game.players().find((p) => p.id === tid)?.name ?? tid;
        ctx.game.announce(
          'jiu-jiu',
          'qin-xue',
          `${ctx.self.name} 发动【勤学】，摸 1 张并将牌权与 1 张手牌交给 ${tName}（【好问】次数 +1）`
        );
        return tryMiHui(ctx, st);
      }

      // ---------- 【好问】阶段 ----------
      if (st.phase === 'hw-target') {
        if (a.choice === 'decline') return tryMiHui(ctx, st);
        const tid = a.targetPlayerId ?? a.choice;
        const cands = otherAliveCandidates(ctx, 2);
        if (!tid || !cands.includes(tid)) return tryMiHui(ctx, st);
        st.gate = { skillId: 'hao-wen', targetId: tid };
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'hao-wen', () => {
          st.gate = null;
          return startHaoWenSteal(ctx, st, tid);
        });
        if (g) {
          if (st.gate && !('ask' in g)) {
            st.gate = null;
            return tryMiHui(ctx, st);
          }
          return g;
        }
        st.gate = null;
        return startHaoWenSteal(ctx, st, tid);
      }

      if (st.phase === 'hw-steal') {
        const tid = st.targetId!;
        const tHand = ctx.game.handOf(tid);
        const cid = a.cardIds?.find((id) => tHand.some((c) => c.id === id)) ?? tHand[0]?.id;
        if (cid !== undefined) {
          const card = tHand.find((c) => c.id === cid)!;
          ctx.game.giveFrom(tid, [cid]);
          ctx.game.giveTo(ctx.self.id, [card]);
        }
        ctx.game.forceNextLeader(ctx.self.id, {
          roleId: 'jiu-jiu',
          skillId: 'hao-wen',
          skillName: '好问',
          casterId: ctx.self.id,
        });
        st.haoWenLeft = Math.max(0, st.haoWenLeft - 1);
        st.qinXueLeft++;
        const tName = ctx.game.players().find((p) => p.id === tid)?.name ?? tid;
        ctx.game.announce(
          'jiu-jiu',
          'hao-wen',
          `${ctx.self.name} 发动【好问】，摸 1 张并盲抽 ${tName} 1 张手牌夺得牌权（【勤学】次数 +1）`
        );
        return tryMiHui(ctx, st);
      }

      // ---------- 【密会】阶段 ----------
      if (st.phase === 'mh-target') {
        if (a.choice === 'decline') {
          st.phase = 'idle';
          return { ok: true };
        }
        const tid = a.targetPlayerId ?? a.choice;
        const cands = teacherCandidates(ctx);
        if (!tid || !cands.includes(tid)) {
          st.phase = 'idle';
          return { ok: true };
        }
        st.gate = { skillId: 'mi-hui', targetId: tid };
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'mi-hui', () => {
          st.gate = null;
          return startMiHuiFlow(ctx, st, tid);
        });
        if (g) {
          if (st.gate && !('ask' in g)) {
            st.gate = null;
            st.phase = 'idle';
          }
          return g;
        }
        st.gate = null;
        return startMiHuiFlow(ctx, st, tid);
      }

      if (st.phase === 'mh-recast-self') {
        const tid = st.targetId!;
        if (a.choice !== 'decline' && a.cardIds && a.cardIds.length > 0) {
          const handSet = new Set(ctx.game.handOf(ctx.self.id).map((c) => c.id));
          const ids = [...new Set(a.cardIds.filter((id) => handSet.has(id)))];
          if (ids.length > 0) {
            ctx.game.discardFromHand(ctx.self.id, ids);
            ctx.game.draw(ctx.self.id, ids.length, { recast: true });
          }
        }
        if (ctx.game.phase() !== 'playing' || ctx.game.eliminated(ctx.self.id)) {
          st.phase = 'idle';
          st.targetId = null;
          return { ok: true };
        }
        return askMiHuiTeacherRecast(ctx, st, tid);
      }

      if (st.phase === 'mh-recast-teacher') {
        const tid = st.targetId!;
        if (a.choice !== 'decline' && a.cardIds && a.cardIds.length > 0) {
          const handSet = new Set(ctx.game.handOf(tid).map((c) => c.id));
          const ids = [...new Set(a.cardIds.filter((id) => handSet.has(id)))];
          if (ids.length > 0) {
            ctx.game.discardFromHand(tid, ids);
            ctx.game.draw(tid, ids.length, { recast: true });
          }
        }
        if (ctx.game.phase() !== 'playing') {
          st.phase = 'idle';
          st.targetId = null;
          return { ok: true };
        }
        return finishMiHui(ctx, st, tid);
      }
    },
  },
};

export default jiuJiu;
