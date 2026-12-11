import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import mouFlashpoint from './mou-flashpoint';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9600;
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

describe('角色：谋·阿毛（茄汤）', () => {
  it('红黑手牌相等时：先将原有黑牌成炸打出，再令全场（含自己）各摸 1 张', () => {
    const fRed = c(4, 1); // ♥4
    const fBlack = c(9, 0); // ♠9
    const b7 = c(7, 0);
    const b8 = c(8, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'f', name: '谋·阿毛', roleId: 'mou-flashpoint' },
        { id: 'b', name: '乙', roleId: 'd1' },
      ],
      {
        rng: mulberry32(804),
        startPlayerId: 'f',
        roles: mkRegistry(mouFlashpoint, dummyRole('d1', '乙')),
        handsOverride: { f: [fRed, fBlack], b: [b7, b8] },
      },
    );
    engine.start();

    expect(engine.useSkillAction('f', { skillId: 'mou-qie-tang' }).ok).toBe(true);
    const snap = engine.snapshotFor('f');
    expect(snap.table?.type).toBe('bomb');
    expect(snap.table?.cards.map((x) => x.id)).toEqual([fBlack.id]);
    // 谋·阿毛原有 2 张，黑牌打出剩 1 张 + 全场摸 1 = 2 张；乙 2 + 1 = 3 张
    expect(snap.players.find((p) => p.id === 'f')!.handCount).toBe(2);
    expect(snap.players.find((p) => p.id === 'b')!.handCount).toBe(3);
  });

  it('仅黑色 ≥ 一半（不成炸）时：全场（含自己）各摸 1 张，且仍轮到谋·阿毛出牌', () => {
    const fB1 = c(5, 0);
    const fB2 = c(8, 2);
    const fR = c(6, 1);
    const b9 = c(9, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'f', name: '谋·阿毛', roleId: 'mou-flashpoint' },
        { id: 'b', name: '乙', roleId: 'd1' },
      ],
      {
        rng: mulberry32(805),
        startPlayerId: 'f',
        roles: mkRegistry(mouFlashpoint, dummyRole('d1', '乙')),
        handsOverride: { f: [fB1, fB2, fR], b: [b9] },
      },
    );
    engine.start();

    expect(engine.useSkillAction('f', { skillId: 'mou-qie-tang' }).ok).toBe(true);
    const snap = engine.snapshotFor('f');
    expect(snap.table).toBeNull();
    expect(snap.turnPlayerId).toBe('f');
    expect(snap.players.find((p) => p.id === 'f')!.handCount).toBe(4);
    expect(snap.players.find((p) => p.id === 'b')!.handCount).toBe(2);
    // 每轮限一次
    expect(engine.useSkillAction('f', { skillId: 'mou-qie-tang' }).ok).toBe(false);
  });
});
