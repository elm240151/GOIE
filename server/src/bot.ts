// 人机出牌策略（服务端）：玩家视角的启发式决策，纯函数、无随机，便于单测与基准脚本。
//
// 设计要点：
// 1. 手牌评估 = 贪心拆解成「最少出牌次数」：炸弹 / 连对 / 顺子 / 对子 / 单张，王当百搭补位；
// 2. 出牌评分 = 出完之后的手牌评估 + 用牌代价（炸弹、2、王越珍贵，惩罚越大）；
// 3. 起牌赌顺子（2026-12-10）：手里有相邻两张牌（两头听顺）+ 安全高牌（A/2/绝张）时，
//    优先打安全高牌抢牌权摸牌凑顺子，而不是拆掉相邻牌；
// 4. 报单/报双防守（2026-12-10）：有人只剩 1 张时，优先出多张牌型（对子/顺子）或 A/2/断张，
//    利用「留 2 禁止收尾」用单 A 锁死报单对手，避免送低点单张；
// 5. 纯公共信息记牌器 BotMemoryTracker（绝不窥视手牌）：记录已现牌张数与对手过牌历史，
//    推断断张（绝张）与对手缺失点数，辅助安全领出与听牌张数估算；
// 6. 留 X 禁止收尾（正序 2 / 倒序 3）：只剩 1-2 张 X（或 X + 王）视为死局，重罚避免把自己打进去。
import {
  defaultRules,
  getRole,
  isJoker,
  isRank,
  JOKER_BIG,
  JOKER_SMALL,
  listPlayable,
  RANK_2,
  RANK_3,
  RANK_A,
  type Card,
  type Combo,
  type GameEvent,
  type GameSnapshot,
  type RuleConfig,
} from '@gdys/shared';

const RANK_LO = 3;
const RANK_HI = 15;
const STRAIGHT_MAX_END = 14; // A：顺子/连对不含 2
const BOMB_MAX = 12;

/** 死局罚分：只剩 1-2 张 2（倒序 3）或 2+王时永远无法收尾 */
const STUCK_PENALTY = 1000;
/** 用掉炸弹的代价（相对「出牌次数」，约等于一手强控制牌） */
const BOMB_PENALTY = 2.2;
/** 用掉 2（或倒序 3）当单张/对子的代价 */
const FINISH_RANK_PENALTY = 0.75;
/** 用掉王的代价 */
const JOKER_PENALTY = 0.55;
/** 主动过牌的固定代价（让出牌权、对手摸牌） */
const PASS_BASE = 0.55;
/** 对手只剩 1-2 张时的额外过牌代价（再让就输了） */
const PASS_URGENT = 2.2;

export interface BotOpponent {
  id: string;
  /** 可见手牌数；-1 = 不可见（辛歼【神秘】） */
  handCount: number;
  eliminated: boolean;
}

/** 人机公牌记忆（纯公共信息，绝不窥视他人手牌） */
export interface BotMemory {
  /** 已公开打出/消耗的各点数张数：3..15 + 16(小王) + 17(大王) */
  seenRanks: Record<number, number>;
  /** 玩家 id → 近期过牌推断出的「大概率缺少的单张点数」（该玩家摸牌后清空） */
  likelyMissingSingle: Record<string, number[]>;
  /** 玩家 id → 近期过牌推断出的「大概率缺少的对子点数」（该玩家摸牌后清空） */
  likelyMissingPair: Record<string, number[]>;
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
  /** 当前行动方向上的下家 id（用于识别下家报单/报双压制优先级） */
  nextOpponentId?: string | null;
  /** 牌堆剩余张数（可选，供策略参考） */
  deckCount?: number;
  /** 可选公牌记忆（记牌 + 对手过牌推断） */
  memory?: BotMemory;
}

export interface BotPlan {
  /** 推荐出牌候选，按推荐度从高到低（第一个为首选）；空 = 无牌可出 */
  plays: Combo[];
  /** 推荐过牌（无牌可出时恒为 true） */
  pass: boolean;
}

// ---------- 公共信息记牌器（纯观察公开事件，不作弊） ----------

