import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import dukko from './dukko';

const deck = buildDeck(3);
const byRankSuit = (rank: number, suit: number) => deck.find((c) => c.rank === rank && c.suit === suit)!;

/** 陪练角色：不注册任何钩子 */
const dummy: RoleDef = {
  id: 'dummy',
  name: '陪练',
  skills: [{ id: 'wu', name: '无', description: '无技能' }],
};

function mkEngine(hands: Record<string, Card[]>, roles: Record<string, RoleDef>, startPlayerId = 'p0') {
  const players: EnginePlayer[] = Object.keys(hands).map((id, i) => ({
    id,
    name: `玩家${i}`,
    roleId: roles[id]?.id ?? '',
  }));
  const registry: RoleRegistry = new Map(Object.values(roles).map((r) => [r.id, r]));
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(7),
    startPlayerId,
    roles: registry,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

const snapOf = (engine: GameEngine, id: string) => engine.snapshotFor(id);
const handOf = (engine: GameEngine, id: string) => snapOf(engine, id).players.find((p) => p.id === id)!.handCount;
const askOf = (engine: GameEngine, id: string) => engine.currentAsk(id) as unknown as SkillAsk | null;
const pivotOf = (engine: GameEngine, id: string) => snapOf(engine, id).starPivots.find((p) => p.playerId === id);
const pivotCount = (engine: GameEngine, id: string) => pivotOf(engine, id)?.count ?? 0;

/** 测试用：直接布置星枢内容（正常流程里只有引擎自己会写） */
function setPivot(engine: GameEngine, id: string, cards: Card[]) {
  (engine as unknown as { starPivot: Map<string, Card[]> }).starPivot.set(id, cards);
}
const pivotIds = (engine: GameEngine, id: string) =>
  (engine as unknown as { starPivot: Map<string, Card[]> }).starPivot.get(id)?.map((c) => c.id) ?? [];

/** 清掉「一轮开始前」的询问（开局排序 + 织命① 直接亮牌后跳过） */
function skipRoundStart(engine: GameEngine, id = 'p0') {
  for (let i = 0; i < 8; i++) {
    const ask = askOf(engine, id);
    if (!ask) return;
    if (ask.kind === 'order') {
      engine.resolveAsk(id, { askId: ask.askId!, order: (ask.cards ?? []).map((c) => c.id) });
    } else if (ask.kind === 'pickCards') {
      engine.resolveAsk(id, { askId: ask.askId!, choice: 'decline' });
    } else {
      return;
    }
  }
}

describe('嘟嘟可 —— 星枢', () => {
  it('开局随机 8 张进星枢，不占手牌；连本人也看不到牌面', () => {
    const hands = { p0: [byRankSuit(5, 0), byRankSuit(6, 1)], p1: [byRankSuit(6, 0)] };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy });
    expect(pivotCount(engine, 'p0')).toBe(8);
    expect(handOf(engine, 'p0')).toBe(2);
    // 暗置私有区：本人视角也只有张数，没有牌面
    expect(pivotOf(engine, 'p0')!.cards).toBeNull();
    const otherView = snapOf(engine, 'p1').starPivots.find((p) => p.playerId === 'p0')!;
    expect(otherView.count).toBe(8);
    expect(otherView.cards).toBeNull();
  });

  it('开局排序：第一轮开始前就能看到牌面、不限时；拖动后的顺序就是摸牌顺序', () => {
    const hands = { p0: [byRankSuit(5, 0), byRankSuit(6, 1)], p1: [byRankSuit(6, 0)] };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy });
    const ask = askOf(engine, 'p0');
    expect(ask?.kind).toBe('order');
    expect(ask?.faceDown).toBe(false);
    expect(ask?.timeoutMs).toBe(0);
    expect(ask?.cards?.length).toBe(8);
    const reversed = [...ask!.cards!].reverse().map((c) => c.id);
    engine.resolveAsk('p0', { askId: ask!.askId!, order: reversed });
    expect(pivotIds(engine, 'p0')).toEqual(reversed);
  });

  it('摸牌时从星枢取：轮末摸牌先吃星枢', () => {
    const hands = { p0: [byRankSuit(5, 0), byRankSuit(6, 1)], p1: [byRankSuit(9, 0)] };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy });
    skipRoundStart(engine);
    const beforePivot = pivotCount(engine, 'p0');
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    // 一轮开始钩子先跑（织命①控牌堆顶），跑完才进入摸牌阶段
    skipRoundStart(engine);
    // 轮末：p0 是最后出牌者，摸 1 张 → 从星枢取
    expect(pivotCount(engine, 'p0')).toBe(beforePivot - 1);
    expect(handOf(engine, 'p0')).toBe(2);
  });

  it('星枢被摸空 → 失去所有技能，之后照常从公共牌堆摸', () => {
    const hands = { p0: [byRankSuit(5, 0), byRankSuit(6, 1)], p1: [byRankSuit(9, 0)] };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy });
    skipRoundStart(engine);
    setPivot(engine, 'p0', [byRankSuit(7, 0)]);
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    skipRoundStart(engine); // 先过「一轮开始前」的询问，才轮到摸牌阶段
    expect(pivotCount(engine, 'p0')).toBe(0);
    expect(snapOf(engine, 'p0').skillsLostIds).toContain('p0');
    expect(handOf(engine, 'p0')).toBe(2);
  });
});

