// 共用技能【烟雾】（烟·杰杰 & 烟·雪灾）：
// 每局初始 2X 次（X = 玩家人数），轮到自己接牌时（桌面有牌）至多发动 1 次。
// 声称「要得起」或「要不起」，由上一位出牌者猜测真假：
// - 猜错：「烟雾」成功，二技能次数 +1
// - 猜对且实际要不起：发动者摸 1 张牌
// - 猜对且实际要得起：发动者将常规合法响应的最大一手牌（整手）交给猜测者
// 结算后：实际要不起 → 自动过牌（endTurn: true）；实际要得起 → 仍轮到自己正常出牌或过牌。
import { compareCombos, type Combo } from './combos';
import type { HookContext, HookResult } from '../roles/types';

export interface SmokeSharedState {
  smokeRemaining: number;
  skill2Remaining: number;
  smokeUsedThisTurn: boolean;
  smokePending: {
    phase: 'claim' | 'guess';
    guesserId: string;
    claim?: 'can' | 'cant';
  } | null;
}

export function createSmokeState(playerCount: number, initialSkill2: number): SmokeSharedState {
  return {
    smokeRemaining: playerCount * 2,
    skill2Remaining: initialSkill2,
    smokeUsedThisTurn: false,
    smokePending: null,
  };
}

export function handleSmokeAction(
  ctx: HookContext,
  st: SmokeSharedState,
  roleId: string,
  skill2Name: string,
  extraPlayable?: () => Combo[],
): HookResult {
  // 阶段 1：选择声称「要得起」/「要不起」
  if (!ctx.answer) {
    if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '当前未轮到你' };
    if (!ctx.game.table()) return { ok: false, reason: '【烟雾】仅在接牌时可发动' };
    if (st.smokeRemaining <= 0) return { ok: false, reason: '【烟雾】次数已用尽' };
    if (st.smokeUsedThisTurn) return { ok: false, reason: '本次轮到你已发动过【烟雾】' };
    const guesserId = ctx.game.tableOwnerId();
    if (
      !guesserId ||
      guesserId === ctx.self.id ||
      ctx.game.eliminated(guesserId) ||
      ctx.game.isPetrified(guesserId) ||
      ctx.game.isAsleep(guesserId)
    ) {
      return { ok: false, reason: '没有可猜测的上一位出牌者' };
    }
    if (ctx.game.bpProtected(guesserId)) return { ok: false, reason: '对方受高血压保护，无法发动【烟雾】' };
    if (ctx.game.isTargetBlockedByShuYao(ctx.self.id, guesserId)) {
      return { ok: false, reason: '受「淑瑶」身份限制，无法对目标发动【烟雾】' };
    }
    st.smokePending = { phase: 'claim', guesserId };
    return {
      ok: true,
      ask: {
        kind: 'choice',
        prompt: '【烟雾】请声称自己「要得起」或「要不起」，让上一位出牌者猜测真假',
        options: ['要得起', '要不起'],
      },
    };
  }

  const pending = st.smokePending;
  if (!pending) return { ok: true };

  // 阶段 2：自己选完声称 → 询问上一位出牌者猜真假
  if (pending.phase === 'claim') {
    const choice = ctx.answer.choice;
    if (choice !== '要得起' && choice !== '要不起') {
      st.smokePending = null;
      return { ok: true };
    }
    const claim = choice === '要得起' ? 'can' : 'cant';
    st.smokeRemaining--;
    st.smokeUsedThisTurn = true;
    st.smokePending = { phase: 'guess', guesserId: pending.guesserId, claim };
    const selfName = ctx.self.name;
    return {
      ok: true,
      ask: {
        kind: 'choice',
        askPlayerId: pending.guesserId,
        declineAllowed: false,
        prompt: `【烟雾】${selfName} 声称自己「${choice}」，请猜测是否为真`,
        options: ['为真', '为假'],
      },
    };
  }

  // 阶段 3：猜测结算
  const { guesserId, claim } = pending;
  st.smokePending = null;
  const guessTrue = ctx.answer.choice !== '为假';
  const playable = ctx.game.playGateBlocked(ctx.self.id)
    ? []
    : [...ctx.game.listPlayableOf(ctx.self.id), ...(extraPlayable ? extraPlayable() : [])];
  const canRespond = playable.length > 0;
  const isTruth = (claim === 'can') === canRespond;
  const guessedRight = guessTrue === isTruth;
  const guesserName = ctx.game.players().find((p) => p.id === guesserId)?.name ?? guesserId;

  if (!guessedRight) {
    st.skill2Remaining++;
    ctx.game.announce(
      roleId,
      'yan-wu',
      `【烟雾】${guesserName} 猜错了！「烟雾」成功，${skill2Name}次数 +1（现剩 ${st.skill2Remaining}）`,
      { banner: true },
    );
  } else if (!canRespond) {
    ctx.game.draw(ctx.self.id, 1);
    ctx.game.announce(roleId, 'yan-wu', `【烟雾】${guesserName} 猜对了（确实要不起），${ctx.self.name} 摸 1 张牌`);
  } else {
    const rev = ctx.game.orderReversed();
    const sorted = [...playable].sort((a, b) => compareCombos(b, a, rev));
    const maxCombo = sorted[0]!;
    const ids = maxCombo.cards.map((c) => c.id);
    ctx.game.giveFrom(ctx.self.id, ids);
    ctx.game.giveTo(guesserId, maxCombo.cards);
    ctx.game.announce(
      roleId,
      'yan-wu',
      `【烟雾】${guesserName} 猜对了（确实要得起），${ctx.self.name} 将最大响应牌（${maxCombo.label}）交给 ${guesserName}`,
    );
  }

  // 仅实际「要不起」时自动过牌；实际「要得起」则仍由发动者决定出牌或过牌
  return canRespond ? { ok: true } : { ok: true, modify: { endTurn: true } };
}
