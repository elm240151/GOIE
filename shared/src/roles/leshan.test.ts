import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import leshan from './leshan';
import type { RoleDef, RoleRegistry } from './types';

let seq = 10200;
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

describe('角色：乐山 Conquer（本体）', () => {
  it('【大佛】每两回合限一次：牌权者二选一「摸 2 张保牌权」或「交出牌权令乐山摸 3 张」（取代默认摸 1 张）', () => {
    const a5 = c(5, 0);
    const a7 = c(7, 1);
    const aK = c(13, 2);
    const l6 = c(6, 0);
    const lQ = c(12, 1);
    const lJ = c(11, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'l', name: '乐山', roleId: 'leshan' },
      ],
      {
        rng: mulberry32(920),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), leshan),
        handsOverride: { a: [a5, a7, aK], l: [l6, lQ, lJ] },
      },
    );
    engine.start();

    // 第 1 轮：甲出 5 → 乐山过 → 轮末询问【大佛】→ 甲选「摸 2 张保牌权」（总摸 2 张，不额外 +1）
    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    expect(engine.pass('l').ok).toBe(true);
    const daFoAsk1 = engine.currentAsk('l')!;
    expect(daFoAsk1.kind).toBe('confirm');
    expect(engine.resolveAsk('l', { askId: daFoAsk1.askId!, choice: 'yes' }).ok).toBe(true);

    const choose1 = engine.currentAsk('a')!;
    expect(choose1.askPlayerId).toBe('a');
    expect(engine.resolveAsk('a', { askId: choose1.askId!, choice: '摸 2 张保牌权' }).ok).toBe(true);
    // 甲原剩 2 张 + 摸 2 张 = 4 张，牌权仍归甲
    expect(engine.snapshotFor('a').players.find((p) => p.id === 'a')!.handCount).toBe(4);
    expect(engine.snapshotFor('a').roundLeaderId).toBe('a');

    // 第 2 轮（冷却中）：甲出 7 → 乐山过 → 冷却中不再问大佛
    expect(engine.playCards('a', [a7.id]).ok).toBe(true);
    expect(engine.pass('l').ok).toBe(true);
    expect(engine.currentAsk('l')).toBeNull();
    // 甲原 3 + 默认摸 1 = 4 张
    expect(engine.snapshotFor('a').players.find((p) => p.id === 'a')!.handCount).toBe(4);

    // 第 3 轮（冷却结束）：甲出 K → 乐山过 → 再次询问【大佛】→ 甲选「交出牌权（乐山摸 3 张）」
    expect(engine.playCards('a', [aK.id]).ok).toBe(true);
    expect(engine.pass('l').ok).toBe(true);
    const daFoAsk2 = engine.currentAsk('l')!;
    expect(daFoAsk2.kind).toBe('confirm');
    expect(engine.resolveAsk('l', { askId: daFoAsk2.askId!, choice: 'yes' }).ok).toBe(true);
    const choose2 = engine.currentAsk('a')!;
    expect(engine.resolveAsk('a', { askId: choose2.askId!, choice: '交出牌权（乐山摸 3 张）' }).ok).toBe(true);

    // 乐山原 3 + 摸 3 = 6 张，且成为新一轮起牌者！
    expect(engine.snapshotFor('l').players.find((p) => p.id === 'l')!.handCount).toBe(6);
    expect(engine.snapshotFor('l').roundLeaderId).toBe('l');
    expect(engine.snapshotFor('l').turnPlayerId).toBe('l');
  });

  it('【黑肘】牌被他人压后：选项一摸 1 张改归属为乐山；选项二令对方摸 2 张且本轮禁出', () => {
    const l5 = c(5, 0);
    const l9 = c(9, 1);
    const lK = c(13, 2);
    const a6 = c(6, 0);
    const a10 = c(10, 1);
    const aQ = c(12, 2);
    const b7 = c(7, 0);
    const bJ = c(11, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'l', name: '乐山', roleId: 'leshan' },
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(921),
        startPlayerId: 'l',
        roles: mkRegistry(leshan, dummyRole('d1', '甲'), dummyRole('d2', '乙')),
        handsOverride: { l: [l5, l9, lK], a: [a6, a10, aQ], b: [b7, bJ] },
      },
    );
    engine.start();

    // 第 1 轮：乐山出 5 → 甲出 6 压 → 触发【黑肘】→ 乐山选「摸 1 张使此牌视作我打出」
    expect(engine.playCards('l', [l5.id]).ok).toBe(true);
    expect(engine.playCards('a', [a6.id]).ok).toBe(true);
    const hz1 = engine.currentAsk('l')!;
    expect(hz1.kind).toBe('choice');
    expect(engine.resolveAsk('l', { askId: hz1.askId!, choice: '摸 1 张使此牌视作我打出' }).ok).toBe(true);
    expect(engine.snapshotFor('l').players.find((p) => p.id === 'l')!.handCount).toBe(3); // 剩 2 + 摸 1
    expect(engine.snapshotFor('l').tableOwnerId).toBe('l'); // 归属改写为乐山
    expect(engine.snapshotFor('l').turnPlayerId).toBe('a'); // 轮转从乐山下家（甲）继续

    // 另起一局测选项二：令对方摸 2 张且本轮禁出
    const engine2 = new GameEngine(
      defaultRules,
      [
        { id: 'l', name: '乐山', roleId: 'leshan' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(922),
        startPlayerId: 'l',
        roles: mkRegistry(leshan, dummyRole('d1', '甲')),
        handsOverride: { l: [l5, l9], a: [a6, a10] },
      },
    );
    engine2.start();
    expect(engine2.playCards('l', [l5.id]).ok).toBe(true);
    expect(engine2.playCards('a', [a6.id]).ok).toBe(true);
    const hz2 = engine2.currentAsk('l')!;
    expect(engine2.resolveAsk('l', { askId: hz2.askId!, choice: '令其摸 2 张且本轮禁出' }).ok).toBe(true);
    expect(engine2.snapshotFor('l').players.find((p) => p.id === 'a')!.handCount).toBe(3); // 原剩 1 + 摸 2
    expect(engine2.snapshotFor('l').roundPlayOnlyBannedIds).toContain('a');
  });
});