describe('嘟嘟可 —— 织命(1)：回合开始前控牌堆顶', () => {
  it('不是轮到自己才问：别人起牌时、任何人还没出牌就先问织命①', () => {
    const hands = { p0: [byRankSuit(5, 0), byRankSuit(6, 1)], p1: [byRankSuit(6, 0)] };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy }, 'p1');
    // 排序询问先来；排完直接就是织命①（此时起牌者是 p1，还没出牌）
    const orderAsk = askOf(engine, 'p0')!;
    expect(orderAsk.kind).toBe('order');
    engine.resolveAsk('p0', { askId: orderAsk.askId!, order: orderAsk.cards!.map((c) => c.id) });
    const pickAsk = askOf(engine, 'p0')!;
    expect(pickAsk.kind).toBe('pickCards');
    expect(pickAsk.cards?.length).toBe(2);
    // 询问挂起期间起牌者也不能出牌
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(false);
  });

  it('织命①：选 1 张进星枢、另一张回牌堆顶', () => {
    const hands = { p0: [byRankSuit(5, 0), byRankSuit(6, 1)], p1: [byRankSuit(6, 0)] };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy });
    const orderAsk = askOf(engine, 'p0')!;
    engine.resolveAsk('p0', { askId: orderAsk.askId!, order: orderAsk.cards!.map((c) => c.id) });
    const pickAsk = askOf(engine, 'p0')!;
    expect(pickAsk.kind).toBe('pickCards');
    expect(pickAsk.cards?.length).toBe(2);
    const beforeCount = pivotCount(engine, 'p0');
    const beforeDeck = snapOf(engine, 'p0').deckCount; // 两张已暂时取出
    const pick = pickAsk.cards![0]!;
    engine.resolveAsk('p0', { askId: pickAsk.askId!, cardIds: [pick.id] });
    expect(pivotCount(engine, 'p0')).toBe(beforeCount + 1);
    expect(snapOf(engine, 'p0').deckCount).toBe(beforeDeck + 1); // 另一张放回
    expect(pivotIds(engine, 'p0')).toContain(pick.id);
  });

  it('织命①：跳过 = 两张都放回牌堆顶，星枢不变、本轮仍可发动织命②', () => {
    const hands = { p0: [byRankSuit(5, 0), byRankSuit(6, 1)], p1: [byRankSuit(6, 0)] };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy });
    const orderAsk = askOf(engine, 'p0')!;
    const deckBefore = snapOf(engine, 'p0').deckCount;
    engine.resolveAsk('p0', { askId: orderAsk.askId!, order: orderAsk.cards!.map((c) => c.id) });
    const pickAsk = askOf(engine, 'p0')!;
    const beforeCount = pivotCount(engine, 'p0');
    engine.resolveAsk('p0', { askId: pickAsk.askId!, choice: 'decline' });
    expect(pivotCount(engine, 'p0')).toBe(beforeCount);
    expect(snapOf(engine, 'p0').deckCount).toBe(deckBefore); // 两张原样放回
  });
});

