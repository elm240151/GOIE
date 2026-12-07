import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import jingZai from './jing-zai';

const deck = buildDeck(3);
const byRank = (r: number, n: number) => deck.filter((c) => c.rank === r).slice(0, n);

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

type JingView = { marks: number; playedThisRound: boolean };

const stateOf = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).players.find((p) => p.id === id)!.roleState as unknown as JingView;

/** 取挂起询问（静仔的懵懂是轮末 confirm） */
function askOf(engine: GameEngine, playerId: string): SkillAsk {
  const a = engine.snapshotFor(playerId).pendingAsk;
  expect(a).not.toBeNull();
  return a as unknown as SkillAsk;
}

/** 打一轮：p0 起牌、p1 过 → 轮末（静仔的懵懂询问会挂在这里） */
function playQuietRound(engine: GameEngine, p0CardId: number) {
  expect(engine.playCards('p0', [p0CardId]).ok).toBe(true);
  expect(engine.pass('p1').ok).toBe(true);
}

/** 连着打 rounds 轮、静仔每轮都确认懵懂，攒 rounds 个「Jing」 */
function gainMarks(engine: GameEngine, rounds: number) {
  for (let i = 0; i < rounds; i++) {
    const stale = engine.snapshotFor('p1').pendingAsk as unknown as SkillAsk | null;
    if (stale) expect(engine.resolveAsk('p1', { askId: stale.askId!, choice: 'no' }).ok).toBe(true);
    playQuietRound(engine, engine.snapshotFor('p0').players.find((p) => p.id === 'p0')!.hand![0]!.id);
    const ask = askOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' }).ok).toBe(true);
  }
}

describe('静仔 —— 懵懂', () => {
  it('一轮没出牌：轮末询问，确认后摸 1 张并累计 1 个「Jing」', () => {
    const hands = { p0: [...byRank(9, 1), ...byRank(11, 3)], p1: [...byRank(10, 2), ...byRank(12, 2)] };
    const engine = mkEngine(hands, { p1: jingZai });
    playQuietRound(engine, hands.p0[0]!.id);
    const ask = askOf(engine, 'p1');
    expect(ask.kind).toBe('confirm');
    expect(ask.prompt).toContain('懵懂');
    const before = handOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(before + 1);
    expect(stateOf(engine, 'p1').marks).toBe(1);
  });

  it('可以放弃：不摸牌也不累计标记', () => {
    const hands = { p0: [...byRank(9, 1), ...byRank(11, 3)], p1: [...byRank(10, 2), ...byRank(12, 2)] };
    const engine = mkEngine(hands, { p1: jingZai });
    playQuietRound(engine, hands.p0[0]!.id);
    const ask = askOf(engine, 'p1');
    const before = handOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, choice: 'no' }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(before);
    expect(stateOf(engine, 'p1').marks).toBe(0);
  });

  it('本轮出过牌就不询问', () => {
    const hands = { p0: [...byRank(9, 1), ...byRank(11, 3)], p1: [...byRank(10, 2), ...byRank(13, 2)] };
    const engine = mkEngine(hands, { p1: jingZai });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true); // 10 压 9
    expect(engine.pass('p0').ok).toBe(true); // 一圈全过 → 轮末
    expect(engine.snapshotFor('p1').pendingAsk).toBeFalsy();
  });
});

describe('静仔 —— 妄灾', () => {
  it('「Jing」没攒够时点按钮被拒', () => {
    const hands = { p0: [...byRank(9, 2)], p1: [...byRank(10, 2)] };
    const engine = mkEngine(hands, { p1: jingZai });
    const r = engine.useSkillAction('p1', { skillId: 'wang-zai' });
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.reason).toContain('还没攒够');
  });

  it('攒够 X（人数）后发动：全场每人弃光重摸同样张数再各摸 1 张，扣掉 X 个标记', () => {
    const hands = { p0: [...byRank(9, 2), ...byRank(11, 2)], p1: [...byRank(10, 2), ...byRank(12, 2)] };
    const engine = mkEngine(hands, { p1: jingZai });
    gainMarks(engine, 2); // 2 人局 X = 2
    expect(stateOf(engine, 'p1').marks).toBe(2);
    const before0 = handOf(engine, 'p0');
    const before1 = handOf(engine, 'p1');
    const r = engine.useSkillAction('p1', { skillId: 'wang-zai' });
    expect(r.ok).toBe(true);
    const ask = r.ok ? r.pendingAsk : null;
    expect(ask?.kind).toBe('confirm');
    expect(engine.resolveAsk('p1', { askId: ask!.askId!, choice: 'yes' }).ok).toBe(true);
    // 每人：弃光 → 摸回原张数 → 再摸 1 张
    expect(handOf(engine, 'p0')).toBe(before0 + 1);
    expect(handOf(engine, 'p1')).toBe(before1 + 1);
    expect(stateOf(engine, 'p1').marks).toBe(0);
  });

  it('多余「Jing」保留：攒 3 个只扣 X（2）个', () => {
    const hands = { p0: [...byRank(9, 2), ...byRank(11, 2)], p1: [...byRank(10, 2), ...byRank(12, 2)] };
    const engine = mkEngine(hands, { p1: jingZai });
    gainMarks(engine, 3);
    expect(stateOf(engine, 'p1').marks).toBe(3);
    const r = engine.useSkillAction('p1', { skillId: 'wang-zai' });
    const ask = r.ok ? r.pendingAsk : null;
    expect(engine.resolveAsk('p1', { askId: ask!.askId!, choice: 'yes' }).ok).toBe(true);
    expect(stateOf(engine, 'p1').marks).toBe(1);
  });
});
