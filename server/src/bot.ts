// 人机出牌策略（服务端）：玩家视角的启发式决策，纯函数、无随机，便于单测与基准脚本。
//
// 设计要点（2026-12-06 重做，原策略是「取第一个合法组合」太蠢）：
// 1. 手牌评估 = 贪心拆解成「最少出牌次数」：炸弹 / 连对 / 顺子 / 对子 / 单张，王当百搭补位；
// 2. 出牌评分 = 出完之后的手牌评估 + 用牌代价（炸弹、2、王越珍贵，惩罚越大）；
// 3. 对手快出完时取消惩罚（该炸就炸、该用 2 就用 2），对手牌多时能省则省；
// 4. 可自愿过牌：跟牌要付出拆结构/大牌代价时选择过，保留牌力；起牌必须出；
// 5. 留 X 禁止收尾（正序 2 / 倒序 3）：只剩 1-2 张 X（或 X + 王）视为死局，重罚避免把自己打进去。
import {
  defaultRules,
  isJoker,
  isRank,
  listPlayable,
  RANK_2,
  RANK_3,
  type Card,
  type Combo,
  type GameSnapshot,
  type RuleConfig,
} from '@gdys/shared';

const RANK_LO = 3;
const RANK_HI = 15;
const STRAIGHT_MAX_END = 14; // A：顺子/连对不含 2
const BOMB_MAX = 12;

/** 死局罚分：只剩 1-2 张 2（倒序 3）或 2+王时永远无法收尾 */
const STUCK_PENALTY = 1000;
/** 用掉炸弹的代价（相对「出牌次数」，约等于一手牌） */
const BOMB_PENALTY = 1.8;
/** 用掉 2（或倒序 3）当单张/对子的代价 */
const FINISH_RANK_PENALTY = 0.7;
/** 用掉王的代价 */
const JOKER_PENALTY = 0.45;
/** 主动过牌的固定代价（让出牌权、对手摸牌） */
const PASS_BASE = 0.55;
/** 对手只剩 1 张时的额外过牌代价（再让就输了） */
const PASS_URGENT = 2.2;

export interface BotOpponent {
  id: string;
  /** 可见手牌数；-1 = 不可见（辛歼【神秘】） */
  handCount: number;
  eliminated: boolean;
}

/** 决策所需的玩家视角信息（与引擎/快照解耦，方便单测） */
export interface BotView {
  selfId: string;
  hand: Card[];
  table: Combo | null;
  tableOwnerId: string | null;
  orderReversed: boolean;
  /** 橐驼诅咒：单王可单独打出 */
  soloJoker: boolean;
  /** 辛歼【神秘】：留 2 禁收尾豁免 */
  liu2Exempt: boolean;
  /** 自己扣置（尖叫）的张数——计入获胜条件，不算手牌 */
  heldCount: number;
  opponents: BotOpponent[];
}

export interface BotPlan {
  /** 推荐出牌候选，按推荐度从高到低（第一个为首选）；空 = 无牌可出 */
  plays: Combo[];
  /** 推荐过牌（无牌可出时恒为 true） */
  pass: boolean;
}

// ---------- 手牌评估 ----------

interface HandCounts {
  counts: Map<number, number>;
  jokers: number;
}

function countHand(hand: readonly Card[]): HandCounts {
  const counts = new Map<number, number>();
  let jokers = 0;
  for (const c of hand) {
    if (isJoker(c)) jokers++;
    else if (isRank(c.rank)) counts.set(c.rank, (counts.get(c.rank) ?? 0) + 1);
  }
  return { counts, jokers };
}

interface Structure {
  kind: 'straight' | 'consecutivePairs' | 'bomb' | 'pair' | 'single';
  /** 这一手打出的张数 */
  cards: number;
  /** 需要消耗的王数 */
  jokers: number;
  start: number;
  len: number;
}

function totalCount(counts: Map<number, number>): number {
  let n = 0;
  for (const v of counts.values()) n += v;
  return n;
}

