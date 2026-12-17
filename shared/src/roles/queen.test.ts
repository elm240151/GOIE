import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import queen from './queen';

const deck = buildDeck(3);
/** 内部点数：2 = 15、A = 14、K = 13 */
const byRankSuit = (rank: number, suit: number) => deck.find((c) => c.rank === rank && c.suit === suit)!;
const seq = (rank: number, n: number) => deck.filter((c) => c.rank === rank).slice(0, n);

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

const handOf = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).players.find((p) => p.id === id)!.handCount;
const askFor = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).pendingAsk as unknown as SkillAsk | null;

describe('党委 —— 闪击', () => {
  it('她的 2 可以被别人的 3 压', () => {
    const hands = { p0: [byRankSuit(3, 0), ...seq(9, 3)], p1: [byRankSuit(15, 0), ...seq(10, 3)] };
    const engine = mkEngine(hands, { p1: queen }, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
  });

  it('别人的 2 仍然只能被炸弹压（口子只对她自己的 2 开）', () => {
    const hands = { p0: [byRankSuit(15, 0), ...seq(9, 3)], p1: [byRankSuit(3, 0), ...seq(10, 3)] };
    const engine = mkEngine(hands, { p1: queen }, 'p0');
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(false);
  });

  it('她的 3 可以当王补牌（对 K = K + 3）', () => {
    const hands = { p0: [...seq(9, 4)], p1: [byRankSuit(13, 0), byRankSuit(3, 1), ...seq(10, 2)] };
    const engine = mkEngine(hands, { p1: queen }, 'p1');
    const r = engine.playCards('p1', [hands.p1[0]!.id, hands.p1[1]!.id]);
    expect(r.ok).toBe(true);
    expect(askFor(engine, 'p0')).toBeFalsy();
  });

  it('她的 3 也可以照常当 3 用（双解释都保留）', () => {
    const hands = { p0: [...seq(9, 4)], p1: [byRankSuit(3, 1), ...seq(10, 3)] };
    const engine = mkEngine(hands, { p1: queen }, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
  });
});

describe('党委 —— 博学', () => {
  it('轮末把摸牌阶段改成摸 ≤X 张，再在一屏里点「这张给谁」换一张（默认摸牌被抑制）', () => {
    const hands = {
      p0: [...seq(9, 5)],
      p1: [byRankSuit(5, 0), ...seq(10, 4)], // 5 张，起牌
    };
    const engine = mkEngine(hands, { p1: queen }, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true); // p1 剩 4 张
    expect(engine.pass('p0').ok).toBe(true);
    const ask = askFor(engine, 'p1')!;
    expect(ask.kind).toBe('choice');
    expect(ask.prompt).toContain('博学');

    // 摸 2 张 → 直接进入「一屏交换」，不再一问一答
    const r1 = engine.resolveAsk('p1', { askId: ask.askId!, choice: '摸 2 张' });
    expect(r1.ok).toBe(true);
    const exchange = r1.ok ? r1.pendingAsk : null;
    expect(exchange?.kind).toBe('distribute');
    expect(exchange!.assignCards).toBe(true);
    expect(exchange!.assignOptional).toBe(true);
    expect(exchange!.cards).toHaveLength(2); // 只有刚摸到的 2 张能换
    expect(exchange!.targetCandidates).toEqual(['p0']);

    // 用其中一张换 p0 → 弹出看牌背盲抽（hidden: true）
    const giveId = exchange!.cards![0]!.id;
    const r2 = engine.resolveAsk('p1', {
      askId: exchange!.askId!,
      cardIds: [giveId],
      distribution: { [String(giveId)]: 'p0' },
    });
    expect(r2.ok).toBe(true);
    const blind = engine.currentAsk('p1');
    expect(blind?.kind).toBe('pickCards');
    expect(blind?.hidden).toBe(true);
    const r3 = engine.resolveAsk('p1', {
      askId: blind!.askId!,
      cardIds: [blind!.cards![0]!.id],
    });
    expect(r3.ok).toBe(true);
    expect(r3.ok ? r3.pendingAsk : undefined).toBeFalsy(); // 盲抽完成，不再追问

    // 出 1（5→4）+ 摸 2（→6）− 换出 1（→5）+ 换入 1（→6）；轮末默认摸牌已被抑制
    expect(handOf(engine, 'p1')).toBe(6);
    expect(handOf(engine, 'p0')).toBe(5); // 收 1 张、被抽 1 张
  });

  it('只想摸牌不想换：一屏里直接点「换完了」，不消耗别人的牌', () => {
    const hands = { p0: [...seq(9, 5)], p1: [byRankSuit(5, 0), ...seq(10, 4)] };
    const engine = mkEngine(hands, { p1: queen }, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const ask = askFor(engine, 'p1')!;
    const r1 = engine.resolveAsk('p1', { askId: ask.askId!, choice: '摸 1 张' });
    const exchange = r1.ok ? r1.pendingAsk : null;
    expect(exchange?.kind).toBe('distribute');
    const r2 = engine.resolveAsk('p1', { askId: exchange!.askId!, distribution: {} });
    expect(r2.ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(5); // 出 1、摸 1（默认摸牌被抑制）
    expect(handOf(engine, 'p0')).toBe(5);
    expect(engine.snapshotFor('p1').roundLeaderId).toBe('p1');
  });

  it('可以一次把两张分别换给两个人：一屏提交、每人各随机还一张', () => {
    const hands = {
      p0: [...seq(9, 4)],
      p1: [byRankSuit(5, 0), ...seq(10, 4)],
      p2: [...seq(11, 4)],
    };
    const engine = mkEngine(hands, { p1: queen }, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const ask = askFor(engine, 'p1')!;
    const r1 = engine.resolveAsk('p1', { askId: ask.askId!, choice: '摸 2 张' });
    const exchange = r1.ok ? r1.pendingAsk : null;
    expect(exchange!.targetCandidates).toEqual(['p0', 'p2']);
    const [a, b] = exchange!.cards!.map((c) => c.id);
    const r2 = engine.resolveAsk('p1', {
      askId: exchange!.askId!,
      cardIds: [a!, b!],
      distribution: { [String(a!)]: 'p0', [String(b!)]: 'p2' },
    });
    expect(r2.ok).toBe(true);
    const blind1 = engine.currentAsk('p1');
    expect(blind1?.hidden).toBe(true);
    expect(engine.resolveAsk('p1', { askId: blind1!.askId!, cardIds: [blind1!.cards![0]!.id] }).ok).toBe(true);
    const blind2 = engine.currentAsk('p1');
    expect(blind2?.hidden).toBe(true);
    expect(engine.resolveAsk('p1', { askId: blind2!.askId!, cardIds: [blind2!.cards![0]!.id] }).ok).toBe(true);
    // 出 1 → 4；摸 2 → 6；换出 2 → 4；换入 2 → 6
    expect(handOf(engine, 'p1')).toBe(6);
    expect(handOf(engine, 'p0')).toBe(4);
    expect(handOf(engine, 'p2')).toBe(4);
  });
});
