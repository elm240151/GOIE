// 角色：小花（群星署 · 男学生，本体）—— 技能【博识】【辩才】【鬼才】（全主动技，自行判断发动）。
import { findMaxGeometricSeqLength, findOneGuiCaiCombo } from '../engine/combos';
import { SKILL_TIMING } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface XiaoHuaState {
  boShiUsedRound: boolean;
  /** 【博识】整局声明容错次数（初始 2 次：判断正确不消耗，场上无 ≥3 项等比数列时误点扣 1 次） */
  boShiChances: number;
  bianCai3UsedRound: boolean;
  bianCai7UsedRound: boolean;
  guiCaiUsed: boolean;
  /** 【博识】进入自选弃牌阶段时记录须弃置张数 */
  boShiPendingDiscard: number | null;
  /** 【辩才】主动技交互阶段 */
  bianCaiStage: 'idle' | 'choice' | 'pick7';
  /** 【辩才】7 的倍数选辛歼时的障目门控目标 */
  bianCaiGateTarget: string | null;
}

function applyBianCai7(ctx: HookContext, st: XiaoHuaState, targetId: string): HookResult {
  st.bianCai7UsedRound = true;
  st.bianCaiStage = 'idle';
  ctx.game.draw(targetId, 1);
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  ctx.game.announce('xiao-hua', 'bian-cai', `${ctx.self.name} 发动【辩才】（7 的倍数），令 ${tName} 摸 1 张牌`);
  return { ok: true };
}

function bianCai7Candidates(ctx: HookContext): string[] {
  return ctx.game
    .players()
    .filter(
      (p) =>
        !ctx.game.eliminated(p.id) &&
        !ctx.game.isPetrified(p.id) &&
        !ctx.game.isAsleep(p.id) &&
        (p.id === ctx.self.id || !ctx.game.bpProtected(p.id))
    )
    .map((p) => p.id);
}

