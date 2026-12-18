import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import pivot from './pivot';
import type { RoleDef, RoleRegistry } from './types';

let seq = 10300;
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

describe('角色：支枢 Pivot', () => {
  it('【微面】+【看破】：明牌被甲响应后立刻翻开暗牌（从甲本人开始接），暗牌再被响应则支枢摸 1 张；全程牌守恒', () => {
    const p5 = c(5, 0); // 明牌 5
    const p8 = c(8, 1); // 暗牌 8
    const pK = c(13, 2); // 留牌 K
    const a6 = c(6, 0); // 压明牌 5
    const aQ = c(12, 1);
    const b9 = c(9, 0); // 压暗牌 8
    const bJ = c(11, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'p', name: '支枢', roleId: 'pivot' },
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(923),
        startPlayerId: 'p',
        roles: mkRegistry(pivot, dummyRole('d1', '甲'), dummyRole('d2', '乙')),
        handsOverride: { p: [p5, p8, pK], a: [a6, aQ], b: [b9, bJ] },
      },
    );
    engine.start();

    // 支枢发动【微面】：第 1 步选明牌 p5，第 2 步选暗牌 p8
    expect(engine.useSkillAction('p', { skillId: 'wei-mian' }).ok).toBe(true);
    const askMing = engine.currentAsk('p')!;
    expect(askMing.kind).toBe('pickCards');
    expect(engine.resolveAsk('p', { askId: askMing.askId!, cardIds: [p5.id] }).ok).toBe(true);
    const askAn = engine.currentAsk('p')!;
    expect(engine.resolveAsk('p', { askId: askAn.askId!, cardIds: [p8.id] }).ok).toBe(true);

    // 桌面是明牌 5，暗牌 p8 扣置（支枢可见、别人不可见）
    expect(engine.snapshotFor('p').table?.rank).toBe(5);
    expect(engine.snapshotFor('p').pivotHidden?.cards?.map((x) => x.id)).toEqual([p8.id]);
    expect(engine.snapshotFor('a').pivotHidden?.cards).toBeNull();
    expect(engine.snapshotFor('a').pivotHidden?.count).toBe(1);

    // 甲出 6 压明牌 5 → 暗牌 8 立刻翻开成为桌面，且从甲本人继续接暗牌！
    expect(engine.playCards('a', [a6.id]).ok).toBe(true);
    const midSnap = engine.snapshotFor('a');
    expect(midSnap.table?.rank).toBe(8);
    expect(midSnap.tableOwnerId).toBe('p');
    expect(midSnap.turnPlayerId).toBe('a');

    // 甲过牌 → 轮到乙出 9 压翻开的暗牌 8 → 明暗牌均被响应，【看破】令支枢摸 1 张（剩 1 → 2 张）
    expect(engine.pass('a').ok).toBe(true);
    expect(engine.snapshotFor('a').turnPlayerId).toBe('b');
    expect(engine.playCards('b', [b9.id]).ok).toBe(true);
    const endSnap = engine.snapshotFor('p');
    expect(endSnap.pivotHidden).toBeNull();
    expect(endSnap.players.find((x) => x.id === 'p')!.handCount).toBe(2);

    // 162 + 7 handsOverride = 169 牌守恒（含当前桌面 b9）
    const handSum = endSnap.players.reduce((s, x) => s + x.handCount, 0);
    const tableCount = endSnap.table?.cards.length ?? 0;
    expect(handSum + endSnap.deckCount + endSnap.discardCount + tableCount).toBe(169);
  });

  it('【看破】暗牌未被成功响应（无论明牌无人压或暗牌翻开后无人压）均收回手牌', () => {
    const p5 = c(5, 0);
    const p8 = c(8, 1);
    const pK = c(13, 2);
    const a6 = c(6, 0);
    const aQ = c(12, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'p', name: '支枢', roleId: 'pivot' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(924),
        startPlayerId: 'p',
        roles: mkRegistry(pivot, dummyRole('d1', '甲')),
        handsOverride: { p: [p5, p8, pK], a: [a6, aQ] },
      },
    );
    engine.start();

    expect(engine.useSkillAction('p', { skillId: 'wei-mian' }).ok).toBe(true);
    const askMing = engine.currentAsk('p')!;
    expect(engine.resolveAsk('p', { askId: askMing.askId!, cardIds: [p5.id] }).ok).toBe(true);
    const askAn = engine.currentAsk('p')!;
    expect(engine.resolveAsk('p', { askId: askAn.askId!, cardIds: [p8.id] }).ok).toBe(true);

    // 甲出 6 压明牌 → 暗牌 8 翻开，跳过支枢本人，轮到甲（其余玩家）响应暗牌 → 甲过 → 本轮结束，支枢收回暗牌并得牌权摸 1 张！
    expect(engine.playCards('a', [a6.id]).ok).toBe(true);
    expect(engine.snapshotFor('p').turnPlayerId).toBe('a');
    expect(engine.pass('a').ok).toBe(true);

    const snap = engine.snapshotFor('p');
    expect(snap.pivotHidden).toBeNull();
    expect(snap.roundLeaderId).toBe('p');
    // 原剩 1 张 (pK) + 收回暗牌 1 张 (p8) + 轮末摸 1 张 = 3 张
    expect(snap.players.find((x) => x.id === 'p')!.handCount).toBe(3);
    expect(snap.players.find((x) => x.id === 'p')!.hand!.some((x) => x.id === p8.id)).toBe(true);
  });

  it('【微面】先选好明牌再点技能按钮：直接跳过第 1 步进入暗牌选择', () => {
    const p5 = c(5, 0);
    const p8 = c(8, 1);
    const pK = c(13, 2);
    const a6 = c(6, 0);
    const aQ = c(12, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'p', name: '支枢', roleId: 'pivot' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(925),
        startPlayerId: 'p',
        roles: mkRegistry(pivot, dummyRole('d1', '甲')),
        handsOverride: { p: [p5, p8, pK], a: [a6, aQ] },
      },
    );
    engine.start();

    expect(engine.useSkillAction('p', { skillId: 'wei-mian', cardIds: [p5.id] }).ok).toBe(true);
    const askAn = engine.currentAsk('p')!;
    expect(askAn.kind).toBe('pickCards');
    expect(askAn.prompt).toContain('暗牌');
    expect(askAn.cards?.some((x) => x.id === p5.id)).toBe(false);

    expect(engine.resolveAsk('p', { askId: askAn.askId!, cardIds: [p8.id] }).ok).toBe(true);
    expect(engine.snapshotFor('p').table?.rank).toBe(5);
    expect(engine.snapshotFor('p').pivotHidden?.cards?.map((x) => x.id)).toEqual([p8.id]);
  });
});
