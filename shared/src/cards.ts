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
 */
export const suitChoices = (c: Card): number[] => (isJoker(c) ? jokerSuits(c) : [c.suit]);

/** 两张牌能否当成同花色（王任选其一）：企鹅骚骚【骚骚】用 */
export function canShareSuit(a: Card, b: Card): boolean {
  return suitChoices(a).some((s) => suitChoices(b).includes(s));
}

/** 这手牌能否做到「花色两两不同」（王各挑一种）：苗条【范文】合法性（≤4 张，回溯） */
export function distinctSuitsPossible(cards: Card[]): boolean {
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
export function minSuitCount(cards: Card[]): number {
  const suits = new Set<number>();
  for (const c of cards) if (!isJoker(c)) suits.add(c.suit);
  for (const c of cards) {
    if (!isJoker(c)) continue;
    if (!suitChoices(c).some((s) => suits.has(s))) suits.add(suitChoices(c)[0]!);
  }
  return suits.size;
}

/** 这手牌最多能凑出几种不同花色（王尽量挑未出现的花色）：小尘【涂鸦】摸牌数 */
export function maxSuitCount(cards: Card[]): number {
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
export function forcedSuitOverlap(c: Card, suits: Set<number>): boolean {
  const opts = suitChoices(c);
  return opts.every((s) => suits.has(s));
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
