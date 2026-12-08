import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type ActionResult, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import juyuan from './juyuan';

const deck = buildDeck(3);
const byRankSuit = (rank: number, suit: number) => deck.find((c) => c.rank === rank && c.suit === suit)!;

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
const handOf = (engine: GameEngine, id: string) =>
  snapOf(engine, id).players.find((p) => p.id === id)!.handCount;

/** 依次按 voters 顺序投票（谁先答都行，服务端会轮转） */
function voteAll(engine: GameEngine, votes: Record<string, 'challenge' | 'accept'>): ActionResult {
  let last: ActionResult = { ok: true, events: [] };
  for (const [id, choice] of Object.entries(votes)) {
    const ask = engine.currentAsk(id) as unknown as SkillAsk | null;
    expect(ask?.kind).toBe('ballot');
    last = engine.resolveAsk(id, { askId: ask!.askId!, choice });
  }
  return last;
}

describe('巨渊 —— 暂信', () => {
  it('没人质疑：按声明点数照常打出（9 声称 6，压住 5）', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...deck.filter((c) => c.rank === 4).slice(0, 2)],
      p1: [byRankSuit(9, 0), ...deck.filter((c) => c.rank === 7).slice(0, 2)],
      p2: [byRankSuit(4, 0), ...deck.filter((c) => c.rank === 8).slice(0, 2)],
    };
    const engine = mkEngine(hands, { p1: juyuan });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    const target = hands.p1[0]!;
    const r = engine.playCards('p1', [target.id], undefined, { cardId: target.id, rank: 6 });
    expect(r.ok).toBe(true);
    expect(r.ok && r.suspended).toBe(true);
    // 同步投票：快照里要能看到「这一问还发给谁」，客户端据此给每个投票者画「询问中」
    const askInfo = snapOf(engine, 'p0').pendingAsk;
    expect(askInfo?.kind).toBe('ballot');
    expect([...(askInfo?.voters ?? [])].sort()).toEqual(['p0', 'p2']);
    const after = voteAll(engine, { p0: 'accept', p2: 'accept' });
    expect(after.ok).toBe(true);
    const snap = snapOf(engine, 'p0');
    expect(snap.table?.type).toBe('single');
    expect(snap.table?.rank).toBe(6);
  });

  it('有人质疑但声明属实：质疑失败者各摸 1 张，这手牌照样打出', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...deck.filter((c) => c.rank === 4).slice(0, 2)],
      p1: [byRankSuit(6, 0), ...deck.filter((c) => c.rank === 7).slice(0, 2)],
      p2: [byRankSuit(4, 3), ...deck.filter((c) => c.rank === 8).slice(0, 2)],
    };
    const engine = mkEngine(hands, { p1: juyuan });
    engine.playCards('p0', [hands.p0[0]!.id]);
    const target = hands.p1[0]!;
    const before = handOf(engine, 'p0');
    engine.playCards('p1', [target.id], undefined, { cardId: target.id, rank: 6 });
    voteAll(engine, { p0: 'challenge', p2: 'accept' });
    const snap = snapOf(engine, 'p0');
    expect(snap.table?.rank).toBe(6);
    expect(handOf(engine, 'p0')).toBe(before + 1);
  });

  it('撒谎被识破：只收回这张、摸 1 张，本次不出牌，回合还在他手上', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...deck.filter((c) => c.rank === 4).slice(0, 2)],
      p1: [byRankSuit(9, 0), ...deck.filter((c) => c.rank === 7).slice(0, 2)],
      p2: [byRankSuit(4, 3), ...deck.filter((c) => c.rank === 8).slice(0, 2)],
    };
    const engine = mkEngine(hands, { p1: juyuan });
    engine.playCards('p0', [hands.p0[0]!.id]);
    const before = handOf(engine, 'p1');
    engine.playCards('p1', [hands.p1[0]!.id], undefined, { cardId: hands.p1[0]!.id, rank: 6 });
    voteAll(engine, { p0: 'challenge', p2: 'accept' });
    const snap = snapOf(engine, 'p1');
    // 牌没打出去（桌面还是 5），手里只多摸了 1 张
    expect(snap.table?.rank).toBe(5);
    expect(handOf(engine, 'p1')).toBe(before + 1);
    expect(snap.turnPlayerId).toBe('p1');
  });

  it('【晋升】手牌 ≥7：盖下的牌不能被质疑，直接打出', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...deck.filter((c) => c.rank === 4).slice(0, 2)],
      p1: [byRankSuit(9, 0), ...deck.filter((c) => c.rank === 7).slice(0, 6)],
      p2: [byRankSuit(4, 3), ...deck.filter((c) => c.rank === 8).slice(0, 2)],
    };
    const engine = mkEngine(hands, { p1: juyuan });
    engine.playCards('p0', [hands.p0[0]!.id]);
    const r = engine.playCards('p1', [hands.p1[0]!.id], undefined, { cardId: hands.p1[0]!.id, rank: 6 });
    expect(r.ok).toBe(true);
    expect(r.ok && r.suspended).toBeFalsy();
    expect(snapOf(engine, 'p1').table?.rank).toBe(6);
  });

  it('每轮只能暂信一次', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...deck.filter((c) => c.rank === 4).slice(0, 2)],
      p1: [byRankSuit(9, 0), byRankSuit(10, 0), ...deck.filter((c) => c.rank === 7).slice(0, 2)],
      p2: [byRankSuit(7, 0), ...deck.filter((c) => c.rank === 8).slice(0, 2)],
    };
    const engine = mkEngine(hands, { p1: juyuan });
    engine.playCards('p0', [hands.p0[0]!.id]);
    engine.playCards('p1', [hands.p1[0]!.id], undefined, { cardId: hands.p1[0]!.id, rank: 6 });
    voteAll(engine, { p0: 'accept', p2: 'accept' });
    // p2 压 7 → p0 过 → 轮回 p1，同一轮内不能再暂信
    expect(engine.playCards('p2', [hands.p2[0]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const again = engine.playCards('p1', [hands.p1[1]!.id], undefined, { cardId: hands.p1[1]!.id, rank: 8 });
    expect(again.ok).toBe(false);
    expect(again.ok === false && again.reason).toContain('每轮');
  });
});
