// 牌型解析器：parseCombo / canBeat / listPlayable，全部纯函数，无游戏状态。
// 定稿规则要点：
// - 单/对 恰好大一级；2 无视 +1 压一切（仅炸弹可压 2）
// - 顺子/连对 同长度、起点严格更大，且起点必须落在上家牌型的点数窗口内
// - 炸弹 3 张起，张数多的大、同张数比点数；王可补张数
// - 王纯百搭：可补对子/顺子/连对/炸弹，不能单独出，纯王组合不合法（至少 1 张真牌）
// - 诅咒（橐驼，allowSoloJoker）：单王可单独打出（压一切单张）、对王 = 双王同时打出（压一切对子），
//   都只有炸弹能压、王压不了王，正倒序一致
// - 百搭顺子解析（确定性）：先补内部缺口 → 从最高真牌向上延伸（不超A）→ 向下延伸（不低于3）
// - 倒序（海棠洄游，rev=true）：整条牌序反转——恰好小一级可压；3 最大压一切（3 压不了 3、对 3 只有炸压）；
//   2 最小谁也压不了（倒序用 A 响应 2）；顺子/连对为倒序连续（起点 = 最高点数，接牌窗口规则镜像，
//   百搭延伸镜像：先向 3 再向 A）；炸弹张数优先不变、同张数比点反转（3 炸最强/2 炸最弱）
// - 留 X 禁止收尾：正序单 2/对 2、倒序单 3/对 3（含王补），打出后手牌清空 → 不可出（listPlayable 直接排除）
// - 翻面接（轴承端庄，type 'gap'）：剩余非法牌型被后继接出的桌面（如 345 翻 4 → 接 46）——不是可解析的牌型，
//   只能由引擎经 validateFlipResponse 构造；只有炸弹能压（特殊技能例外），枚举（listPlayable）只给炸弹
import { JOKER_BIG, JOKER_SMALL, RANK_2, RANK_3, RANK_A, isJoker, isRank, pointValue, rankLabel, suitChoices, type Card, type CardRank, type Rank } from '../cards';
import type { RuleConfig } from '../config';

export type ComboType = 'single' | 'pair' | 'straight' | 'consecutivePairs' | 'bomb' | 'singleJoker' | 'jokerPair' | 'gap' | 'ddz';

export type DdzKind =
  | 'triple'
  | 'tripleOne'
  | 'triplePair'
  | 'plane'
  | 'planeSingle'
  | 'planePair'
  | 'fourTwo'
  | 'fourTwoPairs'
  | 'rocket';

export interface Combo {
  type: ComboType;
  cards: Card[];
  /** 单/对/炸 = 点数；顺子/连对 = 起点 */
  rank: Rank;
  /** 张数 */
  length: number;
  /** 每张牌实际充当的点数（王显示其补的位置） */
  resolved: { cardId: number; rank: Rank }[];
  label: string;
  /** 皇权（烟·杰杰）：将同点数 J/Q/K/A 当作「大于 2、小于无穷大」的牌打出 */
  imperial?: boolean;
  /** 金科（神女）：将单张 2 当作非王任意单牌打出（豁免留 2，不触发雪灾判定） */
  jinKe?: boolean;
  /** 玉律（神女）：本手牌无花色与颜色 */
  suitless?: boolean;
  /** 拙算（耿子）：斗地主规则打出的牌型标记 */
  ddz?: boolean;
  /** 拙算（耿子）：斗地主专属牌型子类型 */
  ddzKind?: DdzKind;
  /** 拙算（耿子）：飞机连组数（如 333444 为 2） */
  ddzCoreLen?: number;
}

export const comboKey = (c: Combo): string =>
  `${c.type}${c.ddzKind ? `:${c.ddzKind}:${c.ddzCoreLen ?? 1}` : ''}:${c.rank}:${c.length}`;

/** 格式化小数均数点数（德育·常侍【无问】：如 4 → "4"，4.5 → "4.5"，13 → "K"，11.5 → "J.5"） */
export function formatAvgRank(avg: number): string {
  if (Number.isInteger(avg)) return rankLabel(avg as Rank);
  return `${rankLabel(Math.floor(avg) as Rank)}.5`;
}

/** 德育·常侍【无问】：将顺子视作「均数大小（精确小数，按牌序 3..14）且张数与顺子一致」的炸弹，保留原顺子牌面 */
export function straightAsBombCombo(combo: Combo): Combo {
  if (combo.type !== 'straight') return combo;
  const avg = combo.resolved.reduce((sum, r) => sum + r.rank, 0) / combo.resolved.length;
  const avgStr = formatAvgRank(avg);
  return {
    ...combo,
    type: 'bomb',
    rank: avg as Rank,
    label: `${combo.label} · 视作${combo.length}炸(${avgStr})`,
  };
}

/** 凌星静夜【圆规】：检查一张手牌能否与对方打出的非单牌组成一个新的合法牌型 */
export function canFormComboWith(
  tableCards: readonly Card[],
  extraCard: Card,
  cfg: RuleConfig,
  rev = false,
  allowSoloJoker = false,
): Combo | null {
  if (tableCards.length < 2) return null;
  return parseCombo([...tableCards, extraCard], cfg, rev, allowSoloJoker);
}

/** 皇权（烟·杰杰）：将 1 张或多张同点数 J(11)/Q(12)/K(13)/A(14) 构造成皇权单/对/炸 */
export function makeImperialCombo(cards: readonly Card[], cfg: RuleConfig): Combo | null {
  if (cards.length === 0) return null;
  const sorted = [...cards].sort((a, b) => a.id - b.id);
  const first = sorted[0]!;
  if (!isRank(first.rank) || first.rank < 11 || first.rank > 14) return null;
  if (!sorted.every((c) => isRank(c.rank) && c.rank === first.rank)) return null;
  const rank = first.rank;
  const n = sorted.length;
  const resolved = sorted.map((c) => ({ cardId: c.id, rank }));
  if (n === 1) {
    return { type: 'single', cards: sorted, rank, length: 1, resolved, label: `皇权单${rankLabel(rank)}`, imperial: true };
  }
  if (n === 2) {
    return { type: 'pair', cards: sorted, rank, length: 2, resolved, label: `皇权对${rankLabel(rank)}`, imperial: true };
  }
  if (n >= cfg.bomb.minSize && n <= cfg.bomb.maxSize) {
    return { type: 'bomb', cards: sorted, rank, length: n, resolved, label: `皇权炸弹 ${n}×${rankLabel(rank)}`, imperial: true };
  }
  return null;
}

/** 比较两手合法响应牌的大小（供【烟雾】挑选「能响应的最大一手牌」）：返回值 > 0 表示 a 更大 */
export function compareCombos(a: Combo, b: Combo, rev = false): number {
  const tier = (c: Combo): number => {
    if (c.type === 'bomb') return 4;
    if (c.type === 'singleJoker' || c.type === 'jokerPair') return 3;
    if (c.imperial) return 2;
    return 1;
  };
  const ta = tier(a);
  const tb = tier(b);
  if (ta !== tb) return ta - tb;
  if (a.type === 'bomb' && b.type === 'bomb') {
    if (a.length !== b.length) return a.length - b.length;
    if (Boolean(a.imperial) !== Boolean(b.imperial)) return a.imperial ? 1 : -1;
    return rev ? b.rank - a.rank : a.rank - b.rank;
  }
  const effRank = (c: Combo): number => {
    if (c.type === 'single' || c.type === 'pair') {
      if (rev) return c.rank === RANK_3 ? 100 : -c.rank;
      return c.rank === RANK_2 ? 100 : c.rank;
    }
    return rev ? -c.rank : c.rank;
  };
  const ra = effRank(a);
  const rb = effRank(b);
  if (ra !== rb) return ra - rb;
  return a.length - b.length;
}

// ---------- 内部工具 ----------

interface HandInfo {
  realByRank: Map<Rank, Card[]>;
  jokers: Card[];
  totalJokers: number;
}

function analyzeHand(hand: readonly Card[], wildIds?: ReadonlySet<number>): HandInfo {
  const realByRank = new Map<Rank, Card[]>();
  const jokers: Card[] = [];
  for (const c of [...hand].sort((a, b) => a.id - b.id)) {
    // wildIds = 被视作王的牌（党委【闪击】：她的 3 可当王用；2026-12-07 用户定稿「可自由选择」——
    // 所以引擎是「按普通解释解析失败/压不过时，再按王解释解析一次」，见 engine.parseForPlayer）
    if (isJoker(c) || wildIds?.has(c.id)) jokers.push(c);
    else if (isRank(c.rank)) {
      const arr = realByRank.get(c.rank) ?? [];
      arr.push(c);
      realByRank.set(c.rank, arr);
    }
  }
  return { realByRank, jokers, totalJokers: jokers.length };
}

function buildCombo(
  type: ComboType,
  cards: Card[],
  rank: Rank,
  resolved: { cardId: number; rank: Rank }[],
  label: string
): Combo {
  return { type, cards, rank, length: cards.length, resolved, label };
}

// ---------- parseCombo ----------

/**
 * 解析一组牌为牌型；不合法返回 null。
 * 全部真牌同点数 → 单/对/炸；多种点数 → 顺子/连对；其他非法。
 * rev = 倒序（海棠洄游）：顺子/连对按倒序连续解析（起点 = 最高点数）。
 * allowSoloJoker = 单王可单独打出（橐驼诅咒：点数视作无穷大/无穷小，压一切单张、只有炸弹能压）。
 */
export function parseCombo(
  cards: readonly Card[],
  cfg: RuleConfig,
  rev = false,
  allowSoloJoker = false,
  wildIds?: ReadonlySet<number>
): Combo | null {
  if (cards.length === 0) return null;
  const sorted = [...cards].sort((a, b) => a.id - b.id);
  const info = analyzeHand(sorted, wildIds);
  if (sorted.length - info.totalJokers < cfg.jokers.minRealCardsInCombo) {
    if (allowSoloJoker && sorted.length === 1 && info.totalJokers === 1) return soloJokerOf(sorted[0]!);
    if (allowSoloJoker && sorted.length === 2 && info.totalJokers === 2) return jokerPairOf(sorted);
    return null; // 纯王组合非法
  }

  if (info.realByRank.size === 1) {
    const [rank, rankCards] = [...info.realByRank][0]!;
    const n = sorted.length;
    if (n === 1 && info.totalJokers === 0) {
      return buildCombo('single', rankCards, rank, rankCards.map((c) => ({ cardId: c.id, rank })), rankLabel(rank));
    }
    if (n === 2 && info.totalJokers <= 1) {
      if (info.totalJokers === 1 && !cfg.jokers.completePair) return null;
      return buildCombo(
        'pair',
        sorted,
        rank,
        sorted.map((c) => ({ cardId: c.id, rank })),
        `对${rankLabel(rank)}`
      );
    }
    if (n >= cfg.bomb.minSize && n <= cfg.bomb.maxSize && info.totalJokers >= 0) {
      return buildCombo(
        'bomb',
        sorted,
        rank,
        sorted.map((c) => ({ cardId: c.id, rank })),
        `炸弹 ${n}×${rankLabel(rank)}`
      );
    }
    return null;
  }

  // 多种真牌点数 → 顺子 / 连对
  const straight = cfg.straight.exclude.some((r) => info.realByRank.has(r as Rank))
    ? null
    : tryStraight(sorted, info, cfg, rev);
  if (straight) return straight;
  const cp = cfg.consecutivePairs.exclude.some((r) => info.realByRank.has(r as Rank))
    ? null
    : tryConsecutivePairs(sorted, info, cfg, rev);
  return cp;
}

