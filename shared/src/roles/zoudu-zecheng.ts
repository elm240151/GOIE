// 角色：走读王（前八席 · 肖亡衍生物）—— 技能【气胸】【走读】【敏感】。
// ·【气胸】（锁定自动触发）：每回合观察场上出现牌的牌面实际点数（A=1、2=2、3=3..K=13，王按所当点数，含同一手牌内），
//   若出现任意两张牌点数差 ≥ 3，自动于接下来 3 个回合进入「走读」状态（已在走读中则刷新为 3 回合）。
// ·【走读】：通用引擎状态——响应牌与技能均在最末位；完成响应后可选弃 1 并令被响应者摸 1（剩 1 张整条不发动、不可此法胜），
//   且响应后立刻结束本轮，不允许其余人继续响应。
// ·【敏感】：不处于「走读」状态时获得。每回合限一次，主动选 1 张普通手牌本回合视作王使用；
//   每以此法打出一张作王牌，全场所有玩家（含自己，血压/石化跳过）各摸 1 张牌（非亡语：若此手直接打光手牌则直接获胜不摸牌）。
import { isJoker, pointValue, RANK_2, RANK_3 } from '../cards';
import { ASK_TIMEOUT, SKILL_TIMING } from './skillTiming';
import { USAGE_SCOPE, type RoleDef, type SkillUsageLimit } from './types';

const MIN_GAN_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface ZouduZechengState {
  inZoudu: boolean;
  /** 本回合场上已出现牌的最小/最大牌面实际点数（A=1、2=2..K=13） */
  minRank: number | null;
  maxRank: number | null;
  /** 本回合【气胸】是否已触发 */
  qiXiongTriggeredRound: boolean;
  /** 本回合【敏感】是否已用 */
  minGanUsedRound: boolean;
  /** 本回合经【敏感】标为作王的手牌 id */
  minGanWildIds: number[];
}

