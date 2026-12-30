import { describe, expect, it } from 'vitest';
import {
  JOKER_BIG,
  JOKER_SMALL,
  RANK_2,
  tigerSiJieSuitOptions,
  tigerZhiRiGiveOptions,
  type Card,
  type CardRank,
  type Suit,
} from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import elmYao from './elm-yao';
import fishy from './fishy';
import mouXiaoHua from './mou-xiao-hua';
import skywalker from './skywalker';
import su from './su';
import tiger from './tiger';
import xiaoYan from './xiao-yan';
import xinJian from './xin-jian';
import yyXue from './yy-xue';
import zuZhang from './zu-zhang';

const deck = buildDeck(3);
function pickCard(rank: CardRank, suit?: Suit, skip = 0): Card {
  const list = deck.filter((c) => c.rank === rank && (suit === undefined || c.suit === suit));
  const card = list[skip];
  if (!card) throw new Error(`找不到牌 rank=${rank} suit=${suit} skip=${skip}`);
  return card;
}

function mkEngine(
  hands: Record<string, Card[]>,
  roles: Record<string, RoleDef>,
  startPlayerId = 'p0',
  seed = 42
) {
  const players: EnginePlayer[] = Object.keys(hands).map((id, i) => ({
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
  const e = engine as unknown as {
    hands: Map<string, Card[]>;
    held: Map<string, { cards: Card[] }[]>;
    pancakes: Map<string, Card[]>;
    deck: Card[];
    discarded: Card[];
    privateDeck: Card[];
    privateDiscard: Card[];
  };
  const s = engine.snapshotFor('p0');
  const hands = [...e.hands.values()].reduce((acc, h) => acc + h.length, 0);
  const held = [...e.held.values()].reduce((acc, gs) => acc + gs.reduce((a, g) => a + g.cards.length, 0), 0);
  const pancakes = [...e.pancakes.values()].reduce((acc, cs) => acc + cs.length, 0);
  return (
    hands +
    held +
    pancakes +
    (s.table ? s.table.cards.length : 0) +
    e.deck.length +
    e.discarded.length +
    s.revealed.length +
    s.tableSide.length +
    s.stagedDiscards.reduce((acc, se) => acc + se.cards.length, 0) +
    e.privateDeck.length +
    e.privateDiscard.length
  );
}

/** 构造一个简单发牌测试桩：出牌后令自己摸 n 张 */
function mkSelfDrawRole(id: string, drawN: number): RoleDef {
  return {
    id,
    name: id,
    skills: [{ id: 'self-draw', name: '自摸测试', description: '出牌后摸牌' }],
    hooks: {
      afterPlay(ctx) {
        if (ctx.game.lastPlayPhysicalId() === ctx.self.id) {
          ctx.game.draw(ctx.self.id, drawN);
        }
      },
    },
  };
}

describe('老虎 —— 王花色最有利计算', () => {
  it('【司洁】手中任意已拥有花色均可选，不受数量最少限制', () => {
    const h1 = [pickCard(3, 0), pickCard(4, 0), pickCard(5, 1)];
    const o1 = tigerSiJieSuitOptions(h1);
    expect(o1.map((x) => x.suit)).toEqual([0, 1]);
    expect(o1[0]!.cards).toHaveLength(2);
    expect(o1[1]!.cards).toHaveLength(1);

    const hSingle = [pickCard(3, 0), pickCard(4, 0)];
    const oSingle = tigerSiJieSuitOptions(hSingle);
    expect(oSingle).toHaveLength(1);
    expect(oSingle[0]!.suit).toBe(0);
    expect(oSingle[0]!.cards).toHaveLength(2);
  });

  it('【司洁】大小王按最有利花色切换（选中普通花色时保王不白扔）', () => {
    // ♠3, ♥5, ♥6, 小王(♠/♣)：选 ♠ 保王重铸 [♠3]，选 ♥ 保王重铸 [♥5, ♥6]，选 ♣ 仅重铸 [小王]
    const h = [pickCard(3, 0), pickCard(5, 1), pickCard(6, 1), pickCard(JOKER_SMALL)];
    const opts = tigerSiJieSuitOptions(h);
    expect(opts.find((o) => o.suit === 0)?.cards.map((c) => c.id)).toEqual([h[0]!.id]);
    expect(opts.find((o) => o.suit === 1)?.cards.map((c) => c.id)).toEqual([h[1]!.id, h[2]!.id]);
    expect(opts.find((o) => o.suit === 2)?.cards.map((c) => c.id)).toEqual([h[3]!.id]);
  });

  it('【值日】全为同一花色不可交牌；多花色可交非最多花色且永不交空手牌', () => {
    // 全黑桃：不可交
    expect(tigerZhiRiGiveOptions([pickCard(3, 0), pickCard(4, 0), pickCard(5, 0)])).toEqual([]);
    // 单张王：不可交
    expect(tigerZhiRiGiveOptions([pickCard(JOKER_BIG)])).toEqual([]);
    // ♠:3 ♥:2 ♦:1 → ♥ 与 ♦ 均为非最多，♠ 不可选
    const hMulti = [
      pickCard(3, 0),
      pickCard(4, 0),
      pickCard(5, 0),
      pickCard(6, 1),
      pickCard(7, 1),
      pickCard(8, 3),
    ];
    expect(tigerZhiRiGiveOptions(hMulti).map((o) => o.suit)).toEqual([1, 3]);
    // ♠:1 ♥:1 ♣:1 ♦:1（多花色全并列）：四色均可选，任选一色仍留 3 张永不交空
    const hTied = [pickCard(3, 0), pickCard(4, 1), pickCard(5, 2), pickCard(6, 3)];
    const oTied = tigerZhiRiGiveOptions(hTied);
    expect(oTied.map((o) => o.suit)).toEqual([0, 1, 2, 3]);
    expect(oTied.every((o) => o.cards.length < hTied.length)).toBe(true);
    // ♠3, ♥5, 小王(♠/♣)：小王可当 ♠（保王交 ♥5）或当 ♣（保王交 ♠3 / ♥5）
    const hJoker = [pickCard(3, 0), pickCard(5, 1), pickCard(JOKER_SMALL)];
    const oJoker = tigerZhiRiGiveOptions(hJoker);
    expect(oJoker.find((o) => o.suit === 0)?.cards.map((c) => c.id)).toEqual([hJoker[0]!.id]);
    expect(oJoker.find((o) => o.suit === 1)?.cards.map((c) => c.id)).toEqual([hJoker[1]!.id]);
  });
});

describe('老虎 —— 【司洁】', () => {
  it('常规接牌（+1、单 2、炸弹）不触发【司洁】', () => {
    const p0Hand = [pickCard(5, 0), pickCard(RANK_2, 1), pickCard(9, 0), pickCard(9, 1)];
    const p1Hand = [
      pickCard(6, 0),
      pickCard(7, 0),
      pickCard(7, 1),
      pickCard(7, 2),
      pickCard(10, 1),
      pickCard(11, 2),
    ];
    const engine = mkEngine({ p0: p0Hand, p1: p1Hand }, { p1: tiger }, 'p0');
    // p0 出 ♠5 → p1 常规 +1 出 ♠6 → p0 常规出 ♥2 → p1 常规出 777 炸弹 → p0 过 → 轮末
    expect(engine.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p0', [p0Hand[1]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [p1Hand[1]!.id, p1Hand[2]!.id, p1Hand[3]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    // 全程无非规则接牌、无技能摸牌 → 轮末不弹【司洁】
    expect(engine.snapshotFor('p1').pendingAsk).toBeNull();
    expect(totalCards(engine)).toBe(162);
  });

  it('非规则接牌（如圣母斜视差 0 / 杰杰 Q 越级 / 玊呕哑）触发【司洁】并可重铸任意一种花色', () => {
    // 圣母用 5 接 5（差 0，非规则接牌）
    const p0Hand = [pickCard(5, 0), pickCard(12, 0), pickCard(13, 0)];
    const p1Hand = [pickCard(5, 1), pickCard(10, 1), pickCard(11, 1)];
    const p2Hand = [pickCard(3, 0), pickCard(4, 0), pickCard(8, 1), pickCard(9, 0)]; // ♠3张 ♥1张
    const engine = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p1: elmYao, p2: tiger }, 'p0');
    expect(engine.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true); // 圣母斜视 5 接 5
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);

    const ask = engine.currentAsk('p2');
    expect(ask?.kind).toBe('suit');
    expect(ask?.prompt).toContain('司洁');
    // 任意花色均可选：只列花色且附带 optionCardIds 供客户端抬牌预览
    expect(ask?.options).toEqual(['♠', '♥']);
    const spadeIds = [p2Hand[0]!.id, p2Hand[1]!.id, p2Hand[3]!.id];
    const heartId = p2Hand[2]!.id;
    expect(ask?.optionCardIds?.['♠']?.sort((a, b) => a - b)).toEqual([...spadeIds].sort((a, b) => a - b));
    expect(ask?.optionCardIds?.['♥']).toEqual([heartId]);
    expect(engine.resolveAsk('p2', { askId: ask!.askId!, choice: '♠' }).ok).toBe(true);
    const p2After = engine.snapshotFor('p2').players.find((p) => p.id === 'p2')!.hand!;
    expect(p2After).toHaveLength(4);
    expect(p2After.some((c) => c.id === heartId)).toBe(true);
    for (const sid of spadeIds) expect(p2After.some((c) => c.id === sid)).toBe(false);
    expect(totalCards(engine)).toBe(162);
  });

  it('杰杰 Q 压非 J 与 玊呕哑均算非规则接牌触发【司洁】（统一花色抬牌预览，无冗余不发动选项）', () => {
    // 杰杰单 Q 压单 5
    const p0Hand = [pickCard(5, 0), pickCard(10, 0), pickCard(11, 0)];
    const p1Hand = [pickCard(12, 1), pickCard(9, 1), pickCard(8, 1)];
    const p2Hand = [pickCard(3, 0), pickCard(4, 1), pickCard(7, 2)]; // 三色各 1 张
    const e1 = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p1: skywalker, p2: tiger }, 'p0');
    expect(e1.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(e1.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(e1.pass('p2').ok).toBe(true);
    expect(e1.pass('p0').ok).toBe(true);
    const ask1 = e1.currentAsk('p2');
    expect(ask1?.kind).toBe('suit');
    expect(ask1?.prompt).toContain('司洁');
    expect(ask1?.options).toEqual(['♠', '♥', '♣']);
    expect(e1.resolveAsk('p2', { askId: ask1!.askId!, choice: ask1!.options![0] }).ok).toBe(true);
    expect(totalCards(e1)).toBe(162);

    // 玊呕哑用对 5 压单 5；老虎单花色手牌同样走 suit + optionCardIds（1 个花色，客户端自动预选抬牌）
    const s0 = [pickCard(5, 0), pickCard(10, 0), pickCard(11, 0)];
    const s1 = [pickCard(5, 1), pickCard(5, 2), pickCard(9, 1), pickCard(8, 1)];
    const s2 = [pickCard(3, 0), pickCard(4, 0), pickCard(7, 0)];
    const e2 = mkEngine({ p0: s0, p1: s1, p2: s2 }, { p1: su, p2: tiger }, 'p0');
    expect(e2.playCards('p0', [s0[0]!.id]).ok).toBe(true);
    expect(e2.playCards('p1', [s1[0]!.id, s1[1]!.id]).ok).toBe(true);
    expect(e2.pass('p2').ok).toBe(true);
    expect(e2.pass('p0').ok).toBe(true);
    const ask2 = e2.currentAsk('p2');
    expect(ask2?.kind).toBe('suit');
    expect(ask2?.options).toEqual(['♠']);
    expect(ask2?.optionCardIds?.['♠']).toHaveLength(3);
    expect(ask2?.prompt).toContain('司洁');
    expect(e2.resolveAsk('p2', { askId: ask2!.askId!, choice: 'decline' }).ok).toBe(true);
    expect(totalCards(e2)).toBe(162);
  });

  it('纯重铸（海棠【隐匿】）不算技能摸牌：既不被【值日】拦截，也不触发【司洁】', () => {
    const p0Hand = [pickCard(5, 0), pickCard(9, 0), pickCard(10, 0)];
    const p1Hand = [pickCard(3, 1), pickCard(4, 1), pickCard(8, 2)]; // 海棠整轮不出牌
    const p2Hand = [pickCard(3, 0), pickCard(4, 0), pickCard(7, 3)]; // 老虎
    const engine = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p1: fishy, p2: tiger }, 'p0');
    expect(engine.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    // 轮末：海棠【隐匿】优先（priority 1000）询问重铸
    const yinNiAsk = engine.currentAsk('p1');
    expect(yinNiAsk?.kind).toBe('pickCards');
    expect(engine.resolveAsk('p1', { askId: yinNiAsk!.askId!, cardIds: [p1Hand[0]!.id] }).ok).toBe(true);
    // 重铸既不触发【值日】，也不触发【司洁】→ 直接进入下一轮
    expect(engine.snapshotFor('p2').pendingAsk).toBeNull();
    expect(totalCards(engine)).toBe(162);
  });
});