function tryStraight(sorted: Card[], info: HandInfo, cfg: RuleConfig, rev: boolean): Combo | null {
  const n = sorted.length;
  if (n < cfg.straight.minLength || n > cfg.straight.maxLength) return null;
  // 顺子每个点数真牌至多 1 张
  for (const cs of info.realByRank.values()) if (cs.length > 1) return null;
  const ranks = [...info.realByRank.keys()].sort((a, b) => a - b);
  const minR = ranks[0]!;
  const maxR = ranks[ranks.length - 1]!;
  const missing = maxR - minR + 1 - ranks.length; // 内部缺口（必须补）
  if (missing > info.totalJokers) return null;
  let leftover = info.totalJokers - missing;
  let start = minR;
  let end = maxR;
  if (rev) {
    // 倒序镜像：先向 3 延伸（倒序的顶端），再向 A 延伸
    while (leftover > 0 && start > RANK_3) {
      start--;
      leftover--;
    }
    while (leftover > 0 && end < RANK_A) {
      end++;
      leftover--;
    }
  } else {
    // 向上延伸（不超 A）
    while (leftover > 0 && end < RANK_A) {
      end++;
      leftover--;
    }
    // 向下延伸（不低于 3）
    while (leftover > 0 && start > RANK_3) {
      start--;
      leftover--;
    }
  }
  if (leftover > 0) return null;
  if (end - start + 1 !== n) return null;

  const windowRanks: Rank[] = [];
  for (let r = start; r <= end; r++) windowRanks.push(r as Rank);
  const display = rev ? [...windowRanks].reverse() : windowRanks;
  const cards: Card[] = [];
  const resolved: { cardId: number; rank: Rank }[] = [];
  let ji = 0;
  for (const r of display) {
    const real = info.realByRank.get(r);
    if (real && real.length > 0) {
      cards.push(real[0]!);
      resolved.push({ cardId: real[0]!.id, rank: r });
    } else {
      const j = info.jokers[ji++]!;
      cards.push(j);
      resolved.push({ cardId: j.id, rank: r });
    }
  }
  // 起点：正序 = 最低点数；倒序 = 最高点数
  return buildCombo('straight', cards, (rev ? end : start) as Rank, resolved, `顺子 ${display.map(rankLabel).join('-')}`);
}

function tryConsecutivePairs(sorted: Card[], info: HandInfo, cfg: RuleConfig, rev: boolean): Combo | null {
  const n = sorted.length;
  if (n % 2 !== 0) return null;
  const pairs = n / 2;
  if (pairs < cfg.consecutivePairs.minPairs || pairs > cfg.consecutivePairs.maxPairs) return null;
  // 每个点数真牌至多 2 张
  const counts = new Map<Rank, number>();
  for (const [r, cs] of info.realByRank) {
    if (cs.length > 2) return null;
    counts.set(r, cs.length);
  }
  const ranks = [...counts.keys()].sort((a, b) => a - b);
  const minR = ranks[0]!;
  const maxR = ranks[ranks.length - 1]!;
  let jokersNeeded = 0;
  for (let r = minR; r <= maxR; r++) jokersNeeded += Math.max(0, 2 - (counts.get(r as Rank) ?? 0));
  if (jokersNeeded > info.totalJokers) return null;
  let remaining = info.totalJokers - jokersNeeded;
  let start = minR;
  let end = maxR;
  if (rev) {
    // 倒序镜像：先向 3 延伸（倒序的顶端），再向 A 延伸
    while (remaining >= 2 && start > RANK_3) {
      start--;
      remaining -= 2;
    }
    while (remaining >= 2 && end < RANK_A) {
      end++;
      remaining -= 2;
    }
  } else {
    while (remaining >= 2 && end < RANK_A) {
      end++;
      remaining -= 2;
    }
    while (remaining >= 2 && start > RANK_3) {
      start--;
      remaining -= 2;
    }
  }
  if (remaining !== 0) return null;
  if (end - start + 1 !== pairs) return null;

  const windowRanks: Rank[] = [];
  for (let r = start; r <= end; r++) windowRanks.push(r as Rank);
  const display = rev ? [...windowRanks].reverse() : windowRanks;
  const cards: Card[] = [];
  const resolved: { cardId: number; rank: Rank }[] = [];
  let ji = 0;
  for (const rank of display) {
    const have = counts.get(rank) ?? 0;
    for (const c of info.realByRank.get(rank) ?? []) {
      cards.push(c);
      resolved.push({ cardId: c.id, rank });
    }
    for (let k = 0; k < 2 - have; k++) {
      const j = info.jokers[ji++]!;
      cards.push(j);
      resolved.push({ cardId: j.id, rank });
    }
  }
  // 起点：正序 = 最低点数；倒序 = 最高点数
  return buildCombo(
    'consecutivePairs',
    cards,
    (rev ? end : start) as Rank,
    resolved,
    `连对 ${display.map((r) => `${rankLabel(r)}${rankLabel(r)}`).join('')}`
  );
}

// ---------- canBeat ----------

/**
 * combo 能否压过 table 上的牌（table 为 null 表示起牌，恒真）。
 * rev = 倒序：整条牌序反转——恰好小一级可压；3 最大压一切（3 压不了 3、对 3 只有炸压）；
 * 2 最小谁也压不了（A 响应 2）；顺子/连对起点 = 最高点数；炸弹同张数比点反转（3 炸最强）。
 */
/** 射术（钢蛋）：响应时牌型、张数、点数必须与桌面完全一致（不要求花色，王可补缺；gap/单王/对王不可直接匹配普通牌） */
export function isExactSameCombo(combo: Combo, table: Combo | null): boolean {
  if (!table) return true;
  if (table.type === 'gap' || combo.type === 'gap') return false;
  return combo.type === table.type && combo.length === table.length && combo.rank === table.rank;
}

export function canBeat(combo: Combo, table: Combo | null, cfg: RuleConfig, rev = false): boolean {
  if (table === null) return true;
  // 拙算（耿子）斗地主专属牌型：王炸最大不可被炸；其余光三/三带/飞机/四带二对常规玩家只能炸掉
  if (table.type === 'ddz') {
    if (table.ddzKind === 'rocket') return false;
    return combo.type === 'bomb' || combo.ddzKind === 'rocket';
  }
  if (combo.type === 'ddz') {
    return combo.ddzKind === 'rocket';
  }
  // 翻面接（轴承端庄）接出的非法牌型桌面：只有炸弹能压（其余响应经技能豁免，如斜视的 allowAnyway 不作用于 gap）
  if (table.type === 'gap') return combo.type === 'bomb';
  if (combo.type === 'gap') return false; // gap 组合只作为桌面出现（防御）
  // 单王（橐驼诅咒）：压一切单张（含当前最大 2/3），只有炸弹能压——正倒序一致（无穷大/无穷小镜像同规则）
  if (table.type === 'singleJoker') return combo.type === 'bomb';
  if (combo.type === 'singleJoker') return table.type === 'single';
  // 对王（橐驼诅咒）：压一切对子（正序含对 2、倒序含对 3），只有炸弹能压、王压不了王——正倒序一致
  if (table.type === 'jokerPair') return combo.type === 'bomb';
  if (combo.type === 'jokerPair') return table.type === 'pair';
  if (combo.type === 'bomb') {
    if (table.type !== 'bomb') return true; // 炸弹炸一切
    if (combo.length !== table.length) return combo.length > table.length; // 张数优先
    if (combo.imperial && !table.imperial) return true; // 同张数皇权炸压普通炸（含 2 炸 / 倒序 3 炸）
    if (table.imperial && !combo.imperial) return false;
    return rev ? combo.rank < table.rank : combo.rank > table.rank; // 同张数比点（倒序反转）
  }
  if (table.type === 'bomb') return false; // 非炸压不了炸
  if (combo.type !== table.type) return false;

  // 皇权（烟·杰杰）：大于 2、小于无穷大（单王/对王已在上方拦截），同为皇权按原牌点数比（或压一切普通单/对含 2/3）
  if (combo.imperial && (combo.type === 'single' || combo.type === 'pair')) {
    if (table.imperial) return rev ? combo.rank < table.rank : combo.rank > table.rank;
    return true;
  }
  if (table.imperial && (table.type === 'single' || table.type === 'pair')) {
    return false;
  }

  if (combo.type === 'single' || combo.type === 'pair') {
    if (rev) {
      // 倒序镜像：3 无视 −1 压一切（3 压不了 3、对 3 只有炸压）；2 最小谁也压不了（A 响应 2）
      if (combo.rank === RANK_3) return table.rank !== RANK_3 && cfg.follow.singlePair.twoBeatsAll;
      if (table.rank === RANK_3) return false;
      if (cfg.follow.singlePair.strictPlusOne) return combo.rank === table.rank - 1;
      return combo.rank < table.rank;
    }
    if (combo.rank === RANK_2) return table.rank !== RANK_2 && cfg.follow.singlePair.twoBeatsAll;
    if (table.rank === RANK_2) return false;
    if (cfg.follow.singlePair.strictPlusOne) return combo.rank === table.rank + 1;
    return combo.rank > table.rank;
  }
  // 顺子 / 连对：同长度、起点严格更大（倒序 = 最高点），且起点落在上家点数窗口内（规则镜像同公式）
  if (combo.length !== table.length) return false;
  if (combo.rank <= table.rank) return false;
  if (cfg.follow.longCombo.startWithinPrevWindow) {
    const span = combo.type === 'straight' ? table.length : table.length / 2;
    if (combo.rank > table.rank + span - 1) return false;
  }
  return true;
}

/** 严格按牌面判断是否为「次序内应接」（与是否使用技能无关；小尘【球技】、房导【猿啼】共用） */
export function isInOrderResponse(played: Combo, prev: Combo, cfg: RuleConfig, rev: boolean): boolean {
  if (played.type !== prev.type) return false;
  switch (played.type) {
    case 'single':
    case 'pair':
      return rev ? played.rank === prev.rank - 1 : played.rank === prev.rank + 1;
    case 'straight':
    case 'consecutivePairs':
      return played.cards.length === prev.cards.length && canBeat(played, prev, cfg, rev);
    case 'bomb':
      return (
        played.cards.length === prev.cards.length &&
        (rev ? played.rank === prev.rank - 1 : played.rank === prev.rank + 1)
      );
    default:
      return false;
  }
}

// ---------- 吐饼（兰登·费夫 R.F） ----------

/**
 * 恰好接上（吐饼 R.F）：能压过桌面这一手、且点数恰好差一级的牌型——正序 +1、倒序 −1。
 * A↔2 自然衔接（单2/对2 压单A/对A、倒序 A 响应 2 算恰好）；2 压其他牌（压一切类）不算恰好，
 * 只能直接打出；炸弹同张数恰好 ±1 才算（张数更多/压非炸弹/跨级不算）；顺子/连对起点恰好差一级；
 * 单王/对王/翻面接（gap）桌面无「恰好」；王当百搭按所当点数（combo.rank 已含）。
 */
export function isExactFollow(combo: Combo, table: Combo, rev = false): boolean {
  if (combo.type !== table.type || combo.length !== table.length) return false;
  switch (combo.type) {
    case 'single':
    case 'pair':
    case 'bomb':
    case 'straight':
    case 'consecutivePairs':
      return combo.rank === table.rank + (rev ? -1 : 1);
    default:
      return false; // singleJoker / jokerPair / gap：无「恰好」接法
  }
}

/**
 * 手牌中能恰好接上桌面的组合（吐饼可选集：canBeat 通过 + isExactFollow）。
 * 不含 2 压非 A 等压一切类接法（可正常打出但不算恰好）。
 */