const zouduZecheng: RoleDef = {
  id: 'zoudu-zecheng',
  name: '走读王',
  skills: [
    {
      id: 'qi-xiong',
      name: '气胸',
      locked: true,
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '锁定技。每回合你观察出现的牌的点数，若出现任意两张牌点数差大于等于 3，视作你获得了气胸，此时你于接下来的三个回合进入「走读」状态（已在走读中再次触发则刷新为三回合）。',
    },
    {
      id: 'zou-du',
      name: '走读',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '进入「走读」状态后，你一切响应行为（即响应手牌或技能）都在最末位。你每在「走读」状态完成一次响应，你可以令被响应者摸一张手牌且自己弃一张手牌（不可以此法获得胜利），并且在你响应后不允许其余人继续响应。',
    },
    {
      id: 'min-gan',
      name: '敏感',
      timing: SKILL_TIMING.PLAY_PHASE,
      limit: MIN_GAN_LIMIT,
      description:
        '不处于「走读」状态时你获得此技能。每回合限一次，你可以将手上任意一张手牌作王使用。你每以此法打出一张王，全场（含自己，非亡语）需摸一张手牌。',
    },
  ],
  skillActions: [
    {
      skillId: 'min-gan',
      when: 'myTurn',
      label: '敏感·作王',
      visible: (s) => !(s as ZouduZechengState | undefined)?.inZoudu,
      remaining: (s) => ((s as ZouduZechengState | undefined)?.minGanUsedRound ? 0 : 1),
    },
  ],
  setup(): ZouduZechengState {
    return {
      inZoudu: false,
      minRank: null,
      maxRank: null,
      qiXiongTriggeredRound: false,
      minGanUsedRound: false,
      minGanWildIds: [],
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as ZouduZechengState;
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
      st.minRank = null;
      st.maxRank = null;
      st.qiXiongTriggeredRound = false;
      st.minGanUsedRound = false;
      if (st.minGanWildIds.length > 0) {
        for (const id of st.minGanWildIds) ctx.game.removeWildCard(ctx.self.id, id);
        st.minGanWildIds = [];
      }
    },
    onTurnStart(ctx) {
      const st = ctx.state as ZouduZechengState;
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
    },
    onSkillAction(ctx, req) {
      if (req.skillId !== 'min-gan') return;
      const st = ctx.state as ZouduZechengState;
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
      if (st.inZoudu) return { ok: false, reason: '【敏感】走读状态下无法发动' };
      if (st.minGanUsedRound || !ctx.game.usage.canUse('min-gan', MIN_GAN_LIMIT)) {
        return { ok: false, reason: '【敏感】本回合已使用过' };
      }
      const blocked = ctx.game.playGateBlocked(ctx.self.id);
      if (blocked) return { ok: false, reason: blocked };

      const candidates = ctx.self.hand.filter((c) => !isJoker(c) && !st.minGanWildIds.includes(c.id));
      if (candidates.length === 0) return { ok: false, reason: '手牌中没有可作王的普通牌' };

      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            cards: [...candidates],
            min: 1,
            max: 1,
            declineAllowed: true,
            prompt: '【敏感】选择 1 张手牌在本回合视作王使用（打出时全场各摸 1 张；放弃不消耗次数）',
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (a.choice === 'decline' || !a.cardIds || a.cardIds.length !== 1) return { ok: true };
      const cardId = a.cardIds[0]!;
      if (!candidates.some((c) => c.id === cardId)) return { ok: false, reason: '所选牌不可作王' };

      st.minGanUsedRound = true;
      ctx.game.usage.consume('min-gan', MIN_GAN_LIMIT);
      st.minGanWildIds.push(cardId);
      ctx.game.addWildCard(ctx.self.id, cardId);
      ctx.game.announce(zouduZecheng.id, 'min-gan', `【敏感】${ctx.self.name} 将 1 张手牌视作王使用！`);
      return { ok: true };
    },
    afterPlay(ctx, played) {
      const st = ctx.state as ZouduZechengState;
      // 1. 【敏感】作王牌打出：全场（含走读王自己，非亡语）各摸 1 张
      if (ctx.game.lastPlayPhysicalId() === ctx.self.id && st.minGanWildIds.length > 0) {
        const usedIds = played.cards.filter((c) => st.minGanWildIds.includes(c.id)).map((c) => c.id);
        if (usedIds.length > 0) {
          for (const id of usedIds) {
            ctx.game.removeWildCard(ctx.self.id, id);
          }
          st.minGanWildIds = st.minGanWildIds.filter((id) => !usedIds.includes(id));
          const drawN = usedIds.length;
          for (const p of ctx.game.players()) {
            if (ctx.game.eliminated(p.id) || ctx.game.isPetrified(p.id)) continue;
            if (p.id !== ctx.self.id && ctx.game.bpProtected(p.id)) continue;
            ctx.game.draw(p.id, drawN);
          }
          ctx.game.announce(
            zouduZecheng.id,
            'min-gan',
            `【敏感】${ctx.self.name} 打出作王手牌，全场各摸 ${drawN} 张手牌！`
          );
        }
      }

      // 2. 【气胸】锁定观察本回合场上出现的牌面实际点数差（A=1、2=2..K=13，含同一手内）
      for (const r of played.resolved) {
        if (r.rank < RANK_3 || r.rank > RANK_2) continue;
        const pt = pointValue(r.rank);
        if (st.minRank === null || pt < st.minRank) st.minRank = pt;
        if (st.maxRank === null || pt > st.maxRank) st.maxRank = pt;
      }
      if (!st.qiXiongTriggeredRound && st.minRank !== null && st.maxRank !== null && st.maxRank - st.minRank >= 3) {
        st.qiXiongTriggeredRound = true;
        ctx.game.enterZoudu(ctx.self.id, { rounds: 3 });
        ctx.game.announce(
          zouduZecheng.id,
          'qi-xiong',
          `【气胸】本回合场上牌点数差达 ${st.maxRank - st.minRank}（≥3），${ctx.self.name} 接下来 3 回合进入「走读」状态！`
        );
      }
    },
    onRoundEnd(ctx) {
      const st = ctx.state as ZouduZechengState;
      st.minRank = null;
      st.maxRank = null;
      st.qiXiongTriggeredRound = false;
      st.minGanUsedRound = false;
      if (st.minGanWildIds.length > 0) {
        for (const id of st.minGanWildIds) ctx.game.removeWildCard(ctx.self.id, id);
        st.minGanWildIds = [];
      }
    },
  },
};

export default zouduZecheng;