describe('老虎 —— 【值日】与跨角色联动', () => {
  it('【值日】放弃不消耗次数；确认后代摸等量牌并可选交出非最多花色，且该代摸触发本轮【司洁】', () => {
    const drawer = mkSelfDrawRole('drawer', 2);
    const p0Hand = [pickCard(5, 0), pickCard(7, 0), pickCard(10, 0), pickCard(11, 0)];
    // 老虎手牌：全黑桃 2 张 + 红桃 1 张（交牌可选红桃）
    const p1Hand = [pickCard(6, 0), pickCard(8, 0), pickCard(9, 0), pickCard(4, 1)];
    const engine = mkEngine({ p0: p0Hand, p1: p1Hand }, { p0: drawer, p1: tiger }, 'p0');

    // 第 1 次技能摸牌：p0 出 ♠5 触发摸 2 → 老虎点放弃（不消耗次数，p0 照常摸 2）
    expect(engine.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    const ask1 = engine.currentAsk('p1');
    expect(ask1?.kind).toBe('confirm');
    expect(ask1?.prompt).toContain('值日');
    expect(engine.resolveAsk('p1', { askId: ask1!.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(5); // 4 - 1 + 2

    // p1 用 ♠6 压 ♠5 → p0 出 ♠7 再次触发摸 2 → 老虎仍可发动【值日】！
    expect(engine.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p0', [p0Hand[1]!.id]).ok).toBe(true);
    const ask2 = engine.currentAsk('p1');
    expect(ask2?.kind).toBe('confirm');
    expect(ask2?.prompt).toContain('值日');
    const p0BeforeSub = engine.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount;
    const p1BeforeSub = engine.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount;

    // 确认代摸：老虎摸 2 张，随后弹交牌选项
    expect(engine.resolveAsk('p1', { askId: ask2!.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(p0BeforeSub);
    expect(engine.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(p1BeforeSub + 2);

    const giveAsk = engine.currentAsk('p1');
    expect(giveAsk?.kind).toBe('suit');
    expect(giveAsk?.prompt).toContain('值日');
    expect(giveAsk?.options).not.toContain('不交牌');
    const giveOpt = giveAsk!.options![0]!;
    const giveCount = giveAsk!.optionCardIds![giveOpt]!.length;
    expect(engine.resolveAsk('p1', { askId: giveAsk!.askId!, choice: giveOpt }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(p0BeforeSub + giveCount);
    expect(engine.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(p1BeforeSub + 2 - giveCount);

    // 本轮已消耗【值日】→ 过牌收轮，轮末因本轮发生过技能摸牌触发【司洁】
    expect(engine.pass('p1').ok).toBe(true);
    const siJieAsk = engine.currentAsk('p1');
    expect(siJieAsk?.prompt).toContain('司洁');
    expect(engine.resolveAsk('p1', { askId: siJieAsk!.askId!, choice: 'decline' }).ok).toBe(true);
    expect(totalCards(engine)).toBe(162);
  });

  it('【值日】每回合限一次，消耗后本轮不再拦截第二次技能摸牌', () => {
    const drawer = mkSelfDrawRole('drawer', 1);
    const p0Hand = [pickCard(5, 0), pickCard(7, 0), pickCard(9, 0), pickCard(11, 0)];
    const p1Hand = [pickCard(6, 0), pickCard(8, 0), pickCard(10, 1)];
    const engine = mkEngine({ p0: p0Hand, p1: p1Hand }, { p0: drawer, p1: tiger }, 'p0');

    expect(engine.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    const ask1 = engine.currentAsk('p1');
    expect(ask1?.kind).toBe('confirm');
    expect(engine.resolveAsk('p1', { askId: ask1!.askId!, choice: 'yes' }).ok).toBe(true);
    const giveAsk = engine.currentAsk('p1');
    if (giveAsk) expect(engine.resolveAsk('p1', { askId: giveAsk.askId!, choice: 'decline' }).ok).toBe(true);

    // p1 压 6 → p0 再出 7 触发技能摸 1：本轮已用过【值日】，直接给 p0 摸 1，不再询问老虎
    const p0Before = engine.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount;
    expect(engine.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p0', [p0Hand[1]!.id]).ok).toBe(true);
    expect(engine.currentAsk('p1')).toBeNull();
    expect(engine.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(p0Before); // -1 + 1
    expect(totalCards(engine)).toBe(162);
  });

  it('【值日】受四层保护（硝烟血压 ≥8 免疫）与辛歼【障目】约束（猜错不耗次且恢复原摸牌）', () => {
    // 1. 硝烟手牌 ≥8 触发血压保护：组长【处分·检讨】本身被血压挡，改用硝烟自摸桩验证【值日】不拦截受血压保护的目标
    const p0Hand = [
      pickCard(3, 0),
      pickCard(4, 0),
      pickCard(5, 0),
      pickCard(6, 0),
      pickCard(7, 0),
      pickCard(8, 0),
      pickCard(9, 0),
      pickCard(10, 0),
      pickCard(11, 0),
    ]; // 9 张（含出 1 张后仍 ≥8）
    const p1Hand = [pickCard(4, 1), pickCard(12, 1), pickCard(13, 2)];
    const eBp = mkEngine({ p0: p0Hand, p1: p1Hand }, { p0: xiaoYan, p1: tiger }, 'p1');
    // p1 出 ♥4 → 轮到硝烟（手牌 9≥8，血压生效中）自动弹出【讲题】确认，确认后摸 1 → 老虎不得拦截
    expect(eBp.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    const jtAsk = eBp.currentAsk('p0');
    expect(jtAsk?.kind).toBe('confirm');
    expect(jtAsk?.prompt).toContain('讲题');
    expect(eBp.resolveAsk('p0', { askId: jtAsk!.askId!, choice: 'yes' }).ok).toBe(true);
    // 血压 ≥8 拦截老虎【值日】，此时直接进入硝烟选代打者的询问，老虎无询问且硝烟已摸到第 10 张
    expect(eBp.currentAsk('p1')).toBeNull();
    expect(eBp.currentAsk('p0')?.kind).toBe('pickTarget');
    expect(eBp.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(10);

    // 2. 辛歼被组长【处分·检讨】令摸 2 → 老虎确认【值日】→ 触发【障目】猜手牌数
    const x0 = [pickCard(5, 0), pickCard(9, 0), pickCard(10, 0)]; // 组长
    const x1 = [pickCard(6, 0), pickCard(11, 0), pickCard(12, 0), pickCard(13, 0)]; // 辛歼（压牌后剩 3 张）
    const x2 = [pickCard(3, 0), pickCard(4, 0), pickCard(7, 1)]; // 老虎
    const eZm = mkEngine({ p0: x0, p1: x1, p2: x2 }, { p0: zuZhang, p1: xinJian, p2: tiger }, 'p0');
    // 先跳过开局组长【温柔】询问
    const wenRouZm = eZm.currentAsk('p0');
    if (wenRouZm) expect(eZm.resolveAsk('p0', { askId: wenRouZm.askId!, choice: 'decline' }).ok).toBe(true);
    expect(eZm.playCards('p0', [x0[0]!.id]).ok).toBe(true);
    expect(eZm.playCards('p1', [x1[0]!.id]).ok).toBe(true); // 辛歼压组长 → 触发处分
    const cfAsk = eZm.currentAsk('p0');
    expect(cfAsk?.kind).toBe('choice');
    const jianTao = cfAsk!.options!.find((o) => o.includes('检讨'))!;
    expect(eZm.resolveAsk('p0', { askId: cfAsk!.askId!, choice: jianTao }).ok).toBe(true);
    // 处分先过组长的障目猜牌（辛歼剩 3 张）
    const zm0 = eZm.currentAsk('p0');
    expect(zm0?.kind).toBe('guess');
    expect(eZm.resolveAsk('p0', { askId: zm0!.askId!, guess: 3 }).ok).toBe(true);
    const zmDraw0 = eZm.currentAsk('p1');
    expect(zmDraw0?.kind).toBe('choice');
    expect(eZm.resolveAsk('p1', { askId: zmDraw0!.askId!, choice: '摸 1 张' }).ok).toBe(true);

    // 处分令辛歼摸 2 张 → 被老虎【值日】拦截！
    const zrAsk = eZm.currentAsk('p2');
    expect(zrAsk?.kind).toBe('confirm');
    expect(zrAsk?.prompt).toContain('值日');
    expect(eZm.resolveAsk('p2', { askId: zrAsk!.askId!, choice: 'yes' }).ok).toBe(true);

    // 触发老虎对辛歼的【障目】猜牌：故意猜错（9）→ 值日失效不耗次、辛歼照常摸 2 张 + 障目摸 1 张
    const zmTiger = eZm.currentAsk('p2');
    expect(zmTiger?.kind).toBe('guess');
    expect(eZm.resolveAsk('p2', { askId: zmTiger!.askId!, guess: 9 }).ok).toBe(true);
    // 辛歼原手牌 3 张 + 处分 2 张 + 组长障目挂账 1 张 = 6 张（老虎的障目猜错后本次未消耗值日）
    const tigerState = eZm.snapshotFor('p2').players.find((p) => p.id === 'p2')!.roleState as { zhiRiUsed: boolean };
    expect(tigerState.zhiRiUsed).toBe(false);
    expect(totalCards(eZm)).toBe(216);
  });

  it('【值日】与谋·小花【辩才】共存：先问【值日】，代摸则不触发【辩才】，放弃则【辩才】照常触发', () => {
    const p0Hand = [pickCard(5, 0), pickCard(10, 0), pickCard(11, 0)]; // 组长
    const p1Hand = [pickCard(6, 0), pickCard(9, 1), pickCard(12, 2)]; // 谋·小花
    const p2Hand = [pickCard(3, 0), pickCard(4, 0), pickCard(7, 1)]; // 老虎

    const skipStartAsks = (eng: GameEngine) => {
      for (let i = 0; i < 6; i++) {
        const pending = eng.snapshotFor('p0').pendingAsk;
        if (!pending) break;
        const full = eng.currentAsk(pending.playerId);
        const choice = full?.options?.includes('放弃') ? '放弃' : 'decline';
        expect(eng.resolveAsk(pending.playerId, { askId: pending.askId, choice }).ok).toBe(true);
      }
    };

    // 分支 A：老虎接受【值日】→ 谋·小花不再弹【辩才】
    const eA = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p0: zuZhang, p1: mouXiaoHua, p2: tiger }, 'p0');
    skipStartAsks(eA);
    expect(eA.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(eA.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    const cfA = eA.currentAsk('p0')!;
    expect(eA.resolveAsk('p0', { askId: cfA.askId!, choice: cfA.options!.find((o) => o.includes('检讨')) }).ok).toBe(true);
    const zrA = eA.currentAsk('p2');
    expect(zrA?.prompt).toContain('值日');
    expect(eA.resolveAsk('p2', { askId: zrA!.askId!, choice: 'yes' }).ok).toBe(true);
    const giveA = eA.currentAsk('p2');
    if (giveA) expect(eA.resolveAsk('p2', { askId: giveA.askId!, choice: 'decline' }).ok).toBe(true);
    expect(eA.currentAsk('p1')).toBeNull();
    expect(totalCards(eA)).toBe(162);

    // 分支 B：老虎放弃【值日】→ 轮到谋·小花弹【辩才】
    const eB = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p0: zuZhang, p1: mouXiaoHua, p2: tiger }, 'p0');
    skipStartAsks(eB);
    expect(eB.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(eB.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    const cfB = eB.currentAsk('p0')!;
    expect(eB.resolveAsk('p0', { askId: cfB.askId!, choice: cfB.options!.find((o) => o.includes('检讨')) }).ok).toBe(true);
    const zrB = eB.currentAsk('p2');
    expect(zrB?.prompt).toContain('值日');
    expect(eB.resolveAsk('p2', { askId: zrB!.askId!, choice: 'decline' }).ok).toBe(true);
    const bcB = eB.currentAsk('p1');
    expect(bcB?.kind).toBe('confirm');
    expect(bcB?.prompt).toContain('辩才');
    expect(eB.resolveAsk('p1', { askId: bcB!.askId!, choice: 'decline' }).ok).toBe(true);
    expect(totalCards(eB)).toBe(162);
  });

  it('【值日】可拦截雪灾天使【巨石】判定失败摸回：代摸该判定牌、可选交牌、续判衔接正常、放弃则雪灾照常摸回', () => {
    const p0Hand = [pickCard(RANK_2, 0), pickCard(9, 0), pickCard(10, 0)]; // 玩家0 出单2
    const p1Hand = [pickCard(13, 0), pickCard(13, 1), pickCard(13, 2)]; // 雪灾
    const p2Hand = [pickCard(4, 0), pickCard(5, 0), pickCard(6, 1)]; // 老虎（♠2张、♥1张）

    // 分支 A：老虎接受【值日】代替雪灾摸回判定牌
    const eA = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p1: yyXue, p2: tiger }, 'p0');
    const deckA = (eA as unknown as { deck: Card[] }).deck;
    const judgeCardA = deckA[deckA.length - 1]!;
    // 选择与牌堆顶花色不同的花色确保判定失败
    const missSuitA = judgeCardA.rank >= 16 ? '♠' : judgeCardA.suit === 0 ? '♥' : '♠';
    // 确保非大王/小王意外命中（若顶牌是大王则选 ♠，小王选 ♥）
    const safeMissA = judgeCardA.rank === 17 ? '♠' : judgeCardA.rank === 16 ? '♥' : missSuitA;

    expect(eA.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    const jsConfirmA = eA.currentAsk('p1')!;
    expect(jsConfirmA.kind).toBe('confirm');
    expect(eA.resolveAsk('p1', { askId: jsConfirmA.askId!, choice: 'yes' }).ok).toBe(true);
    const jsSuitA = eA.currentAsk('p1')!;
    expect(jsSuitA.kind).toBe('suit');
    expect(eA.resolveAsk('p1', { askId: jsSuitA.askId!, choice: safeMissA }).ok).toBe(true);

    // 判定失败后，先弹出老虎【值日】拦截判定牌摸回！
    const zrAskA = eA.currentAsk('p2');
    expect(zrAskA?.kind).toBe('confirm');
    expect(zrAskA?.prompt).toContain('值日');
    expect(zrAskA?.prompt).toContain('摸回判定牌');
    expect(eA.resolveAsk('p2', { askId: zrAskA!.askId!, choice: 'yes' }).ok).toBe(true);

    // 老虎拿到那张精确的判定牌，雪灾手牌数不变（仍为 3）
    const tigerHandA = eA.snapshotFor('p2').players.find((p) => p.id === 'p2')!.hand!;
    expect(tigerHandA.some((c) => c.id === judgeCardA.id)).toBe(true);
    expect(eA.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(3);

    // 老虎选择将非数量最多花色交给雪灾（若此时有可选花色）
    const giveAskA = eA.currentAsk('p2');
    expect(giveAskA?.kind).toBe('suit');
    const heartOpt = giveAskA!.options!.includes('♥') ? '♥' : 'decline';
    expect(eA.resolveAsk('p2', { askId: giveAskA!.askId!, choice: heartOpt }).ok).toBe(true);

    // 老虎【值日】结清后，顺畅恢复雪灾【巨石】续判花色询问！
    const retryAskA = eA.currentAsk('p1');
    expect(retryAskA?.kind).toBe('suit');
    expect(retryAskA?.prompt).toContain('继续声明花色');
    expect(eA.resolveAsk('p1', { askId: retryAskA!.askId!, choice: 'decline' }).ok).toBe(true);
    expect(totalCards(eA)).toBe(162);

    // 分支 B：老虎放弃【值日】→ 不消耗次数，雪灾照常摸回该判定牌
    const eB = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p1: yyXue, p2: tiger }, 'p0');
    const deckB = (eB as unknown as { deck: Card[] }).deck;
    const judgeCardB = deckB[deckB.length - 1]!;
    const safeMissB = judgeCardB.rank === 17 ? '♠' : judgeCardB.rank === 16 ? '♥' : judgeCardB.suit === 0 ? '♥' : '♠';

    expect(eB.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    const jsConfirmB = eB.currentAsk('p1')!;
    expect(eB.resolveAsk('p1', { askId: jsConfirmB.askId!, choice: 'yes' }).ok).toBe(true);
    const jsSuitB = eB.currentAsk('p1')!;
    expect(eB.resolveAsk('p1', { askId: jsSuitB.askId!, choice: safeMissB }).ok).toBe(true);

    const zrAskB = eB.currentAsk('p2')!;
    expect(zrAskB.prompt).toContain('摸回判定牌');
    expect(eB.resolveAsk('p2', { askId: zrAskB.askId!, choice: 'decline' }).ok).toBe(true);

    // 雪灾摸回该判定牌（3→4），老虎手牌仍为 3 且本轮【值日】未消耗
    const yyHandB = eB.snapshotFor('p1').players.find((p) => p.id === 'p1')!.hand!;
    expect(yyHandB.some((c) => c.id === judgeCardB.id)).toBe(true);
    expect(eB.snapshotFor('p2').players.find((p) => p.id === 'p2')!.handCount).toBe(3);
    const tigerStB = eB.snapshotFor('p2').players.find((p) => p.id === 'p2')!.roleState as { zhiRiUsed: boolean };
    expect(tigerStB.zhiRiUsed).toBe(false);

    // 雪灾续判询问正常出现并放弃
    const retryAskB = eB.currentAsk('p1')!;
    expect(retryAskB.kind).toBe('suit');
    expect(eB.resolveAsk('p1', { askId: retryAskB.askId!, choice: 'decline' }).ok).toBe(true);
    expect(totalCards(eB)).toBe(162);
  });
});