export function exactFollows(
  hand: readonly Card[],
  table: Combo,
  cfg: RuleConfig,
  rev = false,
  allowSoloJoker = false
): Combo[] {
  return listPlayable(hand, table, cfg, rev, allowSoloJoker).filter((c) => isExactFollow(c, table, rev));
}

// ---------- 呕哑（玊） ----------

/**
 * 呕哑（玊）：轮到自己接牌时，可打出包含桌面那一手牌全部实际点数的任意合法牌型（无视管牌规则）。
 * 按实体牌判定（table.resolved 逐张实际所当点数，答疑改点不改实体——与巨石同口径）；
 * 单王/对王桌面（王类牌型，点数无穷）无实际点数 → 不可发动；起牌（无桌面）不可发动。
 */
export function ouYaCovers(combo: Combo, table: Combo | null): boolean {
  if (!table || table.ddzKind === 'rocket') return false;
  const need = new Set<number>();
  for (const r of table.resolved) if (isRank(r.rank)) need.add(r.rank);
  if (need.size === 0) return false;
  for (const r of combo.resolved) need.delete(r.rank);
  return need.size === 0;
}

/**
 * 耀武（阿摩）：手牌覆盖 A~K 全部 13 个点数（3..15，含 2）→ 立即获胜。
 * 每张王补一个缺的点数（王视作任意点数仅用于此判定，不影响管牌/打出）。
 */
export function yaoWuCovers(cards: Card[]): boolean {
  const real = new Set<number>();
  let jokers = 0;
  for (const c of cards) {
    if (isJoker(c)) jokers++;
    else real.add(c.rank);
  }
  return jokers >= 13 - real.size;
}

/**
 * 重建 combo 的 label 与 rank 为指定点数（修勾答疑改点：牌型不变、判定点数改写，
 * 实体牌不变）。顺子/连对改的是起点（按当前牌序约定：正序 = 最低点、倒序 = 最高点），
 * 展示窗口恒为升序（与 parseCombo 的 label 格式一致）。
 */
export function relabelCombo(combo: Combo, rank: Rank, rev: boolean): Combo {
  if (combo.type === 'singleJoker') return combo; // 答疑只对 ≥2 张牌型，单王不会走到这里（防御）
  if (combo.type === 'jokerPair') return combo; // 对王同理：王无点数可改，答疑不会对其发动（防御）
  if (combo.type === 'gap') return combo; // 翻面接：多点数牌型无单一判定点数可改，答疑不会对其发动（防御）
  if (combo.type === 'single') return { ...combo, rank, label: rankLabel(rank) };
  if (combo.type === 'pair') return { ...combo, rank, label: `对${rankLabel(rank)}` };
  if (combo.type === 'bomb') return { ...combo, rank, label: `炸弹 ${combo.length}×${rankLabel(rank)}` };
  const span = combo.type === 'straight' ? combo.length : combo.length / 2;
  const start = rev ? rank - span + 1 : rank; // 倒序 rank = 最高点，窗口起点 = 最高点 − 长度 + 1
  const windowRanks = Array.from({ length: span }, (_, i) => (start + i) as Rank);
  const label =
    combo.type === 'straight'
      ? `顺子 ${windowRanks.map(rankLabel).join('-')}`
      : `连对 ${windowRanks.map((r) => `${rankLabel(r)}${rankLabel(r)}`).join('')}`;
  return { ...combo, rank, label };
}

// ---------- listPlayable ----------

/**
 * 枚举手牌当前可出的所有组合（候选间互斥，王可被重复计入不同候选）。
 * rev = 倒序；留 X 禁止收尾：打出后手牌清空的单/对（正序 2 / 倒序 3）直接排除。
 * allowSoloJoker = 单王单独打出候选（橐驼诅咒）。
 * 跟牌枚举含炸弹（2026-10-06：炸弹炸一切非炸弹桌面——狂吠/插队/吐饼限制/自动过等
 * 依赖此枚举的判断此前会漏掉「只剩炸弹可压」的情况）。
 */
export function listPlayable(
  hand: readonly Card[],
  table: Combo | null,
  cfg: RuleConfig,
  rev = false,
  allowSoloJoker = false,
  liu2Exempt = false, // 留 2 禁止收尾豁免（辛歼【神秘】）：单 2/对 2（倒序单 3/对 3）可打完手牌
  wildIds?: ReadonlySet<number> // 视作王的牌（党委【闪击】）
): Combo[] {
  const info = analyzeHand(hand, wildIds);
  const out =
    table === null
      ? listLeading(info, cfg, rev, allowSoloJoker, wildIds)
      : listFollowing(info, table, cfg, rev, allowSoloJoker, wildIds);
  const finishRank = rev ? RANK_3 : RANK_2;
  return out.filter(
    (c) =>
      liu2Exempt ||
      !(c.cards.length === hand.length && (c.type === 'single' || c.type === 'pair') && c.rank === finishRank)
  );
}

function singleOf(c: Card): Combo {
  const r = c.rank as Rank;
  return buildCombo('single', [c], r, [{ cardId: c.id, rank: r }], rankLabel(r));
}

/** 单王（橐驼诅咒）：rank 编码 16（高于 2），正倒序都压一切单张、只有炸弹能压 */
function soloJokerOf(c: Card): Combo {
  return buildCombo('singleJoker', [c], 16 as Rank, [{ cardId: c.id, rank: 16 as Rank }], '王');
}

/** 对王（橐驼诅咒）：rank 编码 16，压一切对子（正序含对 2、倒序含对 3），只有炸弹能压 */
function jokerPairOf(cards: Card[]): Combo {
  return buildCombo('jokerPair', cards, 16 as Rank, cards.map((c) => ({ cardId: c.id, rank: 16 as Rank })), '对王');
}

function pairOf(cards: Card[], rank: Rank): Combo {
  return buildCombo('pair', cards, rank, cards.map((c) => ({ cardId: c.id, rank })), `对${rankLabel(rank)}`);
}

function bombOf(realCards: Card[], jokers: Card[], rank: Rank, len: number): Combo {
  const cards = [...realCards.slice(0, Math.min(realCards.length, len)), ...jokers.slice(0, Math.max(0, len - realCards.length))];
  return buildCombo('bomb', cards, rank, cards.map((c) => ({ cardId: c.id, rank })), `炸弹 ${len}×${rankLabel(rank)}`);
}

/** 全部炸弹候选（各点数 × 张数 minSize~maxLen）——炸弹炸一切非炸弹桌面（2026-10-06：跟牌枚举补炸弹） */
function allBombCombos(info: HandInfo, cfg: RuleConfig): Combo[] {
  const out: Combo[] = [];
  for (const [r, cs] of info.realByRank) {
    const maxLen = Math.min(cs.length + info.totalJokers, cfg.bomb.maxSize);
    for (let len = cfg.bomb.minSize; len <= maxLen; len++) out.push(bombOf(cs, info.jokers, r, len));
  }
  return out;
}

/** 窗口点数（展示序）：正序 [s..s+len-1] 升序；倒序 [s..s-len+1] 降序（s = 最高点） */
function windowRanksOf(s: number, len: number, rev: boolean): Rank[] {
  const out: Rank[] = [];
  for (let i = 0; i < len; i++) out.push((rev ? s - i : s + i) as Rank);
  return out;
}

function straightOf(s: number, len: number, info: HandInfo, rev: boolean): Combo {
  const windowRanks = windowRanksOf(s, len, rev);
  const cards: Card[] = [];
  const resolved: { cardId: number; rank: Rank }[] = [];
  let ji = 0;
  for (const r of windowRanks) {
    const real = info.realByRank.get(r);
    if (real && real.length > 0) {
      cards.push(real[0]!);
      resolved.push({ cardId: real[0]!.id, rank: r });
    } else {
      const j = info.jokers[ji++]!;
      cards.push(j);
      resolved.push({ cardId: j.id, rank: r });
    }
  }
  return buildCombo('straight', cards, s as Rank, resolved, `顺子 ${windowRanks.map(rankLabel).join('-')}`);
}

function windowExcluded(s: number, len: number, exclude: number[], rev: boolean): boolean {
  for (const r of windowRanksOf(s, len, rev)) if (exclude.includes(r)) return true;
  return false;
}

function straightMissing(s: number, len: number, info: HandInfo, rev: boolean): number {
  let missing = 0;
  for (const r of windowRanksOf(s, len, rev)) {
    const cs = info.realByRank.get(r);
    if (!cs || cs.length === 0) missing++;
  }
  return missing;
}

function consecutivePairsOf(s: number, pairs: number, info: HandInfo, rev: boolean): Combo {
  const windowRanks = windowRanksOf(s, pairs, rev);
  const cards: Card[] = [];
  const resolved: { cardId: number; rank: Rank }[] = [];
  let ji = 0;
  for (const r of windowRanks) {
    const have = info.realByRank.get(r) ?? [];
    for (const c of have) {
      cards.push(c);
      resolved.push({ cardId: c.id, rank: r });
    }
    for (let k = 0; k < 2 - have.length; k++) {
      const j = info.jokers[ji++]!;
      cards.push(j);
      resolved.push({ cardId: j.id, rank: r });
    }
  }
  return buildCombo(
    'consecutivePairs',
    cards,
    s as Rank,
    resolved,
    `连对 ${windowRanks.map((r) => `${rankLabel(r)}${rankLabel(r)}`).join('')}`
  );
}

function cpMissing(s: number, pairs: number, info: HandInfo, rev: boolean): number {
  let missing = 0;
  for (const r of windowRanksOf(s, pairs, rev)) missing += Math.max(0, 2 - (info.realByRank.get(r)?.length ?? 0));
  return missing;
}

/** 枚举出的候选必须能被解析器回验为同一规范形（王牌歧义下与解析器保持一致） */
function verified(
  combo: Combo,
  cfg: RuleConfig,
  rev: boolean,
  allowSoloJoker: boolean,
  wildIds?: ReadonlySet<number>
): Combo | null {
  const re = parseCombo(combo.cards, cfg, rev, allowSoloJoker, wildIds);
  if (re === null || comboKey(re) !== comboKey(combo)) return null;
  return combo;
}

function listLeading(
  info: HandInfo,
  cfg: RuleConfig,
  rev: boolean,
  allowSoloJoker: boolean,
  wildIds?: ReadonlySet<number>
): Combo[] {
  const out: Combo[] = [];
  const ranks = [...info.realByRank.keys()].sort((a, b) => a - b);

  // 单张
  for (const r of ranks) out.push(singleOf(info.realByRank.get(r)![0]!));
  // 单王（诅咒：每张王都可单独起牌）
  if (allowSoloJoker) for (const j of info.jokers) out.push(soloJokerOf(j));
  // 对王（诅咒：双王可同时打出，压一切对子）
  if (allowSoloJoker && info.jokers.length >= 2) out.push(jokerPairOf(info.jokers.slice(0, 2)));
  // 对子
  for (const r of ranks) {
    const cs = info.realByRank.get(r)!;
    if (cs.length >= 2) out.push(pairOf(cs.slice(0, 2), r));
    else if (cs.length === 1 && info.totalJokers >= 1 && cfg.jokers.completePair)
      out.push(pairOf([cs[0]!, info.jokers[0]!], r));
  }
  // 炸弹（3 张起）
  for (const r of ranks) {
    const c = info.realByRank.get(r)!.length;
    const maxLen = Math.min(c + info.totalJokers, cfg.bomb.maxSize);
    for (let len = cfg.bomb.minSize; len <= maxLen; len++) {
      out.push(bombOf(info.realByRank.get(r)!, info.jokers, r, len));
    }
  }
  // 顺子（倒序：s = 最高点，窗口 [s−len+1 .. s] 不越界且不含 2）
  for (let len = cfg.straight.minLength; len <= cfg.straight.maxLength; len++) {
    const lo = rev ? RANK_3 + len - 1 : RANK_3;
    const hi = rev ? RANK_A : RANK_A - len + 1;
    for (let s = lo; s <= hi; s++) {
      if (windowExcluded(s, len, cfg.straight.exclude, rev)) continue;
      if (straightMissing(s, len, info, rev) <= info.totalJokers) out.push(straightOf(s, len, info, rev));
    }
  }
  // 连对（倒序：s = 最高点）
  for (let p = cfg.consecutivePairs.minPairs; p <= cfg.consecutivePairs.maxPairs; p++) {
    const lo = rev ? RANK_3 + p - 1 : RANK_3;
    const hi = rev ? RANK_A : RANK_A - p + 1;
    for (let s = lo; s <= hi; s++) {
      if (windowExcluded(s, p, cfg.consecutivePairs.exclude, rev)) continue;
      if (cpMissing(s, p, info, rev) <= info.totalJokers) out.push(consecutivePairsOf(s, p, info, rev));
    }
  }
  return out.filter((c) => verified(c, cfg, rev, allowSoloJoker, wildIds) !== null);
}

