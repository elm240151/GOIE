import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import toto from './toto';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function makeGame(hands: Record<string, Card[]>, startPlayerId = 'p0', extraRoles: Record<string, RoleDef> = {}) {
  const players: EnginePlayer[] = Object.keys(hands).map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? toto.id : ''),
  }));
  const reg: RoleRegistry = new Map([[toto.id, toto]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(7),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('南丁格尔 ToTo（锁喉 + 冲拳）', () => {
  it('【锁喉】首轮锁喉非起牌者：目标本轮不得出牌且自动跳过', () => {
    const c3 = pick(3, 0), c9 = pick(9, 0), c4 = pick(4, 0), c10 = pick(10, 0), c5 = pick(5, 0), c11 = pick(11, 0);
    const engine = makeGame({ p0: [c3, c9], p1: [c4, c10], p2: [c5, c11] }, 'p0');
    const ask = engine.currentAsk('p0');
    expect(ask?.kind).toBe('pickTarget');
    expect(ask?.targetCandidates).toEqual(['p1', 'p2']);

    expect(engine.resolveAsk('p0', { askId: ask!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').roundPlayOnlyBannedIds).toContain('p1');

    // p0 出 3 → p1 被锁喉自动过 → 轮到 p2
    expect(engine.playCards('p0', [c3.id]).ok).toBe(true);
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p2');
  });

  it('【锁喉】锁喉牌权拥有者：牌权与摸牌顺延至下一位可出牌的玩家', () => {
    const c3 = pick(3, 0), c9 = pick(9, 0), c4 = pick(4, 0), c10 = pick(10, 0), c5 = pick(5, 0), c11 = pick(11, 0);
    const engine = makeGame({ p0: [c3, c9], p1: [c4, c10], p2: [c5, c11] }, 'p0');
    // 第一轮放弃锁喉
    engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, choice: 'decline' });

    // p0 出 3 → p1 压 4 → p2 过 → p0 过 → 轮末原本 p1 起牌
    expect(engine.playCards('p0', [c3.id]).ok).toBe(true);
    expect(engine.playCards('p1', [c4.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);

    const p1Before = engine.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount;
    const p2Before = engine.snapshotFor('p2').players.find((p) => p.id === 'p2')!.handCount;
    const ask2 = engine.currentAsk('p0')!;
    expect(ask2.kind).toBe('pickTarget');
    // 锁喉原起牌者 p1 → 牌权与摸牌顺延给 p2（播报归属应为【锁喉】顺延，绝不误报【地坛】）
    const rChoke = engine.resolveAsk('p0', { askId: ask2.askId!, targetPlayerId: 'p1' });
    expect(rChoke.ok).toBe(true);
    const roundEndEv = rChoke.ok ? rChoke.events.find((e) => e.type === 'round:ended') : undefined;
    expect(roundEndEv && roundEndEv.type === 'round:ended' ? roundEndEv.takeoverKind : null).toBe('eliminated');
    expect(roundEndEv && roundEndEv.type === 'round:ended' ? roundEndEv.takeoverSkillName : null).toBe('锁喉');
    const snap = engine.snapshotFor('p2');
    expect(snap.roundLeaderId).toBe('p2');
    expect(snap.turnPlayerId).toBe('p2');
    expect(snap.players.find((p) => p.id === 'p1')!.handCount).toBe(p1Before);
    expect(snap.players.find((p) => p.id === 'p2')!.handCount).toBe(p2Before + 1);
  });

  it('【锁喉】不能连续两次锁喉同一人', () => {
    const engine = makeGame(
      {
        p0: [pick(3, 0), pick(7, 0), pick(11, 0), pick(14, 0)],
        p1: [pick(4, 0), pick(8, 0), pick(12, 0), pick(14, 1)],
        p2: [pick(5, 0), pick(9, 0), pick(13, 0), pick(14, 2)],
      },
      'p0',
    );
    // 第 1 轮锁 p1
    engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p1' });
    const p0Hand1 = engine.snapshotFor('p0').players[0]!.hand!;
    engine.playCards('p0', [p0Hand1[0]!.id]);
    engine.pass('p2'); // p1 被锁自动过 → 收轮

    // 第 2 轮候选不含 p1
    const ask2 = engine.currentAsk('p0')!;
    expect(ask2.targetCandidates).toEqual(['p2']);
  });

  it('【冲拳】对被锁喉过的角色用点数更大的同牌型牌弹确认；放弃保留回合不消耗，确认放行并消耗整局唯一次数', () => {
    const p0_10 = pick(10, 0), p0_13 = pick(13, 0), p0_14 = pick(14, 0);
    const p1_4 = pick(4, 0), p1_6 = pick(6, 0), p1_9 = pick(9, 0);
    const p2_3 = pick(3, 0), p2_11 = pick(11, 0);
    const engine = makeGame(
      { p0: [p0_10, p0_13, p0_14], p1: [p1_4, p1_6, p1_9], p2: [p2_3, p2_11] },
      'p1',
    );
    // 第 1 轮锁喉 p1 → 首轮起牌顺延到 p2
    engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p1' });
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p2');
    engine.playCards('p2', [p2_11.id]); // p2 出 J
    engine.pass('p0'); // p1 自动过 → p2 摸牌起第 2 轮
    engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, choice: 'decline' });

    // 第 2 轮 p2 出 3 → p0 过 → p1 用 4 压 3 → p2 过
    expect(engine.playCards('p2', [p2_3.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    expect(engine.playCards('p1', [p1_4.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    // 轮到 p0：尝试用单 10 压 p1 的单 4 → 弹【冲拳】确认
    expect(engine.playCards('p0', [p0_10.id]).ok).toBe(true);
    const ask1 = engine.currentAsk('p0');
    expect(ask1?.kind).toBe('confirm');
    expect(ask1?.prompt).toContain('冲拳');

    // 放弃：不消耗次数、回合仍在 p0、10 还在手里
    engine.resolveAsk('p0', { askId: ask1!.askId!, choice: 'decline' });
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(engine.snapshotFor('p0').players[0]!.hand!.some((c) => c.id === p0_10.id)).toBe(true);

    // 再次用单 10 压 p1 的单 4 → 确认发动
    engine.playCards('p0', [p0_10.id]);
    const ask2 = engine.currentAsk('p0')!;
    engine.resolveAsk('p0', { askId: ask2.askId!, choice: 'yes' });
    expect(engine.snapshotFor('p0').table?.rank).toBe(10);
    expect((engine.snapshotFor('p0').players[0]!.roleState as { punchUsed: boolean }).punchUsed).toBe(true);
  });
});
