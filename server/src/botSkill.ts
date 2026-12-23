// 人机技能决策（服务端）：通用处理 SkillAsk 回答与主动技触发，带防死循环与安全回退。
import {
  defaultRules,
  getRole,
  isJoker,
  listPlayable,
  SUITS,
  type AskAnswer,
  type Card,
  type GameSnapshot,
  type SkillAsk,
} from '@gdys/shared';

const DECLINE_WORDS = ['放弃', '不发动', '取消', '跳过'];
const RETRY_WORDS = ['重新选择', '不合法', '无法拆分', '不合要求', '无法用', '重选'];

function cardWeight(c: Card, rev: boolean): number {
  if (isJoker(c)) return c.rank;
  return rev ? 15 - c.rank : c.rank;
}

function pickByWeight(cards: readonly Card[], count: number, rev: boolean, largest: boolean): number[] {
  const sorted = [...cards].sort((a, b) => {
    const wa = cardWeight(a, rev);
    const wb = cardWeight(b, rev);
    return largest ? wb - wa : wa - wb;
  });
  return sorted.slice(0, count).map((c) => c.id);
}

/** 为人机规划对当前技能询问的应答；不合条件或高风险时安全返回 decline */
export function planBotAskAnswer(
  ask: SkillAsk,
  snap: GameSnapshot,
  botId: string,
  soloJoker: boolean,
): AskAnswer {
  const askId = ask.askId!;
  const me = snap.players.find((p) => p.id === botId);
  const myHand = me?.hand ?? [];
  const rev = snap.orderReversed;
  const allowDecline = ask.declineAllowed !== false;
  const prompt = ask.prompt ?? '';

  // 重试提示：说明上次作答不合法，能弃权直接弃权防止死循环
  if (allowDecline && RETRY_WORDS.some((w) => prompt.includes(w))) {
    return { askId, choice: 'decline' };
  }

  switch (ask.kind) {
    case 'confirm': {
      // 屿昕【档案】跳过本回合：手牌不多且档案未满 4 个时跳过攒档案
      if (prompt.includes('跳过本回合')) {
        const archives = (me?.roleState as { archives?: number } | undefined)?.archives ?? 0;
        const yes = (me?.handCount ?? 0) <= 10 && archives < 4;
        return { askId, choice: yes ? 'yes' : 'decline' };
      }
      // 高代价全弃重抽/全局封技类：手牌较多时才发动
      if (prompt.includes('数略') || prompt.includes('记念')) {
        return { askId, choice: (me?.handCount ?? 0) >= 7 ? 'yes' : 'decline' };
      }
      return { askId, choice: 'yes' };
    }

    case 'choice': {
      const opts = (ask.options ?? []).filter((o) => !DECLINE_WORDS.some((w) => o.includes(w)));
      if (opts.length > 0) return { askId, choice: opts[0] };
      return { askId, choice: 'decline' };
    }

    case 'suit': {
      const opts = ask.options ?? [];
      if (opts.length === 0) return { askId, choice: 'decline' };
      // 选自己手牌里出现最多的花色
      const counts = new Map<string, number>();
      for (const c of myHand) {
        if (isJoker(c)) continue;
        const sym = SUITS[c.suit];
        if (sym) counts.set(sym, (counts.get(sym) ?? 0) + 1);
      }
      let best = opts[0]!;
      let bestCnt = -1;
      for (const o of opts) {
        const cnt = counts.get(o) ?? 0;
        if (cnt > bestCnt) {
          bestCnt = cnt;
          best = o;
        }
      }
      return { askId, choice: best };
    }

    case 'pickTarget': {
      const cands = ask.targetCandidates ?? [];
      if (cands.length === 0) return { askId, choice: 'decline' };
      // 优先挑手牌最少且有手牌的对手
      const ranked = [...cands].sort((a, b) => {
        const pa = snap.players.find((p) => p.id === a);
        const pb = snap.players.find((p) => p.id === b);
        const ha = pa?.handCount ?? 99;
        const hb = pb?.handCount ?? 99;
        return ha - hb;
      });
      return { askId, targetPlayerId: ranked[0] };
    }

    case 'pickCards': {
      const pool = ask.cards ?? [];
      const min = Math.max(1, ask.min ?? 1);
      if (pool.length < min) return { askId, choice: 'decline' };

      if (ask.hidden) {
        return { askId, cardIds: pool.slice(0, min).map((c) => c.id) };
      }
      // 支枢【微面】第 1 步选明牌：必须合法且压过桌面，且留至少 2 张
      if (prompt.includes('明牌')) {
        const plays = listPlayable(pool, snap.table, defaultRules, rev, soloJoker, false);
        const valid = plays.find((p) => p.cards.length <= pool.length - 2);
        if (valid) return { askId, cardIds: valid.cards.map((c) => c.id) };
        return { askId, choice: 'decline' };
      }
      // 支枢【微面】第 2 步选暗牌：选 1 张最小非王牌（留至少 1 张）
      if (prompt.includes('暗牌')) {
        const nonJokers = pool.filter((c) => !isJoker(c));
        const src = nonJokers.length > 0 ? nonJokers : pool;
        return { askId, cardIds: pickByWeight(src, 1, rev, false) };
      }
      // 弃牌/交牌/倒置类：尽量选最小牌
      if (['弃', '交', '给', '换出', '倒置'].some((w) => prompt.includes(w))) {
        return { askId, cardIds: pickByWeight(pool, min, rev, false) };
      }
      // 拿牌/大牌/获得类：选最大牌
      if (['大牌', '获得', '拿', '复制'].some((w) => prompt.includes(w))) {
        return { askId, cardIds: pickByWeight(pool, min, rev, true) };
      }
      const nonJokers = pool.filter((c) => !isJoker(c));
      const src = nonJokers.length >= min ? nonJokers : pool;
      return { askId, cardIds: src.slice(0, min).map((c) => c.id) };
    }

    case 'cutIn':
    case 'selfFollow': {
      if (!snap.table || myHand.length === 0) return { askId, choice: 'decline' };
      const role = getRole(me?.roleId ?? '');
      const plays = listPlayable(myHand, snap.table, defaultRules, rev, soloJoker || !!role?.soloJoker, !!role?.mystic);
      if (plays.length === 0) return { askId, choice: 'decline' };
      if (ask.kind === 'cutIn' && role?.canCutIn) {
        const tableSuits = new Set<number>();
        for (const tc of snap.table.cards) {
          if (isJoker(tc)) {
            if (tc.rank === 17) {
              tableSuits.add(1);
              tableSuits.add(3);
            } else {
              tableSuits.add(0);
              tableSuits.add(2);
            }
          } else {
            tableSuits.add(tc.suit);
          }
        }
        const match = plays.find((combo) =>
          combo.cards.some((c) =>
            isJoker(c)
              ? c.rank === 17
                ? tableSuits.has(1) || tableSuits.has(3)
                : tableSuits.has(0) || tableSuits.has(2)
              : tableSuits.has(c.suit),
          ),
        );
        if (!match) return { askId, choice: 'decline' };
        return { askId, choice: 'yes', cardIds: match.cards.map((c) => c.id) };
      }
      return { askId, choice: 'yes', cardIds: plays[0]!.cards.map((c) => c.id) };
    }

    default:
      return { askId, choice: 'decline' };
  }
}