function listFollowing(
  info: HandInfo,
  table: Combo,
  cfg: RuleConfig,
  rev: boolean,
  allowSoloJoker: boolean,
  wildIds?: ReadonlySet<number>
): Combo[] {
  const out: Combo[] = [];
  const ranks = [...info.realByRank.keys()].sort((a, b) => a - b);
  // 单王（诅咒）：压一切单张（含 2/3），正倒序一致
  if (allowSoloJoker && table.type === 'single') for (const j of info.jokers) out.push(soloJokerOf(j));
  // 对王（诅咒）：压一切对子（含对 2/对 3），正倒序一致
  if (allowSoloJoker && table.type === 'pair' && info.jokers.length >= 2) out.push(jokerPairOf(info.jokers.slice(0, 2)));

  if (table.type === 'singleJoker' || table.type === 'jokerPair' || table.type === 'gap') {
    // 只有炸弹能压王/对王（诅咒）与翻面接（端庄）：任意炸弹均可（无 length/rank 可比，不走炸弹比较分支）
    out.push(...allBombCombos(info, cfg));
    return out.filter((c) => verified(c, cfg, rev, allowSoloJoker, wildIds) !== null);
  }

  if (table.type === 'bomb') {
    for (const r of ranks) {
      const cs = info.realByRank.get(r)!;
      const maxLen = Math.min(cs.length + info.totalJokers, cfg.bomb.maxSize);
      // 更长：任何点数都能压
      for (let len = table.length + 1; len <= maxLen; len++) out.push(bombOf(cs, info.jokers, r, len));
      // 同长：点数更高（倒序比点反转）
      const higher = rev ? r < table.rank : r > table.rank;
      if (higher && table.length >= cfg.bomb.minSize && table.length <= maxLen)
        out.push(bombOf(cs, info.jokers, r, table.length));
    }
    return out.filter((c) => verified(c, cfg, rev, allowSoloJoker, wildIds) !== null);
  }

  if (table.type === 'single') {
    if (rev) {
      const minusOne = (table.rank - 1) as Rank;
      if (minusOne >= RANK_3 && info.realByRank.has(minusOne)) out.push(singleOf(info.realByRank.get(minusOne)![0]!));
      if (table.rank !== RANK_3 && cfg.follow.singlePair.twoBeatsAll && info.realByRank.has(RANK_3))
        out.push(singleOf(info.realByRank.get(RANK_3)![0]!));
    } else {
      const plusOne = (table.rank + 1) as Rank;
      if (plusOne <= RANK_A && info.realByRank.has(plusOne)) out.push(singleOf(info.realByRank.get(plusOne)![0]!));
      if (table.rank !== RANK_2 && cfg.follow.singlePair.twoBeatsAll && info.realByRank.has(RANK_2))
        out.push(singleOf(info.realByRank.get(RANK_2)![0]!));
    }
    out.push(...allBombCombos(info, cfg)); // 炸弹炸一切非炸弹桌面
    return out.filter((c) => verified(c, cfg, rev, allowSoloJoker, wildIds) !== null);
  }

  if (table.type === 'pair') {
    if (rev) {
      const minusOne = (table.rank - 1) as Rank;
      if (minusOne >= RANK_3) {
        const cs = info.realByRank.get(minusOne);
        if (cs && cs.length >= 2) out.push(pairOf(cs.slice(0, 2), minusOne));
        else if (cs && cs.length === 1 && info.totalJokers >= 1 && cfg.jokers.completePair)
          out.push(pairOf([cs[0]!, info.jokers[0]!], minusOne));
      }
      if (table.rank !== RANK_3 && cfg.follow.singlePair.twoBeatsAll) {
        const threes = info.realByRank.get(RANK_3);
        if (threes && threes.length >= 2) out.push(pairOf(threes.slice(0, 2), RANK_3));
        else if (threes && threes.length === 1 && info.totalJokers >= 1 && cfg.jokers.completePair)
          out.push(pairOf([threes[0]!, info.jokers[0]!], RANK_3));
      }
    } else {
      const plusOne = (table.rank + 1) as Rank;
      if (plusOne <= RANK_A) {
        const cs = info.realByRank.get(plusOne);
        if (cs && cs.length >= 2) out.push(pairOf(cs.slice(0, 2), plusOne));
        else if (cs && cs.length === 1 && info.totalJokers >= 1 && cfg.jokers.completePair)
          out.push(pairOf([cs[0]!, info.jokers[0]!], plusOne));
      }
      if (table.rank !== RANK_2 && cfg.follow.singlePair.twoBeatsAll) {
        const twos = info.realByRank.get(RANK_2);
        if (twos && twos.length >= 2) out.push(pairOf(twos.slice(0, 2), RANK_2));
        else if (twos && twos.length === 1 && info.totalJokers >= 1 && cfg.jokers.completePair)
          out.push(pairOf([twos[0]!, info.jokers[0]!], RANK_2));
      }
    }
    out.push(...allBombCombos(info, cfg)); // 炸弹炸一切非炸弹桌面
    return out.filter((c) => verified(c, cfg, rev, allowSoloJoker, wildIds) !== null);
  }

  if (table.type === 'straight') {
    const len = table.length;
    // 起点必须落在上家窗口内（正序 = 最低点、倒序 = 最高点，公式相同）
    const windowEnd = table.rank + len - 1;
    const maxStart = Math.min(windowEnd, rev ? RANK_A : RANK_A - len + 1);
    for (let s = table.rank + 1; s <= maxStart; s++) {
      if (windowExcluded(s, len, cfg.straight.exclude, rev)) continue;
      if (straightMissing(s, len, info, rev) <= info.totalJokers) out.push(straightOf(s, len, info, rev));
    }
    out.push(...allBombCombos(info, cfg)); // 炸弹炸一切非炸弹桌面
    return out.filter((c) => verified(c, cfg, rev, allowSoloJoker, wildIds) !== null);
  }

  // consecutivePairs
  const pairs = table.length / 2;
  const windowEnd = table.rank + pairs - 1;
  const maxStart = Math.min(windowEnd, rev ? RANK_A : RANK_A - pairs + 1);
  for (let s = table.rank + 1; s <= maxStart; s++) {
    if (windowExcluded(s, pairs, cfg.consecutivePairs.exclude, rev)) continue;
    if (cpMissing(s, pairs, info, rev) <= info.totalJokers) out.push(consecutivePairsOf(s, pairs, info, rev));
  }
  out.push(...allBombCombos(info, cfg)); // 炸弹炸一切非炸弹桌面
  return out.filter((c) => verified(c, cfg, rev, allowSoloJoker, wildIds) !== null);
}

// ---------- 端庄（轴承）：翻面接牌 ----------

export type FlipResponse =
  | { ok: true; combo: Combo; pressedKind: 'top' | 'prev' }
  | { ok: false; reason: string };

/**
 * 端庄翻面接牌校验（轴承；纯函数，服务端判定与客户端预览共用）。
 * - 桌面只有一张牌（情况一）：翻掉整手 → 接上一手的牌（按正常管牌规则；前面只有这一手则无法发动）。
 * - 桌面多张（情况二）：翻掉其中一张，剩余牌仍是合法牌型 → 按正常管牌规则接；剩余非法 →
 *   打后继（每张剩余牌按原牌型中所当点数 ±1：正序 +1、倒序 −1——倒序镜像，与「恰好小一级」等
 *   倒序规则同源（2026-10-04 用户最终确认）；王按所当点数，响应可用王补缺）或炸弹。
 *   后继接出的桌面（type 'gap'）只有炸弹能压。
 */
export function validateFlipResponse(
  table: Combo | null,
  prevTable: Combo | null,
  flippedCardId: number,
  cards: readonly Card[],
  cfg: RuleConfig,
  rev = false,
  allowSoloJoker = false
): FlipResponse {
  if (!table) return { ok: false, reason: '起牌时不能发动【端庄】（只能在响应时翻面）' };
  if (table.ddzKind === 'rocket') return { ok: false, reason: '王炸为最大牌型，无法翻面响应' };
  const flipped = table.cards.find((c) => c.id === flippedCardId);
  if (!flipped) return { ok: false, reason: '翻面的牌不在桌面上' };
  if (cards.length === 0) return { ok: false, reason: '请选择要出的牌' };
  if (table.cards.length === 1) {
    // 情况一：翻掉整手单张，接上一手的牌（按正常管牌规则）
    if (!prevTable) return { ok: false, reason: '前面只有这一手牌，无法发动【端庄】' };
    const combo = parseCombo(cards, cfg, rev, allowSoloJoker);
    if (!combo) return { ok: false, reason: '这不是合法牌型（王不能单独打出）' };
    if (!canBeat(combo, prevTable, cfg, rev)) return { ok: false, reason: '压不过上一手的牌' };
    return { ok: true, combo, pressedKind: 'prev' };
  }
  // 情况二：翻掉其中一张，剩余按规则响应
  const remainder = table.cards.filter((c) => c.id !== flippedCardId);
  const remainderCombo = parseCombo(remainder, cfg, rev, true); // 剩余单王/对王视为王类牌型（只有炸弹能压）
  const combo = parseCombo(cards, cfg, rev, allowSoloJoker);
  if (remainderCombo) {
    if (!combo) return { ok: false, reason: '这不是合法牌型（王不能单独打出）' };
    if (!canBeat(combo, remainderCombo, cfg, rev)) return { ok: false, reason: '压不过翻面后剩余的牌' };
    return { ok: true, combo, pressedKind: 'top' };
  }
  // 剩余非法：炸弹照常炸一切；否则后继接牌（每张剩余牌按原牌型中所当点数 ±1：正序 +1、倒序 −1）
  // 后继响应本身不是合法牌型——如剩 35 接 46——不能先按合法牌型卡掉
  if (combo?.type === 'bomb') return { ok: true, combo, pressedKind: 'top' };
  if (cards.length !== remainder.length)
    return { ok: false, reason: '剩余不是合法牌型：只能打后继（每张点数 ±1，王可补缺）或炸弹' };
  const resolvedOf = new Map(table.resolved.map((r) => [r.cardId, r.rank]));
  const successorRanks: number[] = [];
  for (const c of remainder) {
    const r = (resolvedOf.get(c.id) ?? c.rank) as number;
    const s = rev ? r - 1 : r + 1;
    if (s < RANK_3 || s > RANK_2) return { ok: false, reason: '翻面后无法后继接牌（只有炸弹能压）' };
    successorRanks.push(s);
  }
  const need = [...successorRanks].sort((a, b) => a - b);
  let jokers = 0;
  for (const c of cards) {
    if (isJoker(c)) {
      jokers++;
      continue;
    }
    const i = need.indexOf(c.rank);
    if (i < 0) return { ok: false, reason: '后继接牌点数不对（正序 +1、倒序 −1，王可补缺）' };
    need.splice(i, 1);
  }
  if (need.length !== jokers) return { ok: false, reason: '后继接牌点数不对（正序 +1、倒序 −1，王可补缺）' };
  // 构造后继牌型：真牌记实际点数，王按剩余未命中的后继点数逐个分配（确定性：按牌 id 序）
  const assigned = [...need].sort((a, b) => a - b);
  const sorted = [...cards].sort((a, b) => a.id - b.id);
  let ji = 0;
  const resolved = sorted.map((c) => ({
    cardId: c.id,
    rank: isJoker(c) ? (assigned[ji++]! as Rank) : (c.rank as Rank),
  }));
  const maxRank = Math.max(...resolved.map((r) => r.rank));
  const label = `翻面接 ${resolved.map((r) => rankLabel(r.rank)).join('')}`;
  return {
    ok: true,
    combo: buildCombo('gap', sorted, maxRank as Rank, resolved, label),
    pressedKind: 'top',
  };
}


