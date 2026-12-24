// 角色：脚滑男 Elmyyy（第二席·柱神的衍生形态，前八席 · 男性）
// 【脚滑】限定技：轮到你出牌时可与一名玩家交换手牌；若场上存在第三席及其衍生物，可额外对其触发一次（分开计：普通 1 次 + 专属 1 次）。
// 【务国】游戏开始时选定 1 名国务卿；其每摸一次牌你摸 1 张；其每打出一次牌你自选弃 1 张（手牌 ≤ 3 时不弃）。
import { getRoleOriginId } from './meta';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface ElmyyyState {
  normalUsed: boolean;
  thirdSeatUsed: boolean;
  thirdSeatAvailable: boolean;
  secretaryChosen: boolean;
  jiaoHuaPending: boolean;
  discardPending: boolean;
  gateTargetId?: string | null;
}

function isThirdSeatRole(roleId: string): boolean {
  return getRoleOriginId(roleId) === 'unhumanity';
}

function hasLivingThirdSeat(ctx: HookContext): boolean {
  return ctx.game
    .players()
    .some(
      (p) =>
        p.id !== ctx.self.id &&
        !ctx.game.eliminated(p.id) &&
        !ctx.game.isPetrified(p.id) &&
        !ctx.game.isAsleep(p.id) &&
        !ctx.game.bpProtected(p.id) &&
        !ctx.game.isTargetBlockedByShuYao(ctx.self.id, p.id) &&
        isThirdSeatRole(p.roleId),
    );
}

function jiaoHuaRemaining(state: unknown): number {
  const st = state as ElmyyyState;
  return (st.normalUsed ? 0 : 1) + (!st.thirdSeatUsed && st.thirdSeatAvailable ? 1 : 0);
}

