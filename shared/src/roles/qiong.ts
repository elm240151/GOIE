// 角色：茕莜（Qiong，教谕院 · 女老师）—— 三技能【刷透】+【诱瑶】+【细语】。
// 【刷透】（限定技）：轮末短时弹窗（6s），全体按座次依次先摸 3 张（立即判定手牌上限，会中途爆牌）再弃 3 张，并获得下一轮牌权。
// 【诱瑶】：第二席（圣母）及其衍生物（界·柱神）开局锁定为全场唯一永久「淑瑶」并仅开局多摸 1 张；
//   否则拥有牌权（起牌回合）可主动指定一名上次未指定过的人本回合成为「淑瑶」并摸 1 张。
//   淑瑶不得对茕莜使用技能，且在茕莜庇护下不得被任何其他角色技能指定（茕莜【细语】可指定淑瑶）。
// 【细语】：拥有牌权（起牌回合）可主动令场上一名其他角色交给你 1 张牌并摸 1 张，
//   随后你可弃置原有手牌中至多 3 张与其同花色的牌（交来的牌本身不可弃置；王按最有利花色计）。
import { isJoker, rankLabel, SUITS, suitChoices, type Card } from '../cards';
import { getRoleMeta } from './meta';
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const YOU_YAO_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };
const XI_YU_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface QiongState {
  shuaTouUsed: boolean;
  shuaTouQueue: string[] | null;
  shuaTouCurrent: string | null;
  permanentShuYaoInited: boolean;
  hasPermanentShuYao: boolean;
  lastYouYaoTargetId: string | null;
  youYaoUsedRound: boolean;
  xiYuUsedRound: boolean;
  xiYuPending:
    | { phase: 'pickTarget' }
    | { phase: 'targetGive'; targetId: string }
    | { phase: 'discard'; targetId: string; givenCard: Card; eligibleIds: number[] }
    | null;
}

/** 刷透队列推进：取出下一位未淘汰玩家摸 3 张（立判上限），未淘汰则挂起弃 3 张询问 */
function advanceShuaTou(ctx: HookContext, st: QiongState): HookResult | void {
  const queue = st.shuaTouQueue;
  if (!queue) return;
  while (queue.length > 0 && ctx.game.phase() === 'playing') {
    const pid = queue.shift()!;
    if (ctx.game.eliminated(pid)) continue;
    // 先摸 3 张并立即判定手牌上限（会中途爆牌淘汰）
    ctx.game.draw(pid, 3);
    if (ctx.game.phase() !== 'playing') {
      st.shuaTouQueue = null;
      st.shuaTouCurrent = null;
      return;
    }
    if (ctx.game.eliminated(pid)) continue;
    const hand = ctx.game.handOf(pid);
    const need = Math.min(3, hand.length);
    if (need <= 0) continue;
    if (hand.length <= need) {
      ctx.game.discardFromHand(pid, hand.map((c) => c.id));
      continue;
    }
    st.shuaTouCurrent = pid;
    return {
      ok: true,
      ask: {
        kind: 'pickCards',
        askPlayerId: pid,
        declineAllowed: false,
        prompt: `【刷透】请自选弃置 ${need} 张手牌`,
        cards: [...hand],
        min: need,
        max: need,
        timeoutMs: ASK_TIMEOUT.EXTENDED,
      },
    };
  }
  st.shuaTouQueue = null;
  st.shuaTouCurrent = null;
}

