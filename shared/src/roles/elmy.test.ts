import { describe, expect, it } from 'vitest';
import { JOKER_BIG, RANK_2, RANK_A, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import elmy from './elmy';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9000;
const c = (rank: Card['rank'], suit: Card['suit'] = 0): Card => ({ id: ++seq, deck: 0, suit, rank });
const bigJoker = (): Card => ({ id: ++seq, deck: 0, suit: 0, rank: JOKER_BIG });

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

describe('角色：界·柱神（巨能柱）', () => {
  it('【巨能柱】对方出对 5 时，可用非标准散牌 4+6 分别响应；上桌为 gap 牌型，普通对子压不过，炸弹可压', () => {
    const a5a = c(5, 0);
    const a5b = c(5, 1);
    const a7a = c(7, 0);
    const a7b = c(7, 1);
    const aBomb = [c(8, 0), c(8, 1), c(8, 2)];
    const aExtra = c(9, 0);

    const e4 = c(4, 2);
    const e6 = c(6, 3);
    const eExtra = c(10, 0);

    const roles = mkRegistry(elmy, dummyRole('d1', '对手'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '对手', roleId: 'd1' },
        { id: 'e', name: '界·柱神', roleId: 'elmy' },
      ],
      {
        rng: mulberry32(501),
        startPlayerId: 'a',
        roles,
        handsOverride: {
          a: [a5a, a5b, a7a, a7b, ...aBomb, aExtra],
          e: [e4, e6, eExtra],
        },
      },
    );
    engine.start();

    // 对手领出对 5
    expect(engine.playCards('a', [a5a.id, a5b.id]).ok).toBe(true);
    // 界·柱神用散牌 4 + 6 分别响应对 5！
    const r = engine.playCards('e', [e4.id, e6.id]);
    expect(r.ok).toBe(true);

    const snap = engine.snapshotFor('a');
    expect(snap.table?.type).toBe('gap');
    expect(snap.table?.label).toContain('散牌');

    // 对手用普通对 7 压不过 gap 散牌
    expect(engine.playCards('a', [a7a.id, a7b.id]).ok).toBe(false);
    // 对手用三张 8 炸可以压过 gap 散牌
    expect(engine.playCards('a', aBomb.map((x) => x.id)).ok).toBe(true);
  });

  it('【巨能柱】对方出顺子 3-4-5 时，可用 3+6+王（非标准散牌，王补 4）分别响应', () => {
    const a3 = c(3, 0);
    const a4 = c(4, 1);
    const a5 = c(5, 2);
    const aExtra = c(9, 0);

    const e3 = c(3, 1);
    const e6 = c(6, 2);
    const eJk = bigJoker(); // 补位响应 4
    const eExtra = c(10, 0);

    const roles = mkRegistry(elmy, dummyRole('d1', '对手'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '对手', roleId: 'd1' },
        { id: 'e', name: '界·柱神', roleId: 'elmy' },
      ],
      {
        rng: mulberry32(502),
        startPlayerId: 'a',
        roles,
        handsOverride: {
          a: [a3, a4, a5, aExtra],
          e: [e3, e6, eJk, eExtra],
        },
      },
    );
    engine.start();

    expect(engine.playCards('a', [a3.id, a4.id, a5.id]).ok).toBe(true);
    expect(engine.playCards('e', [e3.id, e6.id, eJk.id]).ok).toBe(true);
    expect(engine.snapshotFor('a').table?.type).toBe('gap');
  });

  it('【巨能柱】单 A 响应单 2、A+2 响应对 2 均合法', () => {
    const a2a = c(RANK_2, 0);
    const a2b = c(RANK_2, 1);
    const a2c = c(RANK_2, 2);
    const aExtra = c(9, 0);

    const eA1 = c(RANK_A, 0);
    const eA2 = c(RANK_A, 1);
    const e2 = c(RANK_2, 3);
    const eExtra = c(10, 0);

    const roles = mkRegistry(elmy, dummyRole('d1', '对手'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '对手', roleId: 'd1' },
        { id: 'e', name: '界·柱神', roleId: 'elmy' },
      ],
      {
        rng: mulberry32(503),
        startPlayerId: 'a',
        roles,
        handsOverride: {
          a: [a2a, a2b, a2c, aExtra],
          e: [eA1, eA2, e2, eExtra],
        },
      },
    );
    engine.start();

    // 对手出对 2 → 界·柱神用 A + 2 分别响应
    expect(engine.playCards('a', [a2a.id, a2b.id]).ok).toBe(true);
    expect(engine.playCards('e', [eA1.id, e2.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);

    // 下一轮：界·柱神起手，让对手出单 2 → 界·柱神用单 A 差 1 响应
    expect(engine.playCards('e', [eExtra.id]).ok).toBe(true);
    expect(engine.playCards('a', [a2c.id]).ok).toBe(true);
    expect(engine.playCards('e', [eA2.id]).ok).toBe(true);
  });

  it('【巨能柱】分别响应时也可以用 2 响应任意单张（如用 4+2 响应对 5）', () => {
    const a5a = c(5, 0);
    const a5b = c(5, 1);
    const aExtra = c(9, 0);

    const e4 = c(4, 2);
    const e2 = c(RANK_2, 3);
    const eExtra = c(10, 0);

    const roles = mkRegistry(elmy, dummyRole('d1', '对手'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '对手', roleId: 'd1' },
        { id: 'e', name: '界·柱神', roleId: 'elmy' },
      ],
      {
        rng: mulberry32(504),
        startPlayerId: 'a',
        roles,
        handsOverride: {
          a: [a5a, a5b, aExtra],
          e: [e4, e2, eExtra],
        },
      },
    );
    engine.start();

    expect(engine.playCards('a', [a5a.id, a5b.id]).ok).toBe(true);
    expect(engine.playCards('e', [e4.id, e2.id]).ok).toBe(true);
    expect(engine.snapshotFor('a').table?.type).toBe('gap');
  });
});
