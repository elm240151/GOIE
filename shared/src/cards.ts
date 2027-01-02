// 点数编码：3..15（15 = 2），16 = 小王，17 = 大王（王无点数，纯百搭）
export type Rank = 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;
export type CardRank = Rank | 16 | 17;

export const RANK_3 = 3;
export const RANK_A = 14;
export const RANK_2 = 15;
export const JOKER_SMALL = 16;
export const JOKER_BIG = 17;

export const SUITS = ['♠', '♥', '♣', '♦'] as const;
export type Suit = 0 | 1 | 2 | 3;

export interface Card {
  /** 全局唯一，一局内不变 */
  id: number;
  /** 属于第几副牌（0-2 公共牌；3 = 辛歼【神秘】的独立牌堆） */
  deck: number;
  /** 花色（王时无意义） */
  suit: Suit;
  rank: CardRank;
}

export const isJoker = (c: Card): boolean => c.rank === JOKER_SMALL || c.rank === JOKER_BIG;
/** 王 = 百搭 */
export const isWild = isJoker;
/** 是否普通点数（非王） */
export const isRank = (r: CardRank): r is Rank => Number.isInteger(r) && r >= RANK_3 && r <= RANK_2;

export type CardColor = 'red' | 'black';

/** 颜色（判定/技能用）：♥♦ 与大王为红，♠♣ 与小王为黑 */
export const cardColor = (c: Card): CardColor =>
  isJoker(c) ? (c.rank === JOKER_BIG ? 'red' : 'black') : c.suit === 1 || c.suit === 3 ? 'red' : 'black';

/** 阴阳（老刘）花色：0 = 阴（黑：♠♣ 小王），1 = 阳（红：♥♦ 大王） */
export type YinYangSuit = 0 | 1;
export const YIN_YANG_SUITS = ['阴', '阳'] as const;
export const YIN_YANG_SUIT_LABELS = ['阴（黑）', '阳（红）'] as const;

/** 牌在老刘【阴阳】下的花色编码：0 = 阴（黑），1 = 阳（红） */
export const yinYangSuit = (c: Card): YinYangSuit => (cardColor(c) === 'red' ? 1 : 0);

/** 花色展示名称（支持老刘【阴阳】2 花色模式） */
export function suitDisplayName(suit: number, yinYang = false): string {
  if (yinYang) return suit === 1 || suit === 3 ? '阳' : '阴';
  return SUITS[suit] ?? '';
}

/**
 * 王的包含花色：小王双黑 ♠♣，大王双红 ♥♦（2026-10-03 用户确认）。
 * 注意：王「实际当哪一种花色」是灵活的——判定是取一种还是两种，由「对技能发动者是否有利」决定，
 * 见下方 suitChoices / distinctSuitsPossible / minSuitCount / canShareSuit / forcedSuitOverlap。
 */
export const jokerSuits = (c: Card): number[] => (c.rank === JOKER_BIG ? [1, 3] : [0, 2]);

/**
 * 王的花色口径（2026-12-06 用户定稿）：王实质包含两种花色，但体现出来的只有一种，
 * 体现哪一种灵活切换，一般取对技能发动者最有利的一种。
 * 本函数返回「这张牌可以当成的花色」：王 = 两种，普通牌 = 自身花色。各技能按对自己的利弊挑一种。
 * 当 yinYang=true（老刘【阴阳】生效）时，全局花色坍缩为 2 种：0 = 阴（♠♣小王）、1 = 阳（♥♦大王）。
 */
export const suitChoices = (c: Card, yinYang = false): number[] =>
  yinYang ? [yinYangSuit(c)] : isJoker(c) ? jokerSuits(c) : [c.suit];

/** 两张牌能否当成同花色（王任选其一）：企鹅骚骚【骚骚】用 */
export function canShareSuit(a: Card, b: Card, yinYang = false): boolean {
  return suitChoices(a, yinYang).some((s) => suitChoices(b, yinYang).includes(s));
}

