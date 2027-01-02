// 角色：走读无名（前八席 · 圣帕特里克衍生物）—— 技能【只身】【走读】【无名】。
// ·【只身】：不计起牌领出，若本回合内依照常规规则打出响应牌的总次数恰好为 1（不含展示/技能出牌），轮末获得 1 个「独」标记。
//   回合开始时若拥有 ≥ 3 个「独」标记，不消耗标记永久进入「走读」状态。
//   只要拥有「独」标记，起牌与接牌每次至少打出 2 张牌（按总张数计，1 实体牌 + 1「独」作王凑对子合法）。
// ·【走读】：通用引擎状态——响应手牌与技能均在最末位；完成响应后可选弃 1 并令被响应者摸 1（剩 1 张整条不发动、不可此法胜），
//   且响应后立刻结束本轮，不允许其余人继续响应。
// ·【无名】：不处于「走读」状态时获得。每回合限一次，将 1 个或多个「独」标记作为虚拟王牌与至少 1 张实体手牌组合打出
//   （离桌消散保 162 实体牌守恒；若直接打光手牌则立即获胜不触发博弈）。
//   每消耗 1 个「独」可依次与场上 1 名有手牌的角色博弈 1 次（可放弃，过血压/淑瑶/障目）：
//   双方同时暗选 1 张手牌公开展示——花色相同（王取对发动者最有利花色：小王 ♠/♣、大王 ♥/♦）则令其摸两牌点数之和（A=1..K=13，王=14）；
//   花色不同则双方交换全部手牌。
import { canShareSuit, cardLabel, isJoker, pointValue, type Card } from '../cards';
import { ASK_TIMEOUT, SKILL_TIMING } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const WU_MING_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface ZouduPatrickState {
  duMarks: number;
  inZoudu: boolean;
  wuMingUsedRound: boolean;
  actionStage: 'idle' | 'pickCount' | 'pickCards';
  chosenDuCount: number;
  pendingDuels: number;
  duelStage: 'idle' | 'pickTarget' | 'duelPick';
  duelTargetId: string | null;
  gate: { targetId: string } | null;
}

function duelPoint(c: Card): number {
  return isJoker(c) ? 14 : pointValue(c.rank);
}

function startSimultaneousDuel(ctx: HookContext, st: ZouduPatrickState, targetId: string): HookResult {
  if (ctx.game.phase() !== 'playing' || ctx.self.hand.length === 0 || ctx.game.handOf(targetId).length === 0) {
    st.pendingDuels = Math.max(0, st.pendingDuels - 1);
    return promptNextDuel(ctx, st);
  }
  const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  st.duelStage = 'duelPick';
  st.duelTargetId = targetId;
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      voters: [ctx.self.id, targetId],
      min: 1,
      max: 1,
      declineAllowed: false,
      prompt: `【无名】博弈（${ctx.self.name} vs ${targetName}）：暗选 1 张手牌同时展示（同花色对方摸两牌点数之和，异花色交换全部手牌）`,
      timeoutMs: ASK_TIMEOUT.QUICK,
    },
  };
}

function promptNextDuel(ctx: HookContext, st: ZouduPatrickState): HookResult {
  st.duelStage = 'idle';
  st.duelTargetId = null;
  st.gate = null;
  if (ctx.game.phase() !== 'playing' || st.pendingDuels <= 0 || ctx.self.hand.length === 0) {
    st.pendingDuels = 0;
    return { ok: true };
  }
  const candidates = ctx.game
    .eligibleTargets(ctx.self.id, { includeSelf: false })
    .filter((id) => ctx.game.handOf(id).length > 0);
  if (candidates.length === 0) {
    st.pendingDuels = 0;
    return { ok: true };
  }
  st.duelStage = 'pickTarget';
  return {
    ok: true,
    ask: {
      kind: 'pickTarget',
      targetCandidates: candidates,
      declineAllowed: true,
      prompt: `【无名】博弈（剩余 ${st.pendingDuels} 次）：选择 1 名对手同时展示 1 张手牌（同花令其摸点数之和，异花交换全部手牌；放弃则跳过）`,
      timeoutMs: ASK_TIMEOUT.QUICK,
    },
  };
}