/** 挑选人机当前可以安全尝试发动的主动技 id（含屿昕复制来的老师主动技） */
export function pickBotSkillAction(
  snap: GameSnapshot,
  botId: string,
  triedSkillIds: ReadonlySet<string>,
): string | null {
  const me = snap.players.find((p) => p.id === botId);
  if (!me || me.eliminated) return null;
  if (snap.skillsLostIds.includes(botId) || snap.sealedSkillIds?.includes(botId)) return null;
  if ((snap.globalSkillsDisabledRounds ?? 0) > 0) return null;

  const myTurn = snap.turnPlayerId === botId;
  const isLeader = snap.roundLeaderId === botId;
  const playerCount = snap.players.length;

  const candidates: { roleId: string; state: unknown }[] = [{ roleId: me.roleId, state: me.roleState }];
  for (const cr of snap.copiedRoles ?? []) {
    const src = snap.players.find((p) => p.id === cr.sourcePlayerId);
    candidates.push({ roleId: cr.roleId, state: src?.roleState });
  }

  for (const cand of candidates) {
    const role = getRole(cand.roleId);
    if (!role?.skillActions) continue;
    for (const a of role.skillActions) {
      if (a.hidden) continue;
      if (triedSkillIds.has(a.skillId)) continue;
      if (a.visible && !a.visible(cand.state, playerCount)) continue;
      const skillDef = role.skills.find((s) => s.id === a.skillId);
      const remFn = a.remaining ?? skillDef?.remaining;
      if (remFn && remFn(cand.state, playerCount) === 0) continue;
      if (!a.anyTime && !myTurn) continue;
      if (a.onlyWhenLeader && !isLeader) continue;
      if (a.when === 'leading' && !(myTurn && snap.table === null)) continue;
      if (a.when === 'following' && !(myTurn && snap.table !== null)) continue;

      // 高代价主动技轻量门槛
      if (a.skillId === 'bi-sheng' && me.handCount > 6) continue;
      if (a.skillId === 'shu-lue' && me.handCount < 7) continue;
      if (a.skillId === 'wei-mian' && (me.handCount < 4 || snap.table === null)) continue;

      return a.skillId;
    }
  }
  return null;
}