/** 细语：目标交牌后摸 1 张并检查茕莜同花色弃牌 */
function applyXiYuGive(ctx: HookContext, st: QiongState, targetId: string, card: Card): HookResult {
  st.xiYuUsedRound = true;
  ctx.game.usage.consume('xi-yu', XI_YU_LIMIT);
  ctx.game.giveFrom(targetId, [card.id]);
  ctx.game.giveTo(ctx.self.id, [card]);
  ctx.game.draw(targetId, 1);

  const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  const cardStr = isJoker(card)
    ? card.rank === 17
      ? '大王'
      : '小王'
    : `${SUITS[card.suit]}${rankLabel(card.rank)}`;

  if (ctx.game.phase() !== 'playing' || ctx.game.eliminated(ctx.self.id)) {
    st.xiYuPending = null;
    return { ok: true };
  }

  const eligible = xiYuEligibleCards(ctx.game.handOf(ctx.self.id), card);
  if (eligible.length === 0) {
    st.xiYuPending = null;
    ctx.game.announce('qiong', 'xi-yu', `【细语】${targetName} 交给茕莜 ${cardStr} 并摸 1 张（无可弃同花色牌）`);
    return { ok: true };
  }
  const maxDiscard = Math.min(3, eligible.length);
  st.xiYuPending = {
    phase: 'discard',
    targetId,
    givenCard: card,
    eligibleIds: eligible.map((c) => c.id),
  };
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      prompt: `【细语】收到 ${targetName} 的 ${cardStr}，可弃置原有手牌中至多 ${maxDiscard} 张同花色牌（可放弃不弃）`,
      cards: [...eligible],
      min: 0,
      max: maxDiscard,
    },
  };
}
/** 计算茕莜原有手牌中（不含刚收到的牌）与 givenCard 同花色的可弃牌（王按最有利花色取最大匹配集） */
function xiYuEligibleCards(hand: readonly Card[], givenCard: Card): Card[] {
  const others = hand.filter((c) => c.id !== givenCard.id);
  const choices = suitChoices(givenCard);
  let best: Card[] = [];
  for (const s of choices) {
    const matched = others.filter((c) => suitChoices(c).includes(s));
    if (matched.length > best.length) best = matched;
  }
  return best;
}