/** 枚举当前手牌能拆出的一手结构（贪心用：只看张数与耗王，不枚举具体牌） */
function listStructures(hc: HandCounts, cfg: RuleConfig): Structure[] {
  const { counts, jokers } = hc;
  const out: Structure[] = [];

  // 顺子（3..A，不含 2；王补缺）
  for (let len = cfg.straight.minLength; len <= cfg.straight.maxLength; len++) {
    for (let s = RANK_LO; s + len - 1 <= STRAIGHT_MAX_END; s++) {
      let missing = 0;
      for (let r = s; r < s + len; r++) if ((counts.get(r) ?? 0) === 0) missing++;
      if (missing <= jokers && len - missing >= 1) out.push({ kind: 'straight', cards: len, jokers: missing, start: s, len });
    }
  }

  // 连对（王补缺）
  for (let p = cfg.consecutivePairs.minPairs; p <= cfg.consecutivePairs.maxPairs; p++) {
    for (let s = RANK_LO; s + p - 1 <= STRAIGHT_MAX_END; s++) {
      let missing = 0;
      for (let r = s; r < s + p; r++) missing += Math.max(0, 2 - (counts.get(r) ?? 0));
      if (missing <= jokers && 2 * p - missing >= 1)
        out.push({ kind: 'consecutivePairs', cards: 2 * p, jokers: missing, start: s, len: p * 2 });
    }
  }

  // 炸弹（真牌 ≥2 张可拿王补到 3 张以上；同点数最多 12 张）
  for (const [rank, c] of counts) {
    if (c < 2) continue;
    const len = Math.min(c + jokers, BOMB_MAX);
    if (len >= cfg.bomb.minSize) out.push({ kind: 'bomb', cards: len, jokers: len - c, start: rank, len });
  }

  // 对子 / 单张
  for (const [rank, c] of counts) {
    if (c >= 2) out.push({ kind: 'pair', cards: 2, jokers: 0, start: rank, len: 2 });
    else if (jokers >= 1) out.push({ kind: 'pair', cards: 2, jokers: 1, start: rank, len: 2 });
    out.push({ kind: 'single', cards: 1, jokers: 0, start: rank, len: 1 });
  }
  return out;
}

function pickStructure(list: Structure[]): Structure | null {
  let best: Structure | null = null;
  for (const s of list) {
    if (!best) {
      best = s;
      continue;
    }
    if (s.cards > best.cards) best = s;
    else if (s.cards === best.cards && s.jokers < best.jokers) best = s;
    else if (s.cards === best.cards && s.jokers === best.jokers && s.start < best.start) best = s;
  }
  return best;
}

function applyStructure(hc: HandCounts, s: Structure): void {
  const { counts } = hc;
  let needJokers = 0;
  if (s.kind === 'straight') {
    for (let r = s.start; r < s.start + s.len; r++) {
      if ((counts.get(r) ?? 0) > 0) counts.set(r, counts.get(r)! - 1);
      else needJokers++;
    }
  } else if (s.kind === 'consecutivePairs') {
    for (let r = s.start; r <= s.start + s.len / 2 - 1; r++) {
      const have = counts.get(r) ?? 0;
      const use = Math.min(2, have);
      if (use > 0) {
        if (have - use > 0) counts.set(r, have - use);
        else counts.delete(r);
      }
      needJokers += 2 - use;
    }
  } else if (s.kind === 'bomb') {
    const have = counts.get(s.start) ?? 0;
    if (have > 0) {
      if (have - s.cards > 0) counts.set(s.start, have - s.cards);
      else counts.delete(s.start);
    }
    needJokers = s.jokers;
  } else if (s.kind === 'pair') {
    const have = counts.get(s.start) ?? 0;
    if (have >= 2) {
      if (have - 2 > 0) counts.set(s.start, have - 2);
      else counts.delete(s.start);
    } else {
      counts.delete(s.start);
      needJokers = 1;
    }
  } else {
    const have = counts.get(s.start) ?? 0;
    if (have - 1 > 0) counts.set(s.start, have - 1);
    else counts.delete(s.start);
  }
  hc.jokers -= needJokers;
}

/**
 * 手牌「还需要几手才能出完」的启发式估计（越小越好）。
 * 贪心：每次拆出张数最多的一手（同张数优先少耗王），直到拆完。
 */
export function estimateMoves(hand: readonly Card[], cfg: RuleConfig = defaultRules): number {
  const hc = countHand(hand);
  let moves = 0;
  for (let guard = 0; guard < 40; guard++) {
    if (totalCount(hc.counts) === 0 && hc.jokers === 0) break;
    const best = pickStructure(listStructures(hc, cfg));
    if (!best) break;
    applyStructure(hc, best);
    moves++;
  }
  const left = totalCount(hc.counts);
  // 拆不动的散牌（理论上只会剩王）：按每张额外两手惩罚
  return moves + left + hc.jokers * 2;
}

/** 是否已经把自己打进「留 X 收不了尾」的死局 */
function stuckWithFinishRank(hand: readonly Card[], rev: boolean, soloJoker: boolean, liu2Exempt: boolean): boolean {
  if (liu2Exempt || hand.length === 0 || hand.length > 2) return false;
  const finishRank = rev ? RANK_3 : RANK_2;
  for (const c of hand) {
    if (isJoker(c)) {
      if (soloJoker && hand.length === 1) return false; // 诅咒：单王可单独打出，不算死局
      continue;
    }
    if (c.rank !== finishRank) return false;
  }
  return true;
}

/** 手牌综合分（越小越好）：出完所需手数 + 死局重罚 */
export function evaluateHand(
  hand: readonly Card[],
  cfg: RuleConfig = defaultRules,
  rev = false,
  soloJoker = false,
  liu2Exempt = false
): number {
  let score = estimateMoves(hand, cfg);
  if (stuckWithFinishRank(hand, rev, soloJoker, liu2Exempt)) score += STUCK_PENALTY;
  return score;
}

