import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import dreamer from './dreamer';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9700;
const c = (rank: Card['rank'], suit: Card['suit'] = 0): Card => ({ id: ++seq, deck: 0, suit, rank });

const dummyRole = (id: string, name = id): RoleDef => ({
  id,
  name,
  skills: [{ id: 'noop', name: '无', description: '测试用' }],
});

function mkRegistry(...defs: RoleDef[]): RoleRegistry {
  const m: RoleRegistry = new Map();
  for (const d of defs) m.set(d.id, d);
  return m;
}

describe('角色：呓述者（如痴 + 下跪）', () => {
  it('【如痴】一轮内出牌次数达到当前存活人数 X 时，回合立即结束且牌权归最后出牌者', () => {
    const a5 = c(5, 0);
    const aK = c(13, 1);
    const b6 = c(6, 0);
    const bQ = c(12, 1);
    const d7 = c(7, 0);
    const dJ = c(11, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
        { id: 'd', name: '呓述者', roleId: 'dreamer' },
      ],
      {
        rng: mulberry32(806),
        startPlayerId: 'a',
        roles: mkRegistry(dreamer, dummyRole('d1', '甲'), dummyRole('d2', '乙')),
        handsOverride: { a: [a5, aK], b: [b6, bQ], d: [d7, dJ] },
      },
    );
    engine.start();

    // 第 1 次出牌：甲出 5
    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    // 第 2 次出牌：乙出 6
    expect(engine.playCards('b', [b6.id]).ok).toBe(true);
    // 第 3 次出牌（满存活人数 3 次）：呓述者出 7 → 触发【如痴】，本轮立即结束，呓述者摸 1 张并直接起新轮！
    expect(engine.playCards('d', [d7.id]).ok).toBe(true);

    const snap = engine.snapshotFor('d');
    expect(snap.table).toBeNull();
    expect(snap.roundLeaderId).toBe('d');
    expect(snap.turnPlayerId).toBe('d');
    expect(snap.players.find((p) => p.id === 'd')!.handCount).toBe(2); // 剩 1 + 轮末摸 1
  });

  it('【下跪】他人打出 ≥3 张牌时可选摸等量牌（每轮限 1 次，放弃不消耗，自己出 ≥3 张不触发）', () => {
    const a3 = c(3, 0);
    const a4 = c(4, 1);
    const a5 = c(5, 2);
    const aK = c(13, 0);
    const d4 = c(4, 2);
    const d5 = c(5, 1);
    const d6 = c(6, 0);
    const dQ = c(12, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'd', name: '呓述者', roleId: 'dreamer' },
      ],
      {
        rng: mulberry32(807),
        startPlayerId: 'a',
        roles: mkRegistry(dreamer, dummyRole('d1', '甲')),
        handsOverride: { a: [a3, a4, a5, aK], d: [d4, d5, d6, dQ] },
      },
    );
    engine.start();

    // 甲打出 3 张顺子 345 → 询问呓述者是否发动【下跪】摸 3 张
    expect(engine.playCards('a', [a3.id, a4.id, a5.id]).ok).toBe(true);
    const ask = engine.snapshotFor('d').pendingAsk!;
    expect(ask.kind).toBe('confirm');
    expect(engine.resolveAsk('d', { askId: ask.askId, choice: 'yes' }).ok).toBe(true);
    // 2 人局：呓述者此时手牌 4 + 摸 3 = 7 张；本轮已用过【下跪】，再自己打出 456（3 张顺子）不再重复触发，且满 2 次出牌触发【如痴】直接收轮
    expect(engine.snapshotFor('d').players.find((p) => p.id === 'd')!.handCount).toBe(7);
    expect(engine.playCards('d', [d4.id, d5.id, d6.id]).ok).toBe(true);
    expect(engine.snapshotFor('d').pendingAsk).toBeNull();
    expect(engine.snapshotFor('d').roundLeaderId).toBe('d');
  });

  it('【下跪】自己打出 ≥3 张牌同样可触发摸等量牌（且与他方触发共享每轮 1 次上限）', () => {
    const a6 = c(6, 0);
    const aK = c(13, 0);
    const d3 = c(3, 0);
    const d4 = c(4, 1);
    const d5 = c(5, 2);
    const dQ = c(12, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'd', name: '呓述者', roleId: 'dreamer' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(808),
        startPlayerId: 'd',
        roles: mkRegistry(dreamer, dummyRole('d1', '甲')),
        handsOverride: { d: [d3, d4, d5, dQ], a: [a6, aK] },
      },
    );
    engine.start();

    // 呓述者自己打出 3 张顺子 345 → 触发【下跪】询问摸 3 张
    expect(engine.playCards('d', [d3.id, d4.id, d5.id]).ok).toBe(true);
    const ask = engine.snapshotFor('d').pendingAsk!;
    expect(ask.kind).toBe('confirm');
    expect(engine.resolveAsk('d', { askId: ask.askId, choice: 'yes' }).ok).toBe(true);
    expect(engine.snapshotFor('d').players.find((p) => p.id === 'd')!.handCount).toBe(4); // 剩 1 + 摸 3 = 4
  });
});