/** 这手牌能否做到「花色两两不同」（王各挑一种）：苗条【范文】合法性（≤4 张，回溯；阴阳模式下至多 2 张） */
export function distinctSuitsPossible(cards: Card[], yinYang = false): boolean {
  if (yinYang) {
    if (cards.length > 2) return false;
    const seen = new Set<number>();
    for (const c of cards) {
      const s = yinYangSuit(c);
      if (seen.has(s)) return false;
      seen.add(s);
    }
    return true;
  }
  const fixed = cards.filter((c) => !isJoker(c)).map((c) => c.suit);
  if (new Set(fixed).size !== fixed.length) return false;
  const used = new Set<number>(fixed);
  const jokers = cards.filter(isJoker);
  const pick = (i: number): boolean => {
    if (i === jokers.length) return true;
    for (const s of suitChoices(jokers[i]!)) {
      if (used.has(s)) continue;
      used.add(s);
      if (pick(i + 1)) return true;
      used.delete(s);
    }
    return false;
  };
  return pick(0);
}

/** 这手牌最少能凑出几种不同花色（王尽量并入已有花色）：苗条【苗条】摸牌数 */
export function minSuitCount(cards: Card[], yinYang = false): number {
  if (yinYang) {
    const suits = new Set<number>();
    for (const c of cards) suits.add(yinYangSuit(c));
    return suits.size;
  }
  const suits = new Set<number>();
  for (const c of cards) if (!isJoker(c)) suits.add(c.suit);
  for (const c of cards) {
    if (!isJoker(c)) continue;
    if (!suitChoices(c).some((s) => suits.has(s))) suits.add(suitChoices(c)[0]!);
  }
  return suits.size;
}

/** 这手牌最多能凑出几种不同花色（王尽量挑未出现的花色）：小尘【涂鸦】摸牌数 */
export function maxSuitCount(cards: Card[], yinYang = false): number {
  if (yinYang) {
    const suits = new Set<number>();
    for (const c of cards) suits.add(yinYangSuit(c));
    return suits.size;
  }
  const suits = new Set<number>();
  for (const c of cards) if (!isJoker(c)) suits.add(c.suit);
  for (const c of cards) {
    if (!isJoker(c)) continue;
    const fresh = suitChoices(c).find((s) => !suits.has(s));
    suits.add(fresh ?? suitChoices(c)[0]!);
  }
  return suits.size;
}

/**
 * 一张牌是否「无法避免」命中这些花色（王可以挑不利花色，只有两种都能命中才算）：
 * 阿色【再问】用——发动者是阿色，王的花色取对补打者最不利、即对阿色最有利的一种。
 */
export function forcedSuitOverlap(c: Card, suits: Set<number>, yinYang = false): boolean {
  const opts = suitChoices(c, yinYang);
  return opts.every((s) => suits.has(s));
}

export interface SuitCardOption {
  suit: Suit;
  cards: Card[];
}

/**
 * 老虎【司洁】：「重铸手中任意一种花色的所有手牌」。
 * 王的花色按全局口径取对老虎最有利的一种（小王 ∈ {♠,♣}、大王 ∈ {♥,♦}）：
 * - 手中任意已拥有的普通花色均可选，且该颜色的王可自动按另一花色避开、保王不白扔；
 * - 若某花色无普通牌但手中有该颜色的王，也可选择仅重铸 1 张该颜色的王；
 * - 老刘【阴阳】生效时，所有牌仅分阴(0)/阳(1)两花色，选该花色重铸全部对应手牌。
 */
export function tigerSiJieSuitOptions(hand: readonly Card[], yinYang = false): SuitCardOption[] {
  if (hand.length === 0) return [];
  if (yinYang) {
    const yin = hand.filter((c) => yinYangSuit(c) === 0);
    const yang = hand.filter((c) => yinYangSuit(c) === 1);
    const out: SuitCardOption[] = [];
    if (yang.length > 0) out.push({ suit: 1, cards: yang });
    if (yin.length > 0) out.push({ suit: 0, cards: yin });
    return out;
  }
  const ord: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  const smallJokers: Card[] = [];
  const bigJokers: Card[] = [];
  for (const c of hand) {
    if (c.rank === JOKER_SMALL) smallJokers.push(c);
    else if (c.rank === JOKER_BIG) bigJokers.push(c);
    else ord[c.suit]!.push(c);
  }
  const out: SuitCardOption[] = [];
  for (let s = 0; s < 4; s++) {
    if (ord[s]!.length > 0) {
      out.push({ suit: s as Suit, cards: [...ord[s]!] });
    } else {
      const jPool = s === 0 || s === 2 ? smallJokers : bigJokers;
      if (jPool.length > 0) {
        out.push({ suit: s as Suit, cards: [jPool[0]!] });
      }
    }
  }
  return out;
}