/** 提取一手桌面牌逐张的判定点数列表（用于界·柱神【巨能柱】逐张差 0/1 响应） */
function tableTargetRanks(table: Combo, rev: boolean): number[] | null {
  if (table.type === 'singleJoker' || table.type === 'jokerPair' || table.ddzKind === 'rocket') return null;
  const effLen = Math.max(table.length, table.cards.length);
  if (table.resolved.length === effLen) {
    return table.resolved.map((r) => r.rank);
  }
  if (table.type === 'single' || table.type === 'pair' || table.type === 'bomb') {
    return Array.from({ length: table.length }, () => Math.round(table.rank));
  }
  if (table.type === 'straight') {
    const start = rev ? table.rank - table.length + 1 : table.rank;
    return Array.from({ length: table.length }, (_, i) => start + i);
  }
  if (table.type === 'consecutivePairs') {
    const span = table.length / 2;
    const start = rev ? table.rank - span + 1 : table.rank;
    const out: number[] = [];
    for (let i = 0; i < span; i++) out.push(start + i, start + i);
    return out;
  }
  return null;
}

/**
 * 界·柱神【巨能柱】逐张响应匹配：
 * 当对方出牌张数 ≥2 时，判定选出的等张手牌（至少 1 张真牌，王可自由补位）
 * 能否与对方每张牌的判定点数一一配对：每张可用相差 0 或 1 的牌响应，也可用 2（倒序用 3）响应任意单张。
 * 成功返回每张牌的解析点数数组；失败返回 null。
 */
export function matchElementwiseDiff1(
  cards: readonly Card[],
  table: Combo | null,
  rev = false,
): { cardId: number; rank: Rank }[] | null {
  if (!table) return null;
  const effLen = Math.max(table.length, table.cards.length);
  if (effLen < 2 || cards.length !== effLen) return null;
  const targets = tableTargetRanks(table, rev);
  if (!targets || targets.length !== cards.length) return null;

  const superRank = rev ? RANK_3 : RANK_2;
  const normalReals = cards.filter((c) => !isJoker(c) && c.rank !== superRank).sort((a, b) => a.rank - b.rank);
  const superReals = cards.filter((c) => !isJoker(c) && c.rank === superRank);
  const jokers = cards.filter((c) => isJoker(c));
  if (normalReals.length + superReals.length === 0) return null;

  const sortedTargets = [...targets].sort((a, b) => a - b);
  let ti = 0;
  const unmatchedTargets: number[] = [];
  const resolved: { cardId: number; rank: Rank }[] = [];

  for (const r of normalReals) {
    while (ti < sortedTargets.length && sortedTargets[ti]! < r.rank - 1) {
      unmatchedTargets.push(sortedTargets[ti]!);
      ti++;
    }
    if (ti < sortedTargets.length && sortedTargets[ti]! <= r.rank + 1) {
      resolved.push({ cardId: r.id, rank: r.rank as Rank });
      ti++;
    } else {
      return null;
    }
  }
  while (ti < sortedTargets.length) {
    unmatchedTargets.push(sortedTargets[ti]!);
    ti++;
  }
  if (unmatchedTargets.length !== superReals.length + jokers.length) return null;
  // 2（倒序 3）可压任意单张，保留自身点数
  for (const s of superReals) {
    resolved.push({ cardId: s.id, rank: superRank });
  }
  // 王补剩余空位，取所补目标点数
  for (let i = 0; i < jokers.length; i++) {
    resolved.push({ cardId: jokers[i]!.id, rank: unmatchedTargets[superReals.length + i]! as Rank });
  }
  return resolved;
}

/**
 * 界·柱神【巨能柱】组合构造：
 * 当选牌满足逐张差 0/1 响应桌面（table.length ≥ 2）时：
 * - 若选牌本身构成合法标准牌型，返回该标准牌型；
 * - 否则构造成引擎已有的 `type: 'gap'` 散牌组合（方案 A：后续仅炸弹或特殊技能可压）。
 */
export function elmySplitResponseCombo(
  cards: readonly Card[],
  table: Combo | null,
  cfg: RuleConfig,
  rev = false,
  allowSoloJoker = false,
): Combo | null {
  if (table?.ddzKind === 'rocket') return null;
  const resolved = matchElementwiseDiff1(cards, table, rev);
  if (!resolved) return null;
  const std = parseCombo(cards, cfg, rev, allowSoloJoker);
  if (std) return std;

  const rankOf = (id: number) => resolved.find((r) => r.cardId === id)!.rank;
  const sorted = [...cards].sort((a, b) => rankOf(a.id) - rankOf(b.id));
  const sortedResolved = sorted.map((c) => ({ cardId: c.id, rank: rankOf(c.id) }));
  const maxRank = Math.max(...sortedResolved.map((r) => r.rank));
  const label = `散牌 ${sortedResolved.map((r) => rankLabel(r.rank)).join('·')}`;
  return buildCombo('gap', sorted, maxRank as Rank, sortedResolved, label);
}

/** 从手牌中快速寻找一组满足【巨能柱】逐张差 0/1 响应的组合（供 autoPass / playableOf 判定用） */
export function findOneElmySplitCombo(
  hand: readonly Card[],
  table: Combo | null,
  cfg: RuleConfig,
  rev = false,
  allowSoloJoker = false,
): Combo | null {
  if (!table) return null;
  const effLen = Math.max(table.length, table.cards.length);
  if (effLen < 2 || hand.length < effLen) return null;
  const targets = tableTargetRanks(table, rev);
  if (!targets) return null;

  const superRank = rev ? RANK_3 : RANK_2;
  const sortedTargets = [...targets].sort((a, b) => a - b);
  const availNormal = hand.filter((c) => !isJoker(c) && c.rank !== superRank).sort((a, b) => a.rank - b.rank);
  const availSuper = hand.filter((c) => !isJoker(c) && c.rank === superRank);
  const availJokers = hand.filter((c) => isJoker(c));
  const usedRealIds = new Set<number>();
  const picked: Card[] = [];
  let superUsed = 0;
  let jokerUsed = 0;

  for (const t of sortedTargets) {
    const match = availNormal.find((c) => !usedRealIds.has(c.id) && Math.abs(c.rank - t) <= 1);
    if (match) {
      usedRealIds.add(match.id);
      picked.push(match);
    } else if (superUsed < availSuper.length) {
      const s = availSuper[superUsed++]!;
      usedRealIds.add(s.id);
      picked.push(s);
    } else if (jokerUsed < availJokers.length) {
      picked.push(availJokers[jokerUsed++]!);
    } else {
      return null;
    }
  }
  if (usedRealIds.size === 0) return null;
  return elmySplitResponseCombo(picked, table, cfg, rev, allowSoloJoker);
}


/** 小花【博识】：计算本回合场上出现的牌面点数（A=1..K=13）所能形成的最长等比数列项数。
 *  公比允许 q = 1（相同点数重复），也允许任意正有理公比（如 1,2,4,8 / 2,4,8 / 3,6,12 / 1,3,9 / 4,6,9）。 */
export function findMaxGeometricSeqLength(points: readonly number[]): number {
  const valid = points.filter((v) => Number.isInteger(v) && v >= 1 && v <= 13);
  if (valid.length === 0) return 0;

  const freq = new Map<number, number>();
  for (const v of valid) freq.set(v, (freq.get(v) ?? 0) + 1);

  // 1. 公比 q = 1：同一点数最多出现次数
  let best = 1;
  for (const cnt of freq.values()) {
    if (cnt > best) best = cnt;
  }

  // 2. 公比 q > 1（严格递增即等价覆盖严格递减）：精确有理公比 p/q 延伸
  const uniq = [...freq.keys()].sort((a, b) => a - b);
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  for (let i = 0; i < uniq.length; i++) {
    const a = uniq[i]!;
    for (let j = i + 1; j < uniq.length; j++) {
      const b = uniq[j]!;
      const g = gcd(a, b);
      const stepDiv = a / g;
      const stepMul = b / g;
      let len = 2;
      let cur = b;
      while (cur % stepDiv === 0) {
        const next = (cur / stepDiv) * stepMul;
        if (next > 13 || !freq.has(next)) break;
        len++;
        cur = next;
      }
      if (len > best) best = len;
    }
  }
  return best;
}

/** 小花【鬼才】：校验 cards 能否与桌面牌一一配对（每张牌面点数为对应桌面牌点数的约数或倍数；王可匹配任意牌）。
 *  成功时返回逐张 resolved 列表，否则返回 null。 */
export function matchGuiCaiDivisorMultiple(
  cards: readonly Card[],
  table: Combo | null,
): { cardId: number; rank: Rank }[] | null {
  if (!table || cards.length !== table.length || cards.length === 0) return null;
  if (table.type === 'singleJoker' || table.type === 'jokerPair' || table.ddzKind === 'rocket') return null;
  const targets = table.resolved.map((r) => ({ rank: r.rank, pt: pointValue(r.rank) }));
  if (targets.length !== cards.length) return null;

  const n = cards.length;
  const canMatch = (ci: number, ti: number): boolean => {
    const c = cards[ci]!;
    if (isJoker(c)) return true;
    const cp = pointValue(c.rank);
    const tp = targets[ti]!.pt;
    return cp % tp === 0 || tp % cp === 0;
  };

  // 二分图最大匹配（DFS 增广路）
  const matchTarget = new Array<number>(n).fill(-1);
  const dfs = (ci: number, visited: boolean[]): boolean => {
    for (let ti = 0; ti < n; ti++) {
      if (visited[ti] || !canMatch(ci, ti)) continue;
      visited[ti] = true;
      if (matchTarget[ti] === -1 || dfs(matchTarget[ti]!, visited)) {
        matchTarget[ti] = ci;
        return true;
      }
    }
    return false;
  };

  for (let ci = 0; ci < n; ci++) {
    if (!dfs(ci, new Array<boolean>(n).fill(false))) return null;
  }

  const assignedTarget = new Array<number>(n).fill(-1);
  for (let ti = 0; ti < n; ti++) assignedTarget[matchTarget[ti]!] = ti;

  return cards.map((c, ci) => ({
    cardId: c.id,
    rank: isJoker(c) ? targets[assignedTarget[ci]!]!.rank : (c.rank as Rank),
  }));
}

