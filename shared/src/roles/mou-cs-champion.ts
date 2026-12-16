// 角色：谋·企鹅 CS Champion（第六席·企鹅的第二形态，前八席 · 男性）
// 【骚骚】每轮不限次，但每次轮到你出牌时限发动 1 次（发动后仍可正常出牌或过牌）：
//   指定一名其他有手牌的角色，由对方声明一种花色（全场可见），
//   谋·企鹅将手中所有该花色的普通牌交给对方（王因任意性不交出），并从对方暗牌盲抽 1 张。
import { isJoker, SUITS } from '../cards';
import { USAGE_SCOPE, type RoleDef, type SkillUsageLimit } from './types';

const MOU_SAO_SAO_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_TURN, max: 1 };

interface MouCsState {
  usedThisTurn: boolean;
  flow: {
    stage: 'target' | 'suit' | 'blind';
    targetId: string;
  } | null;
}

const mouCsChampion: RoleDef = {
  id: 'mou-cs-champion',
  name: '谋·企鹅',
  skills: [
    {
      id: 'mou-sao-sao',
      name: '骚骚',
      description:
        '每次轮到你出牌时限一次（每轮不限次）：可指定一名角色并由其声明一种花色（全场可见），你将所有此花色的普通手牌交给他（王不交出）并盲抽其 1 张手牌；发动后仍可继续出牌。',
      limit: MOU_SAO_SAO_LIMIT,
    },
  ],
  skillActions: [
    {
      skillId: 'mou-sao-sao',
      when: 'myTurn',
      label: '骚骚',
      visible: (state) => !(state as MouCsState).usedThisTurn,
    },
  ],
  setup(): MouCsState {
    return { usedThisTurn: false, flow: null };
  },
  hooks: {
    onRoundStart(ctx) {
      (ctx.state as MouCsState).usedThisTurn = false;
    },
    onTurnStart(ctx) {
      if (ctx.game.turnPlayerId() === ctx.self.id) {
        (ctx.state as MouCsState).usedThisTurn = false;
      }
    },
    onSkillAction(ctx, req) {
      if (req.skillId !== 'mou-sao-sao') return;
      const st = ctx.state as MouCsState;
      if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '当前未轮到你' };

      if (!st.flow) {
        if (!ctx.game.usage.canUse('mou-sao-sao', MOU_SAO_SAO_LIMIT)) return { ok: false, reason: '本次轮到你出牌时已发动过【骚骚】' };
        const candidates = ctx.game
          .players()
          .filter(
            (p) =>
              p.id !== ctx.self.id &&
              p.handCount >= 1 &&
              !ctx.game.eliminated(p.id) &&
              !ctx.game.isPetrified(p.id) &&
              !ctx.game.isAsleep(p.id) &&
              !ctx.game.bpProtected(p.id) &&
              !ctx.game.isTargetBlockedByShuYao(ctx.self.id, p.id),
          )
          .map((p) => p.id);
        if (candidates.length === 0) return { ok: false, reason: '没有手牌足够的目标' };
        st.flow = { stage: 'target', targetId: '' };
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: '【骚骚】请选择一名玩家，由其声明一种花色',
            targetCandidates: candidates,
            declineAllowed: true,
          },
        };
      }

      const flow = st.flow;
      if (flow.stage === 'target') {
        const tid = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
        if (ctx.answer?.choice === 'decline' || !tid || ctx.game.eliminated(tid) || ctx.game.handOf(tid).length === 0) {
          st.flow = null;
          return { ok: true };
        }
        st.usedThisTurn = true;
        ctx.game.usage.consume('mou-sao-sao', MOU_SAO_SAO_LIMIT);
        flow.stage = 'suit';
        flow.targetId = tid;
        return {
          ok: true,
          ask: {
            kind: 'suit',
            prompt: `【骚骚】谋·企鹅对你发动了【骚骚】，请声明一种花色（全场可见）：`,
            options: [...SUITS],
            askPlayerId: tid,
            declineAllowed: false,
          },
        };
      }

      if (flow.stage === 'suit') {
        const suitStr = ctx.answer?.choice ?? SUITS[0]!;
        const idx = SUITS.indexOf(suitStr as (typeof SUITS)[number]);
        const suitIdx = idx >= 0 ? idx : 0;
        const suitLabel = SUITS[suitIdx]!;
        const targetName = ctx.game.players().find((p) => p.id === flow.targetId)?.name ?? flow.targetId;
        ctx.game.announce('mou-cs-champion', 'mou-sao-sao', `【骚骚】${targetName} 声明了花色 ${suitLabel}！`, {
          banner: true,
        });

        const giveIds = ctx.self.hand.filter((c) => !isJoker(c) && c.suit === suitIdx).map((c) => c.id);
        if (giveIds.length > 0) {
          ctx.game.giveCardsTo(ctx.self.id, flow.targetId, giveIds);
        }

        const targetHand = [...ctx.game.handOf(flow.targetId)];
        if (targetHand.length === 0 || ctx.game.phase() !== 'playing') {
          st.flow = null;
          return { ok: true };
        }
        flow.stage = 'blind';
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【骚骚】已交出 ${giveIds.length} 张 ${suitLabel}，请从 ${targetName} 手中盲抽 1 张牌`,
            cards: targetHand,
            min: 1,
            max: 1,
            hidden: true,
            declineAllowed: false,
          },
        };
      }

      if (flow.stage === 'blind') {
        const tid = flow.targetId;
        st.flow = null;
        const targetHand = ctx.game.handOf(tid);
        const pickedId = ctx.answer?.cardIds?.[0];
        const validId =
          pickedId !== undefined && targetHand.some((c) => c.id === pickedId) ? pickedId : targetHand[0]?.id;
        if (validId !== undefined) {
          ctx.game.giveCardsTo(tid, ctx.self.id, [validId]);
        }
        ctx.game.announce('mou-cs-champion', 'mou-sao-sao', '【骚骚】谋·企鹅盲抽获得 1 张手牌，继续当前回合');
        return { ok: true };
      }

      st.flow = null;
      return { ok: true };
    },
  },
};

export default mouCsChampion;