/**
 * 老虎【值日】：「选择你手中非数量最多的一种花色，将该花色的所有手牌交给该角色（若你的手牌均为同一花色，则不可发动此交牌效果）」。
 * 王的花色按全局口径取对老虎最有利的一种：
 * - 若手牌在某合法王分配下仅有 1 种花色则不可交；
 * - 若存在 ≥2 种花色且张数有差异，仅允许选择严格少于最大张数的花色；
 * - 若 ≥2 种花色全部并列同张数（如 ♠1 ♥1 ♣1 ♦1），任选其一均合法且永不交空手牌；
 * - 在合法前提下优先将最少张数的王归入被交花色（尽量保王）；
 * - 老刘【阴阳】生效时，仅按阴(0)/阳(1)两花色统计并交牌。
 */
export function tigerZhiRiGiveOptions(hand: readonly Card[], yinYang = false): SuitCardOption[] {
  if (hand.length < 2) return [];
  if (yinYang) {
    const yin = hand.filter((c) => yinYangSuit(c) === 0);
    const yang = hand.filter((c) => yinYangSuit(c) === 1);
    if (yin.length === 0 || yang.length === 0) return [];
    if (yang.length < yin.length) return [{ suit: 1, cards: yang }];
    if (yin.length < yang.length) return [{ suit: 0, cards: yin }];
    return [
      { suit: 1, cards: yang },
      { suit: 0, cards: yin },
    ];
  }
  const ord: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
  const smallJokers: Card[] = [];
  const bigJokers: Card[] = [];
  for (const c of hand) {
    if (c.rank === JOKER_SMALL) smallJokers.push(c);
    else if (c.rank === JOKER_BIG) bigJokers.push(c);
    else ord[c.suit]!.push(c);
  }
  const nS = smallJokers.length;
  const nB = bigJokers.length;
  const out: SuitCardOption[] = [];

  for (let s = 0; s < 4; s++) {
    let bestJokers = Infinity;
    for (let kS = 0; kS <= nS; kS++) {
      for (let kB = 0; kB <= nB; kB++) {
        const counts = [
          ord[0].length + kS,
          ord[1].length + kB,
          ord[2].length + (nS - kS),
          ord[3].length + (nB - kB),
        ];
        if (counts[s]! === 0) continue;
        let presentCount = 0;
        let minPos = Infinity;
        let maxPos = 0;
        for (let t = 0; t < 4; t++) {
          const v = counts[t]!;
          if (v > 0) {
            presentCount++;
            if (v < minPos) minPos = v;
            if (v > maxPos) maxPos = v;
          }
        }
        if (presentCount < 2) continue;
        if (minPos < maxPos && counts[s]! >= maxPos) continue;
        const jokersInS = s === 0 ? kS : s === 2 ? nS - kS : s === 1 ? kB : nB - kB;
        if (jokersInS < bestJokers) bestJokers = jokersInS;
      }
    }
    if (bestJokers < Infinity) {
      const jList = (s === 0 || s === 2 ? smallJokers : bigJokers).slice(0, bestJokers);
      const cards = [...ord[s]!, ...jList];
      if (cards.length > 0 && cards.length < hand.length) {
        out.push({ suit: s as Suit, cards });
      }
    }
  }
  return out;
}


/**
 * 点数计算（楠王回味等技能用）：2 记作 2、A 记作 1、其余按牌面点数（J=11 Q=12 K=13）。
 * 注意与牌序 rank 不同：这里 2 不是最大。王不在点数体系内——当百搭按所当点数、单出由技能按无穷处理。
 * （2026-10-03 用户确认）
 */
export const pointValue = (rank: number): number => (rank === RANK_2 ? 2 : rank === RANK_A ? 1 : rank);

export function rankLabel(r: CardRank): string {
  switch (r) {
    case 11:
      return 'J';
    case 12:
      return 'Q';
    case 13:
      return 'K';
    case 14:
      return 'A';
    case 15:
      return '2';
    case JOKER_SMALL:
      return '小王';
    case JOKER_BIG:
      return '大王';
    default:
      return String(r);
  }
}

export function cardLabel(c: Card): string {
  return isJoker(c) ? rankLabel(c.rank) : `${SUITS[c.suit]}${rankLabel(c.rank)}`;
}