const elmyyy: RoleDef = {
  id: 'elmyyy',
  name: '脚滑男',
  skills: [
    {
      id: 'jiao-hua',
      name: '脚滑',
      description:
        '限定技。轮到你出牌时可与一名玩家交换手牌；若场上存在第三席及其衍生物，可额外对其触发一次（普通 1 次 + 第三席专属 1 次）。',
      remaining: (state) => jiaoHuaRemaining(state),
    },
    {
      id: 'wu-guo',
      name: '务国',
      description: '游戏开始时选择一名玩家获得「国务卿」标记：其每摸一次牌你摸 1 张；其每打出一次牌你自选弃 1 张（手牌 ≤ 3 不弃）。',
    },
  ],
  skillActions: [
    {
      skillId: 'jiao-hua',
      when: 'myTurn',
      label: '脚滑',
      remaining: (state) => jiaoHuaRemaining(state),
      visible: (state) => jiaoHuaRemaining(state) > 0,
    },
  ],
  setup(ctx): ElmyyyState {
    return {
      normalUsed: false,
      thirdSeatUsed: false,
      thirdSeatAvailable: ctx.game.players().some((p) => p.id !== ctx.self.id && isThirdSeatRole(p.roleId)),
      secretaryChosen: false,
      jiaoHuaPending: false,
      discardPending: false,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as ElmyyyState;
      st.thirdSeatAvailable = hasLivingThirdSeat(ctx);
      if (st.secretaryChosen) return;
      const candidates = ctx.game.eligibleTargets(ctx.self.id);
      if (candidates.length === 0) {
        st.secretaryChosen = true;
        return;
      }
      if (!ctx.answer && candidates.length > 1) {
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: '【务国】请选择一名玩家作为「国务卿」',
            targetCandidates: candidates,
            declineAllowed: false,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      st.secretaryChosen = true;
      const tid = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
      const chosen = candidates.includes(tid ?? '') ? tid! : candidates[0]!;
      ctx.game.setSecretary(chosen);
      const name = ctx.game.players().find((p) => p.id === chosen)?.name ?? chosen;
      ctx.game.announce('elmyyy', 'wu-guo', `【务国】${name} 成为国务卿！`, { banner: true });
    },

    onTurnStart(ctx) {
      const st = ctx.state as ElmyyyState;
      st.thirdSeatAvailable = hasLivingThirdSeat(ctx);
    },
    onAnyDraw(ctx, info) {
      const secId = ctx.game.secretaryId();
      if (!secId || info.playerId !== secId) return;
      if (ctx.game.eliminated(ctx.self.id) || ctx.game.isPetrified(ctx.self.id)) return;
      ctx.game.draw(ctx.self.id, 1);
      ctx.game.announce('elmyyy', 'wu-guo', '【务国】国务卿摸牌，脚滑男摸 1 张牌');
    },

    afterPlay(ctx) {
      const st = ctx.state as ElmyyyState;
      const secId = ctx.game.secretaryId();
      if (!secId) return;
      if (!st.discardPending) {
        if (ctx.game.lastPlayPhysicalId() !== secId) return;
        if (ctx.self.hand.length <= 3 || ctx.game.isPetrified(ctx.self.id)) return;
        st.discardPending = true;
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: '【务国】国务卿出牌，请自选弃置 1 张手牌',
            cards: [...ctx.self.hand],
            min: 1,
            max: 1,
            declineAllowed: false,
            timeoutMs: ASK_TIMEOUT.FLASH,
          },
        };
      }
      st.discardPending = false;
      const pickedId = ctx.answer?.cardIds?.[0];
      const chosenCard = ctx.self.hand.find((c) => c.id === pickedId) ?? ctx.self.hand[0];
      if (chosenCard) {
        ctx.game.discardFromHand(ctx.self.id, [chosenCard.id]);
        ctx.game.announce('elmyyy', 'wu-guo', '【务国】国务卿出牌，脚滑男弃置 1 张牌');
      }
    },

    onSkillAction(ctx, req) {
      if (req.skillId !== 'jiao-hua') return;
      const st = ctx.state as ElmyyyState;
      const execSwapFor = (tid: string): HookResult => {
        st.gateTargetId = null;
        const target = ctx.game.players().find((p) => p.id === tid);
        if (!target || !ctx.game.canTarget(ctx.self.id, tid)) return { ok: true };
        if (isThirdSeatRole(target.roleId) && !st.thirdSeatUsed) {
          st.thirdSeatUsed = true;
        } else {
          st.normalUsed = true;
        }
        st.thirdSeatAvailable = hasLivingThirdSeat(ctx);
        ctx.game.swapHands(ctx.self.id, tid);
        ctx.game.announce('elmyyy', 'jiao-hua', `【脚滑】脚滑男与 ${target.name} 交换了全部手牌！`, { banner: true });
        return { ok: true };
      };
      // 障目再入
      if (st.gateTargetId) {
        const tid = st.gateTargetId;
        const gate = ctx.game.zhangMuCheck(ctx.self.id, tid, 'jiao-hua', () => execSwapFor(tid));
        if (gate) {
          if (st.gateTargetId && !('ask' in gate)) st.gateTargetId = null;
          return gate;
        }
        return execSwapFor(tid);
      }
      if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '当前未轮到你' };
      const thirdSeatAlive = hasLivingThirdSeat(ctx);
      if (st.normalUsed && (st.thirdSeatUsed || !thirdSeatAlive)) {
        return { ok: false, reason: '【脚滑】次数已用尽' };
      }

      if (!st.jiaoHuaPending) {
        const candidates = ctx.game
          .eligibleTargets(ctx.self.id)
          .filter((id) => {
            if (!st.normalUsed) return true;
            const p = ctx.game.players().find((x) => x.id === id);
            return !!p && !st.thirdSeatUsed && isThirdSeatRole(p.roleId);
          });
        if (candidates.length === 0) return { ok: false, reason: '没有可交换手牌的目标' };
        st.jiaoHuaPending = true;
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt:
              st.normalUsed
                ? '【脚滑】专属次数：请选择第三席或其衍生物交换全部手牌'
                : '【脚滑】请选择一名玩家交换全部手牌',
            targetCandidates: candidates,
            declineAllowed: true,
          },
        };
      }

      st.jiaoHuaPending = false;
      const tid = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
      if (ctx.answer?.choice === 'decline' || !tid || !ctx.game.canTarget(ctx.self.id, tid)) return { ok: true };
      const target = ctx.game.players().find((p) => p.id === tid);
      if (!target) return { ok: true };
      if (st.normalUsed && (!isThirdSeatRole(target.roleId) || st.thirdSeatUsed)) {
        return { ok: false, reason: '【脚滑】仅剩第三席专属次数，只能选择第三席或其衍生物' };
      }

      st.gateTargetId = tid;
      const gate = ctx.game.zhangMuCheck(ctx.self.id, tid, 'jiao-hua', () => execSwapFor(tid));
      if (gate) {
        if (st.gateTargetId && !('ask' in gate)) st.gateTargetId = null;
        return gate;
      }
      return execSwapFor(tid);
    },
  },
};

export default elmyyy;