const zouduPatrick: RoleDef = {
  id: 'zoudu-patrick',
  name: '走读无名',
  skills: [
    {
      id: 'zhi-shen',
      name: '只身',
      timing: SKILL_TIMING.TURN_END,
      description:
        '若回合内恰好只有 1 次依照常规规则打出的手牌响应（不含起牌领出、展示或使用技能打出的牌），你获得 1 个「独」标记。回合开始时，若你拥有 ≥ 3 个「独」标记，不消耗标记永久进入「走读」状态。只要你拥有「独」标记，每次至少打出 2 张牌。',
    },
    {
      id: 'zou-du',
      name: '走读',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '进入「走读」状态后，你一切响应行为（即响应手牌或技能）都在最末位。你每在「走读」状态完成一次响应，你可以令被响应者摸一张手牌且自己弃一张手牌（不可以此法获得胜利），并且在你响应后不允许其余人继续响应。',
    },
    {
      id: 'wu-ming',
      name: '无名',
      timing: SKILL_TIMING.PLAY_PHASE,
      limit: WU_MING_LIMIT,
      description:
        '不处于「走读」状态时你获得此技能。每回合限一次，你可以将任意「独」标记当作虚拟王牌与至少 1 张手牌组合打出。每以此法消耗 1 个「独」标记，可与场上 1 名玩家博弈：双方同时暗选展示 1 张手牌，同花色令其摸两牌点数之和（A=1..K=13，王=14），异花色则交换双方全部手牌。',
    },
  ],
  skillActions: [
    {
      skillId: 'wu-ming',
      when: 'myTurn',
      label: '无名·独作王',
      visible: (s) => {
        const st = s as ZouduPatrickState | undefined;
        return !!st && !st.inZoudu && st.duMarks > 0;
      },
      remaining: (s) => ((s as ZouduPatrickState | undefined)?.wuMingUsedRound ? 0 : 1),
    },
  ],
  setup(): ZouduPatrickState {
    return {
      duMarks: 0,
      inZoudu: false,
      wuMingUsedRound: false,
      actionStage: 'idle',
      chosenDuCount: 0,
      pendingDuels: 0,
      duelStage: 'idle',
      duelTargetId: null,
      gate: null,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as ZouduPatrickState;
      st.wuMingUsedRound = false;
      st.actionStage = 'idle';
      st.chosenDuCount = 0;
      st.pendingDuels = 0;
      st.duelStage = 'idle';
      st.duelTargetId = null;
      st.gate = null;
      if (st.duMarks >= 3) {
        const wasActive = ctx.game.isZouduActive(ctx.self.id);
        ctx.game.enterZoudu(ctx.self.id, { immediate: true, permanent: true });
        if (!wasActive) {
          ctx.game.announce(
            zouduPatrick.id,
            'zhi-shen',
            `【只身】${ctx.self.name} 集齐 ${st.duMarks} 个「独」标记，永久进入「走读」状态！`,
            { banner: true }
          );
        }
      }
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
      ctx.game.setMinPlayCards(ctx.self.id, st.duMarks > 0 ? 2 : 0);
    },
    onTurnStart(ctx) {
      const st = ctx.state as ZouduPatrickState;
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
      ctx.game.setMinPlayCards(ctx.self.id, st.duMarks > 0 ? 2 : 0);
    },
    onSkillAction(ctx, req) {
      if (req.skillId !== 'wu-ming') return;
      const st = ctx.state as ZouduPatrickState;
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
      if (st.inZoudu) return { ok: false, reason: '【无名】走读状态下无法发动' };
      if (st.duMarks <= 0) return { ok: false, reason: '【无名】当前没有「独」标记' };
      if (st.wuMingUsedRound || !ctx.game.usage.canUse('wu-ming', WU_MING_LIMIT)) {
        return { ok: false, reason: '【无名】本回合已使用过' };
      }
      const blocked = ctx.game.playGateBlocked(ctx.self.id);
      if (blocked) return { ok: false, reason: blocked };
      if (ctx.self.hand.length === 0) return { ok: false, reason: '没有可打出的实体手牌' };

      const a = ctx.answer;
      if (!a) {
        if (st.duMarks >= 2) {
          st.actionStage = 'pickCount';
          const options = Array.from({ length: st.duMarks }, (_, i) => `消耗 ${i + 1} 个「独」作王`);
          return {
            ok: true,
            ask: {
              kind: 'choice',
              prompt: `【无名】当前有 ${st.duMarks} 个「独」标记：选择本次要当作王牌打出的数量（放弃不消耗）`,
              options,
              timeoutMs: ASK_TIMEOUT.QUICK,
            },
          };
        }
        st.actionStage = 'pickCards';
        st.chosenDuCount = 1;
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            cards: [...ctx.self.hand],
            min: 1,
            max: ctx.self.hand.length,
            declineAllowed: true,
            prompt: '【无名】选择要与 1 个「独」（视作王）组合打出的手牌（至少 1 张，拼成合法且可压桌面的牌型）',
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }

      if (st.actionStage === 'pickCount') {
        const choice = a.choice ?? '';
        if (choice === 'decline' || choice === '放弃') {
          st.actionStage = 'idle';
          return { ok: true };
        }
        const m = /(\d+)/.exec(choice);
        const count = m ? Math.min(st.duMarks, Math.max(1, Number(m[1]))) : 1;
        st.chosenDuCount = count;
        st.actionStage = 'pickCards';
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            cards: [...ctx.self.hand],
            min: 1,
            max: ctx.self.hand.length,
            declineAllowed: true,
            prompt: `【无名】选择要与 ${count} 个「独」（视作王）组合打出的手牌（至少 1 张，拼成合法且可压桌面的牌型）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }

      if (st.actionStage === 'pickCards') {
        if (a.choice === 'decline' || !a.cardIds || a.cardIds.length === 0) {
          st.actionStage = 'idle';
          st.chosenDuCount = 0;
          return { ok: true };
        }
        const count = Math.min(st.duMarks, Math.max(1, st.chosenDuCount));
        const res = ctx.game.playWithVirtualWilds(a.cardIds, count, () => {
          st.duMarks = Math.max(0, st.duMarks - count);
          ctx.game.setMinPlayCards(ctx.self.id, st.duMarks > 0 ? 2 : 0);
          st.wuMingUsedRound = true;
          ctx.game.usage.consume('wu-ming', WU_MING_LIMIT);
          st.actionStage = 'idle';
          st.chosenDuCount = 0;
          st.pendingDuels = count;
          st.duelStage = 'idle';
          st.duelTargetId = null;
          ctx.game.announce(
            zouduPatrick.id,
            'wu-ming',
            `【无名】${ctx.self.name} 消耗 ${count} 个「独」标记当作王牌打出！`
          );
        });
        if (!res.ok) {
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              cards: [...ctx.self.hand],
              min: 1,
              max: ctx.self.hand.length,
              declineAllowed: true,
              prompt: `【无名】${res.reason}，请重新选择与 ${count} 个「独」组合打出的手牌（放弃不消耗）`,
              timeoutMs: ASK_TIMEOUT.QUICK,
            },
          };
        }
        return { ok: true };
      }
    },
    afterPlay(ctx) {
      const st = ctx.state as ZouduPatrickState;
      if (st.pendingDuels <= 0) return;

      // 1. 障目门控再入
      if (st.gate) {
        const { targetId } = st.gate;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'wu-ming', () => {
          st.gate = null;
          return startSimultaneousDuel(ctx, st, targetId);
        });
        if (g) {
          if (st.gate && !('ask' in g)) {
            st.gate = null;
            st.pendingDuels = Math.max(0, st.pendingDuels - 1);
            return promptNextDuel(ctx, st);
          }
          return g;
        }
        st.gate = null;
        return startSimultaneousDuel(ctx, st, targetId);
      }

      // 2. 双方同时暗选展示牌交齐结算
      if (st.duelStage === 'duelPick' && ctx.votes && st.duelTargetId) {
        const targetId = st.duelTargetId;
        st.duelStage = 'idle';
        st.duelTargetId = null;
        const myCardId = Number(ctx.votes[ctx.self.id]);
        const opCardId = Number(ctx.votes[targetId]);
        const myCard = ctx.self.hand.find((c) => c.id === myCardId) ?? ctx.self.hand[0];
        const opHand = ctx.game.handOf(targetId);
        const opCard = opHand.find((c) => c.id === opCardId) ?? opHand[0];
        if (myCard && opCard && !ctx.game.eliminated(targetId)) {
          ctx.game.revealCards([myCard, opCard], '【无名】博弈亮牌');
          const sameSuit =
            !ctx.game.isSuitless(targetId) &&
            !ctx.game.isSuitless(ctx.self.id) &&
            canShareSuit(myCard, opCard, ctx.game.isYinYangActive());
          const sum = duelPoint(myCard) + duelPoint(opCard);
          const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
          if (sameSuit) {
            ctx.game.draw(targetId, sum);
            ctx.game.announce(
              zouduPatrick.id,
              'wu-ming',
              `【无名】博弈亮牌 ${cardLabel(myCard)} 与 ${cardLabel(opCard)}（同花色）！令 ${targetName} 摸 ${sum} 张牌！`,
              { banner: true }
            );
          } else {
            ctx.game.swapHands(ctx.self.id, targetId);
            ctx.game.announce(
              zouduPatrick.id,
              'wu-ming',
              `【无名】博弈亮牌 ${cardLabel(myCard)} 与 ${cardLabel(opCard)}（异花色）！${ctx.self.name} 与 ${targetName} 交换全部手牌！`,
              { banner: true }
            );
          }
        }
        st.pendingDuels = Math.max(0, st.pendingDuels - 1);
        return promptNextDuel(ctx, st);
      }

      // 3. 选择博弈目标答案
      if (st.duelStage === 'pickTarget' && ctx.answer) {
        const a = ctx.answer;
        if (a.choice === 'decline') {
          st.pendingDuels = 0;
          st.duelStage = 'idle';
          return { ok: true };
        }
        const targetId = a.targetPlayerId ?? a.choice;
        if (
          !targetId ||
          !ctx.game.canTarget(ctx.self.id, targetId, { includeSelf: false }) ||
          ctx.game.handOf(targetId).length === 0
        ) {
          st.pendingDuels = 0;
          st.duelStage = 'idle';
          return { ok: true };
        }
        st.gate = { targetId };
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'wu-ming', () => {
          st.gate = null;
          return startSimultaneousDuel(ctx, st, targetId);
        });
        if (g) {
          if (st.gate && !('ask' in g)) {
            st.gate = null;
            st.pendingDuels = Math.max(0, st.pendingDuels - 1);
            return promptNextDuel(ctx, st);
          }
          return g;
        }
        st.gate = null;
        return startSimultaneousDuel(ctx, st, targetId);
      }

      // 4. 首次进入 afterPlay（必须由自己打出触发）
      if (ctx.game.lastPlayPhysicalId() !== ctx.self.id) return;
      return promptNextDuel(ctx, st);
    },
    onRoundEnd(ctx) {
      const st = ctx.state as ZouduPatrickState;
      st.wuMingUsedRound = false;
      st.actionStage = 'idle';
      st.chosenDuCount = 0;
      st.pendingDuels = 0;
      st.duelStage = 'idle';
      st.duelTargetId = null;
      st.gate = null;
      if (ctx.game.roundNormalResponseCount() === 1) {
        st.duMarks++;
        ctx.game.setMinPlayCards(ctx.self.id, 2);
        ctx.game.announce(
          zouduPatrick.id,
          'zhi-shen',
          `【只身】本回合恰有 1 次常规响应，${ctx.self.name} 获得 1 个「独」标记（现有 ${st.duMarks} 个）！`
        );
      }
    },
  },
};

export default zouduPatrick;
