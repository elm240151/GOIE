import { describe, expect, it } from 'vitest';
import { JOKER_BIG, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import mouCsChampion from './mou-cs-champion';
import type { RoleDef, RoleRegistry } from './types';

let seq = 10100;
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

describe('角色：谋·企鹅 CS Champion', () => {
  it('【骚骚】对方声明花色后交出所有该花色普通牌（王不交出、0 张也可拿），盲抽 1 张后仍可出牌；每次轮到出牌限 1 次（同轮再次轮到可再发动）', () => {
    const m5h = c(5, 1); // ♥5
    const m7h = c(7, 1); // ♥7
    const mBigJoker: Card = { id: ++seq, deck: 0, suit: 0, rank: JOKER_BIG };
    const m9s = c(9, 0); // ♠9
    const mJs = c(11, 0); // ♠J
    const a4c = c(4, 2); // ♣4
    const a8c = c(8, 2); // ♣8
    const a10s = c(10, 0); // ♠10
    const aKc = c(13, 2); // ♣K

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'm', name: '谋·企鹅', roleId: 'mou-cs-champion' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(914),
        startPlayerId: 'm',
        roles: mkRegistry(mouCsChampion, dummyRole('d1', '甲')),
        handsOverride: { m: [m5h, m7h, mBigJoker, m9s, mJs], a: [a4c, a8c, a10s, aKc] },
      },
    );
    engine.start();

    // 第 1 次发动【骚骚】指定甲 → 甲声明 ♥ → 企鹅交出 ♥5, ♥7（大王不交出），并盲抽甲 1 张
    expect(engine.useSkillAction('m', { skillId: 'mou-sao-sao' }).ok).toBe(true);
    const pickT = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: pickT.askId!, targetPlayerId: 'a' }).ok).toBe(true);

    const suitAsk = engine.currentAsk('a')!;
    expect(suitAsk.kind).toBe('suit');
    expect(suitAsk.askPlayerId).toBe('a');
    expect(engine.resolveAsk('a', { askId: suitAsk.askId!, choice: '♥' }).ok).toBe(true);

    const blindAsk = engine.currentAsk('m')!;
    expect(blindAsk.kind).toBe('pickCards');
    expect(blindAsk.hidden).toBe(true);
    expect(engine.resolveAsk('m', { askId: blindAsk.askId!, cardIds: [a4c.id] }).ok).toBe(true);

    // 验证手牌：企鹅交出 2 ♥ + 拿回 ♣4 = 4 张（含大王）；甲原 4 + 2 - 1 = 5 张；且仍轮到企鹅出牌！
    expect(engine.snapshotFor('m').players.find((p) => p.id === 'm')!.handCount).toBe(4);
    expect(engine.snapshotFor('m').players.find((p) => p.id === 'a')!.handCount).toBe(5);
    expect(engine.snapshotFor('m').turnPlayerId).toBe('m');

    // 同一次轮到出牌时不能重复发动【骚骚】
    expect(engine.useSkillAction('m', { skillId: 'mou-sao-sao' }).ok).toBe(false);

    // 企鹅出 ♠9 → 甲出 ♠10 → 同一轮内再次轮到企鹅出牌时，可再次发动【骚骚】！
    expect(engine.playCards('m', [m9s.id]).ok).toBe(true);
    expect(engine.playCards('a', [a10s.id]).ok).toBe(true);

    expect(engine.useSkillAction('m', { skillId: 'mou-sao-sao' }).ok).toBe(true);
    const pickT2 = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: pickT2.askId!, targetPlayerId: 'a' }).ok).toBe(true);
    const suitAsk2 = engine.currentAsk('a')!;
    expect(engine.resolveAsk('a', { askId: suitAsk2.askId!, choice: '♦' }).ok).toBe(true);
    const blindAsk2 = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: blindAsk2.askId!, cardIds: [a8c.id] }).ok).toBe(true);

    expect(engine.snapshotFor('m').players.find((p) => p.id === 'm')!.handCount).toBe(4);
    expect(engine.snapshotFor('m').players.find((p) => p.id === 'a')!.handCount).toBe(3);

    // 发动后仍能正常出牌（♠J 压 ♠10）！
    expect(engine.playCards('m', [mJs.id]).ok).toBe(true);
  });
});
