import { describe, expect, it } from 'vitest';
import { type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import yicheng from './yicheng';
import type { RoleDef, RoleRegistry } from './types';

let seq = 7000;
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

describe('角色：凌星静夜（密贱 + 圆规）', () => {
  it('【密贱】本轮首手他人出牌时可等张交换：拿到对方出的牌，交出的牌留在桌面，原判定牌型不变且轮末牌守恒', () => {
    const a5 = c(5, 0);
    const a9 = c(9, 1);
    const y3 = c(3, 2);
    const y10 = c(10, 3);
    const b6 = c(6, 0);
    const b8 = c(8, 1);

    const roles = mkRegistry(yicheng, dummyRole('d1', '甲'), dummyRole('d2', '乙'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
        { id: 'y', name: '凌星静夜', roleId: 'yicheng' },
      ],
      {
        rng: mulberry32(101),
        startPlayerId: 'a',
        roles,
        handsOverride: {
          a: [a5, a9],
          b: [b6, b8],
          y: [y3, y10],
        },
      },
    );
    engine.start();
    const initSnap = engine.snapshotFor('y');
    const initTotal =
      initSnap.players.reduce((s, p) => s + p.handCount, 0) +
      initSnap.deckCount +
      initSnap.discardCount;

    // 甲领出单 5
    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    const ask = engine.snapshotFor('y').pendingAsk!;
    expect(ask.kind).toBe('pickCards');
    expect(ask.prompt).toContain('密贱');

    // 凌星静夜用 y3 交换桌上的 a5
    expect(engine.resolveAsk('y', { askId: ask.askId, cardIds: [y3.id] }).ok).toBe(true);

    const afterSwap = engine.snapshotFor('y');
    // 凌星静夜手牌变为 [y10, a5]
    const yHand = afterSwap.players.find((p) => p.id === 'y')!.hand!.map((x) => x.id);
    expect(yHand).toContain(a5.id);
    expect(yHand).not.toContain(y3.id);

    // 交出的牌 y3 公开置入牌桌弃牌暂存区（stagedDiscards），轮末进入弃牌堆
    expect(afterSwap.stagedDiscards).toEqual([{ playerId: 'y', cards: [y3] }]);
    // 桌面实体牌已转入凌星静夜手牌（避免重复弃置），但判定牌型仍为单 5（rank=5），归属仍是甲
    expect(afterSwap.table?.cards).toEqual([]);
    expect(afterSwap.table?.type).toBe('single');
    expect(afterSwap.table?.rank).toBe(5);
    expect(afterSwap.tableOwnerId).toBe('a');
    // 换牌瞬间牌总数严格守恒
    const midTotal =
      afterSwap.players.reduce((s, p) => s + p.handCount, 0) +
      afterSwap.stagedDiscards.reduce((s, e) => s + e.cards.length, 0) +
      afterSwap.deckCount +
      afterSwap.discardCount;
    expect(midTotal).toBe(initTotal);

    // 乙用单 6 照常压单 5（不受桌面实体牌是 3 影响），且此时不是本轮第一手，不再触发【密贱】
    expect(engine.playCards('b', [b6.id]).ok).toBe(true);
    expect(engine.snapshotFor('y').pendingAsk).toBeNull();

    // 凌星静夜和甲都过 → 轮末结束 → 牌总数严格守恒
    expect(engine.pass('y').ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);
    const endSnap = engine.snapshotFor('y');
    const endTotal =
      endSnap.players.reduce((s, p) => s + p.handCount, 0) +
      endSnap.deckCount +
      endSnap.discardCount;
    expect(endTotal).toBe(initTotal);
  });

  it('【圆规】他人打出对子/顺子时，可打出 1 张能组成新合法牌型的牌明置桌旁，不获牌权且不影响后续接牌', () => {
    const a5a = c(5, 0);
    const a5b = c(5, 1);
    const a9 = c(9, 2);
    const b6a = c(6, 0);
    const b6b = c(6, 1);
    const b10 = c(10, 2);
    const y5 = c(5, 2); // 与对 5 组成三张 5 炸
    const yK = c(13, 0); // 不能与对 5 组成合法牌型，同时保证手牌 ≥2

    const roles = mkRegistry(yicheng, dummyRole('d1', '甲'), dummyRole('d2', '乙'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
        { id: 'y', name: '凌星静夜', roleId: 'yicheng' },
      ],
      {
        rng: mulberry32(202),
        startPlayerId: 'a',
        roles,
        handsOverride: {
          a: [a5a, a5b, a9],
          b: [b6a, b6b, b10],
          y: [y5, yK],
        },
      },
    );
    engine.start();

    // 甲领出对 5 → 先问【密贱】（放弃），紧接着问【圆规】（只能选 y5）
    expect(engine.playCards('a', [a5a.id, a5b.id]).ok).toBe(true);
    const ask1 = engine.snapshotFor('y').pendingAsk!;
    expect(ask1.prompt).toContain('密贱');
    const rDecline = engine.resolveAsk('y', { askId: ask1.askId, choice: 'decline' });
    expect(rDecline.ok).toBe(true);

    const ask2 = engine.snapshotFor('y').pendingAsk!;
    expect(ask2.prompt).toContain('圆规');
    expect(rDecline.ok ? rDecline.pendingAsk?.cards?.map((x) => x.id) : []).toEqual([y5.id]);

    // 凌星静夜打出 y5 明置桌旁
    expect(engine.resolveAsk('y', { askId: ask2.askId, cardIds: [y5.id] }).ok).toBe(true);

    const snap = engine.snapshotFor('y');
    expect(snap.tableSide.map((x) => x.id)).toContain(y5.id);
    // 桌面仍是对 5、归属仍是甲、轮到乙接牌
    expect(snap.table?.type).toBe('pair');
    expect(snap.table?.rank).toBe(5);
    expect(snap.tableOwnerId).toBe('a');
    expect(snap.turnPlayerId).toBe('b');

    // 乙用对 6 正常压对 5
    expect(engine.playCards('b', [b6a.id, b6b.id]).ok).toBe(true);
  });

  it('【圆规】不能以此法打出最后一张手牌（仅剩 1 张时不触发）', () => {
    const a5a = c(5, 0);
    const a5b = c(5, 1);
    const a9 = c(9, 2);
    const y5 = c(5, 2); // 唯一一张手牌

    const roles = mkRegistry(yicheng, dummyRole('d1', '甲'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'y', name: '凌星静夜', roleId: 'yicheng' },
      ],
      {
        rng: mulberry32(303),
        startPlayerId: 'a',
        roles,
        handsOverride: {
          a: [a5a, a5b, a9],
          y: [y5],
        },
      },
    );
    engine.start();

    // 甲领出对 5：凌星静夜只有 1 张手牌 → 密贱不够张数、圆规不能出最后一张 → 无询问
    expect(engine.playCards('a', [a5a.id, a5b.id]).ok).toBe(true);
    expect(engine.snapshotFor('y').pendingAsk).toBeNull();
  });
});