/** 小花【鬼才】：把满足逐张约数/倍数匹配的牌解析为 Combo（自身合法用标准牌型，否则按 gap 散牌上桌） */
export function guiCaiResponseCombo(
  cards: readonly Card[],
  table: Combo | null,
  cfg: RuleConfig,
  rev = false,
  allowSoloJoker = false,
): Combo | null {
  const resolved = matchGuiCaiDivisorMultiple(cards, table);
  if (!resolved) return null;
  const std = parseCombo(cards, cfg, rev, allowSoloJoker);
  if (std) return std;

  const rankOf = (id: number) => resolved.find((r) => r.cardId === id)!.rank;
  const sorted = [...cards].sort((a, b) => rankOf(a.id) - rankOf(b.id));
  const sortedResolved = sorted.map((c) => ({ cardId: c.id, rank: rankOf(c.id) }));
  const maxRank = Math.max(...sortedResolved.map((r) => r.rank));
  const label = `鬼才 ${sortedResolved.map((r) => rankLabel(r.rank)).join('·')}`;
  return buildCombo('gap', sorted, maxRank as Rank, sortedResolved, label);
}

/** 小花【鬼才】：从手牌中快速寻找一组满足逐张约数/倍数匹配的组合（供 playableOf / autoPass 判定用） */
export function findOneGuiCaiCombo(
  hand: readonly Card[],
  table: Combo | null,
  cfg: RuleConfig,
  rev = false,
  allowSoloJoker = false,
): Combo | null {
  if (!table || hand.length < table.length || table.length === 0) return null;
  if (table.type === 'singleJoker' || table.type === 'jokerPair' || table.ddzKind === 'rocket') return null;
  const targets = table.resolved.map((r) => pointValue(r.rank));
  const m = targets.length;
  const h = hand.length;

  const canMatch = (hi: number, ti: number): boolean => {
    const c = hand[hi]!;
    if (isJoker(c)) return true;
    const cp = pointValue(c.rank);
    const tp = targets[ti]!;
    return cp % tp === 0 || tp % cp === 0;
  };

  // 左部 = 桌面 m 个目标，右部 = 手牌 h 张，找大小为 m 的完美匹配
  const matchHand = new Array<number>(h).fill(-1);
  const dfs = (ti: number, visited: boolean[]): boolean => {
    for (let hi = 0; hi < h; hi++) {
      if (visited[hi] || !canMatch(hi, ti)) continue;
      visited[hi] = true;
      if (matchHand[hi] === -1 || dfs(matchHand[hi]!, visited)) {
        matchHand[hi] = ti;
        return true;
      }
    }
    return false;
  };

  for (let ti = 0; ti < m; ti++) {
    if (!dfs(ti, new Array<boolean>(h).fill(false))) return null;
  }

  const picked: Card[] = [];
  for (let hi = 0; hi < h; hi++) {
    if (matchHand[hi] !== -1) picked.push(hand[hi]!);
  }
  return guiCaiResponseCombo(picked, table, cfg, rev, allowSoloJoker);
}


/**
 * 神阿毛【AH！NO】：UNO 单牌响应校验
 * - 手中打王（Wild）可响应任意桌面单牌（随后由神阿毛指定花色）；
 * - 若桌面为神阿毛自己打出的三张及以上手牌（allowMultiSuitMatch=true），可用与其中任意一张花色相同的单牌（或王）衔接；
 * - 若当前桌面单王已被指定花色（tableUnoSuit），非王牌须匹配该指定花色；
 * - 若当前桌面为未指定花色的单王（他人打出或起牌翻出），按王的颜色（小王 ♠/♣、大王 ♥/♦）匹配花色；
 * - 其余桌面单牌按同花色或同点数匹配。
 */
export function isUnoSingleBeat(
  card: Card,
  table: Combo | null,
  tableUnoSuit?: number | null,
  allowMultiSuitMatch = false,
  yinYang = false,
): boolean {
  if (!table) return true;
  if (table.type !== 'single' && table.type !== 'singleJoker') {
    if (!allowMultiSuitMatch || table.length < 3) return false;
    if (isJoker(card)) return true;
    if (table.suitless) return false;
    const cSuits = suitChoices(card, yinYang);
    return table.cards.some((tc) => suitChoices(tc, yinYang).some((s) => cSuits.includes(s)));
  }
  if (isJoker(card)) return true;
  if (tableUnoSuit !== undefined && tableUnoSuit !== null) {
    const targetSuit = yinYang ? (tableUnoSuit === 1 || tableUnoSuit === 3 ? 1 : 0) : tableUnoSuit;
    return suitChoices(card, yinYang).includes(targetSuit);
  }
  const top = table.cards[0];
  if (table.suitless) {
    return card.rank === table.rank;
  }
  if (!top) return true;
  if (table.type === 'singleJoker' || isJoker(top)) {
    const cSuits = suitChoices(card, yinYang);
    return suitChoices(top, yinYang).some((s) => cSuits.includes(s));
  }
  const sameSuit = suitChoices(card, yinYang).some((s) => suitChoices(top, yinYang).includes(s));
  return sameSuit || card.rank === table.rank;
}

/** 神阿毛【AH！NO】单王指定花色：打出的牌中须包含至少一张该花色牌（王按颜色算花色；支持老刘【阴阳】2 花色） */
export function cardMatchesUnoForcedSuit(cards: readonly Card[], forcedSuit: number, yinYang = false): boolean {
  const targetSuit = yinYang ? (forcedSuit === 1 || forcedSuit === 3 ? 1 : 0) : forcedSuit;
  return cards.some((c) => suitChoices(c, yinYang).includes(targetSuit));
}

/** 谋·小花牌面点数：A=1, 2=2..Q=12, K=13，大小王计 14 */
export function mouXiaoHuaPoint(card: Card): number {
  return isJoker(card) ? 14 : pointValue(card.rank);
}

/** 精确有理数 24 点验算（支持 2~5 个数，+ − × ÷ 与任意括号，零浮点误差） */
export function canMake24(points: readonly number[]): boolean {
  if (points.length < 2 || points.length > 5) return false;
  type Frac = [number, number]; // [num, den], den > 0
  const gcd = (a: number, b: number): number => {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x || 1;
  };
  const norm = (n: number, d: number): Frac => {
    if (d < 0) {
      n = -n;
      d = -d;
    }
    if (n === 0) return [0, 1];
    const g = gcd(n, d);
    return [n / g, d / g];
  };

  const dfs = (list: Frac[]): boolean => {
    if (list.length === 1) {
      return list[0]![0] === 24 * list[0]![1];
    }
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [a, b] = list[i]!;
        const [c, d] = list[j]!;
        const rest: Frac[] = [];
        for (let k = 0; k < list.length; k++) {
          if (k !== i && k !== j) rest.push(list[k]!);
        }
        const candidates: Frac[] = [
          norm(a * d + c * b, b * d),
          norm(a * d - c * b, b * d),
          norm(c * b - a * d, b * d),
          norm(a * c, b * d),
        ];
        if (c !== 0) candidates.push(norm(a * d, b * c));
        if (a !== 0) candidates.push(norm(c * b, d * a));
        for (const cand of candidates) {
          rest.push(cand);
          if (dfs(rest)) return true;
          rest.pop();
        }
      }
    }
    return false;
  };

  return dfs(points.map((p) => [p, 1] as Frac));
}

/**
 * 谋·小花【博识】：响应单牌时，用 2~3 张手牌点数和 mod 13 恰好等于「恰好大一级」目标点数代替单牌打出。
 * - A=1, 2=2..Q=12, K=13（余 0 对应 K），大小王计 14；
 * - 仅响应单牌（起牌不适用、不可跨级凑 2/3；若桌面是 A 正序大一级为 2 则合法）；
 * - 上桌按目标单牌参与后续接牌（type='single', length=1, rank=targetRank），
 *   但保留实际实体牌与真实点数（cards / resolved），供轴承/界柱/玊/走读柱等对实际牌生效。
 */
export function mouXiaoHuaMod13Combo(cards: readonly Card[], table: Combo | null, rev = false): Combo | null {
  if (!table || table.type !== 'single') return null;
  if (cards.length < 2 || cards.length > 3) return null;
  if (!rev && table.rank >= RANK_2) return null;
  if (rev && table.rank <= RANK_3) return null;
  const targetRank = (rev ? table.rank - 1 : table.rank + 1) as Rank;
  const sum = cards.reduce((s, c) => s + mouXiaoHuaPoint(c), 0);
  const rem = sum % 13;
  const modPoint = rem === 0 ? 13 : rem;
  if (modPoint !== pointValue(targetRank)) return null;
  return {
    type: 'single',
    cards: [...cards],
    rank: targetRank,
    length: 1,
    resolved: cards.map((c) => ({ cardId: c.id, rank: isRank(c.rank) ? c.rank : targetRank })),
    label: `博识单${rankLabel(targetRank)}`,
  };
}

/** 谋·小花【博识】：从手牌中快速寻找一组满足 mod 13 的 2~3 张响应组合（供 playableOf / autoPass / 追思用） */
export function findOneMouXiaoHuaMod13Combo(
  hand: readonly Card[],
  table: Combo | null,
  rev = false,
  liu2Exempt = false,
): Combo | null {
  if (!table || table.type !== 'single' || hand.length < 2) return null;
  if (!rev && table.rank >= RANK_2) return null;
  if (rev && table.rank <= RANK_3) return null;
  const targetRank = (rev ? table.rank - 1 : table.rank + 1) as Rank;
  const targetPt = pointValue(targetRank);
  const isSpecialFinish = (cnt: number) =>
    !liu2Exempt && cnt === hand.length && targetRank === (rev ? RANK_3 : RANK_2);

  // 2 张组合
  if (!isSpecialFinish(2)) {
    for (let i = 0; i < hand.length; i++) {
      const pi = mouXiaoHuaPoint(hand[i]!);
      for (let j = i + 1; j < hand.length; j++) {
        const rem = (pi + mouXiaoHuaPoint(hand[j]!)) % 13;
        if ((rem === 0 ? 13 : rem) === targetPt) {
          return mouXiaoHuaMod13Combo([hand[i]!, hand[j]!], table, rev);
        }
      }
    }
  }
  // 3 张组合
  if (hand.length >= 3 && !isSpecialFinish(3)) {
    for (let i = 0; i < hand.length; i++) {
      const pi = mouXiaoHuaPoint(hand[i]!);
      for (let j = i + 1; j < hand.length; j++) {
        const pij = pi + mouXiaoHuaPoint(hand[j]!);
        for (let k = j + 1; k < hand.length; k++) {
          const rem = (pij + mouXiaoHuaPoint(hand[k]!)) % 13;
          if ((rem === 0 ? 13 : rem) === targetPt) {
            return mouXiaoHuaMod13Combo([hand[i]!, hand[j]!, hand[k]!], table, rev);
          }
        }
      }
    }
  }
  return null;
}

/**
 * 现充（狄唙）：可以用单牌接对子（不含对王 jokerPair）。
 * 点数口径与单牌压单牌同构：
 * - 正序：恰好大 1 级（如单 6 压对 5、单 2 压对 A），且单 2 可压任意非 2 对子；
 * - 倒序：恰好小 1 级（如单 4 压对 5、单 3 压对 4），且单 3 可压任意非 3 对子。
 */
export function canSingleBeatPair(combo: Combo, table: Combo | null, _cfg: RuleConfig, reversed = false): boolean {
  if (!table || combo.type !== 'single' || table.type !== 'pair') return false;
  const topRank = reversed ? RANK_3 : RANK_2;
  if (table.rank === topRank) return false;
  if (combo.rank === topRank) return true;
  const step = reversed ? -1 : 1;
  return combo.rank === table.rank + step;
}