export class BotMemoryTracker {
  private seenCardIds = new Set<number>();
  private seenRanks = new Map<number, number>();
  private missingSingle = new Map<string, Set<number>>();
  private missingPair = new Map<string, Set<number>>();
  private lastDeckCount = Infinity;

  reset(): void {
    this.seenCardIds.clear();
    this.seenRanks.clear();
    this.missingSingle.clear();
    this.missingPair.clear();
    this.lastDeckCount = Infinity;
  }

  /** 若检测到牌堆重洗（牌堆张数回升），清空已记废牌计数以免失真 */
  syncDeckCount(deckCount: number): void {
    if (deckCount > this.lastDeckCount + 5) {
      this.seenCardIds.clear();
      this.seenRanks.clear();
    }
    this.lastDeckCount = deckCount;
  }

  /** 观察一条公开游戏事件，更新记牌与对手缺失点数推断 */
  observe(ev: GameEvent, table: Combo | null, orderReversed: boolean): void {
    if (ev.type === 'cards:played') {
      for (const c of ev.combo.cards) {
        if (this.seenCardIds.has(c.id)) continue;
        this.seenCardIds.add(c.id);
        this.seenRanks.set(c.rank, (this.seenRanks.get(c.rank) ?? 0) + 1);
      }
      return;
    }
    if (ev.type === 'passed' && table) {
      const finishRank = orderReversed ? RANK_3 : RANK_2;
      if ((table.type === 'single' || table.type === 'pair') && table.rank !== finishRank) {
        const need = orderReversed ? table.rank - 1 : table.rank + 1;
        if (need >= RANK_LO && need <= RANK_HI) {
          const map = table.type === 'single' ? this.missingSingle : this.missingPair;
          let set = map.get(ev.playerId);
          if (!set) {
            set = new Set<number>();
            map.set(ev.playerId, set);
          }
          set.add(need);
        }
      }
      return;
    }
    if (ev.type === 'cards:drawn') {
      // 摸到新牌后，该玩家之前「缺少某点数」的推断作废
      this.missingSingle.delete(ev.playerId);
      this.missingPair.delete(ev.playerId);
      return;
    }
    if (ev.type === 'round:ended') {
      this.missingSingle.delete(ev.lastPlayerId);
      this.missingPair.delete(ev.lastPlayerId);
    }
  }

  snapshot(): BotMemory {
    const seenRanks: Record<number, number> = {};
    for (const [r, n] of this.seenRanks) seenRanks[r] = n;
    const likelyMissingSingle: Record<string, number[]> = {};
    for (const [id, s] of this.missingSingle) likelyMissingSingle[id] = [...s];
    const likelyMissingPair: Record<string, number[]> = {};
    for (const [id, s] of this.missingPair) likelyMissingPair[id] = [...s];
    return { seenRanks, likelyMissingSingle, likelyMissingPair };
  }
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
  return moves + left + hc.jokers * 2;
}

