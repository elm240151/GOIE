import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import starjolt from './starjolt';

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

function askOf(engine: GameEngine, playerId: string): SkillAsk {
  const a = engine.snapshotFor(playerId).pendingAsk;
  expect(a).not.toBeNull();
  return a as unknown as SkillAsk;
}

const handCountOf = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).players.find((p) => p.id === id)!.handCount;

describe('星劫 —— 自信（锁定技）', () => {
  it('手牌对所有人公开：快照里带真实手牌，其他角色仍隐藏', () => {
    const hands = { p0: [...byRank(9, 5)], p1: [...byRank(10, 5)], p2: [...byRank(11, 5)] };
    const engine = mkEngine(hands, { p1: starjolt });
    const snap = engine.snapshotFor('p0');
    expect(snap.players.find((p) => p.id === 'p1')!.hand).not.toBeNull();
    expect(snap.players.find((p) => p.id === 'p1')!.hand!.length).toBe(5);
    expect(snap.players.find((p) => p.id === 'p2')!.hand).toBeNull();
  });
});

describe('星劫 —— 水题', () => {
  it('恰好接上别人的单牌时询问；非恰好不询问', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(6, 1)[0]!, byRank(7, 1)[0]!, ...byRank(10, 3)], // 拥有者
    };
    const engine = mkEngine(hands, { p1: starjolt });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    const r = engine.playCards('p1', [hands.p1[0]!.id]); // 6 恰好压 5
    expect(r.ok).toBe(true);
    const ask = askOf(engine, 'p1');
    expect(ask.kind).toBe('confirm');
    expect(ask.prompt).toContain('水题');
  });

  it('不是恰好接上（2 压一切单牌）不询问', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(15, 1)[0]!, ...byRank(10, 4)], // 拥有者：单 2（压一切，但不算恰好）
    };
    const engine = mkEngine(hands, { p1: starjolt });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    const r = engine.playCards('p1', [hands.p1[0]!.id]);
    expect(r.ok).toBe(true);
    expect(engine.snapshotFor('p1').pendingAsk).toBeNull();
  });

  it('发动后翻牌、随机拿最大的合法牌型，剩余牌用分配面板一次分完', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(6, 1)[0]!, ...byRank(10, 4)], // 拥有者
    };
    const engine = mkEngine(hands, { p1: starjolt });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    const before = handCountOf(engine, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const ask = askOf(engine, 'p1');
    const yes = engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' });
    expect(yes.ok).toBe(true);
    const snap = engine.snapshotFor('p1');
    // 翻开的牌要么被拿走、要么进入待分配（完整询问随 ActionResult.pendingAsk 返回，快照里只有摘要）
    const dist = yes.ok ? yes.pendingAsk : null;
    if (dist?.kind === 'distribute') {
      const count = dist.cardCount ?? 0;
      expect(count).toBeGreaterThan(0);
      // 只决定张数：给 p0 少一张 → 不吞询问、可重答
      const bad = engine.resolveAsk('p1', { askId: dist.askId!, allocation: { p0: count - 1 } });
      expect(bad.ok).toBe(true);
      const again = askOf(engine, 'p1');
      expect(again.kind).toBe('distribute');
      // 正确分配：全部给 p0
      const ok = engine.resolveAsk('p1', { askId: again.askId!, allocation: { p0: count } });
      expect(ok.ok).toBe(true);
      expect(engine.snapshotFor('p1').pendingAsk ?? null).toBeNull();
      expect(engine.snapshotFor('p1').revealed.length).toBe(0);
    }
    // 随机拿到的牌已进手牌（张数 ≥ 原手牌，或已终局）
    if (engine.snapshotFor('p1').phase === 'playing') {
      expect(handCountOf(engine, 'p1')).toBeGreaterThanOrEqual(before - 1);
    }
  });

  it('分配面板只问张数、不下发牌面：按 1/其余 分给两个目标', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(6, 1)[0]!, ...byRank(10, 4)], // 星劫
      p2: [...byRank(11, 5)],
    };
    const engine = mkEngine(hands, { p1: starjolt });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const yes = engine.resolveAsk('p1', { askId: askOf(engine, 'p1').askId!, choice: 'yes' });
    const dist = yes.ok ? yes.pendingAsk : null;
    expect(dist?.kind).toBe('distribute');
    if (!dist || dist.kind !== 'distribute') return;
    // 只给总张数 + 目标，不给牌面（用户：只能决定数量，不能每张明着给）
    expect(dist.cards).toBeUndefined();
    expect(dist.cardCount ?? 0).toBeGreaterThan(0);
    expect(dist.targetCandidates).toEqual(['p0', 'p2']);
    const n = dist.cardCount!;
    const before0 = handCountOf(engine, 'p0');
    const before2 = handCountOf(engine, 'p2');
    const ok = engine.resolveAsk('p1', { askId: dist.askId!, allocation: { p0: 1, p2: n - 1 } });
    expect(ok.ok).toBe(true);
    expect(engine.snapshotFor('p1').pendingAsk ?? null).toBeNull();
    expect(engine.snapshotFor('p1').revealed.length).toBe(0);
    expect(handCountOf(engine, 'p0')).toBe(before0 + 1);
    expect(handCountOf(engine, 'p2')).toBe(before2 + n - 1);
  });

  it('每局限 X 次（X = 人数）：用尽后不再询问', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!, byRank(7, 1)[0]!, byRank(9, 1)[0]!, ...byRank(11, 2)],
      p1: [byRank(6, 1)[0]!, byRank(8, 1)[0]!, byRank(10, 1)[0]!, ...byRank(12, 2)],
    };
    const engine = mkEngine(hands, { p1: starjolt });
    const useOnce = () => {
      const a = askOf(engine, 'p1');
      expect(a.prompt).toContain('水题');
      const yes = engine.resolveAsk('p1', { askId: a.askId!, choice: 'yes' });
      expect(yes.ok).toBe(true);
      const next = yes.ok ? yes.pendingAsk : null;
      if (next && next.kind === 'distribute') {
        expect(engine.resolveAsk('p1', { askId: next.askId!, allocation: { p0: next.cardCount ?? 0 } }).ok).toBe(true);
      }
    };
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true); // 5
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true); // 6 恰好 → 第 1 次
    useOnce();
    expect(engine.playCards('p0', [hands.p0[1]!.id]).ok).toBe(true); // 7
    expect(engine.playCards('p1', [hands.p1[1]!.id]).ok).toBe(true); // 8 恰好 → 第 2 次（X = 2）
    useOnce();
    expect(engine.playCards('p0', [hands.p0[2]!.id]).ok).toBe(true); // 9
    expect(engine.playCards('p1', [hands.p1[2]!.id]).ok).toBe(true); // 10 恰好，但次数已用尽
    expect(engine.snapshotFor('p1').pendingAsk ?? null).toBeNull();
  });

  it('翻牌张数 = 打出的单牌点数，不是人数（3 人局：出 6 翻 6 张）', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(6, 1)[0]!, ...byRank(10, 4)], // 星劫，出 6 恰好压 5
      p2: [...byRank(11, 5)],
    };
    const engine = mkEngine(hands, { p1: starjolt });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const ask = askOf(engine, 'p1');
    expect(ask.prompt).toContain('点数 6');
    const total = handCountOf(engine, 'p0') + handCountOf(engine, 'p1') + handCountOf(engine, 'p2');
    const yes = engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' });
    expect(yes.ok).toBe(true);
    const dist = yes.ok ? yes.pendingAsk : null;
    if (dist?.kind === 'distribute') {
      expect(engine.resolveAsk('p1', { askId: dist.askId!, allocation: { p0: dist.cardCount ?? 0 } }).ok).toBe(true);
    }
    // 翻开的 6 张最终都会进手牌（拿走的 + 分掉的），人数是 3，这里正好证明用的不是人数
    if (engine.snapshotFor('p1').phase === 'playing') {
      expect(handCountOf(engine, 'p0') + handCountOf(engine, 'p1') + handCountOf(engine, 'p2')).toBe(total + 6);
    }
  });

  it('A 压 K：A 记 1 点，只翻 1 张', () => {
    const hands = {
      p0: [byRank(13, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(14, 1)[0]!, ...byRank(10, 4)], // 星劫，出 A 恰好压 K
    };
    const engine = mkEngine(hands, { p1: starjolt });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const ask = askOf(engine, 'p1');
    expect(ask.prompt).toContain('点数 1');
    const total = handCountOf(engine, 'p0') + handCountOf(engine, 'p1');
    const yes = engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' });
    expect(yes.ok).toBe(true);
    const dist = yes.ok ? yes.pendingAsk : null;
    if (dist?.kind === 'distribute') {
      expect(engine.resolveAsk('p1', { askId: dist.askId!, allocation: { p0: dist.cardCount ?? 0 } }).ok).toBe(true);
    }
    if (engine.snapshotFor('p1').phase === 'playing') {
      expect(handCountOf(engine, 'p0') + handCountOf(engine, 'p1')).toBe(total + 1);
    }
  });

  it('分配超时/弃权：随机分给其他玩家，不卡死对局', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(6, 1)[0]!, ...byRank(10, 4)], // 拥有者
    };
    const engine = mkEngine(hands, { p1: starjolt });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const total = handCountOf(engine, 'p0') + handCountOf(engine, 'p1');
    const yes = engine.resolveAsk('p1', { askId: askOf(engine, 'p1').askId!, choice: 'yes' });
    const dist = yes.ok ? yes.pendingAsk : null;
    if (dist && dist.kind === 'distribute') {
      const timeout = engine.resolveAsk('p1', { askId: dist.askId!, choice: 'decline' });
      expect(timeout.ok).toBe(true);
      expect(engine.snapshotFor('p1').pendingAsk ?? null).toBeNull();
      expect(engine.snapshotFor('p1').revealed.length).toBe(0);
      if (engine.snapshotFor('p1').phase === 'playing') {
        // 翻开的是「单牌点数」张（这里打出 6 → 6 张）：拿走的 + 分掉的都会进手牌，总数必然 +6
        expect(handCountOf(engine, 'p0') + handCountOf(engine, 'p1')).toBe(total + 6);
      }
    }
  });
});
