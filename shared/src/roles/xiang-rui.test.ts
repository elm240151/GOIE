import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import xiangRui from './xiang-rui';

const deck = buildDeck(3);
/** 取同花色连续三张（顺子：5 6 7） */
const runOf = (suit: number, from: number) =>
  [from, from + 1, from + 2].map((r) => deck.find((c) => c.suit === suit && c.rank === r)!);
const byRankSuit = (rank: number, suit: number) => deck.find((c) => c.rank === rank && c.suit === suit)!;

function mkEngine(hands: Record<string, Card[]>, roles: Record<string, RoleDef>, startPlayerId = 'p0') {
  const players: EnginePlayer[] = Object.keys(hands).map((id, i) => ({
    id,
    name: `玩家${i}`,
    roleId: roles[id]?.id ?? '',
  }));
  const registry: RoleRegistry = new Map(Object.values(roles).map((r) => [r.id, r]));
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(3),
    startPlayerId,
    roles: registry,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

const handOf = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).players.find((p) => p.id === id)!.handCount;

type RuiView = { used: number };
const stateOf = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).players.find((p) => p.id === id)!.roleState as unknown as RuiView;

const askFor = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).pendingAsk as unknown as SkillAsk | null;

describe('祥瑞 —— 引吭', () => {
  it('有人一次打出三张：可弃一张花色都不同的手牌', () => {
    const run = runOf(0, 5); // 5♠6♠7♠
    const hands = { p0: [...run, ...runOf(0, 9)], p1: [byRankSuit(9, 1), byRankSuit(11, 1)] };
    const engine = mkEngine(hands, { p1: xiangRui });
    expect(engine.playCards('p0', run.map((c) => c.id)).ok).toBe(true);
    const ask = askFor(engine, 'p1')!;
    expect(ask.kind).toBe('pickCards');
    expect(ask.prompt).toContain('引吭');
    const before = handOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, cardIds: [hands.p1[0]!.id] }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(before - 1);
  });

  it('手里没有「花色都不同」的牌就不询问', () => {
    const run = runOf(0, 5);
    const hands = { p0: [...run, ...runOf(0, 9)], p1: [byRankSuit(9, 0), byRankSuit(11, 0)] };
    const engine = mkEngine(hands, { p1: xiangRui });
    expect(engine.playCards('p0', run.map((c) => c.id)).ok).toBe(true);
    expect(askFor(engine, 'p1')).toBeFalsy();
  });

  it('可以放弃（不弃牌）', () => {
    const run = runOf(0, 5);
    const hands = { p0: [...run, ...runOf(0, 9)], p1: [byRankSuit(9, 1), byRankSuit(11, 1)] };
    const engine = mkEngine(hands, { p1: xiangRui });
    expect(engine.playCards('p0', run.map((c) => c.id)).ok).toBe(true);
    const ask = askFor(engine, 'p1')!;
    const before = handOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, choice: 'decline' }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(before);
  });

  it('自己一次打出三张也会触发', () => {
    const run = runOf(0, 5);
    const hands = { p0: [...runOf(0, 9)], p1: [...run, byRankSuit(9, 1)] };
    const engine = mkEngine(hands, { p1: xiangRui }, 'p1');
    expect(engine.playCards('p1', run.map((c) => c.id)).ok).toBe(true);
    const ask = askFor(engine, 'p1')!;
    expect(ask.kind).toBe('pickCards');
    const before = handOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, cardIds: [hands.p1[3]!.id] }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(before - 1); // 自己那一张 9♥ 被弃掉
  });
});

describe('祥瑞 —— 强权', () => {
  it('轮末（下一轮开始前）询问：自己摸 1 张，牌权和摸牌一起交给指定的人', () => {
    const hands = { p0: [...runOf(0, 5), byRankSuit(13, 0)], p1: [byRankSuit(9, 1), byRankSuit(11, 1)] };
    const engine = mkEngine(hands, { p1: xiangRui });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    const before = handOf(engine, 'p1');
    engine.pass('p1');
    // 轮末先问是否发动（不是随时按钮，也不是出牌时问）
    const ask = askFor(engine, 'p1')!;
    expect(ask.kind).toBe('confirm');
    expect(ask.prompt).toContain('强权');
    const r = engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' });
    expect(r.ok).toBe(true);
    const pick = r.ok ? r.pendingAsk : null;
    expect(pick?.kind).toBe('pickTarget');
    expect(pick!.targetCandidates).toEqual(['p0', 'p1']); // 可以指定自己
    expect(engine.resolveAsk('p1', { askId: pick!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    expect(stateOf(engine, 'p1').used).toBe(1);
    // 谁起牌谁摸牌：p1 = 强权 +1 + 轮末摸牌 +1，原起牌者 p0 不摸
    expect(handOf(engine, 'p1')).toBe(before + 2);
    expect(handOf(engine, 'p0')).toBe(3);
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p1');
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p1');
  });

  it('可以放弃：不摸牌、不改牌权、不消耗次数', () => {
    const hands = { p0: [...runOf(0, 5), byRankSuit(13, 0)], p1: [byRankSuit(9, 1), byRankSuit(11, 1)] };
    const engine = mkEngine(hands, { p1: xiangRui });
    engine.playCards('p0', [hands.p0[0]!.id]);
    engine.pass('p1');
    const ask = askFor(engine, 'p1')!;
    const before = handOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, choice: 'decline' }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(before);
    expect(stateOf(engine, 'p1').used).toBe(0);
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p0');
  });

  it('每局限 X−1 次：用完之后下一轮不再询问', () => {
    const hands = { p0: [...runOf(0, 5), byRankSuit(13, 0)], p1: [byRankSuit(9, 1), byRankSuit(11, 1)] };
    const engine = mkEngine(hands, { p1: xiangRui });
    engine.playCards('p0', [hands.p0[0]!.id]);
    engine.pass('p1');
    const ask = askFor(engine, 'p1')!;
    const r = engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' });
    const pick = r.ok ? r.pendingAsk : null;
    engine.resolveAsk('p1', { askId: pick!.askId!, targetPlayerId: 'p0' });
    // 2 人局 X−1 = 1 次，已用完：第二轮轮末不该再问
    engine.playCards('p0', [hands.p0[1]!.id]);
    engine.pass('p1');
    expect(askFor(engine, 'p1')).toBeFalsy();
  });
});
