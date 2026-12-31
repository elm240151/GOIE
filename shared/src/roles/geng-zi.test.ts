import { describe, expect, it } from 'vitest';
import { JOKER_BIG, JOKER_SMALL, RANK_2, RANK_3, type Card, type CardRank, type Suit } from '../cards';
import { defaultRules } from '../config';
import { canDdzBeat, listPlayableDdz, parseDdzCombo } from '../engine/combos';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import elmy from './elmy';
import fishy from './fishy';
import gengZi from './geng-zi';
import su from './su';
import type { RoleDef, RoleRegistry } from './types';

const deck = buildDeck(3);
function pickCard(rank: CardRank, suit?: Suit, skip = 0): Card {
  const list = deck.filter((c) => c.rank === rank && (suit === undefined || c.suit === suit));
  const card = list[skip];
  if (!card) throw new Error(`missing card rank=${rank} suit=${suit} skip=${skip}`);
  return card;
}

function mkEngine(
  hands: Record<string, Card[]> | undefined,
  roles: Record<string, RoleDef>,
  startPlayerId = 'p0',
  seed = 101,
  playerIds?: string[],
): GameEngine {
  const ids = playerIds ?? Object.keys(hands!);
  const players: EnginePlayer[] = ids.map((id, i) => ({
    id,
    name: `玩家${i}`,
    roleId: roles[id]?.id ?? '',
  }));
  const registry: RoleRegistry = new Map(Object.values(roles).map((r) => [r.id, r]));
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(seed),
    startPlayerId,
    roles: registry,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

function totalCards(engine: GameEngine): number {
  const anyE = engine as unknown as {
    hands: Map<string, Card[]>;
    deck: Card[];
    discarded: Card[];
    tableCombo: { cards: Card[] } | null;
    tableSide: Card[];
    revealedPool: Card[];
    stagedDiscards: { cards: Card[] }[];
  };
  let n =
    anyE.deck.length +
    anyE.discarded.length +
    anyE.tableSide.length +
    anyE.revealedPool.length +
    anyE.stagedDiscards.reduce((s, e) => s + e.cards.length, 0);
  if (anyE.tableCombo) n += anyE.tableCombo.cards.filter((c) => c.id >= 0).length;
  for (const h of anyE.hands.values()) n += h.length;
  return n;
}

describe('耿子 —— 斗地主牌型解析与比大小（combos）', () => {
  it('完整解析光三/三带一/三带二/飞机(不带/带单/带对)/四带两单/四带两对/顺子≥5/连对≥3/4张+炸/王炸，王不当百搭', () => {
    // 光三（非炸弹）
    const tri = parseDdzCombo([pickCard(5, 0), pickCard(5, 1), pickCard(5, 2)]);
    expect(tri?.type).toBe('ddz');
    expect(tri?.ddzKind).toBe('triple');
    // 4 张同点是炸弹
    const b4 = parseDdzCombo([pickCard(5, 0), pickCard(5, 1), pickCard(5, 2), pickCard(5, 3)]);
    expect(b4?.type).toBe('bomb');
    expect(b4?.length).toBe(4);
    // 王不当百搭：对 5 + 小王 不是光三也不是炸弹
    expect(parseDdzCombo([pickCard(5, 0), pickCard(5, 1), pickCard(JOKER_SMALL)])).toBeNull();
    // 三带一（可带王）
    const t1 = parseDdzCombo([pickCard(6, 0), pickCard(6, 1), pickCard(6, 2), pickCard(JOKER_SMALL)]);
    expect(t1?.ddzKind).toBe('tripleOne');
    expect(t1?.rank).toBe(6);
    // 三带二
    const t2 = parseDdzCombo([pickCard(7, 0), pickCard(7, 1), pickCard(7, 2), pickCard(9, 0), pickCard(9, 1)]);
    expect(t2?.ddzKind).toBe('triplePair');
    expect(t2?.rank).toBe(7);
    // 顺子最少 5 张（4 张顺子在斗地主中非法）
    expect(parseDdzCombo([pickCard(3, 0), pickCard(4, 0), pickCard(5, 0), pickCard(6, 0)])).toBeNull();
    const st5 = parseDdzCombo([pickCard(3, 0), pickCard(4, 0), pickCard(5, 0), pickCard(6, 0), pickCard(7, 0)]);
    expect(st5?.type).toBe('straight');
    // 连对最少 3 对（2 对非法）
    expect(parseDdzCombo([pickCard(3, 0), pickCard(3, 1), pickCard(4, 0), pickCard(4, 1)])).toBeNull();
    const cp3 = parseDdzCombo([pickCard(3, 0), pickCard(3, 1), pickCard(4, 0), pickCard(4, 1), pickCard(5, 0), pickCard(5, 1)]);
    expect(cp3?.type).toBe('consecutivePairs');
    // 飞机（光飞机 / 飞机带单 / 飞机带对）
    const plane = parseDdzCombo([
      pickCard(3, 0), pickCard(3, 1), pickCard(3, 2),
      pickCard(4, 0), pickCard(4, 1), pickCard(4, 2),
    ]);
    expect(plane?.ddzKind).toBe('plane');
    expect(plane?.ddzCoreLen).toBe(2);
    const planeS = parseDdzCombo([
      pickCard(3, 0), pickCard(3, 1), pickCard(3, 2),
      pickCard(4, 0), pickCard(4, 1), pickCard(4, 2),
      pickCard(9, 0), pickCard(11, 0),
    ]);
    expect(planeS?.ddzKind).toBe('planeSingle');
    const planeP = parseDdzCombo([
      pickCard(3, 0), pickCard(3, 1), pickCard(3, 2),
      pickCard(4, 0), pickCard(4, 1), pickCard(4, 2),
      pickCard(9, 0), pickCard(9, 1), pickCard(11, 0), pickCard(11, 1),
    ]);
    expect(planeP?.ddzKind).toBe('planePair');
    // 四带两单 / 四带两对
    const f2 = parseDdzCombo([
      pickCard(8, 0), pickCard(8, 1), pickCard(8, 2), pickCard(8, 3),
      pickCard(3, 0), pickCard(4, 0),
    ]);
    expect(f2?.ddzKind).toBe('fourTwo');
    const f2p = parseDdzCombo([
      pickCard(8, 0), pickCard(8, 1), pickCard(8, 2), pickCard(8, 3),
      pickCard(3, 0), pickCard(3, 1), pickCard(4, 0), pickCard(4, 1),
    ]);
    expect(f2p?.ddzKind).toBe('fourTwoPairs');
    // 单王（小 < 大）、对小王 / 对大王（三副牌同王成对）& 王炸（最大）
    const sj = parseDdzCombo([pickCard(JOKER_SMALL)])!;
    const bj = parseDdzCombo([pickCard(JOKER_BIG)])!;
    const pairSJ = parseDdzCombo([pickCard(JOKER_SMALL, undefined, 0), pickCard(JOKER_SMALL, undefined, 1)])!;
    const pairBJ = parseDdzCombo([pickCard(JOKER_BIG, undefined, 0), pickCard(JOKER_BIG, undefined, 1)])!;
    const pair2 = parseDdzCombo([pickCard(RANK_2, 0), pickCard(RANK_2, 1)])!;
    const rocket = parseDdzCombo([pickCard(JOKER_SMALL), pickCard(JOKER_BIG)])!;
    expect(sj.resolved).toHaveLength(1);
    expect(bj.resolved).toHaveLength(1);
    expect(rocket.resolved).toHaveLength(2);
    expect(pairSJ.type).toBe('jokerPair');
    expect(pairSJ.label).toBe('对小王');
    expect(pairBJ.type).toBe('jokerPair');
    expect(pairBJ.label).toBe('对大王');
    expect(canDdzBeat(pairSJ, pair2, defaultRules, false)).toBe(true);
    expect(canDdzBeat(pairBJ, pairSJ, defaultRules, false)).toBe(true);
    expect(canDdzBeat(pairSJ, pairBJ, defaultRules, false)).toBe(false);
    expect(canDdzBeat(b4!, pairBJ, defaultRules, false)).toBe(true);
    expect(rocket.ddzKind).toBe('rocket');
    expect(canDdzBeat(bj, sj, defaultRules, false)).toBe(true);
    expect(canDdzBeat(sj, bj, defaultRules, false)).toBe(false);
    expect(canDdzBeat(rocket, b4!, defaultRules, false)).toBe(true);
    expect(canDdzBeat(b4!, rocket, defaultRules, false)).toBe(false);
    // 倒序下：单 4 压单 9、三带一 4 压三带一 8
    const s4 = parseDdzCombo([pickCard(4, 0)], true)!;
    const s9 = parseDdzCombo([pickCard(9, 0)], true)!;
    expect(canDdzBeat(s4, s9, defaultRules, true)).toBe(true);
    expect(canDdzBeat(s9, s4, defaultRules, true)).toBe(false);
  });
});

describe('耿子 —— 【拙算】面板、斗地主出牌与跨角色响应', () => {
  it('初始手牌先手 20 / 非先手 17；常驻手牌上限 30；获牌权全场最多摸 2、非最多降回摸 1', () => {
    const eFirst = mkEngine(undefined, { p0: gengZi }, 'p0', 11, ['p0', 'p1']);
    expect(eFirst.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(20);
    expect(totalCards(eFirst)).toBe(162);

    const eOther = mkEngine(undefined, { p1: gengZi }, 'p0', 12, ['p0', 'p1']);
    expect(eOther.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(17);
    expect(totalCards(eOther)).toBe(162);

    // 获牌权摸牌：耿子手牌最多（并列最多也算）摸 2 张
    const p0Max = [pickCard(5, 0), pickCard(8, 0), pickCard(10, 0)];
    const p1Less = [pickCard(3, 0), pickCard(4, 0)];
    const eMax = mkEngine({ p0: p0Max, p1: p1Less }, { p0: gengZi }, 'p0');
    expect(eMax.playCards('p0', [p0Max[0]!.id]).ok).toBe(true); // 剩 2 张（与 p1 并列最多！）
    expect(eMax.pass('p1').ok).toBe(true);
    expect(eMax.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(4); // 2 + 2

    // 非全场最多时，获牌权降回摸 1 张（且手牌上限 30 依然常驻生效）
    const gFew = [pickCard(10, 0), pickCard(11, 0)];
    const oppMany = [pickCard(3, 0), pickCard(4, 0), pickCard(5, 0), pickCard(6, 0)];
    const eFew = mkEngine({ p0: gFew, p1: oppMany }, { p0: gengZi }, 'p0');
    expect(eFew.snapshotFor('p0').gengZiDdzActive).toBeUndefined(); // 非最多不激活斗地主
    expect(eFew.playCards('p0', [gFew[0]!.id]).ok).toBe(true); // 剩 1 张 < 4
    expect(eFew.pass('p1').ok).toBe(true);
    expect(eFew.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(2); // 1 + 1（降回摸 1）
    expect(totalCards(eFew)).toBe(162);
  });

  it('每回合第一手启用斗地主（跨级压牌、光三非炸、免留 2 收尾）；第二手恢复干瞪眼 3 张起炸', () => {
    // 场景 1：第一手用单 K 直接跨级压单 5，第二手恢复干瞪眼（3 张同点变回炸弹！）
    const p0Hand = [pickCard(5, 0), pickCard(RANK_2, 0), pickCard(10, 0)]; // p0：♠5、♠2、♠10
    const p1Hand = [
      pickCard(13, 0), // ♠K（第一手跨级压 ♠5）
      pickCard(8, 0), pickCard(8, 1), pickCard(8, 2), // 三张 8（第二手干瞪眼算 3 炸压 ♠2！）
      pickCard(9, 0),
    ];
    const e = mkEngine({ p0: p0Hand, p1: p1Hand }, { p1: gengZi }, 'p0');
    expect(e.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true); // p0 出 ♠5
    expect(e.snapshotFor('p1').gengZiDdzActive).toBe(true);
    expect(e.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true); // 第一手：斗地主单 K 直接压单 5！
    expect(e.snapshotFor('p1').gengZiDdzActive).toBeUndefined(); // 本轮斗地主机会已用完
    expect(e.playCards('p0', [p0Hand[1]!.id]).ok).toBe(true); // p0 出单 2
    // 第二手恢复干瞪眼规则：3 张 8 作为 3 张炸弹成功压过单 2！
    expect(e.playCards('p1', [p1Hand[1]!.id, p1Hand[2]!.id, p1Hand[3]!.id]).ok).toBe(true);
    expect(e.snapshotFor('p0').table?.type).toBe('bomb');
    expect(totalCards(e)).toBe(162);

    // 场景 2：斗地主这一手豁免留 2——并列最多手牌（各 1 张）时可用单 2 直接收尾获胜！
    const f0 = [pickCard(RANK_2, 1)]; // 耿子 1 张 2（与对手 1 张并列最多！）
    const f1 = [pickCard(6, 1)];
    const eFin = mkEngine({ p0: f0, p1: f1 }, { p0: gengZi }, 'p0');
    expect(eFin.snapshotFor('p0').gengZiDdzActive).toBe(true);
    expect(eFin.playCards('p0', [f0[0]!.id]).ok).toBe(true);
    expect(eFin.isFinished).toBe(true);
    expect(eFin.snapshotFor('p0').winnerId).toBe('p0');
    expect(totalCards(eFin)).toBe(162);
  });

  it('其他玩家面对三带一只能炸掉或用界柱/玊等技能接；王炸最大连 4 炸、界柱、玊都压不住', () => {
    // 1. 耿子出三带一 → 普通玩家单/对压不了，3 张炸弹可以炸掉
    const gHand = [pickCard(6, 0), pickCard(6, 1), pickCard(6, 2), pickCard(3, 0), pickCard(12, 0)];
    const oHand = [pickCard(7, 0), pickCard(9, 0), pickCard(9, 1), pickCard(9, 2), pickCard(11, 0)];
    const e1 = mkEngine({ p0: gHand, p1: oHand }, { p0: gengZi }, 'p0');
    expect(e1.playCards('p0', [gHand[0]!.id, gHand[1]!.id, gHand[2]!.id, gHand[3]!.id]).ok).toBe(true);
    expect(e1.snapshotFor('p1').table?.ddzKind).toBe('tripleOne');
    expect(e1.playCards('p1', [oHand[0]!.id]).ok).toBe(false); // 普通单牌压不了
    expect(e1.playCards('p1', [oHand[1]!.id, oHand[2]!.id, oHand[3]!.id]).ok).toBe(true); // 3 张 9 炸弹成功炸掉！
    expect(totalCards(e1)).toBe(162);

    // 2. 界·柱神【巨能柱】可逐张差 0/1 响应耿子的三带一
    const g2 = [pickCard(6, 0, 1), pickCard(6, 1, 1), pickCard(6, 2, 1), pickCard(3, 1), pickCard(12, 1)];
    const elmyHand = [pickCard(7, 0, 1), pickCard(7, 1, 1), pickCard(7, 2, 1), pickCard(4, 0, 1), pickCard(11, 1)];
    const eElmy = mkEngine({ p0: g2, p1: elmyHand }, { p0: gengZi, p1: elmy }, 'p0');
    expect(eElmy.playCards('p0', [g2[0]!.id, g2[1]!.id, g2[2]!.id, g2[3]!.id]).ok).toBe(true);
    expect(eElmy.playCards('p1', [elmyHand[0]!.id, elmyHand[1]!.id, elmyHand[2]!.id, elmyHand[3]!.id]).ok).toBe(true);

    // 3. 耿子出王炸 → 4 炸、玊【呕哑】、界·柱神均压不住
    const rHand = [pickCard(JOKER_SMALL), pickCard(JOKER_BIG), pickCard(9, 3), pickCard(10, 3), pickCard(11, 3)];
    const bombHand = [pickCard(RANK_2, 0), pickCard(RANK_2, 1), pickCard(RANK_2, 2), pickCard(RANK_2, 3), pickCard(5, 3)];
    const eRock = mkEngine({ p0: rHand, p1: bombHand }, { p0: gengZi, p1: su }, 'p0');
    expect(eRock.playCards('p0', [rHand[0]!.id, rHand[1]!.id]).ok).toBe(true);
    expect(eRock.snapshotFor('p1').table?.ddzKind).toBe('rocket');
    expect(eRock.playCards('p1', [bombHand[0]!.id, bombHand[1]!.id, bombHand[2]!.id, bombHand[3]!.id]).ok).toBe(false);
    expect(totalCards(eRock)).toBe(162);

    // 4. 海棠倒序后，耿子第一手斗地主按倒序比大小（单 3 压单 5）
    const h0 = [pickCard(5, 2), pickCard(12, 2)]; // 海棠
    const h1 = [pickCard(RANK_3, 2), pickCard(8, 2), pickCard(9, 2)]; // 耿子（手牌最多）
    const eRev = mkEngine({ p0: h0, p1: h1 }, { p0: fishy, p1: gengZi }, 'p0');
    expect(eRev.playCards('p0', [h0[0]!.id]).ok).toBe(true); // 海棠出 5 后切倒序
    expect(eRev.snapshotFor('p1').orderReversed).toBe(true);
    expect(eRev.playCards('p1', [h1[0]!.id]).ok).toBe(true); // 倒序单 3 直接压单 5！
    expect(totalCards(eRev)).toBe(162);
  });
});

describe('耿子 —— 【自疑】', () => {
  it('轮到自己且为全场最多：无合法响应摸 1 张；有合法响应不触发（手点过也不用摸）；非全场最多不触发；30 张摸第 31 张淘汰不卡局', () => {
    // 场景 1：无合法响应 → 触发【自疑】摸 1 张
    const o1 = [pickCard(RANK_2, 0), pickCard(RANK_2, 1), pickCard(RANK_2, 2), pickCard(6, 0)]; // p0：3×2 炸弹
    const g1 = [pickCard(3, 0), pickCard(4, 0), pickCard(5, 0), pickCard(7, 0)]; // 耿子：4 张无 4 炸无王炸
    const e1 = mkEngine({ p0: o1, p1: g1 }, { p1: gengZi }, 'p0');
    expect(e1.playCards('p0', [o1[0]!.id, o1[1]!.id, o1[2]!.id]).ok).toBe(true); // p0 出 3×2 炸弹 → 轮到耿子
    // 耿子手牌 4 > 1（全场最多）且无合法响应 → 自动触发【自疑】摸 1 张（变 5 张）
    expect(e1.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(5);
    expect(totalCards(e1)).toBe(162);

    // 场景 2：有合法响应（靠斗地主跨级单 K 压单 5）→ 不触发【自疑】，且主动点过也不用摸牌！
    const o2 = [pickCard(5, 1), pickCard(6, 1)];
    const g2 = [pickCard(13, 1), pickCard(3, 1), pickCard(4, 1)]; // 3 张全场最多，有单 K 可靠斗地主响应
    const e2 = mkEngine({ p0: o2, p1: g2 }, { p1: gengZi }, 'p0');
    expect(e2.playCards('p0', [o2[0]!.id]).ok).toBe(true);
    expect(e2.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(3); // 未触发自疑
    expect(e2.pass('p1').ok).toBe(true); // 手动点过也不用摸！
    expect(e2.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(3);
    expect(totalCards(e2)).toBe(162);

    // 场景 3：非全场最多（耿子 2 张 < p0 剩 3 张）→ 无响应也不触发【自疑】
    const o3 = [pickCard(RANK_2, 0, 1), pickCard(RANK_2, 1, 1), pickCard(RANK_2, 2, 1), pickCard(6, 2), pickCard(7, 2), pickCard(8, 2)];
    const g3 = [pickCard(3, 2), pickCard(4, 2)];
    const e3 = mkEngine({ p0: o3, p1: g3 }, { p1: gengZi }, 'p0');
    expect(e3.playCards('p0', [o3[0]!.id, o3[1]!.id, o3[2]!.id]).ok).toBe(true); // p0 剩 3 张 > 耿子 2 张
    expect(e3.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(2); // 未触发自疑
    expect(totalCards(e3)).toBe(162);

    // 场景 4：3 人局耿子恰好 30 张无合法响应 → 【自疑】摸第 31 张超 30 上限淘汰，顺延到 p2 不卡局且守恒 162
    const bomb3 = [pickCard(RANK_2, 0, 2), pickCard(RANK_2, 1, 2), pickCard(RANK_2, 2, 2), pickCard(14, 3)];
    // 构造 30 张无 4 同点且无双王的手牌（每点数至多 3 张：3..Q 共 10 点 × 3 = 30 张）
    const g30: Card[] = [];
    for (let r = 3; r <= 12; r++) {
      g30.push(pickCard(r as CardRank, 0, 0), pickCard(r as CardRank, 1, 0), pickCard(r as CardRank, 2, 0));
    }
    const p2Hand = [pickCard(13, 2), pickCard(14, 2)];
    const e30 = mkEngine({ p0: bomb3, p1: g30, p2: p2Hand }, { p1: gengZi }, 'p0');
    expect(listPlayableDdz(g30, parseDdzCombo([bomb3[0]!, bomb3[1]!, bomb3[2]!]), defaultRules, false)).toHaveLength(0);
    expect(e30.playCards('p0', [bomb3[0]!.id, bomb3[1]!.id, bomb3[2]!.id]).ok).toBe(true);
    const snap30 = e30.snapshotFor('p0');
    expect(snap30.players.find((p) => p.id === 'p1')!.eliminated).toBe(true);
    expect(snap30.turnPlayerId).toBe('p2'); // 顺延到 p2 不卡局
    expect(totalCards(e30)).toBe(162);
  });
});
