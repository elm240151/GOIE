// 角色：吉吉（教谕院 · 男老师）—— 技能【误认】【了解】。
import { SKILL_TIMING } from './skillTiming';
import type { HookContext, HookResult, RoleDef, SkillOriginMeta } from './types';

interface JiJiState {
  liaoJieUsed: number;
  wuRenStage: 'idle' | 'target';
  wuRenGate: string | null;
  liaoJieGate: string | null;
}

const WU_REN_ORIGIN: SkillOriginMeta = {
  roleId: 'ji-ji',
  skillId: 'wu-ren',
  skillName: '误认',
  blockReason: '【误认】本回合出牌后不得继续响应他人的牌',
};

function wuRenCandidates(ctx: HookContext): string[] {
  return ctx.game
    .players()
    .filter(
      (p) =>
        !ctx.game.eliminated(p.id) &&
        !ctx.game.isPetrified(p.id) &&
        !ctx.game.isAsleep(p.id) &&
        !ctx.game.playedThisRound(p.id) &&
        !ctx.game.usedSkillThisRound(p.id) &&
        (p.id === ctx.self.id || !ctx.game.bpProtected(p.id))
    )
    .map((p) => p.id);
}

function liaoJieCandidates(ctx: HookContext): string[] {
  return ctx.game
    .players()
    .filter(
      (p) =>
        !ctx.game.eliminated(p.id) &&
        !ctx.game.isPetrified(p.id) &&
        !ctx.game.isAsleep(p.id) &&
        ctx.game.handOf(p.id).length >= 3 &&
        (p.id === ctx.self.id || !ctx.game.bpProtected(p.id))
    )
    .map((p) => p.id);
}

function applyWuRen(ctx: HookContext, targetId: string): HookResult {
  const target = ctx.game.players().find((p) => p.id === targetId);
  const origin: SkillOriginMeta = { ...WU_REN_ORIGIN, casterId: ctx.self.id };
  ctx.game.forceNextLeader(targetId, origin);
  ctx.game.markNoResponseAfterPlayNextRound(targetId, origin);
  ctx.game.announce(
    'ji-ji',
    'wu-ren',
    `${ctx.self.name} 发动【误认】，令 ${target?.name ?? targetId} 获得下轮牌权（出牌后本轮不得继续响应他人）`
  );
  return { ok: true };
}

function applyLiaoJie(ctx: HookContext, st: JiJiState, targetId: string): HookResult {
  const target = ctx.game.players().find((p) => p.id === targetId);
  const count = ctx.game.handOf(targetId).length;
  if (count < 3) return { ok: true };
  const drew = ctx.game.replaceAllHandWithDraw(targetId, count);
  st.liaoJieUsed++;
  ctx.game.announce(
    'ji-ji',
    'liao-jie',
    `${ctx.self.name} 发动【了解】，令 ${target?.name ?? targetId} 重铸全部 ${count} 张手牌（重摸 ${drew} 张）`
  );
  return { ok: true };
}

