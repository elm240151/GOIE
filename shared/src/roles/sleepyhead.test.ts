import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import sleepyhead from './sleepyhead';

const deck = buildDeck(3);
const byRank = (r: number, n: number) => deck.filter((c) => c.rank === r).slice(0, n);

function mkEngine(
  hands: Record<string, Card[]>,
  roles: Record<string, RoleDef>,
  startPlayerId = 'p0',
  seed = 11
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

function askOf(engine: GameEngine, playerId: string): SkillAsk {
  const a = engine.snapshotFor(playerId).pendingAsk;
  expect(a).not.toBeNull();
  return a as unknown as SkillAsk;
}

/** 发动【眠龙】并处理随之而来的「要不要顺手摸 1 张进睡眠之家？」询问 */
function sleepNow(engine: GameEngine, drawIntoHouse = false) {
  const r = engine.useSkillAction('p0', { skillId: 'mian-long' });
  expect(r.ok).toBe(true);
  const ask = engine.snapshotFor('p0').pendingAsk as unknown as SkillAsk | null;
  if (ask) {
    engine.resolveAsk('p0', { askId: ask.askId!, choice: drawIntoHouse ? 'yes' : 'no' });
  }
  return r;
}

const snapOf = (engine: GameEngine, id: string) => engine.snapshotFor(id);
const handOf = (engine: GameEngine, id: string) =>
  snapOf(engine, id).players.find((p) => p.id === id)!.handCount;
const isAsleep = (engine: GameEngine, id: string) => snapOf(engine, id).asleepIds.includes(id);
const houseOf = (engine: GameEngine, id: string) =>
  snapOf(engine, id).sleepHouses.find((h) => h.playerId === id)?.cards ?? [];

/** 只有 onDeal 的桩：开牌时烧掉牌堆尾部 n 张（测试里用来把「王」从牌堆顶挪开） */
function burnerStub(n: number): RoleDef {
  return {
    id: 'burner',
    name: '烧牌桩',
    skills: [{ id: 'burn', name: '烧牌', description: '测试用' }],
    hooks: {
      onDeal(ctx) {
        ctx.game.draw('p2', n);
      },
    },
  };
}

/** 只有 onDeal 的桩：开牌时把 n 张牌塞进 p0 的睡眠之家（模拟「睡够 6 张」） */
function houseStub(pour: number): RoleDef {
  return {
    id: 'house-stub',
    name: '桩',
    skills: [{ id: 'zhuang', name: '桩', description: '测试用' }],
    hooks: {
      onDeal(ctx) {
        if (pour > 0) ctx.game.sleepAdd('p0', pour);
      },
    },
  };
}

describe('修普诺斯 —— 眠龙', () => {
  it('发动眠龙后进入睡眠，这一回合直接结束、牌权交下家', () => {
    const hands = { p0: [...byRank(9, 3)], p1: [...byRank(10, 3)] };
    const engine = mkEngine(hands, { p0: sleepyhead }, 'p0');
    sleepNow(engine);
    expect(isAsleep(engine, 'p0')).toBe(true);
    expect(snapOf(engine, 'p0').phase).toBe('playing');
    expect(snapOf(engine, 'p0').turnPlayerId).toBe('p1');
  });

  it('入睡那一次也可以顺手摸 1 张进睡眠之家（2026-12-08 用户加强）', () => {
    const hands = { p0: [...byRank(9, 3)], p1: [...byRank(10, 3)] };
    const engine = mkEngine(hands, { p0: sleepyhead }, 'p0');
    const before = houseOf(engine, 'p0').length;
    sleepNow(engine, true);
    expect(houseOf(engine, 'p0').length).toBe(before + 1);
    expect(isAsleep(engine, 'p0')).toBe(true);
    expect(snapOf(engine, 'p0').turnPlayerId).toBe('p1');
  });

  it('睡眠中轮到自己：只能摸 1 张进睡眠之家（或什么都不做），不能出牌', () => {
    const hands = { p0: [...byRank(9, 3)], p1: [...byRank(10, 3)] };
    const engine = mkEngine(hands, { p0: sleepyhead }, 'p0');
    sleepNow(engine);
    // 牌权已交给 p1
    expect(snapOf(engine, 'p0').turnPlayerId).toBe('p1');
    // p1 打一张单牌，轮到睡觉的 p0：先弹睡眠询问
    const p1Card = snapOf(engine, 'p1').players.find((p) => p.id === 'p1')!;
    expect(p1Card.handCount).toBe(3);
    const lead = engine.playCards('p1', [snapOf(engine, 'p1').players.find((p) => p.id === 'p1')!.hand![0]!.id]);
    expect(lead.ok).toBe(true);
    const ask = askOf(engine, 'p0');
    expect(ask.kind).toBe('confirm');
    expect((ask.prompt ?? '').includes('睡眠之家')).toBe(true);
    // 选「是」：睡眠之家 +1，然后自动过牌（回合交回 p1）
    const r = engine.resolveAsk('p0', { askId: ask.askId!, choice: 'yes' });
    expect(r.ok).toBe(true);
    expect(houseOf(engine, 'p0').length).toBe(1);
    expect(snapOf(engine, 'p0').turnPlayerId).toBe('p1');
  });

  it('睡眠之家满 6 张后入睡不再询问、直接过牌', () => {
    const hands = { p0: [...byRank(9, 3)], p1: [...byRank(10, 3)] };
    const engine = mkEngine(hands, { p0: sleepyhead, p1: houseStub(6) }, 'p0');
    expect(houseOf(engine, 'p0').length).toBe(6);
    const r = engine.useSkillAction('p0', { skillId: 'mian-long' });
    expect(r.ok).toBe(true);
    expect(isAsleep(engine, 'p0')).toBe(true);
    expect(snapOf(engine, 'p0').pendingAsk).toBeNull();
    expect(snapOf(engine, 'p0').turnPlayerId).toBe('p1');
  });
});

describe('修普诺斯 —— 出世', () => {
  it('睡眠之家不足 5 张不能醒来；满 5 张才能醒', () => {
    const hands = { p0: [...byRank(9, 3)], p1: [...byRank(10, 3)] };
    const engine = mkEngine(hands, { p0: sleepyhead, p1: houseStub(4) }, 'p0');
    sleepNow(engine);
    const low = engine.useSkillAction('p0', { skillId: 'chu-shi' });
    expect(low.ok).toBe(false);

    const engine2 = mkEngine(
      { p0: [...byRank(9, 3)], p1: [...byRank(10, 3)] },
      { p0: sleepyhead, p1: houseStub(5) },
      'p0'
    );
    sleepNow(engine2);
    const ok = engine2.useSkillAction('p0', { skillId: 'chu-shi' });
    expect(ok.ok).toBe(true);
    expect(isAsleep(engine2, 'p0')).toBe(false);
  });

  it('醒来后可以替换：弃 1 张手牌 + 从睡眠之家**自选** 1 张，并跳过这次出牌', () => {
    const hands = { p0: [...byRank(9, 3)], p1: [...byRank(10, 3)] };
    const engine = mkEngine(hands, { p0: sleepyhead, p1: houseStub(5) }, 'p0');
    sleepNow(engine);
    expect(engine.useSkillAction('p0', { skillId: 'chu-shi' }).ok).toBe(true);
    // 现在轮到 p1，p1 打一张，回到 p0 的回合
    const p1Hand = snapOf(engine, 'p1').players.find((p) => p.id === 'p1')!.hand!;
    expect(engine.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(snapOf(engine, 'p0').turnPlayerId).toBe('p0');
    const handBefore = handOf(engine, 'p0');
    const houseBefore = houseOf(engine, 'p0').length;
    expect(engine.useSkillAction('p0', { skillId: 'chu-shi' }).ok).toBe(true);
    // 第一步：弃 1 张手牌
    const handAsk = askOf(engine, 'p0');
    expect(handAsk.kind).toBe('pickCards');
    const myHand = snapOf(engine, 'p0').players.find((p) => p.id === 'p0')!.hand!;
    const r2 = engine.resolveAsk('p0', { askId: handAsk.askId!, cardIds: [myHand[0]!.id] });
    expect(r2.ok).toBe(true);
    // 第二步：从睡眠之家自选 1 张
    const houseAsk = askOf(engine, 'p0');
    expect(houseAsk.kind).toBe('pickCards');
    const house = houseOf(engine, 'p0');
    const wanted = house[house.length - 1]!;
    const done = engine.resolveAsk('p0', { askId: houseAsk.askId!, cardIds: [wanted.id] });
    expect(done.ok).toBe(true);
    expect(handOf(engine, 'p0')).toBe(handBefore); // 弃 1 摸 1，张数不变
    expect(houseOf(engine, 'p0').length).toBe(houseBefore - 1);
    // 拿走的确实是自选的那一张
    const myHandIds = snapOf(engine, 'p0').players.find((p) => p.id === 'p0')!.hand!.map((c) => c.id);
    expect(myHandIds).toContain(wanted.id);
    // 跳过出牌阶段：回合已经交出去
    expect(snapOf(engine, 'p0').turnPlayerId).not.toBe('p0');
  });

  it('替换时点「放弃」＝本次不替换、回合照常继续（不能原样重问卡住）', () => {
    const hands = { p0: [...byRank(9, 3)], p1: [...byRank(10, 3)] };
    const engine = mkEngine(hands, { p0: sleepyhead, p1: houseStub(5) }, 'p0');
    sleepNow(engine);
    expect(engine.useSkillAction('p0', { skillId: 'chu-shi' }).ok).toBe(true);
    const p1Hand = snapOf(engine, 'p1').players.find((p) => p.id === 'p1')!.hand!;
    expect(engine.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(snapOf(engine, 'p0').turnPlayerId).toBe('p0');
    const handBefore = handOf(engine, 'p0');
    const houseBefore = houseOf(engine, 'p0').length;
    const r = engine.useSkillAction('p0', { skillId: 'chu-shi' });
    expect(r.ok).toBe(true);
    const ask = askOf(engine, 'p0');
    expect(ask.kind).toBe('pickCards');
    const declined = engine.resolveAsk('p0', { askId: ask.askId!, choice: 'decline' });
    expect(declined.ok).toBe(true);
    // 没有再次弹出同一个询问
    expect(snapOf(engine, 'p0').pendingAsk).toBeNull();
    // 手牌 / 睡眠之家都没变，而且回合还在他手上（没跳过出牌阶段）
    expect(handOf(engine, 'p0')).toBe(handBefore);
    expect(houseOf(engine, 'p0').length).toBe(houseBefore);
    expect(snapOf(engine, 'p0').turnPlayerId).toBe('p0');
  });
});

describe('修普诺斯 —— 不合时宜', () => {
  it('第一个人打光手牌时令其摸 1 张：非王则游戏继续、没人获胜', () => {
    // 牌堆尾部是王——先让桩把王烧掉，这样「打光后摸的那张」是普通牌
    const hands = { p0: [...byRank(9, 2)], p1: [...byRank(10, 1)], p2: [...byRank(11, 2)] };
    const engine = mkEngine(hands, { p0: sleepyhead, p2: burnerStub(6) }, 'p1');
    const p1Hand = snapOf(engine, 'p1').players.find((p) => p.id === 'p1')!.hand!;
    const r = engine.playCards('p1', [p1Hand[0]!.id]);
    expect(r.ok).toBe(true);
    const snap = snapOf(engine, 'p0');
    expect(snap.winnerId).toBeNull();
    expect(snap.phase).toBe('playing');
    expect(handOf(engine, 'p1')).toBe(2); // 摸回来的那 1 张 + 本轮立即收轮后新一轮起牌摸 1
  });

  it('打光手牌后摸到王：该玩家直接获胜', () => {
    // 牌堆尾部就是王（buildDeck 顺序），打光后摸到的必然是王
    const hands = { p0: [...byRank(9, 2)], p1: [...byRank(10, 1)] };
    const engine = mkEngine(hands, { p0: sleepyhead }, 'p1');
    const p1Hand = snapOf(engine, 'p1').players.find((p) => p.id === 'p1')!.hand!;
    expect(engine.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    const snap = snapOf(engine, 'p0');
    expect(snap.winnerId).toBe('p1');
    expect(snap.phase).toBe('finished');
  });

  it('被淘汰（手牌超上限）时回到游戏：清空睡眠之家、摸 5 张、不被淘汰', () => {
    const big = deck.slice(0, 21);
    const hands = { p0: big, p1: [...byRank(10, 2)] };
    const engine = mkEngine(hands, { p0: sleepyhead }, 'p0');
    const snap = snapOf(engine, 'p0');
    expect(snap.players.find((p) => p.id === 'p0')!.eliminated).toBe(false);
    expect(handOf(engine, 'p0')).toBe(5);
  });

  it('两个效果只生效一个：先触发①后，被淘汰不再救援', () => {
    const hands = { p0: [...byRank(9, 2)], p1: [...byRank(10, 1)], p2: [...byRank(11, 2)] };
    const engine = mkEngine(hands, { p0: sleepyhead, p2: burnerStub(6) }, 'p1');
    const p1Hand = snapOf(engine, 'p1').players.find((p) => p.id === 'p1')!.hand!;
    expect(engine.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    const st = snapOf(engine, 'p0').players.find((p) => p.id === 'p0')!.roleState as { usedBuhe?: boolean };
    expect(st.usedBuhe).toBe(true);
  });
});
