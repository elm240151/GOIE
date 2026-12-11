import { describe, expect, it } from 'vitest';
import { RANK_2, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import mouYyXue from './mou-yy-xue';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9500;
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

describe('角色：谋·雪灾天使（巨石）', () => {
  it('他人打 2 时可扣置牌堆顶令全场（含出牌者）盲猜：猜错摸 1、他方猜对令出牌者摸 1', () => {
    const a2 = c(RANK_2, 0);
    const a5 = c(5, 1);
    const y4 = c(4, 0);
    const b6 = c(6, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'y', name: '谋·雪灾', roleId: 'mou-yy-xue' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(802),
        startPlayerId: 'a',
        roles: mkRegistry(mouYyXue, dummyRole('d1', '甲'), dummyRole('d2', '乙')),
        handsOverride: { a: [a2, a5], y: [y4], b: [b6] },
      },
    );

    engine.start();
    (engine as unknown as { deck: Card[] }).deck.push(c(9, 1)); // ♥9（start 后固定牌堆顶）

    expect(engine.playCards('a', [a2.id]).ok).toBe(true);
    const confirmAsk = engine.snapshotFor('y').pendingAsk!;
    expect(confirmAsk.kind).toBe('confirm');
    expect(engine.resolveAsk('y', { askId: confirmAsk.askId, choice: 'yes' }).ok).toBe(true);

    // 全场 3 人同步盲猜花色
    const ballotAsk = engine.snapshotFor('a').pendingAsk!;
    expect(ballotAsk.kind).toBe('ballot');
    expect(ballotAsk.voters).toEqual(['a', 'y', 'b']);

    // 甲猜 ♥（对，免罚）、谋·雪灾猜 ♠（错，摸 1）、乙猜 ♥（对，令甲摸 1）
    expect(engine.resolveAsk('a', { askId: ballotAsk.askId, choice: '♥' }).ok).toBe(true);
    expect(engine.resolveAsk('y', { askId: ballotAsk.askId, choice: '♠' }).ok).toBe(true);
    expect(engine.resolveAsk('b', { askId: ballotAsk.askId, choice: '♥' }).ok).toBe(true);

    const snap = engine.snapshotFor('y');
    expect(snap.players.find((p) => p.id === 'y')!.handCount).toBe(2); // 1 + 猜错摸 1
    expect(snap.players.find((p) => p.id === 'b')!.handCount).toBe(1); // 猜对不摸
    expect(snap.players.find((p) => p.id === 'a')!.handCount).toBe(2); // 原剩 1 + 乙猜对令摸 1
  });

  it('亡语：出牌者打光最后炸弹时，谋·雪灾猜对花色直接将其淘汰并阻断获胜', () => {
    const a7a = c(7, 0);
    const a7b = c(7, 1);
    const a7c = c(7, 2);
    const y4 = c(4, 0);
    const b6 = c(6, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'y', name: '谋·雪灾', roleId: 'mou-yy-xue' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(803),
        startPlayerId: 'a',
        roles: mkRegistry(mouYyXue, dummyRole('d1', '甲'), dummyRole('d2', '乙')),
        handsOverride: { a: [a7a, a7b, a7c], y: [y4], b: [b6] },
      },
    );

    engine.start();
    (engine as unknown as { deck: Card[] }).deck.push(c(10, 0)); // ♠10（start 后固定牌堆顶）

    expect(engine.playCards('a', [a7a.id, a7b.id, a7c.id]).ok).toBe(true);
    const confirmAsk = engine.snapshotFor('y').pendingAsk!;
    expect(engine.resolveAsk('y', { askId: confirmAsk.askId, choice: 'yes' }).ok).toBe(true);

    const ballotAsk = engine.snapshotFor('y').pendingAsk!;
    expect(engine.resolveAsk('a', { askId: ballotAsk.askId, choice: '♠' }).ok).toBe(true);
    expect(engine.resolveAsk('y', { askId: ballotAsk.askId, choice: '♠' }).ok).toBe(true);
    expect(engine.resolveAsk('b', { askId: ballotAsk.askId, choice: '♦' }).ok).toBe(true);

    const snap = engine.snapshotFor('y');
    expect(snap.players.find((p) => p.id === 'a')!.eliminated).toBe(true);
    expect(snap.winnerId).not.toBe('a');
  });
});
