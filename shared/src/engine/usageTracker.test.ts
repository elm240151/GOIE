import { describe, expect, it } from 'vitest';
import { USAGE_SCOPE, type SkillUsageLimit } from '../roles/skillTiming';
import { SkillUsageTracker } from './usageTracker';

describe('SkillUsageTracker', () => {
  it('supports PER_TURN and resets only on resetTurn / resetRoundForAll', () => {
    const tracker = new SkillUsageTracker(4);
    const limit: SkillUsageLimit = { scope: USAGE_SCOPE.PER_TURN, max: 1 };
    expect(tracker.canUse('p1', 's1', limit)).toBe(true);
    expect(tracker.remaining('p1', 's1', limit)).toBe(1);
    expect(tracker.consume('p1', 's1', limit)).toBe(true);
    expect(tracker.canUse('p1', 's1', limit)).toBe(false);
    expect(tracker.consume('p1', 's1', limit)).toBe(false);

    tracker.resetTurn('p2');
    expect(tracker.canUse('p1', 's1', limit)).toBe(false);

    tracker.resetTurn('p1');
    expect(tracker.canUse('p1', 's1', limit)).toBe(true);
  });

  it('supports PER_ROUND and resets unconditionally for all players', () => {
    const tracker = new SkillUsageTracker(4);
    const limit: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 2 };
    expect(tracker.consume('p1', 's1', limit)).toBe(true);
    expect(tracker.remaining('p1', 's1', limit)).toBe(1);
    expect(tracker.consume('p1', 's1', limit)).toBe(true);
    expect(tracker.canUse('p1', 's1', limit)).toBe(false);

    tracker.resetTurn('p1');
    expect(tracker.canUse('p1', 's1', limit)).toBe(false);

    tracker.resetRoundForAll();
    expect(tracker.canUse('p1', 's1', limit)).toBe(true);
    expect(tracker.remaining('p1', 's1', limit)).toBe(2);
  });

  it('supports PER_GAME with dynamic playerCount, refund, and grantCharge', () => {
    const tracker = new SkillUsageTracker(5);
    const limit: SkillUsageLimit = { scope: USAGE_SCOPE.PER_GAME, max: (n) => n + 1 };
    expect(tracker.remaining('p1', 's1', limit)).toBe(6);
    for (let i = 0; i < 6; i++) expect(tracker.consume('p1', 's1', limit)).toBe(true);
    expect(tracker.canUse('p1', 's1', limit)).toBe(false);

    tracker.resetRoundForAll();
    expect(tracker.canUse('p1', 's1', limit)).toBe(false);

    tracker.refund('p1', 's1', limit);
    expect(tracker.remaining('p1', 's1', limit)).toBe(1);

    tracker.grantCharge('p1', 's1', 2, limit);
    expect(tracker.remaining('p1', 's1', limit)).toBe(3);
  });

  it('supports COOLDOWN_ROUNDS (cooldown 1 = skip next round)', () => {
    const tracker = new SkillUsageTracker(4);
    const limit: SkillUsageLimit = { scope: USAGE_SCOPE.COOLDOWN_ROUNDS, max: 1 };
    expect(tracker.consume('p1', 's1', limit)).toBe(true);
    expect(tracker.canUse('p1', 's1', limit)).toBe(false);

    // 本轮结束 -> 下一轮仍冷却中
    tracker.resetRoundForAll();
    expect(tracker.canUse('p1', 's1', limit)).toBe(false);

    // 下一轮结束 -> 冷却完毕可用
    tracker.resetRoundForAll();
    expect(tracker.canUse('p1', 's1', limit)).toBe(true);
  });

  it('supports shared poolKey and UNLIMITED', () => {
    const tracker = new SkillUsageTracker(4);
    const l1: SkillUsageLimit = { scope: USAGE_SCOPE.PER_GAME, max: 1, poolKey: 'shared' };
    const l2: SkillUsageLimit = { scope: USAGE_SCOPE.PER_GAME, max: 1, poolKey: 'shared' };
    expect(tracker.consume('p1', 'a', l1)).toBe(true);
    expect(tracker.canUse('p1', 'b', l2)).toBe(false);

    const unl: SkillUsageLimit = { scope: USAGE_SCOPE.UNLIMITED };
    expect(tracker.remaining('p1', 'c', unl)).toBeNull();
    expect(tracker.consume('p1', 'c', unl)).toBe(true);
  });
});
