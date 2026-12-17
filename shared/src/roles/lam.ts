// 角色：澜 Lam —— 技能【猜想】+【景仰】。
// 定稿口径（2026-12-09 用户确认）：
// ·【猜想】（非亡语，每回合限一次，放弃不消耗，不能以此法打出最后一张手牌）：
//   每当场上出现可替换的牌（他人出牌后或德育·常侍置入迷雾禁令牌后），若你手牌 ≥2 且手中有与
//   「本回合场上暂存区所有牌 + 迷雾禁令牌」点数完全一致的牌，立即弹出 4.5 秒短限时一步选牌询问：
//   打出 1 张手牌替换对应同点数牌，被替换的牌与打出的牌一起进入弃牌堆（不影响接牌与归属；
//   若替换了迷雾禁令牌，立即撤回本回合迷雾禁令）。
//   若此后本手无人再压，轮末可选择发动限定技（每局限一次）获得下一轮牌权（放弃不消耗）。
// ·【景仰】（非亡语）：当你的牌被他人压住时，可将被压的那一手牌交给场上任意一名其他角色
//   （含压牌者本人，不含自己，受手牌上限约束——可令恰好到达上限的对手超限淘汰）。
import { JOKER_BIG, isJoker, rankLabel, type Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const CAI_XIANG_ROUND_LIMIT: SkillUsageLimit = {
  scope: USAGE_SCOPE.PER_ROUND,
  max: 1,
  poolKey: 'cai-xiang-round',
};

interface LamState {
  usedGuessThisRound: boolean;
  /** 本回合在最后一手上发动了【猜想】且至今无人再压 */
  guessLeadEligible: boolean;
  /** 每局限一次的【猜想】夺权是否已消耗 */
  usedSeizeLead: boolean;
  stage: 'idle' | 'guess' | 'fogGuess' | 'jingyang';
  gate: { targetId: string } | null;
}

const SUIT_SYM = ['♠', '♥', '♣', '♦'] as const;

function faceLabel(c: Card): string {
  if (isJoker(c)) return c.rank === JOKER_BIG ? '大王' : '小王';
  return `${SUIT_SYM[c.suit] ?? ''}${rankLabel(c.rank)}`;
}

function tryAskGuess(ctx: HookContext, st: LamState): HookResult | void {
  if (!ctx.game.usage.canUse('cai-xiang', CAI_XIANG_ROUND_LIMIT)) return;
  const hand = ctx.game.handOf(ctx.self.id);
  // 不能以此法打出最后一张手牌
  if (hand.length < 2) return;
  const field = ctx.game.roundFieldCards();
  const fieldRanks = new Set(field.filter((x) => !isJoker(x.card)).map((x) => x.card.rank));
  if (fieldRanks.size === 0) return;
  const eligible = hand.filter((c) => !isJoker(c) && fieldRanks.has(c.rank));
  if (eligible.length === 0) return;

  st.stage = 'guess';
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      prompt: '【猜想】是否打出 1 张与场上同点数的牌进行替换？（两牌进弃牌堆，不影响接牌，可放弃）',
      cards: eligible,
      min: 1,
      max: 1,
      declineAllowed: true,
      timeoutMs: ASK_TIMEOUT.FLASH,
    },
  };
}