// ---------- 拙算（耿子）：完整斗地主出牌规则 ----------

/** 斗地主普通点数大小序（3..2，倒序时镜像反转：2 < A < ... < 4 < 3） */
function ddzRankOrder(rank: number, rev: boolean): number {
  if (rank === JOKER_BIG) return 101;
  if (rank === JOKER_SMALL) return 100;
  return rev ? 20 - rank : rank;
}

function ddzResolved(cards: readonly Card[]): { cardId: number; rank: Rank }[] {
  return cards.filter((c) => isRank(c.rank)).map((c) => ({ cardId: c.id, rank: c.rank as Rank }));
}

function ddzAllPairs(cards: readonly Card[]): boolean {
  if (cards.length === 0 || cards.length % 2 !== 0) return false;
  const counts = new Map<number, number>();
  for (const c of cards) {
    if (isJoker(c)) return false;
    counts.set(c.rank, (counts.get(c.rank) ?? 0) + 1);
  }
  for (const cnt of counts.values()) {
    if (cnt % 2 !== 0) return false;
  }
  return true;
}

/**
 * 耿子【拙算】斗地主牌型解析（王不当百搭，4 张起炸，光三非炸弹）：
 * 支持单张（含单小王/单大王）、对子、光三、三带一、三带二、顺子（≥5）、连对（≥3对）、
 * 飞机（不带/带单/带对，≥2 连续三张不含 2）、四带两单、四带两对、4 张及以上炸弹、王炸（小王+大王）。
 */
export function parseDdzCombo(cards: readonly Card[], rev = false): Combo | null {
  const n = cards.length;
  if (n === 0) return null;
  const sorted = [...cards].sort((a, b) => a.rank - b.rank || a.id - b.id);

  // 1. 单张（含单小王 / 单大王）
  if (n === 1) {
    const c = sorted[0]!;
    if (isJoker(c)) {
      return {
        type: 'singleJoker',
        cards: sorted,
        rank: c.rank as Rank,
        length: 1,
        resolved: [{ cardId: c.id, rank: c.rank as Rank }],
        label: c.rank === JOKER_BIG ? '大王（斗地主）' : '小王（斗地主）',
        ddz: true,
      };
    }
    return {
      type: 'single',
      cards: sorted,
      rank: c.rank as Rank,
      length: 1,
      resolved: [{ cardId: c.id, rank: c.rank as Rank }],
      label: rankLabel(c.rank),
      ddz: true,
    };
  }

  // 2. 王炸（小王 + 大王）、对小王 / 对大王、普通对子
  if (n === 2) {
    const a = sorted[0]!;
    const b = sorted[1]!;
    if (a.rank === JOKER_SMALL && b.rank === JOKER_BIG) {
      return {
        type: 'ddz',
        ddz: true,
        ddzKind: 'rocket',
        cards: sorted,
        rank: JOKER_BIG as unknown as Rank,
        length: 2,
        resolved: sorted.map((c) => ({ cardId: c.id, rank: c.rank as Rank })),
        label: '王炸',
      };
    }
    if (isJoker(a) && isJoker(b) && a.rank === b.rank) {
      return {
        type: 'jokerPair',
        ddz: true,
        cards: sorted,
        rank: a.rank as Rank,
        length: 2,
        resolved: sorted.map((c) => ({ cardId: c.id, rank: c.rank as Rank })),
        label: a.rank === JOKER_BIG ? '对大王' : '对小王',
      };
    }
    if (!isJoker(a) && !isJoker(b) && a.rank === b.rank) {
      return {
        type: 'pair',
        ddz: true,
        cards: sorted,
        rank: a.rank as Rank,
        length: 2,
        resolved: ddzResolved(sorted),
        label: `对${rankLabel(a.rank)}`,
      };
    }
    return null;
  }

  // 统计非王点数频次与王数量
  const counts = new Map<Rank, Card[]>();
  let jokerCount = 0;
  for (const c of sorted) {
    if (isJoker(c)) {
      jokerCount++;
    } else if (isRank(c.rank)) {
      const arr = counts.get(c.rank) ?? [];
      arr.push(c);
      counts.set(c.rank, arr);
    }
  }

  // 3. 炸弹（4 张及以上同点非王牌）
  if (jokerCount === 0 && counts.size === 1 && n >= 4) {
    const [r] = [...counts.keys()];
    return {
      type: 'bomb',
      ddz: true,
      cards: sorted,
      rank: r!,
      length: n,
      resolved: ddzResolved(sorted),
      label: `炸弹 ${n}×${rankLabel(r!)}`,
    };
  }

  // 4. 光三（3 张同点非王牌，非炸弹）
  if (jokerCount === 0 && counts.size === 1 && n === 3) {
    const [r] = [...counts.keys()];
    return {
      type: 'ddz',
      ddz: true,
      ddzKind: 'triple',
      ddzCoreLen: 1,
      cards: sorted,
      rank: r!,
      length: 3,
      resolved: ddzResolved(sorted),
      label: `三张 ${rankLabel(r!)}`,
    };
  }

  // 5. 三带一（3 张同点非王 + 任意 1 张异点牌，可带王）
  if (n === 4) {
    for (const [r, arr] of counts) {
      if (arr.length === 3) {
        return {
          type: 'ddz',
          ddz: true,
          ddzKind: 'tripleOne',
          ddzCoreLen: 1,
          cards: sorted,
          rank: r,
          length: 4,
          resolved: ddzResolved(sorted),
          label: `三带一 ${rankLabel(r)}`,
        };
      }
    }
    return null;
  }

  // 6. 三带二（3 张同点非王 + 1 对非王对子）
  if (n === 5 && jokerCount === 0 && counts.size === 2) {
    let triRank: Rank | null = null;
    let hasPair = false;
    for (const [r, arr] of counts) {
      if (arr.length === 3) triRank = r;
      else if (arr.length === 2) hasPair = true;
    }
    if (triRank !== null && hasPair) {
      return {
        type: 'ddz',
        ddz: true,
        ddzKind: 'triplePair',
        ddzCoreLen: 1,
        cards: sorted,
        rank: triRank,
        length: 5,
        resolved: ddzResolved(sorted),
        label: `三带二 ${rankLabel(triRank)}`,
      };
    }
  }

  // 7. 顺子（≥5 张连续非王非 2 单牌）
  if (jokerCount === 0 && n >= 5 && counts.size === n && !counts.has(RANK_2)) {
    const ranks = [...counts.keys()].sort((a, b) => a - b);
    if (ranks[ranks.length - 1]! - ranks[0]! + 1 === n) {
      const display = rev ? [...ranks].reverse() : ranks;
      const orderedCards = display.map((r) => counts.get(r)![0]!);
      return {
        type: 'straight',
        ddz: true,
        cards: orderedCards,
        rank: (rev ? ranks[ranks.length - 1]! : ranks[0]!) as Rank,
        length: n,
        resolved: ddzResolved(orderedCards),
        label: `顺子 ${display.map(rankLabel).join('-')}`,
      };
    }
  }

  // 8. 连对（≥3 对连续非王非 2 对子）
  if (jokerCount === 0 && n >= 6 && n % 2 === 0 && !counts.has(RANK_2)) {
    const pairs = n / 2;
    if (counts.size === pairs && [...counts.values()].every((arr) => arr.length === 2)) {
      const ranks = [...counts.keys()].sort((a, b) => a - b);
      if (ranks[ranks.length - 1]! - ranks[0]! + 1 === pairs) {
        const display = rev ? [...ranks].reverse() : ranks;
        const orderedCards = display.flatMap((r) => counts.get(r)!);
        return {
          type: 'consecutivePairs',
          ddz: true,
          cards: orderedCards,
          rank: (rev ? ranks[ranks.length - 1]! : ranks[0]!) as Rank,
          length: n,
          resolved: ddzResolved(orderedCards),
          label: `连对 ${display.map((r) => `${rankLabel(r)}${rankLabel(r)}`).join('')}`,
        };
      }
    }
  }

  // 9. 飞机（≥2 连续非王非 2 三张：光飞机 / 飞机带单 / 飞机带对）
  const tripleRanks = [...counts.entries()]
    .filter(([r, arr]) => r !== RANK_2 && arr.length >= 3)
    .map(([r]) => r)
    .sort((a, b) => a - b);

  if (tripleRanks.length >= 2) {
    // 枚举所有长度 k >= 2 的连续三张段（按最长且主体最大优先）
    const runs: Rank[][] = [];
    for (let i = 0; i < tripleRanks.length; i++) {
      const run: Rank[] = [tripleRanks[i]!];
      for (let j = i + 1; j < tripleRanks.length; j++) {
        if (tripleRanks[j]! === run[run.length - 1]! + 1) {
          run.push(tripleRanks[j]!);
          runs.push([...run]);
        } else {
          break;
        }
      }
    }
    runs.sort((a, b) => {
      if (b.length !== a.length) return b.length - a.length;
      const ra = rev ? a[a.length - 1]! : a[0]!;
      const rb = rev ? b[b.length - 1]! : b[0]!;
      return ddzRankOrder(rb, rev) - ddzRankOrder(ra, rev);
    });

    for (const run of runs) {
      const k = run.length;
      if (n !== 3 * k && n !== 4 * k && n !== 5 * k) continue;
      // 扣除主体 3k 张后检查剩余翅膀
      const coreIds = new Set<number>();
      for (const r of run) {
        const arr = counts.get(r)!;
        for (let idx = 0; idx < 3; idx++) coreIds.add(arr[idx]!.id);
      }
      const wings = sorted.filter((c) => !coreIds.has(c.id));
      const headRank = (rev ? run[run.length - 1]! : run[0]!) as Rank;
      const coreLabel = (rev ? [...run].reverse() : run).map(rankLabel).join('-');

      if (n === 3 * k && wings.length === 0) {
        return {
          type: 'ddz',
          ddz: true,
          ddzKind: 'plane',
          ddzCoreLen: k,
          cards: sorted,
          rank: headRank,
          length: n,
          resolved: ddzResolved(sorted),
          label: `飞机 ${coreLabel}`,
        };
      }
      if (n === 4 * k && wings.length === k) {
        return {
          type: 'ddz',
          ddz: true,
          ddzKind: 'planeSingle',
          ddzCoreLen: k,
          cards: sorted,
          rank: headRank,
          length: n,
          resolved: ddzResolved(sorted),
          label: `飞机带单 ${coreLabel}`,
        };
      }
      if (n === 5 * k && wings.length === 2 * k && ddzAllPairs(wings)) {
        return {
          type: 'ddz',
          ddz: true,
          ddzKind: 'planePair',
          ddzCoreLen: k,
          cards: sorted,
          rank: headRank,
          length: n,
          resolved: ddzResolved(sorted),
          label: `飞机带对 ${coreLabel}`,
        };
      }
    }
  }

  // 10. 四带二（四带两单 6 张 / 四带两对 8 张）
  if (n === 6 || n === 8) {
    const quadRanks = [...counts.entries()]
      .filter(([, arr]) => arr.length >= 4)
      .map(([r]) => r)
      .sort((a, b) => ddzRankOrder(b, rev) - ddzRankOrder(a, rev));
    for (const qr of quadRanks) {
      const quadIds = new Set(counts.get(qr)!.slice(0, 4).map((c) => c.id));
      const wings = sorted.filter((c) => !quadIds.has(c.id));
      if (n === 6 && wings.length === 2) {
        return {
          type: 'ddz',
          ddz: true,
          ddzKind: 'fourTwo',
          ddzCoreLen: 1,
          cards: sorted,
          rank: qr,
          length: 6,
          resolved: ddzResolved(sorted),
          label: `四带两单 ${rankLabel(qr)}`,
        };
      }
      if (n === 8 && wings.length === 4 && ddzAllPairs(wings)) {
        return {
          type: 'ddz',
          ddz: true,
          ddzKind: 'fourTwoPairs',
          ddzCoreLen: 1,
          cards: sorted,
          rank: qr,
          length: 8,
          resolved: ddzResolved(sorted),
          label: `四带两对 ${rankLabel(qr)}`,
        };
      }
    }
  }

  return null;
}

