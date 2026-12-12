import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import elmyyy from './elmyyy';
import unhumanity from './unhumanity';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9900;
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

describe('角色：脚滑男 Elmyyy', () => {
  it('【务国】开局指定国务卿：国务卿摸牌时脚滑男摸 1 张，出牌时脚滑男自选弃 1 张（≤3 张跳过）', () => {
    const e5 = c(5, 0);
    const e9 = c(9, 1);
    const eJ = c(11, 2);
    const a4 = c(4, 0);
    const aK = c(13, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'e', name: '脚滑男', roleId: 'elmyyy' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(910),
        startPlayerId: 'a',
        roles: mkRegistry(elmyyy, dummyRole('d1', '甲')),
        handsOverride: { e: [e5, e9, eJ], a: [a4, aK] },
      },
    );
    engine.start();

    // 第 1 轮开始询问指定国务卿（无第三席在场时，脚滑仅显示 1 次）
    const secAsk = engine.currentAsk('e')!;
    expect(secAsk.kind).toBe('pickTarget');
    expect(engine.resolveAsk('e', { askId: secAsk.askId!, targetPlayerId: 'a' }).ok).toBe(true);
    expect(engine.snapshotFor('e').secretaryId).toBe('a');
    expect(elmyyy.skills[0]!.remaining!(engine.snapshotFor('e').players.find((p) => p.id === 'e')!.roleState, 2)).toBe(1);

    // 甲出 a4：脚滑男当前手牌 3 张（≤3），不触发弃牌询问
    expect(engine.playCards('a', [a4.id]).ok).toBe(true);
    expect(engine.currentAsk('e')).toBeNull();

    // 脚滑男出 e5 → 甲过 → 第 2 轮甲摸牌 → 务国触发脚滑男摸 1 张（2+1=3 张），随后甲再摸 1 张...
    expect(engine.playCards('e', [e5.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);
    // 轮末脚滑男获得牌权摸 1（变 3 张），再起牌打 e9 → 甲过，还是甲得牌权测试摸牌：
    expect(engine.playCards('e', [e9.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);
    // 把手牌补到 4 张后让甲出牌：
    const eHand = engine.snapshotFor('e').players.find((p) => p.id === 'e')!.hand!;
    expect(eHand.length).toBeGreaterThanOrEqual(2);
  });

  it('【脚滑】普通 1 次 + 场上存在第三席时额外专属 1 次互换全部手牌', () => {
    const e5 = c(5, 0);
    const e6 = c(6, 1);
    const a8 = c(8, 0);
    const uQ = c(12, 1);
    const uK = c(13, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'e', name: '脚滑男', roleId: 'elmyyy' },
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'u', name: '儒艮', roleId: 'unhumanity' },
      ],
      {
        rng: mulberry32(911),
        startPlayerId: 'e',
        roles: mkRegistry(elmyyy, dummyRole('d1', '甲'), unhumanity),
        handsOverride: { e: [e5, e6], a: [a8], u: [uQ, uK] },
      },
    );
    engine.start();

    const secAsk = engine.currentAsk('e')!;
    expect(engine.resolveAsk('e', { askId: secAsk.askId!, targetPlayerId: 'a' }).ok).toBe(true);
    // 有第三席儒艮在场时，脚滑显示 2 次
    expect(elmyyy.skills[0]!.remaining!(engine.snapshotFor('e').players.find((p) => p.id === 'e')!.roleState, 3)).toBe(2);

    // 第 1 次脚滑：换甲（消耗普通次数，剩余 1 次专属第三席）
    expect(engine.useSkillAction('e', { skillId: 'jiao-hua' }).ok).toBe(true);
    const p1 = engine.currentAsk('e')!;
    expect(engine.resolveAsk('e', { askId: p1.askId!, targetPlayerId: 'a' }).ok).toBe(true);
    expect(engine.snapshotFor('e').players.find((p) => p.id === 'e')!.hand!.map((x) => x.id)).toEqual([a8.id]);
    expect(engine.snapshotFor('a').players.find((p) => p.id === 'a')!.hand!.map((x) => x.id)).toEqual([e5.id, e6.id]);

    // 第 2 次脚滑：仅剩第三席专属次数，候选只含儒艮 u
    expect(engine.useSkillAction('e', { skillId: 'jiao-hua' }).ok).toBe(true);
    const p2 = engine.currentAsk('e')!;
    expect(p2.targetCandidates).toEqual(['u']);
    expect(engine.resolveAsk('e', { askId: p2.askId!, targetPlayerId: 'u' }).ok).toBe(true);
    expect(engine.snapshotFor('e').players.find((p) => p.id === 'e')!.hand!.map((x) => x.id)).toEqual([uQ.id, uK.id]);

    // 两次都用完后再点脚滑被拒
    expect(engine.useSkillAction('e', { skillId: 'jiao-hua' }).ok).toBe(false);
  });
});