const xiaoHua: RoleDef = {
  id: 'xiao-hua',
  name: '小花',
  skills: [
    {
      id: 'bo-shi',
      name: '博识',
      timing: SKILL_TIMING.ANYTIME,
      description:
        '主动技（每回合限成功声明一次；初始 2 次容错次数）。你可随时点击声明：若本回合场上出现的牌（不含直接进弃牌堆的牌）按牌面点数（王按所当点数）确可形成项数 n ≥ 3 的等比数列（公比可为 1），则不消耗次数，令其余所有存活角色摸 ⌊n/2⌋ 张牌，你弃置 ⌊n/2⌋ 张牌（可弃光直接获胜）；若实际无法组成，则消耗 1 次次数（归零后本局不可再声明）。',
      remaining: (s) => (s as XiaoHuaState | undefined)?.boShiChances ?? 2,
    },
    {
      id: 'bian-cai',
      name: '辩才',
      timing: SKILL_TIMING.ANYTIME,
      description:
        '主动技（每回合 3 的倍数与 7 的倍数各限一次）。当你当前手牌数为 3 的倍数时，可主动点击摸一张牌；当你当前手牌数为 7 的倍数时，可主动点击令场上任意一名角色摸一张牌。',
    },
    {
      id: 'gui-cai',
      name: '鬼才',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '主动限定技（整局仅限一次响应）。你需要响应别人的手牌时，可主动开启本手【鬼才】，分别响应每一张牌：用牌面点数为对应桌面牌约数或倍数的牌逐张响应（王视作任意点数）。',
      remaining: (s) => ((s as XiaoHuaState | undefined)?.guiCaiUsed ? 0 : 1),
    },
  ],
  skillActions: [
    {
      skillId: 'bo-shi',
      when: 'myTurn',
      anyTime: true,
      label: '博识·声明等比',
      remaining: (s) => (s as XiaoHuaState | undefined)?.boShiChances ?? 2,
    },
    {
      skillId: 'bian-cai',
      when: 'myTurn',
      anyTime: true,
      label: '辩才·3/7倍数',
    },
    {
      skillId: 'gui-cai',
      when: 'following',
      label: '鬼才·约数倍数',
      remaining: (s) => ((s as XiaoHuaState | undefined)?.guiCaiUsed ? 0 : 1),
    },
  ],
  setup(): XiaoHuaState {
    return {
      boShiUsedRound: false,
      boShiChances: 2,
      bianCai3UsedRound: false,
      bianCai7UsedRound: false,
      guiCaiUsed: false,
      boShiPendingDiscard: null,
      bianCaiStage: 'idle',
      bianCaiGateTarget: null,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as XiaoHuaState;
      st.boShiUsedRound = false;
      st.bianCai3UsedRound = false;
      st.bianCai7UsedRound = false;
      st.boShiPendingDiscard = null;
      st.bianCaiStage = 'idle';
      st.bianCaiGateTarget = null;
      ctx.game.setGuiCaiArmed(ctx.self.id, false);
    },

    onPass(ctx) {
      if (ctx.game.turnPlayerId() === ctx.self.id && ctx.game.isGuiCaiArmed(ctx.self.id)) {
        ctx.game.setGuiCaiArmed(ctx.self.id, false);
      }
    },

    afterPlay(ctx) {
      const st = ctx.state as XiaoHuaState;
      if (ctx.game.lastPlayPhysicalId() === ctx.self.id && ctx.game.isGuiCaiArmed(ctx.self.id)) {
        st.guiCaiUsed = true;
        ctx.game.setGuiCaiArmed(ctx.self.id, false);
        ctx.game.announce('xiao-hua', 'gui-cai', `${ctx.self.name} 发动限定技【鬼才】完成约数/倍数响应！`, {
          banner: true,
        });
      }
    },

    onSkillAction(ctx, req) {
      const st = ctx.state as XiaoHuaState;

      // ---------- 【博识】主动技：自行判断，真有等比数列不耗次，误判扣 1 次 ----------
      if (req.skillId === 'bo-shi') {
        if (st.boShiPendingDiscard !== null) {
          const need = st.boShiPendingDiscard;
          const hand = ctx.game.handOf(ctx.self.id);
          const handSet = new Set(hand.map((c) => c.id));
          const picked = [...new Set((ctx.answer?.cardIds ?? []).filter((id) => handSet.has(id)))];
          const actual = Math.min(need, hand.length);
          const toDiscard = picked.length === actual ? picked : hand.slice(0, actual).map((c) => c.id);
          st.boShiPendingDiscard = null;
          if (toDiscard.length > 0) ctx.game.discardFromHand(ctx.self.id, toDiscard);
          return { ok: true };
        }

        if (st.boShiChances <= 0) return { ok: false, reason: '【博识】声明次数已用尽，本局无法再发动' };
        if (st.boShiUsedRound) return { ok: false, reason: '【博识】本回合已经成功声明过了' };

        const n = findMaxGeometricSeqLength(ctx.game.roundVisiblePoints());
        if (n < 3) {
          st.boShiChances = Math.max(0, st.boShiChances - 1);
          ctx.game.announce(
            'xiao-hua',
            'bo-shi',
            `${ctx.self.name} 声明【博识】失败（场上暂无 ≥3 项等比数列），扣除 1 次次数（剩余 ${st.boShiChances} 次）`
          );
          return { ok: true };
        }

        const k = Math.floor(n / 2);
        st.boShiUsedRound = true;
        ctx.game.announce(
          'xiao-hua',
          'bo-shi',
          `${ctx.self.name} 声明【博识】成功（${n} 项等比数列，不消耗次数）！其余人各摸 ${k} 张牌，${ctx.self.name} 弃置 ${k} 张牌`,
          { banner: true }
        );
        for (const p of ctx.game.players()) {
          if (p.id === ctx.self.id || ctx.game.eliminated(p.id)) continue;
          if (ctx.game.phase() !== 'playing') break;
          ctx.game.draw(p.id, k);
        }
        if (ctx.game.phase() !== 'playing' || ctx.game.eliminated(ctx.self.id)) return { ok: true };

        const myHand = [...ctx.game.handOf(ctx.self.id)];
        if (myHand.length <= k) {
          if (myHand.length > 0) ctx.game.discardFromHand(ctx.self.id, myHand.map((c) => c.id));
          // 手牌归零：由引擎 finishSkillAction 的 checkEmptyHandWin() 自动宣判获胜
          return { ok: true };
        }
        st.boShiPendingDiscard = k;
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【博识】请选择 ${k} 张手牌弃置`,
            cards: myHand,
            min: k,
            max: k,
            declineAllowed: false,
          },
        };
      }

      // ---------- 【辩才】主动技：自行观察手牌数为 3 / 7 倍数时点击发动 ----------
      if (req.skillId === 'bian-cai') {
        // 障目续跑（7 的倍数选辛歼）
        if (st.bianCaiGateTarget) {
          const tid = st.bianCaiGateTarget;
          const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'bian-cai', () => {
            st.bianCaiGateTarget = null;
            return applyBianCai7(ctx, st, tid);
          });
          if (g) {
            if (st.bianCaiGateTarget && !('ask' in g)) {
              st.bianCaiGateTarget = null;
              st.bianCaiStage = 'idle';
            }
            return g;
          }
          st.bianCaiGateTarget = null;
          return applyBianCai7(ctx, st, tid);
        }

        // 同时满足 3 和 7 倍数时的分支选择续跑
        if (st.bianCaiStage === 'choice') {
          const a = ctx.answer;
          st.bianCaiStage = 'idle';
          if (!a || a.choice === 'decline') return { ok: true };
          if (a.choice === '3 的倍数：摸 1 张牌') {
            st.bianCai3UsedRound = true;
            ctx.game.draw(ctx.self.id, 1);
            ctx.game.announce('xiao-hua', 'bian-cai', `${ctx.self.name} 发动【辩才】（3 的倍数），摸 1 张牌`);
            return { ok: true };
          }
          if (a.choice === '7 的倍数：令 1 人摸 1 张牌') {
            const cands = bianCai7Candidates(ctx);
            if (cands.length === 0) return { ok: true };
            st.bianCaiStage = 'pick7';
            return {
              ok: true,
              ask: {
                kind: 'pickTarget',
                prompt: '【辩才】（7 的倍数）选一名角色令其摸 1 张牌（可放弃）',
                targetCandidates: cands,
                declineAllowed: true,
              },
            };
          }
          return { ok: true };
        }

        // 7 的倍数选人续跑
        if (st.bianCaiStage === 'pick7') {
          const a = ctx.answer;
          st.bianCaiStage = 'idle';
          if (!a || a.choice === 'decline') return { ok: true };
          const cands = bianCai7Candidates(ctx);
          const tid = a.targetPlayerId ?? a.choice;
          if (!tid || !cands.includes(tid)) return { ok: true };
          if (tid !== ctx.self.id) {
            st.bianCaiGateTarget = tid;
            const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'bian-cai', () => {
              st.bianCaiGateTarget = null;
              return applyBianCai7(ctx, st, tid);
            });
            if (g) {
              if (st.bianCaiGateTarget && !('ask' in g)) st.bianCaiGateTarget = null;
              return g;
            }
            st.bianCaiGateTarget = null;
          }
          return applyBianCai7(ctx, st, tid);
        }

        const cur = ctx.game.handOf(ctx.self.id).length;
        if (cur <= 0) return { ok: false, reason: '当前没有手牌' };
        const can3 = cur % 3 === 0 && !st.bianCai3UsedRound;
        const can7 = cur % 7 === 0 && !st.bianCai7UsedRound;
        if (!can3 && !can7) {
          if (cur % 3 === 0 && st.bianCai3UsedRound) {
            return { ok: false, reason: '【辩才】本回合 3 的倍数效果已经发动过了' };
          }
          if (cur % 7 === 0 && st.bianCai7UsedRound) {
            return { ok: false, reason: '【辩才】本回合 7 的倍数效果已经发动过了' };
          }
          return { ok: false, reason: `当前手牌数为 ${cur} 张，不是 3 或 7 的倍数` };
        }

        if (can3 && can7) {
          st.bianCaiStage = 'choice';
          return {
            ok: true,
            ask: {
              kind: 'choice',
              prompt: `【辩才】当前手牌数为 ${cur}（同时是 3 和 7 的倍数），请选择发动哪一项`,
              options: ['3 的倍数：摸 1 张牌', '7 的倍数：令 1 人摸 1 张牌'],
              declineAllowed: true,
            },
          };
        }

        if (can3) {
          st.bianCai3UsedRound = true;
          ctx.game.draw(ctx.self.id, 1);
          ctx.game.announce('xiao-hua', 'bian-cai', `${ctx.self.name} 发动【辩才】（手牌 ${cur} 张，3 的倍数），摸 1 张牌`);
          return { ok: true };
        }

        const cands = bianCai7Candidates(ctx);
        if (cands.length === 0) return { ok: false, reason: '当前没有可选的目标角色' };
        st.bianCaiStage = 'pick7';
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: `【辩才】当前手牌数为 ${cur}（7 的倍数），选一名角色令其摸 1 张牌（可放弃）`,
            targetCandidates: cands,
            declineAllowed: true,
          },
        };
      }

      // ---------- 【鬼才】主动限定技 ----------
      if (req.skillId === 'gui-cai') {
        if (st.guiCaiUsed) return { ok: false, reason: '【鬼才】本局限定技已使用' };
        const table = ctx.game.table();
        if (!table) return { ok: false, reason: '【鬼才】只能在响应他人出牌时发动' };
        if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '只能在轮到你响应时开启【鬼才】' };
        if (ctx.game.isGuiCaiArmed(ctx.self.id)) {
          ctx.game.setGuiCaiArmed(ctx.self.id, false);
          ctx.game.announce('xiao-hua', 'gui-cai', `${ctx.self.name} 取消了本手【鬼才】准备`);
          return { ok: true };
        }
        const hand = ctx.game.handOf(ctx.self.id);
        const possible = findOneGuiCaiCombo(hand, table, ctx.game.cfg, ctx.game.orderReversed(), false);
        if (!possible) {
          return { ok: false, reason: '当前手牌无法用约数或倍数逐张响应桌面牌' };
        }
        ctx.game.setGuiCaiArmed(ctx.self.id, true);
        ctx.game.announce('xiao-hua', 'gui-cai', `${ctx.self.name} 开启了【鬼才】，本手可用约数/倍数逐张响应`);
        return { ok: true };
      }
    },
  },
};

export default xiaoHua;