describe('嘟嘟可 —— 织命(2)', () => {
  it('跳过织命① 后，接不上牌的那轮轮末仍会问织命②', () => {
    const hands = {
      p0: [byRankSuit(4, 0), byRankSuit(7, 1)],
      p1: [byRankSuit(3, 0), byRankSuit(9, 1)],
    };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy }, 'p1');
    setPivot(engine, 'p0', [byRankSuit(13, 0), byRankSuit(12, 0)]);
    skipRoundStart(engine); // 排序 + 织命① 选「跳过」
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const ask = askOf(engine, 'p0');
    expect(ask?.kind).toBe('confirm');
    expect(ask?.prompt).toContain('织命');
  });

  it('织命② 成功：星枢翻出的平均值更大 → 由她起下一轮', () => {
    const hands = {
      p0: [byRankSuit(4, 0), byRankSuit(7, 1)],
      p1: [byRankSuit(3, 0), byRankSuit(9, 1)],
    };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy }, 'p1');
    // 星枢顶放 K；被压的那手是单张 3 → 13 > 3
    setPivot(engine, 'p0', [byRankSuit(13, 0), byRankSuit(5, 0), byRankSuit(5, 1)]);
    skipRoundStart(engine);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const ask = askOf(engine, 'p0')!;
    expect(ask.kind).toBe('confirm');
    const r = engine.resolveAsk('p0', { askId: ask.askId!, choice: 'yes' });
    expect(r.ok).toBe(true);
    // 收轮 → 新一轮开始钩子（织命①）先于摸牌阶段
    skipRoundStart(engine);
    const snap = snapOf(engine, 'p0');
    // 翻 1 张进弃牌堆 + 起牌摸 1 张（都从星枢取）
    expect(pivotCount(engine, 'p0')).toBe(1);
    expect(snap.roundLeaderId).toBe('p0');
    expect(snap.turnPlayerId).toBe('p0');
  });

  it('织命② 失败：平均值不够 → 从星枢摸 1 张，本轮照样结束', () => {
    const hands = {
      p0: [byRankSuit(4, 0), byRankSuit(7, 1)],
      p1: [byRankSuit(3, 0), byRankSuit(9, 1)],
    };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy }, 'p1');
    // 星枢顶放 3；被压的那手也是单张 3 → 3 不大于 3
    setPivot(engine, 'p0', [byRankSuit(3, 1), byRankSuit(6, 0), byRankSuit(7, 0)]);
    skipRoundStart(engine);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const beforeHand = handOf(engine, 'p0');
    expect(engine.pass('p0').ok).toBe(true);
    const ask = askOf(engine, 'p0')!;
    engine.resolveAsk('p0', { askId: ask.askId!, choice: 'yes' });
    // 翻 1 张（3）+ 从星枢摸 1 张（6）→ 星枢剩 1
    expect(pivotCount(engine, 'p0')).toBe(1);
    // 手牌 = 原 2 + 星枢摸的 1
    expect(handOf(engine, 'p0')).toBe(beforeHand + 1);
    // 牌权没有被改到她身上
    expect(snapOf(engine, 'p0').roundLeaderId).not.toBe('p0');
  });

  it('自己不接牌就不问织命②：本轮最后出牌者就是她时跳过', () => {
    const hands = {
      p0: [byRankSuit(5, 0), byRankSuit(6, 1)],
      p1: [byRankSuit(9, 0), byRankSuit(10, 1)],
    };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy }, 'p0');
    setPivot(engine, 'p0', [byRankSuit(13, 0)]);
    skipRoundStart(engine);
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    // 轮末不问织命②（此时可能已经弹出下一轮的织命①，但绝不能是 confirm）
    expect(askOf(engine, 'p0')?.kind ?? null).not.toBe('confirm');
  });

  it('第二轮照样会弹织命①（本轮标记在轮末复位）', () => {
    const hands = {
      p0: [byRankSuit(4, 0), byRankSuit(7, 1)],
      p1: [byRankSuit(3, 0), byRankSuit(9, 1), byRankSuit(10, 2)],
    };
    const engine = mkEngine(hands, { p0: dukko, p1: dummy }, 'p1');
    setPivot(engine, 'p0', [byRankSuit(13, 0), byRankSuit(12, 0)]);
    skipRoundStart(engine);
    // 第一轮：p1 出 3 → p0 接不上 → 轮末织命② 询问，放弃
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const ask2 = askOf(engine, 'p0')!;
    expect(ask2.kind).toBe('confirm');
    engine.resolveAsk('p0', { askId: ask2.askId!, choice: 'decline' });
    // 新一轮一开始（还没人出牌）就必须再问一次织命①
    const again = askOf(engine, 'p0');
    expect(again?.kind).toBe('pickCards');
    expect(again?.cards?.length).toBe(2);
  });
});