/**
 * 耿子【拙算】斗地主比大小（不限恰好大 1 级，任意更大同型即可压；4 张+炸弹压非炸；王炸最大；倒序同步反转）。
 */
export function canDdzBeat(combo: Combo, table: Combo | null, _cfg: RuleConfig, rev = false): boolean {
  if (table === null) return true;
  if (table.type === 'ddz' && table.ddzKind === 'rocket') return false;
  if (combo.type === 'ddz' && combo.ddzKind === 'rocket') return true;
  if (table.type === 'gap') return combo.type === 'bomb';
  if (combo.type === 'bomb') {
    if (table.type !== 'bomb') return true;
    if (combo.length !== table.length) return combo.length > table.length;
    if (combo.imperial && !table.imperial) return true;
    if (table.imperial && !combo.imperial) return false;
    return rev ? combo.rank < table.rank : combo.rank > table.rank;
  }
  if (table.type === 'bomb') return false;

  // 单牌与单王（小王 < 大王，正倒序均大于普通单牌）
  if (
    (combo.type === 'single' || combo.type === 'singleJoker') &&
    (table.type === 'single' || table.type === 'singleJoker')
  ) {
    if (table.imperial && !combo.imperial && combo.type !== 'singleJoker') return false;
    const cRank = combo.type === 'singleJoker' ? (combo.cards[0]?.rank ?? combo.rank) : combo.rank;
    const tRank = table.type === 'singleJoker' ? (table.cards[0]?.rank ?? table.rank) : table.rank;
    return ddzRankOrder(cRank, rev) > ddzRankOrder(tRank, rev);
  }

  // 对子与对王（对大王 > 对小王 > 一切普通对子含对 2/对 3）
  if (
    (combo.type === 'pair' || combo.type === 'jokerPair') &&
    (table.type === 'pair' || table.type === 'jokerPair')
  ) {
    if (table.imperial && !combo.imperial && combo.type !== 'jokerPair') return false;
    const cRank = combo.type === 'jokerPair' ? (combo.cards[0]?.rank ?? combo.rank) : combo.rank;
    const tRank = table.type === 'jokerPair' ? (table.cards[0]?.rank ?? table.rank) : table.rank;
    return ddzRankOrder(cRank, rev) > ddzRankOrder(tRank, rev);
  }

  if (combo.type !== table.type) return false;

  if (combo.type === 'straight' || combo.type === 'consecutivePairs') {
    if (combo.length !== table.length) return false;
    return ddzRankOrder(combo.rank, rev) > ddzRankOrder(table.rank, rev);
  }

  if (combo.type === 'ddz') {
    if (combo.ddzKind !== table.ddzKind) return false;
    if ((combo.ddzCoreLen ?? 1) !== (table.ddzCoreLen ?? 1)) return false;
    if (combo.length !== table.length) return false;
    return ddzRankOrder(combo.rank, rev) > ddzRankOrder(table.rank, rev);
  }

  return false;
}

/** 耿子【拙算】枚举当前手牌在斗地主规则下的合法可出牌组合（供 playableOf / 自疑 / 人机 / autoPass 共用） */
export function listPlayableDdz(
  hand: readonly Card[],
  table: Combo | null,
  cfg: RuleConfig,
  rev = false,
): Combo[] {
  if (hand.length === 0) return [];
  if (table?.type === 'ddz' && table.ddzKind === 'rocket') return [];

  const byRank = new Map<Rank, Card[]>();
  const smallJokers: Card[] = [];
  const bigJokers: Card[] = [];
  for (const c of [...hand].sort((a, b) => a.rank - b.rank || a.id - b.id)) {
    if (c.rank === JOKER_SMALL) smallJokers.push(c);
    else if (c.rank === JOKER_BIG) bigJokers.push(c);
    else if (isRank(c.rank)) {
      const arr = byRank.get(c.rank) ?? [];
      arr.push(c);
      byRank.set(c.rank, arr);
    }
  }

  const out: Combo[] = [];
  const seen = new Set<string>();
  const pushIfValid = (cards: readonly Card[]) => {
    const parsed = parseDdzCombo(cards, rev);
    if (!parsed) return;
    if (!canDdzBeat(parsed, table, cfg, rev)) return;
    const k = `${comboKey(parsed)}|${parsed.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(parsed);
    }
  };

  // 王炸（永远可出，压除王炸外一切）
  if (smallJokers.length > 0 && bigJokers.length > 0) {
    pushIfValid([smallJokers[0]!, bigJokers[0]!]);
  }
  // 4 张及以上炸弹
  for (const arr of byRank.values()) {
    for (let len = 4; len <= arr.length; len++) {
      pushIfValid(arr.slice(0, len));
    }
  }

  const needAll = table === null;

  // 单牌（含单王）
  if (needAll || table.type === 'single' || table.type === 'singleJoker') {
    for (const arr of byRank.values()) pushIfValid([arr[0]!]);
    if (smallJokers.length > 0) pushIfValid([smallJokers[0]!]);
    if (bigJokers.length > 0) pushIfValid([bigJokers[0]!]);
  }

  // 对子（含对小王 / 对大王）
  if (needAll || table.type === 'pair' || table.type === 'jokerPair') {
    for (const arr of byRank.values()) {
      if (arr.length >= 2) pushIfValid(arr.slice(0, 2));
    }
    if (smallJokers.length >= 2) pushIfValid([smallJokers[0]!, smallJokers[1]!]);
    if (bigJokers.length >= 2) pushIfValid([bigJokers[0]!, bigJokers[1]!]);
  }

  // 顺子（≥5 张）
  if (needAll || (table.type === 'straight' && table.length >= 5)) {
    const minLen = needAll ? 5 : table.length;
    const maxLen = needAll ? 12 : table.length;
    for (let len = minLen; len <= maxLen; len++) {
      for (let start = RANK_3; start + len - 1 <= RANK_A; start++) {
        const picked: Card[] = [];
        let ok = true;
        for (let r = start; r < start + len; r++) {
          const arr = byRank.get(r as Rank);
          if (!arr || arr.length === 0) {
            ok = false;
            break;
          }
          picked.push(arr[0]!);
        }
        if (ok) pushIfValid(picked);
      }
    }
  }

  // 连对（≥3 对）
  if (needAll || (table.type === 'consecutivePairs' && table.length >= 6)) {
    const minPairs = needAll ? 3 : table.length / 2;
    const maxPairs = needAll ? 12 : table.length / 2;
    for (let pairs = minPairs; pairs <= maxPairs; pairs++) {
      for (let start = RANK_3; start + pairs - 1 <= RANK_A; start++) {
        const picked: Card[] = [];
        let ok = true;
        for (let r = start; r < start + pairs; r++) {
          const arr = byRank.get(r as Rank);
          if (!arr || arr.length < 2) {
            ok = false;
            break;
          }
          picked.push(arr[0]!, arr[1]!);
        }
        if (ok) pushIfValid(picked);
      }
    }
  }

  // 光三 / 三带一 / 三带二
  if (needAll || (table.type === 'ddz' && (table.ddzKind === 'triple' || table.ddzKind === 'tripleOne' || table.ddzKind === 'triplePair'))) {
    const needTriple = needAll || table.ddzKind === 'triple';
    const needOne = needAll || table.ddzKind === 'tripleOne';
    const needPair = needAll || table.ddzKind === 'triplePair';
    for (const [r, arr] of byRank) {
      if (arr.length < 3) continue;
      const tri = arr.slice(0, 3);
      if (needTriple) pushIfValid(tri);
      if (needOne) {
        const kicker = hand.find((c) => c.rank !== r);
        if (kicker) pushIfValid([...tri, kicker]);
      }
      if (needPair) {
        for (const [pr, parr] of byRank) {
          if (pr !== r && parr.length >= 2) {
            pushIfValid([...tri, parr[0]!, parr[1]!]);
            break;
          }
        }
      }
    }
  }

  // 飞机（光飞机 / 飞机带单 / 飞机带对）
  if (needAll || (table.type === 'ddz' && (table.ddzKind === 'plane' || table.ddzKind === 'planeSingle' || table.ddzKind === 'planePair'))) {
    const minK = needAll ? 2 : (table.ddzCoreLen ?? 2);
    const maxK = needAll ? 12 : (table.ddzCoreLen ?? 2);
    for (let k = minK; k <= maxK; k++) {
      for (let start = RANK_3; start + k - 1 <= RANK_A; start++) {
        const core: Card[] = [];
        const coreIds = new Set<number>();
        let ok = true;
        for (let r = start; r < start + k; r++) {
          const arr = byRank.get(r as Rank);
          if (!arr || arr.length < 3) {
            ok = false;
            break;
          }
          for (let i = 0; i < 3; i++) {
            core.push(arr[i]!);
            coreIds.add(arr[i]!.id);
          }
        }
        if (!ok) continue;
        if (needAll || table.ddzKind === 'plane') pushIfValid(core);
        const rem = hand.filter((c) => !coreIds.has(c.id));
        if ((needAll || table.ddzKind === 'planeSingle') && rem.length >= k) {
          pushIfValid([...core, ...rem.slice(0, k)]);
        }
        if ((needAll || table.ddzKind === 'planePair') && rem.length >= 2 * k) {
          const pairCards: Card[] = [];
          const remByRank = new Map<Rank, Card[]>();
          for (const c of rem) {
            if (!isRank(c.rank)) continue;
            const list = remByRank.get(c.rank) ?? [];
            list.push(c);
            remByRank.set(c.rank, list);
          }
          for (const list of remByRank.values()) {
            for (let i = 0; i + 1 < list.length && pairCards.length < 2 * k; i += 2) {
              pairCards.push(list[i]!, list[i + 1]!);
            }
          }
          if (pairCards.length === 2 * k) pushIfValid([...core, ...pairCards]);
        }
      }
    }
  }

  // 四带两单 / 四带两对
  if (needAll || (table.type === 'ddz' && (table.ddzKind === 'fourTwo' || table.ddzKind === 'fourTwoPairs'))) {
    for (const [r, arr] of byRank) {
      if (arr.length < 4) continue;
      const quad = arr.slice(0, 4);
      const quadIds = new Set(quad.map((c) => c.id));
      const rem = hand.filter((c) => !quadIds.has(c.id));
      if ((needAll || table.ddzKind === 'fourTwo') && rem.length >= 2) {
        const two = rem.filter((c) => c.rank !== r).slice(0, 2);
        if (two.length === 2) pushIfValid([...quad, ...two]);
      }
      if ((needAll || table.ddzKind === 'fourTwoPairs') && rem.length >= 4) {
        const pairCards: Card[] = [];
        const remByRank = new Map<Rank, Card[]>();
        for (const c of rem) {
          if (!isRank(c.rank) || c.rank === r) continue;
          const list = remByRank.get(c.rank) ?? [];
          list.push(c);
          remByRank.set(c.rank, list);
        }
        for (const list of remByRank.values()) {
          for (let i = 0; i + 1 < list.length && pairCards.length < 4; i += 2) {
            pairCards.push(list[i]!, list[i + 1]!);
          }
        }
        if (pairCards.length === 4) pushIfValid([...quad, ...pairCards]);
      }
    }
  }

  return out;
}
