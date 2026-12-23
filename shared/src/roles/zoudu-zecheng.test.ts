import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleRegistry } from './types';
import zouduZecheng from './zoudu-zecheng';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function makeGame(hands: Record<string, Card[]>, startPlayerId = 'p0') {
  const ids = Object.keys(hands);
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: id === 'p1' ? zouduZecheng.id : '',
  }));
  const reg: RoleRegistry = new Map([[zouduZecheng.id, zouduZecheng]]);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(303),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('走读王（气胸 + 走读 + 敏感）', () => {
  it('【气胸】锁定自动触发：同一手顺子 3-4-5-6 点数差 ≥ 3 → 下 3 回合入走读；走读中再触发刷新为 3 回合', () => {
    const p0_3 = pick(3, 0), p0_4 = pick(4, 0), p0_5 = pick(5, 0), p0_6 = pick(6, 0), p0_10 = pick(10, 0), p0_15 = pick(15, 0);
    const p1_7 = pick(7, 0), p1_11 = pick(11, 0), p1_12 = pick(12, 0);
    const p2_8 = pick(8, 0), p2_13 = pick(13, 0);

    const e = makeGame(
      {
        p0: [p0_3, p0_4, p0_5, p0_6, p0_10, p0_15],
        p1: [p1_7, p1_11, p1_12],
        p2: [p2_8, p2_13],
      },
      'p0',
    );

    // R1：p0 打顺子 3-4-5-6（6 - 3 = 3 ≥ 3）自动触发气胸
    expect(e.playCards('p0', [p0_3.id, p0_4.id, p0_5.id, p0_6.id]).ok).toBe(true);
    expect(e.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.pending).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);

    // R2：走读生效（roundsLeft = 3）
    expect(e.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.active).toBe(true);
    expect(e.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.roundsLeft).toBe(3);

    // R2 不触发气胸：p0 打单 10，全过 → R3 roundsLeft 衰减为 2
    expect(e.playCards('p0', [p0_10.id]).ok).toBe(true);
    // 跳过走读中的 p1，先问 p2
    expect(e.snapshotFor('p2').turnPlayerId).toBe('p2');
    expect(e.pass('p2').ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect(e.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.roundsLeft).toBe(2);

    // R3 再次触发气胸：p0 打单 10（或刚摸的牌）→ p2 过 → p1 过前，若打出 2(15) 压低点：
    // 直接让 p0 出 15（2），前面无人接；若要差 ≥3，需要两张牌：p0 打单 10 已打出，改用手里有的牌组合：
    // 先检查 p0 手牌，用 p0_15 不够两张，改让 p0 出单 15 不触发，验证 R4 衰减为 1；如果 R3 出差 ≥3 则刷新为 3！
    const p0Hand = e.snapshotFor('p0').players[0]!.hand!;
    const lowCard = p0Hand.find((c) => c.rank < 12 && c.rank !== 15);
    if (lowCard && p1_12) {
      // p0 打 lowCard，p2 过，p1 打出 2（或差≥3的牌）不太一定，直接另开精准 2 轮测试验证刷新！
    }
    // 额外验证牌面实际点数口径：4 与 2 相差 |4 - 2| = 2 < 3，不应触发气胸！
    const f0_4 = pick(4, 2), f0_10 = pick(10, 2);
    const f1_8 = pick(8, 2), f1_9 = pick(9, 2);
    const f2_2 = pick(15, 0), f2_11 = pick(11, 2);
    const eNoTrigger = makeGame(
      {
        p0: [f0_4, f0_10],
        p1: [f1_8, f1_9],
        p2: [f2_2, f2_11],
      },
      'p0',
    );
    expect(eNoTrigger.playCards('p0', [f0_4.id]).ok).toBe(true);
    expect(eNoTrigger.pass('p1').ok).toBe(true);
    expect(eNoTrigger.playCards('p2', [f2_2.id]).ok).toBe(true);
    expect(eNoTrigger.snapshotFor('p1').zouduStates).toBeUndefined();

    // 而 5 与 2 相差 |5 - 2| = 3 ≥ 3，触发气胸；走读中 Q(12) 与 2(2) 相差 10 ≥ 3，刷新回 3 回合！
    const r0_5 = pick(5, 1), r0_15 = pick(15, 1), r0_9 = pick(9, 1);
    const r1_6 = pick(6, 1), r1_11 = pick(11, 1), r1_13 = pick(13, 1);
    const r2_12 = pick(12, 1), r2_15b = pick(15, 2);
    const e2 = makeGame(
      {
        p0: [r0_5, r0_15, r0_9],
        p1: [r1_6, r1_11, r1_13],
        p2: [r2_12, r2_15b],
      },
      'p0',
    );
    // R1: p0 打 5，p1 过，p2 打 2(点2) → |5-2|=3 ≥ 3 → 气胸！
    expect(e2.playCards('p0', [r0_5.id]).ok).toBe(true);
    expect(e2.pass('p1').ok).toBe(true);
    expect(e2.playCards('p2', [r2_15b.id]).ok).toBe(true);
    expect(e2.pass('p0').ok).toBe(true);
    expect(e2.pass('p1').ok).toBe(true);
    // R2: p1 走读（3 回合），p2 起牌打 Q(12)，p0 打 2(点2) → |12-2|=10 ≥ 3 → 走读中再次触发气胸，刷新回 3 回合！
    expect(e2.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.roundsLeft).toBe(3);
    expect(e2.playCards('p2', [r2_12.id]).ok).toBe(true);
    expect(e2.playCards('p0', [r0_15.id]).ok).toBe(true);
    expect(e2.pass('p2').ok).toBe(true);
    expect(e2.pass('p1').ok).toBe(true);
    // R3: 应该刷新回 3 回合而不是掉到 2！
    expect(e2.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.roundsLeft).toBe(3);
  });

  it('【敏感】非走读时选 1 张牌作王，打出时全场（含自己）各摸 1 张；打光最后一张直接获胜不摸牌（非亡语）', () => {
    // 1. 常规作王：p1 手牌 [5♠, 9♥, Q♣]，发动【敏感】把 9♥ 作王 → 5♠ + 9♥ 当作对 5 打出，全场（p0/p1/p2）各摸 1 张
    const p1_5 = pick(5, 0), p1_9 = pick(9, 1), p1_12 = pick(12, 2);
    const e1 = makeGame(
      {
        p0: [pick(7, 0), pick(10, 0)],
        p1: [p1_5, p1_9, p1_12],
        p2: [pick(8, 0), pick(11, 0)],
      },
      'p1',
    );
    expect(e1.useSkillAction('p1', { skillId: 'min-gan' }).ok).toBe(true);
    const ask = e1.currentAsk('p1');
    expect(ask?.kind).toBe('pickCards');
    expect(e1.resolveAsk('p1', { askId: ask!.askId!, cardIds: [p1_9.id] }).ok).toBe(true);
    expect(e1.snapshotFor('p1').wildCardIds).toContain(p1_9.id);

    // 打出 5♠ + 9♥（作王）成对 5
    expect(e1.playCards('p1', [p1_5.id, p1_9.id]).ok).toBe(true);
    const s1 = e1.snapshotFor('p1');
    expect(s1.table?.type).toBe('pair');
    expect(s1.table?.rank).toBe(5);
    // 全场 3 人各摸 1 张：p0 2→3，p1 3-2+1=2，p2 2→3
    expect(s1.players[0]!.handCount).toBe(3);
    expect(s1.players[1]!.handCount).toBe(2);
    expect(s1.players[2]!.handCount).toBe(3);

    // 2. 非亡语收尾：p1 手牌仅 [5♠, 9♥]，把 9♥ 作王后直接打对 5 清空手牌 → 立即获胜，不摸牌！
    const w_5 = pick(5, 2), w_9 = pick(9, 2);
    const e2 = makeGame(
      {
        p0: [pick(7, 1), pick(10, 1)],
        p1: [w_5, w_9],
        p2: [pick(8, 1), pick(11, 1)],
      },
      'p1',
    );
    expect(e2.useSkillAction('p1', { skillId: 'min-gan' }).ok).toBe(true);
    const ask2 = e2.currentAsk('p1')!;
    expect(e2.resolveAsk('p1', { askId: ask2.askId!, cardIds: [w_9.id] }).ok).toBe(true);
    expect(e2.playCards('p1', [w_5.id, w_9.id]).ok).toBe(true);
    expect(e2.isFinished).toBe(true);
    expect(e2.snapshotFor('p1').winnerId).toBe('p1');
  });
});