/** 是否已经把自己打进「留 X 收不了尾」的死局 */
function stuckWithFinishRank(hand: readonly Card[], rev: boolean, soloJoker: boolean, liu2Exempt: boolean): boolean {
  if (liu2Exempt || hand.length === 0 || hand.length > 2) return false;
  const finishRank = rev ? RANK_3 : RANK_2;
  for (const c of hand) {
    if (isJoker(c)) {
      if (soloJoker && hand.length === 1) return false;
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

// ---------- 记牌 / 顺子听牌 / 报单防守启发式 ----------

/** 某点数（或王）尚未公开出现、也不在自己手里的估算剩余张数 */
function unseenCount(rank: number, hand: readonly Card[], memory: BotMemory | undefined, cfg: RuleConfig): number {
  const total = rank === JOKER_SMALL || rank === JOKER_BIG ? cfg.deck.count : cfg.deck.count * 4;
  let inHand = 0;
  for (const c of hand) if (c.rank === rank) inHand++;
  const seen = memory?.seenRanks[rank] ?? 0;
  return Math.max(0, total - inHand - seen);
}

/** 活跃对手是否全部被推断缺少某个单张/对子点数 */
function allOpponentsMissing(
  opps: readonly BotOpponent[],
  rank: number,
  missingMap: Record<string, number[]> | undefined
): boolean {
  if (!missingMap || opps.length === 0) return false;
  let checked = 0;
  for (const o of opps) {
    if (o.eliminated) continue;
    checked++;
    if (!(missingMap[o.id]?.includes(rank) ?? false)) return false;
  }
  return checked > 0;
}

/**
 * 估测打出一张单牌的「安全保权度」0~1（越高越难被管、越容易保住牌权摸牌）：
 * - 2（倒序 3）极安全（仅炸弹可压）；
 * - A（倒序 4）很安全（仅 2/炸弹可压，且别人常舍不得交 2）；
 * - 普通点数：看其 +1（倒序 -1）的未见张数与对手过牌缺失记录（全绝张则近似 A）。
 */
function singleLeadSafety(rank: number, view: BotView, cfg: RuleConfig): number {
  const rev = view.orderReversed;
  const finishRank = rev ? RANK_3 : RANK_2;
  const lockRank = rev ? 4 : RANK_A;
  if (rank === finishRank) return 0.94;
  if (rank === lockRank) {
    const finOuts = unseenCount(finishRank, view.hand, view.memory, cfg);
    return 0.76 + 0.16 * (1 - Math.min(1, finOuts / 12));
  }
  const nextRank = rev ? rank - 1 : rank + 1;
  const outs = unseenCount(nextRank, view.hand, view.memory, cfg);
  if (outs === 0) return 0.82; // 绝张：没人能用 +1 接！
  const alive = view.opponents.filter((o) => !o.eliminated);
  if (allOpponentsMissing(alive, nextRank, view.memory?.likelyMissingSingle)) return 0.78;
  return Math.max(0.12, 0.72 * (1 - Math.min(1, outs / 10)));
}

/**
 * 剩余手牌的「听顺子潜力」0~1.2：
 * 手里保留两张相邻牌（如 5,6 听 4/7/王）且剩余手牌少（≤4 张）时，
 * 先出安全牌保权摸一张赌成顺子往往能少打一手甚至直接出完。
 */
function straightDrawPotential(nextHand: readonly Card[], view: BotView, cfg: RuleConfig): number {
  if (nextHand.length < 2 || nextHand.length > 4) return 0;
  const hc = countHand(nextHand);
  // 若剩余牌本身已经是 1 手能出完（如顺子/对子），无需再给额外听牌加分
  if (estimateMoves(nextHand, cfg) <= 1) return 0;

  const unseenJokers =
    unseenCount(JOKER_SMALL, view.hand, view.memory, cfg) +
    unseenCount(JOKER_BIG, view.hand, view.memory, cfg);
  let best = 0;

  // 两头听顺：相邻两张 (r, r+1)，均在 3..A 范围内
  for (let r = RANK_LO; r < STRAIGHT_MAX_END; r++) {
    if ((hc.counts.get(r) ?? 0) >= 1 && (hc.counts.get(r + 1) ?? 0) >= 1) {
      const outsLo = r > RANK_LO ? unseenCount(r - 1, view.hand, view.memory, cfg) : 0;
      const outsHi = r + 1 < STRAIGHT_MAX_END ? unseenCount(r + 2, view.hand, view.memory, cfg) : 0;
      const outs = outsLo + outsHi + unseenJokers;
      const quality = Math.min(1, outs / 24);
      const weight = nextHand.length === 2 ? 1.15 : 0.65;
      best = Math.max(best, weight * quality);
    }
  }
  // 嵌张听顺：隔一张 (r, r+2)，如 5,7 听 6/王
  if (best < 0.4) {
    for (let r = RANK_LO; r <= STRAIGHT_MAX_END - 2; r++) {
      if ((hc.counts.get(r) ?? 0) >= 1 && (hc.counts.get(r + 2) ?? 0) >= 1 && (hc.counts.get(r + 1) ?? 0) === 0) {
        const outs = unseenCount(r + 1, view.hand, view.memory, cfg) + unseenJokers;
        const quality = Math.min(1, outs / 16);
        const weight = nextHand.length === 2 ? 0.52 : 0.28;
        best = Math.max(best, weight * quality);
      }
    }
  }
  return best;
}

// ---------- 决策 ----------

/** 统计手牌中的优质完整结构（天然炸弹、顺子/连对覆盖张数、天然对子），用于避免无脑拆好牌型 */
interface HandStructureProfile {
  naturalBombs: number;
  naturalPairs: number;
  runCards: number;
}

function profileHandStructures(hand: readonly Card[], cfg: RuleConfig): HandStructureProfile {
  const hc = countHand(hand);
  let naturalBombs = 0;
  let naturalPairs = 0;
  for (const c of hc.counts.values()) {
    if (c >= cfg.bomb.minSize) naturalBombs++;
    else if (c === 2) naturalPairs++;
  }
  // 统计天然顺子（不含王）覆盖的最大点数数
  let runCards = 0;
  let streak = 0;
  for (let r = RANK_LO; r <= STRAIGHT_MAX_END; r++) {
    if ((hc.counts.get(r) ?? 0) >= 1) {
      streak++;
    } else {
      if (streak >= cfg.straight.minLength) runCards += streak;
      streak = 0;
    }
  }
  if (streak >= cfg.straight.minLength) runCards += streak;
  return { naturalBombs, naturalPairs, runCards };
}

/** 找出当前方向上的下一位未淘汰对手 */
export function findNextOpponentId(
  players: readonly { id: string; eliminated: boolean }[],
  selfId: string,
  turnDirection: 1 | -1 = 1,
): string | null {
  const n = players.length;
  const selfIdx = players.findIndex((p) => p.id === selfId);
  if (selfIdx < 0 || n <= 1) return null;
  for (let step = 1; step < n; step++) {
    const idx = (selfIdx + step * turnDirection + n * 4) % n;
    const cand = players[idx];
    if (cand && cand.id !== selfId && !cand.eliminated) return cand.id;
  }
  return null;
}

/** 对手威胁度 0~1：越小说明别人离赢还远，可以省着打；下家手牌少时额外提升压制紧迫度 */
function threatLevel(opponents: readonly BotOpponent[], nextOpponentId?: string | null): number {
  let t = 0;
  for (const o of opponents) {
    if (o.eliminated || o.handCount < 0) continue;
    const isNext = !!nextOpponentId && o.id === nextOpponentId;
    if (o.handCount <= 1) return 1;
    if (o.handCount === 2) t = Math.max(t, isNext ? 0.92 : 0.8);
    else if (o.handCount === 3) t = Math.max(t, isNext ? 0.65 : 0.55);
    else if (o.handCount <= 5) t = Math.max(t, 0.3);
    else t = Math.max(t, 0.12);
  }
  return t;
}

function scorePlay(
  combo: Combo,
  view: BotView,
  cfg: RuleConfig,
  threat: number,
  beforeProfile: HandStructureProfile,
): number {
  const used = new Set(combo.cards.map((c) => c.id));
  const next = view.hand.filter((c) => !used.has(c.id));
  if (next.length === 0 && view.heldCount === 0) return -1000; // 直接获胜

  const rev = view.orderReversed;
  const finishRank = rev ? RANK_3 : RANK_2;
  const lockRank = rev ? 4 : RANK_A;
  const isLead = view.table === null;

  const nextMoves = estimateMoves(next, cfg);
  let score = nextMoves;
  if (stuckWithFinishRank(next, rev, view.soloJoker, view.liu2Exempt)) score += STUCK_PENALTY;

  const relax = 1 - threat; // 对手越危险，越不心疼好牌
  const aboutToWin = nextMoves <= 1 && !stuckWithFinishRank(next, rev, view.soloJoker, view.liu2Exempt);
  const owner = view.opponents.find((o) => o.id === view.tableOwnerId);
  const ownerHand = owner && owner.handCount >= 0 ? owner.handCount : 6;
  const nextOpp = view.nextOpponentId
    ? view.opponents.find((o) => o.id === view.nextOpponentId && !o.eliminated)
    : undefined;

  if (combo.type === 'bomb') score += BOMB_PENALTY * relax;

  const finishPenalty = FINISH_RANK_PENALTY * relax;
  if ((combo.type === 'single' || combo.type === 'pair') && combo.rank === finishRank) {
    score += finishPenalty;
    // 跟牌阶段且对手手牌健康、自身未临近收尾：不要无脑交 2（倒序 3）管小牌，留着控场
    if (!isLead && !aboutToWin && threat <= 0.35 && ownerHand >= 4 && (view.table?.rank ?? 0) < 13) {
      score += 0.9 * relax;
    }
  }
  if (combo.cards.some(isJoker)) {
    score += JOKER_PENALTY * relax;
    // 跟牌阶段对手健康时尽量留大小王，不轻易用王补普通小牌型
    if (!isLead && !aboutToWin && threat <= 0.35 && ownerHand >= 4 && combo.type !== 'bomb') {
      score += 0.75 * relax;
    }
  }

  // 结构保护：未临近收尾且局面不危急时，避免拆炸弹/拆顺子/拆天然对子打散牌
  if (!aboutToWin && next.length >= 2) {
    const afterProfile = profileHandStructures(next, cfg);
    if (combo.type !== 'bomb' && afterProfile.naturalBombs < beforeProfile.naturalBombs) {
      score += 1.65 * relax;
    }
    if ((combo.type === 'single' || combo.type === 'pair') && afterProfile.runCards < beforeProfile.runCards) {
      score += 0.85 * relax;
    }
    if (!isLead && combo.type === 'single' && afterProfile.naturalPairs < beforeProfile.naturalPairs) {
      score += 0.42 * relax;
    }
  }

  const oneCardOpps = view.opponents.filter((o) => !o.eliminated && o.handCount === 1);
  const twoCardOpps = view.opponents.filter((o) => !o.eliminated && o.handCount === 2);

  if (isLead) {
    // 1. 起牌赌顺子：手里保留相邻两张听顺（如 5,6）且本次出的是安全保权牌（A/2/绝张）→ 优先打安全牌赌摸牌成顺
    const drawPot = straightDrawPotential(next, view, cfg);
    if (drawPot > 0 && combo.type === 'single') {
      const safety = singleLeadSafety(combo.rank, view, cfg);
      if (safety >= 0.65) {
        score -= drawPot * safety * 0.92;
        // 若用单 2（倒序 3）锁牌权赌 2 张听顺，减轻对用 2 的惩罚
        if (combo.rank === finishRank && next.length === 2 && !stuckWithFinishRank(next, rev, view.soloJoker, view.liu2Exempt)) {
          score -= Math.min(finishPenalty, 0.55);
        }
      }
    }

    // 2. 报单防守（有对手只剩 1 张）：
    //    - 优先出多张牌型（对子/顺子/连对/炸弹），报单对手绝对接不了；
    //    - 若只能出单张，优先出 A（倒序 4，因「留 2 禁止收尾」报单者几乎无法用 2 收尾）、2 或断张/对手已知缺失点数，重罚送低点单张。
    if (oneCardOpps.length > 0) {
      if (combo.type !== 'single') {
        score -= 0.95;
      } else if (combo.rank === lockRank) {
        score -= 0.9;
      } else if (combo.rank === finishRank) {
        score -= 0.78;
      } else {
        const nextRank = rev ? combo.rank - 1 : combo.rank + 1;
        const outs = unseenCount(nextRank, view.hand, view.memory, cfg);
        const safeByMemory = allOpponentsMissing(oneCardOpps, nextRank, view.memory?.likelyMissingSingle);
        if (outs === 0 || safeByMemory) {
          score -= 0.65;
        } else {
          score += 1.35 * Math.min(1, outs / 6);
        }
      }
    } else if (twoCardOpps.length > 0) {
      // 报双防守：3 张及以上牌型（顺子/连对/炸弹）报双者绝无法接
      if (combo.cards.length >= 3) {
        score -= 0.45;
      } else if (combo.type === 'single') {
        const nextRank = rev ? combo.rank - 1 : combo.rank + 1;
        if (combo.rank === lockRank || combo.rank === finishRank) {
          score -= 0.25;
        } else if (
          unseenCount(nextRank, view.hand, view.memory, cfg) === 0 ||
          allOpponentsMissing(twoCardOpps, nextRank, view.memory?.likelyMissingSingle)
        ) {
          score -= 0.22;
        } else if (nextOpp && nextOpp.handCount >= 0 && nextOpp.handCount <= 2) {
          // 下家报双时避免轻易放低单让下家顺过
          score += 0.35;
        }
      }
    } else if (combo.type === 'single') {
      // 常规局面：若某普通单张的 +1 已经全部现完（绝张）或对手全过过，轻微加分鼓励用来稳拿牌权
      const nextRank = rev ? combo.rank - 1 : combo.rank + 1;
      if (combo.rank !== finishRank && combo.rank !== lockRank) {
        const outs = unseenCount(nextRank, view.hand, view.memory, cfg);
        if (outs === 0) score -= 0.18;
      }
    }
  } else {
    // 跟牌阶段：下家手牌 ≤ 2 时积极顶牌压制，不白白把出牌机会让给下家
    if (nextOpp && nextOpp.handCount >= 0 && nextOpp.handCount <= 2) {
      score -= 0.4;
    }
    // 若有对手报单且我们用 A/2/断张接住单张，额外加一点安全分防止送牌
    if (oneCardOpps.length > 0 && combo.type === 'single') {
      if (combo.rank === lockRank || combo.rank === finishRank) {
        score -= 0.35;
      } else {
        const nextRank = rev ? combo.rank - 1 : combo.rank + 1;
        if (
          unseenCount(nextRank, view.hand, view.memory, cfg) === 0 ||
          allOpponentsMissing(oneCardOpps, nextRank, view.memory?.likelyMissingSingle)
        ) {
          score -= 0.25;
        }
      }
    }
  }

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
  // 下家手牌极少时过牌风险极高（立刻轮到下家走牌或获权）
  const nextOpp = view.nextOpponentId
    ? view.opponents.find((o) => o.id === view.nextOpponentId && !o.eliminated)
    : undefined;
  if (nextOpp && nextOpp.handCount >= 0 && nextOpp.handCount <= 2) {
    score += nextOpp.handCount <= 1 ? 1.4 : 0.85;
  }
  score += threat * 0.8;
  return score;
}

/** 计算本回合的出牌计划；起牌时必须出牌（pass 恒为 false） */
export function planBotTurn(view: BotView, cfg: RuleConfig = defaultRules): BotPlan {
  const { hand } = view;
  const rev = view.orderReversed;
  const candidates = listPlayable(hand, view.table, cfg, rev, view.soloJoker, view.liu2Exempt);
  if (candidates.length === 0) return { plays: [], pass: true };

  const threat = threatLevel(view.opponents, view.nextOpponentId);
  const beforeProfile = profileHandStructures(hand, cfg);
  const scored = candidates.map((combo) => ({
    combo,
    score: scorePlay(combo, view, cfg, threat, beforeProfile),
  }));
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
  opts: { soloJoker: boolean; liu2Exempt?: boolean; memory?: BotMemory }
): BotView {
  const me = snap.players.find((p) => p.id === selfId);
  const myRole = me ? getRole(me.roleId) : undefined;
  const skillsDisabled =
    snap.skillsLostIds.includes(selfId) ||
    (snap.roundSkillsDisabledIds?.includes(selfId) ?? false) ||
    (snap.sealedSkillIds?.includes(selfId) ?? false) ||
    (snap.globalSkillsDisabledRounds ?? 0) > 0;
  const autoLiu2Exempt = !skillsDisabled && !!myRole?.mystic;
  return {
    selfId,
    hand: me?.hand ?? [],
    table: snap.table,
    tableOwnerId: snap.tableOwnerId || null,
    orderReversed: snap.orderReversed,
    soloJoker: opts.soloJoker,
    liu2Exempt: opts.liu2Exempt ?? autoLiu2Exempt,
    heldCount: me?.heldCount ?? 0,
    opponents: snap.players
      .filter((p) => p.id !== selfId)
      .map((p) => ({ id: p.id, handCount: p.handCount, eliminated: p.eliminated })),
    nextOpponentId: findNextOpponentId(snap.players, selfId, snap.turnDirection ?? 1),
    deckCount: snap.deckCount,
    memory: opts.memory,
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
