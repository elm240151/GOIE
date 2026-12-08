import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import conquer from './conquer';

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
    rng: mulberry32(11),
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
const askOf = (engine: GameEngine, id: string) => engine.currentAsk(id) as unknown as SkillAsk | null;

describe('幻·乐山 —— 大佛', () => {
  it('有人压我的牌：可以令其判定——黑色石化两轮，红色我摸回判定牌', () => {
    const hands = {
      p0: [byRankSuit(5, 0), byRankSuit(9, 3)],
      p1: [byRankSuit(6, 0), byRankSuit(10, 1)],
      p2: [byRankSuit(4, 0), byRankSuit(8, 2)],
    };
    const engine = mkEngine(hands, { p0: conquer });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const ask = askOf(engine, 'p0');
    expect(ask?.kind).toBe('confirm');
    expect(ask?.prompt).toContain('大佛');
    const before = handOf(engine, 'p0');
    const r = engine.resolveAsk('p0', { askId: ask!.askId!, choice: 'yes' });
    expect(r.ok).toBe(true);
    // 判定一个分支：黑 → p1 被石化；红 → p0 摸回判定牌
    const snap = snapOf(engine, 'p0');
    if (snap.petrifiedIds.includes('p1')) {
      expect(handOf(engine, 'p0')).toBe(before);
    } else {
      expect(handOf(engine, 'p0')).toBe(before + 1);
    }
  });

  it('被压的不是我的牌：不触发', () => {
    const hands = {
      p0: [byRankSuit(5, 0), byRankSuit(9, 3)],
      p1: [byRankSuit(6, 0), byRankSuit(10, 1)],
      p2: [byRankSuit(7, 0), byRankSuit(8, 2)],
    };
    const engine = mkEngine(hands, { p0: conquer });
    engine.playCards('p1', [hands.p1[0]!.id]);
    engine.playCards('p2', [hands.p2[0]!.id]);
    expect(askOf(engine, 'p0')).toBeNull();
  });

  it('每轮限一次：同一轮第二次被压不再询问', () => {
    const hands = {
      p0: [byRankSuit(5, 0), byRankSuit(9, 3)],
      p1: [byRankSuit(6, 0), byRankSuit(10, 1)],
      p2: [byRankSuit(7, 0), byRankSuit(8, 2)],
    };
    const engine = mkEngine(hands, { p0: conquer });
    engine.playCards('p0', [hands.p0[0]!.id]);
    engine.playCards('p1', [hands.p1[0]!.id]);
    const ask = askOf(engine, 'p0')!;
    engine.resolveAsk('p0', { askId: ask.askId!, choice: 'yes' });
    engine.playCards('p2', [hands.p2[0]!.id]);
    expect(askOf(engine, 'p0')).toBeNull();
  });
});

/** 只在开局把人石化，用来复现「石化者被跳过的那次过牌算不算一圈」 */
const petrifyStub: RoleDef = {
  id: 'test-petrify',
  name: '测试石化',
  skills: [{ id: 'test-petrify-skill', name: '石化', description: '开局石化一名玩家' }],
  hooks: {
    onDeal(ctx) {
      ctx.game.petrify('p2', 2);
    },
  },
};

describe('石化 —— 跳过石化者的那次「过」也算一圈', () => {
  it('石化者被跳过后凑满人数直接收轮，上家不会多过一次牌', () => {
    const hands = {
      p0: [byRankSuit(5, 0), byRankSuit(9, 3)],
      p1: [byRankSuit(6, 0), byRankSuit(10, 1)],
      p2: [byRankSuit(7, 0), byRankSuit(8, 2)],
    };
    const engine = mkEngine(hands, { p0: petrifyStub, p2: petrifyStub });
    expect(snapOf(engine, 'p0').petrifiedIds).toContain('p2');
    // p0 起牌，p1 过；轮到的 p2 被石化跳过 —— 这一次「过」已经凑满一圈
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    const snap = snapOf(engine, 'p0');
    // 直接收轮：桌面清空、p0 起下一轮，而不是又轮到 p0 还能再过一次
    expect(snap.table).toBeNull();
    expect(snap.roundLeaderId).toBe('p0');
    expect(snap.turnPlayerId).toBe('p0');
  });
});

describe('幻·乐山 —— 黑肘', () => {
  it('限定技：轮末自动问，除我之外所有人判定，然后由他摸牌起下一轮', () => {
    const hands = {
      p0: [byRankSuit(5, 0), byRankSuit(9, 3)],
      p1: [byRankSuit(6, 0), byRankSuit(10, 1)],
      p2: [byRankSuit(7, 0), byRankSuit(8, 2)],
    };
    const engine = mkEngine(hands, { p0: conquer });
    engine.playCards('p0', [hands.p0[0]!.id]);
    engine.pass('p1');
    engine.pass('p2');
    // 轮末自动询问（不是随时可点的按钮技，2026-12-08 用户定稿）
    const ask = askOf(engine, 'p0')!;
    expect(ask.kind).toBe('confirm');
    expect(ask.prompt).toContain('黑肘');
    const before = { p1: handOf(engine, 'p1'), p2: handOf(engine, 'p2'), p0: handOf(engine, 'p0') };
    const done = engine.resolveAsk('p0', { askId: ask.askId!, choice: 'yes' });
    expect(done.ok).toBe(true);
    const snap = snapOf(engine, 'p0');
    // 牌权归他 + 摸牌也跟着走：他轮末摸 1 张后起下一轮
    expect(snap.roundLeaderId).toBe('p0');
    expect(snap.turnPlayerId).toBe('p0');
    expect(snap.table).toBeNull();
    expect(handOf(engine, 'p0')).toBe(before.p0 + 1);
    // 每人要么被石化，要么摸 3 张
    for (const id of ['p1', 'p2'] as const) {
      if (snap.petrifiedIds.includes(id)) continue;
      expect(handOf(engine, id)).toBe(before[id] + 3);
    }
    // 限定技只能用一次
    const st = snap.players.find((p) => p.id === 'p0')!.roleState as { usedHeiZhou: boolean };
    expect(st.usedHeiZhou).toBe(true);
  });

  it('不是轮末就不问（黑肘不再是随时可点的主动技）', () => {
    const hands = {
      p0: [byRankSuit(5, 0), byRankSuit(9, 3)],
      p1: [byRankSuit(6, 0), byRankSuit(10, 1)],
      p2: [byRankSuit(7, 0), byRankSuit(8, 2)],
    };
    const engine = mkEngine(hands, { p0: conquer });
    engine.playCards('p0', [hands.p0[0]!.id]);
    expect(askOf(engine, 'p0')).toBeNull();
    expect(engine.useSkillAction('p0', { skillId: 'hei-zhou' }).ok).toBe(false);
  });
});
