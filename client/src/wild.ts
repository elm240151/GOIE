// 客户端「3 视作王」（党委【闪击】）解析：与服务端 engine.parseForPlayer / playableOf 同口径。
// 为什么客户端也要算：出牌预览（能否出）与自动过牌都走 parseCombo / listPlayable，
// 不带上「视作王」的解释就会出现「服务端其实能出、客户端却提示不是合法牌型 / 按钮灰着」的错觉
// （2026-12-08 用户反馈：党委的 3 没有正常当成王使用）。
import { canBeat, defaultRules, listPlayable, parseCombo, type Card, type Combo, type Rank } from '@gdys/shared';

const EMPTY: ReadonlySet<number> = new Set<number>();

/** 手牌里「可当王用」的牌 id（按角色 wildRanks；无此技能返回空集） */
export function wildIdsOf(hand: readonly Card[], wildRanks?: readonly Rank[]): ReadonlySet<number> {
  if (!wildRanks || wildRanks.length === 0) return EMPTY;
  const ranks = wildRanks as readonly number[];
  return new Set(hand.filter((c) => ranks.includes(c.rank)).map((c) => c.id));
}

/** 出牌解析：先按本来的点数解析；解析不出、或解析出来压不过桌面时，再按「这些牌是王」解析一次 */
export function parseComboWithWild(
  hand: readonly Card[],
  cards: readonly Card[],
  rev: boolean,
  soloJoker: boolean | undefined,
  wildRanks: readonly Rank[] | undefined,
  table: Combo | null
): Combo | null {
  const plain = parseCombo(cards, defaultRules, rev, soloJoker);
  const wild = wildIdsOf(hand, wildRanks);
  if (wild.size === 0) return plain;
  const alt = parseCombo(cards, defaultRules, rev, soloJoker, wild);
  if (!alt) return plain;
  if (!plain) return alt;
  if (table && !canBeat(plain, table, defaultRules, rev) && canBeat(alt, table, defaultRules, rev)) return alt;
  return plain;
}

/** 可出牌组合：两种解释的并集（按「牌型 + 牌 id 集合」去重） */
export function playableWithWild(
  hand: readonly Card[],
  table: Combo | null,
  rev: boolean,
  soloJoker: boolean | undefined,
  liu2Exempt: boolean,
  wildRanks: readonly Rank[] | undefined
): Combo[] {
  const base = listPlayable(hand, table, defaultRules, rev, soloJoker, liu2Exempt);
  const wild = wildIdsOf(hand, wildRanks);
  if (wild.size === 0) return base;
  const alt = listPlayable(hand, table, defaultRules, rev, soloJoker, liu2Exempt, wild);
  if (alt.length === 0) return base;
  const key = (c: Combo) => `${c.type}:${c.rank}:${c.length}|${c.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
  const seen = new Set(base.map(key));
  const out = [...base];
  for (const c of alt) {
    const k = key(c);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}
