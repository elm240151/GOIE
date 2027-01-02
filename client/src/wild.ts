// 客户端「3 视作王」（党委【闪击】）解析：与服务端 engine.parseForPlayer / playableOf 同口径。
// 为什么客户端也要算：出牌预览（能否出）与自动过牌都走 parseCombo / listPlayable，
// 不带上「视作王」的解释就会出现「服务端其实能出、客户端却提示不是合法牌型 / 按钮灰着」的错觉
// （2026-12-08 用户反馈：党委的 3 没有正常当成王使用）。
import { canBeat, canSingleBeatPair, cardMatchesUnoForcedSuit, defaultRules, elmySplitResponseCombo, findOneElmySplitCombo, findOneGuiCaiCombo, findOneMouXiaoHuaMod13Combo, guiCaiResponseCombo, isExactSameCombo, isJoker, isUnoSingleBeat, listPlayable, listPlayableDdz, mouXiaoHuaMod13Combo, parseCombo, parseDdzCombo, RANK_2, RANK_3, straightAsBombCombo, type Card, type Combo, type Rank } from '@gdys/shared';

const EMPTY: ReadonlySet<number> = new Set<number>();

/** 手牌里「可当王用」的牌 id（按角色 wildRanks + 技能动态 wildCardIds；无此技能返回空集） */
export function wildIdsOf(
  hand: readonly Card[],
  wildRanks?: readonly Rank[],
  extraWildIds?: readonly number[]
): ReadonlySet<number> {
  const hasRanks = !!wildRanks && wildRanks.length > 0;
  const hasExtra = !!extraWildIds && extraWildIds.length > 0;
  if (!hasRanks && !hasExtra) return EMPTY;
  const ranks = (wildRanks ?? []) as readonly number[];
  const extra = hasExtra ? new Set(extraWildIds) : null;
  return new Set(
    hand.filter((c) => (hasRanks && ranks.includes(c.rank)) || (extra !== null && extra.has(c.id))).map((c) => c.id)
  );
}

/** 出牌解析：先按本来的点数解析；解析不出、或解析出来压不过桌面时，再按「这些牌是王」解析一次；
 *  德育·常侍【无问】：顺子视作同张数均数炸弹（保留原顺子文字 + 炸弹口径）。 */
export function parseComboWithWild(
  hand: readonly Card[],
  cards: readonly Card[],
  rev: boolean,
  soloJoker: boolean | undefined,
  wildRanks: readonly Rank[] | undefined,
  table: Combo | null,
  straightAsBomb?: boolean,
  elmySplitResponse?: boolean,
  extraWildIds?: readonly number[],
  guiCaiArmed?: boolean,
  mouXiaoHuaBoShi?: boolean,
  gengZiDdzActive?: boolean
): Combo | null {
  if (gengZiDdzActive) return parseDdzCombo(cards, rev);
  const wrap = (c: Combo | null): Combo | null => (c && straightAsBomb && c.type === 'straight' ? straightAsBombCombo(c) : c);
  const plain = wrap(parseCombo(cards, defaultRules, rev, soloJoker));
  const wild = wildIdsOf(hand, wildRanks, extraWildIds);
  let best = plain;
  if (wild.size > 0) {
    const alt = wrap(parseCombo(cards, defaultRules, rev, soloJoker, wild));
    if (alt) {
      if (!best || (table && !canBeat(best, table, defaultRules, rev) && canBeat(alt, table, defaultRules, rev))) {
        best = alt;
      }
    }
  }
  if (!best && elmySplitResponse && table && Math.max(table.length, table.cards.length) >= 2 && cards.length === Math.max(table.length, table.cards.length)) {
    best = elmySplitResponseCombo(cards, table, defaultRules, rev, soloJoker);
  }
  if (!best && guiCaiArmed && table && cards.length === table.length) {
    best = guiCaiResponseCombo(cards, table, defaultRules, rev, soloJoker);
  }
  if (
    mouXiaoHuaBoShi &&
    table?.type === 'single' &&
    cards.length >= 2 &&
    cards.length <= 3 &&
    (!best || !canBeat(best, table, defaultRules, rev))
  ) {
    const m13 = mouXiaoHuaMod13Combo(cards, table, rev);
    if (m13) best = m13;
  }
  return best;
}