const qiong: RoleDef = {
  id: 'qiong',
  name: '茕莜',
  skills: [
    {
      id: 'shua-tou',
      name: '刷透',
      description: '限定技。轮末可发动：全体依次摸 3 张（超上限即淘汰）并弃 3 张，你获得下一轮牌权。',
      remaining: (s) => ((s as QiongState).shuaTouUsed ? 0 : 1),
    },
    {
      id: 'you-yao',
      name: '诱瑶',
      description:
        '第二席及其衍生物开局锁定为唯一「淑瑶」并多摸 1 张；否则起牌回合可指定上次未指定者本回合为「淑瑶」并摸 1 张。淑瑶不得对你用技能，且受你庇护不被他方技能指定。',
      limit: YOU_YAO_LIMIT,
    },
    {
      id: 'xi-yu',
      name: '细语',
      description:
        '起牌回合可令一名其他角色交给你 1 张牌并摸 1 张，随后你可弃置原有手牌中至多 3 张与其同花色的牌（交来的牌本身不可弃置）。',
      limit: XI_YU_LIMIT,
    },
  ],
  setup(): QiongState {
    return {
      shuaTouUsed: false,
      shuaTouQueue: null,
      shuaTouCurrent: null,
      permanentShuYaoInited: false,
      hasPermanentShuYao: false,
      lastYouYaoTargetId: null,
      youYaoUsedRound: false,
      xiYuUsedRound: false,
      xiYuPending: null,
    };
  },
  skillActions: [
    {
      skillId: 'you-yao',
      when: 'leading',
      onlyWhenLeader: true,
      label: '诱瑶',
      visible: (s) => !(s as QiongState).hasPermanentShuYao && !(s as QiongState).youYaoUsedRound,
    },
    {
      skillId: 'xi-yu',
      when: 'leading',
      onlyWhenLeader: true,
      label: '细语',
      visible: (s) => !(s as QiongState).xiYuUsedRound,
    },
  ],
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as QiongState;
      st.youYaoUsedRound = false;
      st.xiYuUsedRound = false;
      st.xiYuPending = null;
      // 开局首轮：若场上有第二席（elm-yao）或其衍生物（elmy 等），锁定为全场唯一永久淑瑶并开局多摸 1 张
      if (!st.permanentShuYaoInited) {
        st.permanentShuYaoInited = true;
        const secondSeat = ctx.game
          .players()
          .find(
            (p) =>
              p.id !== ctx.self.id &&
              !ctx.game.eliminated(p.id) &&
              (p.roleId === 'elm-yao' || getRoleMeta(p.roleId).originRoleId === 'elm-yao'),
          );
        if (secondSeat) {
          st.hasPermanentShuYao = true;
          ctx.game.setShuYao(ctx.self.id, secondSeat.id, true);
          ctx.game.draw(secondSeat.id, 1);
          ctx.game.announce(
            'qiong',
            'you-yao',
            `【诱瑶】${secondSeat.name} 始终拥有「淑瑶」身份，开局多摸 1 张牌并受茕莜庇护！`,
            { banner: true },
          );
        }
      }
    },

    onRoundEnd(ctx) {
      const st = ctx.state as QiongState;
      // 刷透队列进行中：接收上一位玩家的弃牌答案并推进下一位
      if (st.shuaTouQueue !== null && st.shuaTouCurrent) {
        const pid = st.shuaTouCurrent;
        st.shuaTouCurrent = null;
        if (!ctx.game.eliminated(pid)) {
          const hand = ctx.game.handOf(pid);
          const need = Math.min(3, hand.length);
          const handIds = new Set(hand.map((c) => c.id));
          let chosen = [...new Set(ctx.answer?.cardIds ?? [])].filter((id) => handIds.has(id)).slice(0, need);
          if (chosen.length < need) {
            for (const c of hand) {
              if (!chosen.includes(c.id)) chosen.push(c.id);
              if (chosen.length >= need) break;
            }
          }
          if (chosen.length > 0) ctx.game.discardFromHand(pid, chosen);
        }
        return advanceShuaTou(ctx, st);
      }

      if (st.shuaTouUsed) return;
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            timeoutMs: ASK_TIMEOUT.QUICK,
            prompt: '【刷透】（限定技）是否发动？全体依次摸 3 张（超上限即淘汰）并弃 3 张，你获得下一轮牌权',
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;

      st.shuaTouUsed = true;
      ctx.game.forceNextLeader(ctx.self.id, { roleId: 'qiong', skillId: 'shua-tou', skillName: '刷透' });
      ctx.game.announce('qiong', 'shua-tou', '【刷透】刷——透！高考真题！全体依次摸 3 弃 3，茕莜获得下一轮牌权！', {
        banner: true,
      });

      // 按当前行动方向（顺/逆时针）从茕莜起依次结算
      const order: string[] = [];
      const visited = new Set<string>();
      let cur = ctx.self.id;
      while (!visited.has(cur)) {
        visited.add(cur);
        if (
          !ctx.game.eliminated(cur) &&
          !ctx.game.isPetrified(cur) &&
          !ctx.game.isAsleep(cur) &&
          (cur === ctx.self.id || !ctx.game.bpProtected(cur))
        ) {
          order.push(cur);
        }
        cur = ctx.game.nextSeatOf(cur);
      }
      st.shuaTouQueue = order;
      st.shuaTouCurrent = null;
      return advanceShuaTou(ctx, st);
    },

    onSkillAction(ctx, req) {
      const st = ctx.state as QiongState;

      // ── 【诱瑶】主动指定淑瑶 ──
      if (req.skillId === 'you-yao') {
        if (!ctx.answer) {
          if (st.hasPermanentShuYao) return { ok: false, reason: '场上已有永久「淑瑶」，无法再指定别人' };
          if (!ctx.game.usage.canUse('you-yao', YOU_YAO_LIMIT)) return { ok: false, reason: '本轮已发动过【诱瑶】' };
          if (
            ctx.game.roundLeaderId() !== ctx.self.id ||
            ctx.game.turnPlayerId() !== ctx.self.id ||
            ctx.game.table() !== null
          ) {
            return { ok: false, reason: '仅在获得牌权摸牌后、打出第一手牌前可发动【诱瑶】' };
          }
          const candidates = ctx.game
            .eligibleTargets(ctx.self.id)
            .filter((id) => id !== st.lastYouYaoTargetId);
          if (candidates.length === 0) return { ok: false, reason: '没有可指定的目标（不能连续指定同一人）' };
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              prompt: '【诱瑶】指定一名本回合获得「淑瑶」身份的角色（其摸 1 张牌、不得对你用技能、且受你庇护）',
              targetCandidates: candidates,
            },
          };
        }
        if (ctx.answer.choice === 'decline' || !ctx.answer.targetPlayerId) return { ok: true };
        const targetId = ctx.answer.targetPlayerId;
        if (targetId === st.lastYouYaoTargetId || !ctx.game.canTarget(ctx.self.id, targetId)) {
          return { ok: false, reason: '非法目标' };
        }
        st.youYaoUsedRound = true;
        ctx.game.usage.consume('you-yao', YOU_YAO_LIMIT);
        st.lastYouYaoTargetId = targetId;
        ctx.game.setShuYao(ctx.self.id, targetId, false);
        ctx.game.draw(targetId, 1);
        const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
        ctx.game.announce(
          'qiong',
          'you-yao',
          `【诱瑶】指定 ${targetName} 本回合为「淑瑶」，其摸 1 张牌并受茕莜庇护！`,
          { banner: true },
        );
        return { ok: true };
      }

      // ── 【细语】目标交 1 摸 1 → 茕莜弃原有同花色至多 3 张 ──
      if (req.skillId === 'xi-yu') {
        if (!ctx.answer) {
          if (!ctx.game.usage.canUse('xi-yu', XI_YU_LIMIT)) return { ok: false, reason: '本轮已发动过【细语】' };
          if (
            ctx.game.roundLeaderId() !== ctx.self.id ||
            ctx.game.turnPlayerId() !== ctx.self.id ||
            ctx.game.table() !== null
          ) {
            return { ok: false, reason: '仅在获得牌权摸牌后、打出第一手牌前可发动【细语】' };
          }
          const candidates = ctx.game.eligibleTargets(ctx.self.id, { requireHand: true });
          if (candidates.length === 0) return { ok: false, reason: '没有持有手牌的目标' };
          st.xiYuPending = { phase: 'pickTarget' };
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              prompt: '【细语】选择一名角色交给你 1 张牌并摸 1 张，随后你可弃置原有手牌中至多 3 张同花色牌',
              targetCandidates: candidates,
            },
          };
        }

        const pending = st.xiYuPending;
        if (!pending) return { ok: true };

        if (pending.phase === 'pickTarget') {
          if (ctx.answer.choice === 'decline' || !ctx.answer.targetPlayerId) {
            st.xiYuPending = null;
            return { ok: true };
          }
          const targetId = ctx.answer.targetPlayerId;
          const tHand = ctx.game.handOf(targetId);
          if (!ctx.game.canTarget(ctx.self.id, targetId, { requireHand: true })) {
            st.xiYuPending = null;
            return { ok: true };
          }
          if (tHand.length === 1) {
            return applyXiYuGive(ctx, st, targetId, tHand[0]!);
          }
          st.xiYuPending = { phase: 'targetGive', targetId };
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              askPlayerId: targetId,
              declineAllowed: false,
              prompt: `【细语】请选 1 张牌交给 ${ctx.self.name}（随后你会摸 1 张牌）`,
              cards: [...tHand],
              min: 1,
              max: 1,
            },
          };
        }

        if (pending.phase === 'targetGive') {
          const { targetId } = pending;
          const tHand = ctx.game.handOf(targetId);
          const pickedId = ctx.answer.cardIds?.[0];
          const card = tHand.find((c) => c.id === pickedId) ?? tHand[0];
          if (!card) {
            st.xiYuPending = null;
            return { ok: true };
          }
          return applyXiYuGive(ctx, st, targetId, card);
        }

        // phase === 'discard'
        const { targetId, givenCard, eligibleIds } = pending;
        st.xiYuPending = null;
        const targetName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
        const cardStr = isJoker(givenCard)
          ? givenCard.rank === 17
            ? '大王'
            : '小王'
          : `${SUITS[givenCard.suit]}${rankLabel(givenCard.rank)}`;
        const allowed = new Set(eligibleIds);
        const discardIds =
          ctx.answer.choice === 'decline'
            ? []
            : [...new Set((ctx.answer.cardIds ?? []).filter((id) => id !== givenCard.id && allowed.has(id)))].slice(0, 3);
        if (discardIds.length > 0) {
          ctx.game.discardFromHand(ctx.self.id, discardIds);
          ctx.game.announce(
            'qiong',
            'xi-yu',
            `【细语】${targetName} 交给茕莜 ${cardStr} 并摸 1 张，茕莜弃置了 ${discardIds.length} 张同花色牌`,
          );
        } else {
          ctx.game.announce('qiong', 'xi-yu', `【细语】${targetName} 交给茕莜 ${cardStr} 并摸 1 张`);
        }
        return { ok: true };
      }

      return { ok: false, reason: '未知技能' };
    },
  },
};

export default qiong;
