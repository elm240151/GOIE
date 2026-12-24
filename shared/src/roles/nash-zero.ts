// 角色：纳什零世 Nash.0（末席·肖亡的衍生形态，前八席 · 男性）
// 【韬战】每局游戏限 2X 次（X 为人数），回合开始时可展示牌堆顶 3 张牌（A=1, 2=2, 3..13, 大小王=14）：
//   点数和 ≥ 20 → 自选 1 张获得，其余 2 张交给牌权拥有者；否则 3 张进弃牌堆且你获得牌权。
// 【朽绩】锁定技：手牌 > 7 张（≥8）时，弃置所有手牌并重摸 7 张；若此时你是牌权拥有者，全场存活玩家各随机弃 1 张手牌。
// 【记念】限定技：回合开始前可发动，让全场玩家（含自己）失去技能 8 轮（不受任何技能影响）。
import { isJoker, pointValue, type Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

function nashPoint(c: Card): number {
  return isJoker(c) ? 14 : pointValue(c.rank);
}

interface NashZeroState {
  taoZhanUsed: number;
  jiNianUsed: boolean;
  roundAskedJiNian: boolean;
  stage: null | 'choose' | 'jiNian' | 'taoZhanConfirm' | 'taoZhanPick';
  revealedIds: number[];
}

function executeTaoZhan(ctx: HookContext, st: NashZeroState): HookResult | void {
  if (ctx.game.deckCount() + ctx.game.discardCount() === 0) {
    ctx.game.announce('nash-zero', 'tao-zhan', '【韬战】牌堆无牌可展示');
    return;
  }
  const top3 = ctx.game.revealTop(3, '韬战展示');
  if (top3.length === 0) {
    ctx.game.announce('nash-zero', 'tao-zhan', '【韬战】牌堆无牌可展示');
    return;
  }
  st.taoZhanUsed++;
  const sum = top3.reduce((s, c) => s + nashPoint(c), 0);
  if (sum >= 20) {
    st.revealedIds = top3.map((c) => c.id);
    st.stage = 'taoZhanPick';
    return {
      ok: true,
      ask: {
        kind: 'pickCards',
        prompt: `【韬战】3 张牌点数和为 ${sum} ≥ 20（王=14），请自选 1 张获得，其余交给牌权拥有者`,
        cards: [...top3],
        min: 1,
        max: 1,
        declineAllowed: false,
      },
    };
  }
  ctx.game.discardRevealed();
  ctx.game.forceNextLeader(ctx.self.id, { roleId: 'nash-zero', skillId: 'tao-zhan', skillName: '韬战' });
  ctx.game.announce('nash-zero', 'tao-zhan', `【韬战】点数和 ${sum} < 20，纳什零世获得牌权！`, { banner: true });
  return;
}

const nashZero: RoleDef = {
  id: 'nash-zero',
  name: '纳什零世',
  bypassSkillDisableOnRoundStart: true,
  skills: [
    {
      id: 'tao-zhan',
      name: '韬战',
      description:
        '每局限 2X 次（X 为人数），回合开始前可展示牌堆顶 3 张牌（王=14）：点数和 ≥ 20 你自选 1 张、余 2 张给牌权拥有者；否则弃置 3 张并由你获得牌权。',
      remaining: (state, playerCount) => Math.max(0, 2 * playerCount - (state as NashZeroState).taoZhanUsed),
    },
    {
      id: 'xiu-ji',
      name: '朽绩',
      locked: true,
      description: '锁定技。每当你手牌数 > 7 张时，弃置所有手牌并重摸 7 张；若此时你是牌权拥有者，全场各随机弃 1 张。',
    },
    {
      id: 'ji-nian',
      name: '记念',
      description: '限定技。回合开始前可让全场玩家（含自己）失去所有技能，不受任何技能影响，持续 8 轮。',
      remaining: (state) => ((state as NashZeroState).jiNianUsed ? 0 : 1),
    },
  ],
  setup(): NashZeroState {
    return {
      taoZhanUsed: 0,
      jiNianUsed: false,
      roundAskedJiNian: false,
      stage: null,
      revealedIds: [],
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as NashZeroState;

      // 阶段：处理当前挂起回答
      if (st.stage === 'choose' && ctx.answer) {
        st.stage = null;
        if (ctx.answer.choice?.startsWith('发动【记念】')) {
          st.jiNianUsed = true;
          ctx.game.setGlobalSkillsDisabled(8);
          ctx.game.announce('nash-zero', 'ji-nian', '【记念】纳什零世发动限定技，全场玩家失去技能 8 轮！', {
            banner: true,
          });
          return;
        }
        if (ctx.answer.choice?.startsWith('发动【韬战】')) {
          return executeTaoZhan(ctx, st);
        }
        return;
      } else if (st.stage === 'jiNian' && ctx.answer) {
        st.stage = null;
        if (ctx.answer.choice === 'yes') {
          st.jiNianUsed = true;
          ctx.game.setGlobalSkillsDisabled(8);
          ctx.game.announce('nash-zero', 'ji-nian', '【记念】纳什零世发动限定技，全场玩家失去技能 8 轮！', {
            banner: true,
          });
          return; // 全场已失技能，本轮不再问【韬战】
        }
        // 放弃【记念】，继续检查本轮是否问【韬战】
      } else if (st.stage === 'taoZhanConfirm' && ctx.answer) {
        st.stage = null;
        if (ctx.answer.choice !== 'yes') return;
        return executeTaoZhan(ctx, st);
      } else if (st.stage === 'taoZhanPick' && ctx.answer) {
        st.stage = null;
        const ids = [...st.revealedIds];
        st.revealedIds = [];
        const picked = ctx.answer.cardIds?.[0];
        const chosenId = picked !== undefined && ids.includes(picked) ? picked : ids[0];
        const restIds = ids.filter((id) => id !== chosenId);
        if (chosenId !== undefined) {
          ctx.game.giveRevealed(ctx.self.id, [chosenId]);
        }
        const leaderId = ctx.game.roundLeaderId();
        if (
          restIds.length > 0 &&
          !ctx.game.eliminated(leaderId) &&
          (leaderId === ctx.self.id || !ctx.game.bpProtected(leaderId))
        ) {
          ctx.game.giveRevealed(leaderId, restIds);
        }
        ctx.game.discardRevealed();
        const leaderName = ctx.game.players().find((p) => p.id === leaderId)?.name ?? leaderId;
        ctx.game.announce('nash-zero', 'tao-zhan', `【韬战】纳什零世获得 1 张，其余交给 ${leaderName}`);
        return;
      } else if (!ctx.answer) {
        st.roundAskedJiNian = false;
        st.stage = null;
      }

      const canJiNian = !st.jiNianUsed && !st.roundAskedJiNian;
      const limit = 2 * ctx.game.realPlayerCount();
      const canTaoZhan =
        !ctx.game.hasSkillsDisabled(ctx.self.id) &&
        st.taoZhanUsed < limit &&
        ctx.game.deckCount() + ctx.game.discardCount() > 0;

      // 两者同时可用时合并为 1 个 choice（不再每轮连弹 2 个 confirm）
      if (canJiNian && canTaoZhan) {
        st.roundAskedJiNian = true;
        st.stage = 'choose';
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: '回合开始前：选择要发动的技能（弃权均不发动）',
            options: [
              '发动【记念】（限定技，全场失去技能 8 轮）',
              `发动【韬战】（展示牌堆顶 3 张，剩 ${limit - st.taoZhanUsed} 次）`,
            ],
            declineAllowed: true,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }

      // 入口 A：【记念】限定技（不受任何技能封禁影响）
      if (canJiNian) {
        st.roundAskedJiNian = true;
        st.stage = 'jiNian';
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: '【记念】是否发动限定技？令全场玩家（含自己）失去所有技能 8 轮（不受任何技能影响）',
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }

      // 入口 B：【韬战】（受技能封禁约束，每局限 2X 次）
      if (!canTaoZhan) return;
      st.stage = 'taoZhanConfirm';
      return {
        ok: true,
        ask: {
          kind: 'confirm',
          prompt: `是否发动【韬战】？展示牌堆顶 3 张牌（本局还剩 ${limit - st.taoZhanUsed} 次）`,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },

    onHandOverSeven(ctx) {
      ctx.game.replaceAllHandWithDraw(ctx.self.id, 7);
      if (ctx.game.roundLeaderId() === ctx.self.id && ctx.game.phase() === 'playing') {
        for (const p of ctx.game.players()) {
          if (ctx.game.phase() !== 'playing') break;
          if (!ctx.game.eliminated(p.id) && !ctx.game.bpProtected(p.id) && !ctx.game.isAsleep(p.id)) {
            ctx.game.discardRandomCard(p.id);
          }
        }
        ctx.game.announce(
          'nash-zero',
          'xiu-ji',
          '【朽绩】手牌超过 7 张，弃光重摸 7 张，且作为牌权拥有者令全场各随机弃 1 张！',
          { banner: true },
        );
      } else {
        ctx.game.announce('nash-zero', 'xiu-ji', '【朽绩】手牌超过 7 张，弃置全部手牌并重摸 7 张！');
      }
    },
  },
};

export default nashZero;