/** 可出牌组合：两种解释的并集（按「牌型 + 牌 id 集合」去重），同步支持【无问】顺子视作均数炸弹与【巨能柱】分别响应 */
export function playableWithWild(
  hand: readonly Card[],
  table: Combo | null,
  rev: boolean,
  soloJoker: boolean | undefined,
  liu2Exempt: boolean,
  wildRanks: readonly Rank[] | undefined,
  straightAsBomb?: boolean,
  elmySplitResponse?: boolean,
  extraWildIds?: readonly number[],
  exactMatchResponse?: boolean,
  guiCaiArmed?: boolean,
  unoState?: { active: boolean; awakened: boolean; tableUnoSuit: number | null; allowMultiSuitMatch?: boolean; yinYang?: boolean },
  mouXiaoHuaBoShi?: boolean,
  singleBeatsPair?: boolean,
  gengZiDdzActive?: boolean
): Combo[] {
  if (mouXiaoHuaBoShi && table && table.type !== 'single') return [];
  if (gengZiDdzActive) {
    let ddzOut = listPlayableDdz(hand, table, defaultRules, rev);
    if (unoState?.tableUnoSuit != null) {
      const fs = unoState.tableUnoSuit;
      ddzOut = ddzOut.filter((c) => cardMatchesUnoForcedSuit(c.cards, fs, !!unoState.yinYang));
    }
    return ddzOut;
  }
  const wild = wildIdsOf(hand, wildRanks, extraWildIds);
  const key = (c: Combo) => `${c.type}:${c.rank}:${c.length}|${c.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
  if (unoState?.active) {
    const unoHand20 = hand.length === 20;
    const seenUno = new Set<string>();
    const unoOut: Combo[] = [];
    for (const c of hand) {
      if (hand.length === 1 && isJoker(c)) continue;
      if (!isUnoSingleBeat(c, table, unoState.tableUnoSuit, !!unoState.allowMultiSuitMatch, !!unoState.yinYang)) continue;
      const parsed = parseCombo([c], defaultRules, rev, true);
      if (!parsed) continue;
      const k = `${parsed.type}:${parsed.rank}:1|${c.id}`;
      if (!seenUno.has(k)) {
        seenUno.add(k);
        unoOut.push(parsed);
      }
    }
    if (unoHand20 || unoState.awakened) {
      for (const c of listPlayable(hand, table, defaultRules, rev, true, liu2Exempt)) {
        if (!unoHand20 && c.length < 3) continue;
        if (unoState.tableUnoSuit !== null && !cardMatchesUnoForcedSuit(c.cards, unoState.tableUnoSuit, !!unoState.yinYang)) continue;
        const k = key(c);
        if (!seenUno.has(k)) {
          seenUno.add(k);
          unoOut.push(c);
        }
      }
    }
    return unoOut;
  }
  if (exactMatchResponse && table) {
    const leadBase = listPlayable(hand, null, defaultRules, rev, soloJoker, liu2Exempt);
    const leadAlt = wild.size > 0 ? listPlayable(hand, null, defaultRules, rev, soloJoker, liu2Exempt, wild) : [];
    const seenExact = new Set<string>();
    const exactOut: Combo[] = [];
    for (const c of [...leadBase, ...leadAlt]) {
      if (!isExactSameCombo(c, table)) continue;
      const k = key(c);
      if (seenExact.has(k)) continue;
      seenExact.add(k);
      exactOut.push(c);
    }
    return exactOut;
  }
  const base = listPlayable(hand, table, defaultRules, rev, soloJoker, liu2Exempt);
  let out = [...base];
  const seen = new Set(out.map(key));
  if (wild.size > 0) {
    const alt = listPlayable(hand, table, defaultRules, rev, soloJoker, liu2Exempt, wild);
    for (const c of alt) {
      const k = key(c);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(c);
    }
  }
  if (straightAsBomb) {
    out = out.filter((c) => c.type !== 'straight');
    const seenBomb = new Set(out.map(key));
    const leadStraights = listPlayable(hand, null, defaultRules, rev, soloJoker, liu2Exempt).filter((c) => c.type === 'straight');
    if (wild.size > 0) {
      for (const c of listPlayable(hand, null, defaultRules, rev, soloJoker, liu2Exempt, wild)) {
        if (c.type === 'straight') leadStraights.push(c);
      }
    }
    for (const s of leadStraights) {
      const b = straightAsBombCombo(s);
      if (!canBeat(b, table, defaultRules, rev)) continue;
      const k = key(b);
      if (seenBomb.has(k)) continue;
      seenBomb.add(k);
      out.push(b);
    }
  }
  if (elmySplitResponse && table && Math.max(table.length, table.cards.length) >= 2) {
    const split = findOneElmySplitCombo(hand, table, defaultRules, rev, soloJoker);
    if (split && !seen.has(key(split))) out.push(split);
  }
  if (mouXiaoHuaBoShi && table?.type === 'single') {
    const m13 = findOneMouXiaoHuaMod13Combo(hand, table, rev, liu2Exempt);
    if (m13 && !seen.has(key(m13))) out.push(m13);
  }
  if (singleBeatsPair && table?.type === 'pair') {
    const topRank = rev ? RANK_3 : RANK_2;
    for (const c of hand) {
      if (isJoker(c)) continue;
      if (!liu2Exempt && hand.length === 1 && c.rank === topRank) continue;
      const single = parseCombo([c], defaultRules, rev, soloJoker);
      if (!single || !canSingleBeatPair(single, table, defaultRules, rev)) continue;
      const k = key(single);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(single);
      }
    }
  }
  if (guiCaiArmed && table) {
    const gc = findOneGuiCaiCombo(hand, table, defaultRules, rev, soloJoker);
    if (gc && !seen.has(key(gc))) out.push(gc);
  }
  if (unoState?.tableUnoSuit != null) {
    const fs = unoState.tableUnoSuit;
    out = out.filter((c) => cardMatchesUnoForcedSuit(c.cards, fs, !!unoState.yinYang));
  }
  return out;
}
