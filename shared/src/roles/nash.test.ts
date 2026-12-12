import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import nash, { canPartitionIntoGroupsOfSum } from './nash';
import type { RoleDef, RoleRegistry } from './types';

let seq = 10500;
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

describe('角色：萧望 Nash', () => {
  it('【谋算】一回合未出牌时盲选上下家各 1 张展示算点数和 S：自选多组同和牌弃置（选错可重选），点放弃则拿走展示牌', () => {
    const a5 = c(5, 0);
    const a9 = c(9, 1);
    const a10 = c(10, 2);
    const n3 = c(3, 0);
    const n7 = c(7, 1);
    const n4 = c(4, 2);
    const n6 = c(6, 0);
    const nQ = c(12, 1);
    const b4 = c(4, 0); // 上家/下家展示：a9(9) + b4(4) = 13？用 a5(5) + b5(5) = 10，n 手里有 (3+7)=10 和 (4+6)=10！
    const b5 = c(5, 1);
    const bK = c(13, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'n', name: '萧望', roleId: 'nash' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(932),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), nash, dummyRole('d2', '乙')),
        handsOverride: { a: [a5, a9, a10], n: [n3, n7, n4, n6, nQ], b: [b5, bK] },
      },
    );
    engine.start();

    // 甲出 9 → 萧望过 → 乙过 → 萧望整轮未出牌，轮末触发【谋算】
    expect(engine.playCards('a', [a9.id]).ok).toBe(true);
    expect(engine.pass('n').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);

    const askConfirm = engine.currentAsk('n')!;
    expect(askConfirm.kind).toBe('confirm');
    expect(engine.resolveAsk('n', { askId: askConfirm.askId!, choice: 'yes' }).ok).toBe(true);

    // 盲选上家甲的 a5(5) 和下家乙的 b5(5) → 目标点数和 S = 10
    const pickPrev = engine.currentAsk('n')!;
    expect(pickPrev.hidden).toBe(true);
    expect(engine.resolveAsk('n', { askId: pickPrev.askId!, cardIds: [a5.id] }).ok).toBe(true);
    const pickNext = engine.currentAsk('n')!;
    expect(pickNext.hidden).toBe(true);
    expect(engine.resolveAsk('n', { askId: pickNext.askId!, cardIds: [b5.id] }).ok).toBe(true);

    // 选错组合（只选 n3 + n4 = 7 ≠ 10）→ 提示重选！
    const discardAsk1 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: discardAsk1.askId!, cardIds: [n3.id, n4.id] }).ok).toBe(true);
    const discardAsk2 = engine.currentAsk('n')!;
    expect(discardAsk2.prompt).toContain('无法拆分');

    // 选对两组：(3+7=10) + (4+6=10) → 全部弃置（手牌 5 → 1 张）！
    expect(engine.resolveAsk('n', { askId: discardAsk2.askId!, cardIds: [n3.id, n7.id, n4.id, n6.id] }).ok).toBe(true);
    expect(engine.snapshotFor('n').players.find((p) => p.id === 'n')!.handCount).toBe(1);
    expect(canPartitionIntoGroupsOfSum([3, 7, 4, 6], 10)).toBe(true);
    expect(canPartitionIntoGroupsOfSum([3, 4], 10)).toBe(false);
    void b4;
  });

  it('【数略】限定技（随时可点）：永久失去所有技能，弃置全部手牌并重摸 5 张', () => {
    const a5 = c(5, 0);
    const aK = c(13, 1);
    const n6 = c(6, 0);
    const n9 = c(9, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'n', name: '萧望', roleId: 'nash' },
      ],
      {
        rng: mulberry32(933),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), nash),
        handsOverride: { a: [a5, aK], n: [n6, n9] },
      },
    );
    engine.start();

    // 即使当前是甲的回合（非萧望回合），随时可发动【数略】！
    expect(engine.snapshotFor('n').turnPlayerId).toBe('a');
    expect(engine.useSkillAction('n', { skillId: 'shu-lue' }).ok).toBe(true);
    const confirm = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: confirm.askId!, choice: 'yes' }).ok).toBe(true);

    const snap = engine.snapshotFor('n');
    expect(snap.skillsLostIds).toContain('n');
    expect(snap.players.find((p) => p.id === 'n')!.handCount).toBe(5);
  });

  it('【谋算】上家或下家只剩 1 张手牌时不触发，防止把人送走', () => {
    const a5 = c(5, 0);
    const a9 = c(9, 1);
    const n3 = c(3, 0);
    const n7 = c(7, 1);
    const b5 = c(5, 1);
    const bK = c(13, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'n', name: '萧望', roleId: 'nash' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(934),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), nash, dummyRole('d2', '乙')),
        handsOverride: { a: [a5, a9], n: [n3, n7], b: [b5, bK] },
      },
    );
    engine.start();

    // 甲打出 a9 后仅剩 1 张手牌，萧望与乙过牌，轮末不触发【谋算】
    expect(engine.playCards('a', [a9.id]).ok).toBe(true);
    expect(engine.pass('n').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);

    expect(engine.currentAsk('n')).toBeFalsy();
  });
});