const jiJi: RoleDef = {
  id: 'ji-ji',
  name: '吉吉',
  skills: [
    {
      id: 'wu-ren',
      name: '误认',
      timing: SKILL_TIMING.TURN_END,
      description:
        '回合结束时，你可以令一名本回合内既未发动技能又未出牌者获得牌权。以此法获得牌权者，出牌后不得继续响应他人的牌。',
    },
    {
      id: 'liao-jie',
      name: '了解',
      timing: SKILL_TIMING.ANYTIME,
      description: '每局限 X 次（X 为初始游戏人数），你可以令一名手牌数大于等于 3 的人重铸其所有手牌。',
      remaining: (s, n) => Math.max(0, n - ((s as JiJiState | undefined)?.liaoJieUsed ?? 0)),
    },
  ],
  skillActions: [
    {
      skillId: 'liao-jie',
      when: 'myTurn',
      anyTime: true,
      label: '了解',
      remaining: (s, n) => Math.max(0, n - ((s as JiJiState | undefined)?.liaoJieUsed ?? 0)),
    },
  ],
  setup(): JiJiState {
    return {
      liaoJieUsed: 0,
      wuRenStage: 'idle',
      wuRenGate: null,
      liaoJieGate: null,
    };
  },
  hooks: {
    onRoundEnd(ctx) {
      const st = ctx.state as JiJiState;

      // 障目猜牌续跑
      if (st.wuRenGate) {
        const targetId = st.wuRenGate;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'wu-ren', () => {
          st.wuRenGate = null;
          st.wuRenStage = 'idle';
          return applyWuRen(ctx, targetId);
        });
        if (g) {
          if (st.wuRenGate && !('ask' in g)) {
            st.wuRenGate = null;
            st.wuRenStage = 'idle';
          }
          return g;
        }
        st.wuRenGate = null;
        st.wuRenStage = 'idle';
        return applyWuRen(ctx, targetId);
      }

      const candidates = wuRenCandidates(ctx);
      if (candidates.length === 0) {
        st.wuRenStage = 'idle';
        return;
      }

      const a = ctx.answer;
      if (!a) {
        st.wuRenStage = 'idle';
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: '是否发动【误认】？令一名本回合未出牌且未发动技能的角色获得下轮牌权',
          },
        };
      }

      if (a.choice === 'decline') {
        st.wuRenStage = 'idle';
        return { ok: true };
      }

      if (st.wuRenStage === 'idle' && a.choice === 'yes') {
        st.wuRenStage = 'target';
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: '【误认】选择一名本回合未出牌且未发动技能的角色获得下轮牌权',
            targetCandidates: candidates,
            declineAllowed: true,
          },
        };
      }

      if (st.wuRenStage === 'target') {
        const targetId = a.targetPlayerId ?? a.choice;
        if (!targetId || !candidates.includes(targetId)) {
          st.wuRenStage = 'idle';
          return { ok: true };
        }
        st.wuRenStage = 'idle';
        if (targetId !== ctx.self.id) {
          st.wuRenGate = targetId;
          const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'wu-ren', () => {
            st.wuRenGate = null;
            return applyWuRen(ctx, targetId);
          });
          if (g) {
            if (st.wuRenGate && !('ask' in g)) st.wuRenGate = null;
            return g;
          }
          st.wuRenGate = null;
        }
        return applyWuRen(ctx, targetId);
      }
    },

    onSkillAction(ctx, req) {
      if (req.skillId !== 'liao-jie') return;
      const st = ctx.state as JiJiState;

      // 障目猜牌续跑
      if (st.liaoJieGate) {
        const targetId = st.liaoJieGate;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'liao-jie', () => {
          st.liaoJieGate = null;
          return applyLiaoJie(ctx, st, targetId);
        });
        if (g) {
          if (st.liaoJieGate && !('ask' in g)) st.liaoJieGate = null;
          return g;
        }
        st.liaoJieGate = null;
        return applyLiaoJie(ctx, st, targetId);
      }

      const maxUses = ctx.game.players().length;
      if (st.liaoJieUsed >= maxUses) {
        return { ok: false, reason: '【了解】本局次数已用尽' };
      }

      const candidates = liaoJieCandidates(ctx);
      if (candidates.length === 0) {
        return { ok: false, reason: '场上没有手牌数 ≥ 3 的合法目标' };
      }

      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: `【了解】（剩 ${maxUses - st.liaoJieUsed} 次）选择一名手牌数 ≥ 3 的角色重铸其全部手牌`,
            targetCandidates: candidates,
            declineAllowed: true,
          },
        };
      }

      if (a.choice === 'decline') {
        return { ok: true };
      }

      const targetId = a.targetPlayerId ?? a.choice;
      if (!targetId || !candidates.includes(targetId)) {
        return { ok: true };
      }
      if (targetId !== ctx.self.id) {
        st.liaoJieGate = targetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'liao-jie', () => {
          st.liaoJieGate = null;
          return applyLiaoJie(ctx, st, targetId);
        });
        if (g) {
          if (st.liaoJieGate && !('ask' in g)) st.liaoJieGate = null;
          return g;
        }
        st.liaoJieGate = null;
      }
      return applyLiaoJie(ctx, st, targetId);
    },
  },
};

export default jiJi;