// ---------- 决策 ----------

/** 对手威胁度 0~1：越小说明别人离赢还远，可以省着打 */
function threatLevel(opponents: readonly BotOpponent[]): number {
  let t = 0;
  for (const o of opponents) {
    if (o.eliminated || o.handCount < 0) continue;
    if (o.handCount <= 1) return 1;
    if (o.handCount === 2) t = Math.max(t, 0.8);
    else if (o.handCount === 3) t = Math.max(t, 0.55);
    else if (o.handCount <= 5) t = Math.max(t, 0.3);
    else t = Math.max(t, 0.12);
  }
  return t;
}

function scorePlay(combo: Combo, view: BotView, cfg: RuleConfig, threat: number): number {
  const used = new Set(combo.cards.map((c) => c.id));
  const next = view.hand.filter((c) => !used.has(c.id));
  if (next.length === 0 && view.heldCount === 0) return -1000; // 直接获胜

  const rev = view.orderReversed;
  let score = evaluateHand(next, cfg, rev, view.soloJoker, view.liu2Exempt);
  const relax = 1 - threat; // 对手越危险，越不心疼好牌
  if (combo.type === 'bomb') score += BOMB_PENALTY * relax;
  const finishRank = rev ? RANK_3 : RANK_2;
  if ((combo.type === 'single' || combo.type === 'pair') && combo.rank === finishRank) {
    score += FINISH_RANK_PENALTY * relax;
  }
  if (combo.cards.some(isJoker)) score += JOKER_PENALTY * relax;
  // 跟牌时同等评估优先用更小的点数（少拆大牌）；起牌时也轻微偏好低点
  score += Math.max(0, combo.rank - RANK_LO) * 0.02;
  // 同等评估优先多出牌（少留牌）
  score -= next.length * 0.01;
  return score;
}

function scorePass(view: BotView, cfg: RuleConfig, threat: number): number {
  const rev = view.orderReversed;
  let score = evaluateHand(view.hand, cfg, rev, view.soloJoker, view.liu2Exempt) + PASS_BASE;
  const owner = view.opponents.find((o) => o.id === view.tableOwnerId);
  const ownerHand = owner && owner.handCount >= 0 ? owner.handCount : 6;
  if (ownerHand <= 2) score += PASS_URGENT;
  else if (ownerHand <= 4) score += 0.7;
  score += threat * 0.8;
  return score;
}

/** 计算本回合的出牌计划；起牌时必须出牌（pass 恒为 false） */
export function planBotTurn(view: BotView, cfg: RuleConfig = defaultRules): BotPlan {
  const { hand } = view;
  const rev = view.orderReversed;
  const candidates = listPlayable(hand, view.table, cfg, rev, view.soloJoker, view.liu2Exempt);
  if (candidates.length === 0) return { plays: [], pass: true };

  const threat = threatLevel(view.opponents);
  const scored = candidates.map((combo) => ({ combo, score: scorePlay(combo, view, cfg, threat) }));
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.combo.rank - b.combo.rank ||
      a.combo.length - b.combo.length ||
      a.combo.type.localeCompare(b.combo.type)
  );
  const plays = scored.map((x) => x.combo);
  if (!view.table) return { plays, pass: false };
  return { plays, pass: scorePass(view, cfg, threat) < scored[0]!.score };
}

/** 由引擎快照构造人机视角（服务端与掉线兜底共用） */
export function viewFromSnapshot(
  snap: GameSnapshot,
  selfId: string,
  opts: { soloJoker: boolean; liu2Exempt?: boolean }
): BotView {
  const me = snap.players.find((p) => p.id === selfId);
  return {
    selfId,
    hand: me?.hand ?? [],
    table: snap.table,
    tableOwnerId: snap.tableOwnerId || null,
    orderReversed: snap.orderReversed,
    soloJoker: opts.soloJoker,
    liu2Exempt: opts.liu2Exempt ?? false,
    heldCount: me?.heldCount ?? 0,
    opponents: snap.players
      .filter((p) => p.id !== selfId)
      .map((p) => ({ id: p.id, handCount: p.handCount, eliminated: p.eliminated })),
  };
}

/**
 * 人机对「同步投票」（巨渊【暂信】）的选择：按 askId + 座位做确定性伪随机，
 * 让人机有时质疑、有时暂信（对 2 / A 这类高价值声明更愿意质疑）。
 */
export function botBallotVote(askId: string, seatId: string, declaredRank: number): 'challenge' | 'accept' {
  let h = 2166136261;
  const key = `${askId}:${seatId}`;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const roll = Math.abs(h) % 100;
  const threshold = declaredRank >= 15 ? 50 : declaredRank >= 14 ? 40 : 30;
  return roll < threshold ? 'challenge' : 'accept';
}