const lam: RoleDef = {
  id: 'lam',
  name: '澜',
  playedCardsEnterDiscard: true,
  skills: [
    {
      id: 'cai-xiang',
      name: '猜想',
      description:
        '每回合限一次（手牌 ≥2）：可打出 1 张手牌替换本回合场上（含迷雾禁令牌）同点数的牌，两牌一起进入弃牌堆并撤回该牌上的已生效标记（不影响接牌与归属）。若此后本手无人再压，轮末可选择获得下一轮牌权（每局限一次）。',
      remaining: (state) => ((state as LamState | undefined)?.usedSeizeLead ? 0 : 1),
    },
    {
      id: 'jing-yang',
      name: '景仰',
      description: '当你的牌被压时，可将被压的那一手牌交给场上任意一名其他角色（含压牌者本人；可令对方超手牌上限淘汰）。',
    },
  ],
  setup(): LamState {
    return {
      usedGuessThisRound: false,
      guessLeadEligible: false,
      usedSeizeLead: false,
      stage: 'idle',
      gate: null,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as LamState;
      st.usedGuessThisRound = false;
      st.guessLeadEligible = false;
      st.stage = 'idle';
      st.gate = null;
    },
    onFogPlaced(ctx, fogCard) {
      const st = ctx.state as LamState;
      if (st.stage === 'fogGuess') {
        st.stage = 'idle';
        const a = ctx.answer;
        if (a && a.choice !== 'decline' && a.cardIds?.[0] !== undefined) {
          const handCard = ctx.game.handOf(ctx.self.id).find((c) => c.id === a.cardIds![0]);
          const res = ctx.game.lamReplaceCard(ctx.self.id, a.cardIds[0]);
          if (res && handCard) {
            st.usedGuessThisRound = true;
            ctx.game.usage.consume('cai-xiang', CAI_XIANG_ROUND_LIMIT);
            ctx.game.announce(
              lam.id,
              'cai-xiang',
              `${ctx.self.name} 发动【猜想】，打出 ${faceLabel(handCard)} 替换了迷雾禁令牌 ${faceLabel(res.replaced)}，两牌进入弃牌堆，本回合迷雾禁令撤回！`,
            );
          }
        }
        return { ok: true };
      }

      if (!ctx.game.usage.canUse('cai-xiang', CAI_XIANG_ROUND_LIMIT) || isJoker(fogCard)) return;
      const hand = ctx.game.handOf(ctx.self.id);
      if (hand.length < 2) return;
      const eligible = hand.filter((c) => !isJoker(c) && c.rank === fogCard.rank);
      if (eligible.length === 0) return;

      st.stage = 'fogGuess';
      return {
        ok: true,
        ask: {
          kind: 'pickCards',
          prompt: `【猜想】是否打出同点数手牌替换迷雾禁令牌 ${faceLabel(fogCard)} 并撤回本回合迷雾禁令？（两牌进弃牌堆，可放弃）`,
          cards: eligible,
          min: 1,
          max: 1,
          declineAllowed: true,
          timeoutMs: 4500,
        },
      };
    },
    afterPlay(ctx) {
      const st = ctx.state as LamState;

      // 障目门控续跑（景仰指向辛歼）
      if (st.gate) {
        const targetId = st.gate.targetId;
        const finishJingYang = () => {
          st.gate = null;
          const given = ctx.game.givePrevTableTo(targetId);
          if (given.length > 0) {
            const name = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
            ctx.game.announce(
              lam.id,
              'jing-yang',
              `${ctx.self.name} 发动【景仰】，将被压的 ${given.map(faceLabel).join('、')} 交给了 ${name}`,
            );
          }
          return tryAskGuess(ctx, st) ?? { ok: true as const };
        };
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'jing-yang', finishJingYang);
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        return finishJingYang();
      }

      // 阶段：处理【景仰】选人答复，随后衔接【猜想】
      if (st.stage === 'jingyang') {
        st.stage = 'idle';
        const a = ctx.answer;
        const tid = a?.targetPlayerId ?? a?.choice;
        if (a && a.choice !== 'decline' && tid && ctx.game.canTarget(ctx.self.id, tid)) {
          const targetId = tid;
          const finishJingYang = () => {
            st.gate = null;
            const given = ctx.game.givePrevTableTo(targetId);
            if (given.length > 0) {
              const name = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
              ctx.game.announce(
                lam.id,
                'jing-yang',
                `${ctx.self.name} 发动【景仰】，将被压的 ${given.map(faceLabel).join('、')} 交给了 ${name}`,
              );
            }
            return tryAskGuess(ctx, st) ?? { ok: true as const };
          };
          st.gate = { targetId };
          const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'jing-yang', finishJingYang);
          if (g) {
            if (!('ask' in g)) st.gate = null;
            return g;
          }
          return finishJingYang();
        }
        return tryAskGuess(ctx, st) ?? { ok: true };
      }

      // 阶段：处理【猜想】选牌答复
      if (st.stage === 'guess') {
        st.stage = 'idle';
        const a = ctx.answer;
        if (a && a.choice !== 'decline' && a.cardIds?.[0] !== undefined) {
          const handCard = ctx.game.handOf(ctx.self.id).find((c) => c.id === a.cardIds![0]);
          const res = ctx.game.lamReplaceCard(ctx.self.id, a.cardIds[0]);
          if (res && handCard) {
            st.usedGuessThisRound = true;
            ctx.game.usage.consume('cai-xiang', CAI_XIANG_ROUND_LIMIT);
            st.guessLeadEligible = true;
            const fogTip = res.clearedFog ? '，本回合迷雾禁令撤回' : '';
            ctx.game.announce(
              lam.id,
              'cai-xiang',
              `${ctx.self.name} 发动【猜想】，打出 ${faceLabel(handCard)} 替换了 ${faceLabel(res.replaced)}（两牌进弃牌堆${fogTip}）`,
            );
          }
        }
        return { ok: true };
      }

      // 首次进入本手 afterPlay：有人出了新牌，覆盖之前的【猜想】夺权窗口
      st.guessLeadEligible = false;
      const actorId = ctx.game.roundLastPlayerId();

      // 1. 先检查【景仰】（澜的牌被他人压住）
      if (
        ctx.game.prevTableOwnerId() === ctx.self.id &&
        actorId &&
        actorId !== ctx.self.id &&
        (ctx.game.prevTable()?.cards.length ?? 0) > 0
      ) {
        const candidates = ctx.game.eligibleTargets(ctx.self.id);
        if (candidates.length > 0) {
          st.stage = 'jingyang';
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              prompt: '【景仰】你的牌被压了！选择一名其他角色，将被压的牌交给其手牌（可放弃）',
              targetCandidates: candidates,
              declineAllowed: true,
              timeoutMs: ASK_TIMEOUT.QUICK,
            },
          };
        }
      }

      // 2. 否则直接检查【猜想】（仅限他人出牌后）
      if (actorId && actorId !== ctx.self.id) {
        return tryAskGuess(ctx, st);
      }
    },
    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as LamState;
      if (!st.guessLeadEligible || st.usedSeizeLead || lastPlayerId === ctx.self.id) return;
      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: '【猜想】本手无人再压，是否发动限定技获得下一轮牌权？（每局限一次，放弃不消耗）',
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      st.guessLeadEligible = false;
      if (a.choice === 'yes') {
        st.usedSeizeLead = true;
        ctx.game.forceNextLeader(ctx.self.id, { roleId: 'lam', skillId: 'cai-xiang', skillName: '猜想' });
        ctx.game.announce(lam.id, 'cai-xiang', `${ctx.self.name} 发动【猜想】限定技，获得下一轮牌权！`);
      }
      return { ok: true };
    },
  },
};

export default lam;
