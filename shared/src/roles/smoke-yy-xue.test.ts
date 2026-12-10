import { describe, expect, it } from 'vitest';
import { JOKER_BIG, JOKER_SMALL, RANK_2, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import smokeYyXue from './smoke-yy-xue';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9200;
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

describe('角色：烟·雪灾（烟雾 + 石巨）', () => {
  it('【烟雾】骗过对手获得【石巨】次数，【石巨】在他人打 2/炸弹时翻烟雾标记，红黑双色立即淘汰（含亡语）且【烟雾】+1', () => {
    const a5 = c(5, 0);
    const a7a = c(7, 0);
    const a7b = c(7, 1);
    const a7c = c(7, 2);
    const a2 = c(RANK_2, 0);
    const y3 = c(3, 0);
    const y4 = c(4, 1);
    const b9 = c(9, 0);
    const b10 = c(10, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'y', name: '烟·雪灾', roleId: 'smoke-yy-xue' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(601),
        startPlayerId: 'a',
        roles: mkRegistry(smokeYyXue, dummyRole('d1', '甲'), dummyRole('d2', '乙')),
        handsOverride: {
          a: [a5, a2, a7a, a7b, a7c],
          y: [y3, y4],
          b: [b9, b10],
        },
      },
    );
    engine.start();

    // 先通过两次【烟雾】骗过甲，攒 2 次【石巨】
    // 第 1 次：甲出 a5，烟·雪灾真要不起，声称「要得起」，甲猜「为真」（猜错）→ 石巨 +1，且自动过牌
    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    expect(engine.useSkillAction('y', { skillId: 'yan-wu' }).ok).toBe(true);
    let ask = engine.snapshotFor('y').pendingAsk!;
    expect(engine.resolveAsk('y', { askId: ask.askId, choice: '要得起' }).ok).toBe(true);
    ask = engine.snapshotFor('a').pendingAsk!;
    expect(engine.resolveAsk('a', { askId: ask.askId, choice: '为真' }).ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true); // 轮末甲拿牌权摸 1 张

    // 轮末摸牌后再固定牌堆顶为大王(红)，验证大王=红
    const deck = (engine as unknown as { deck: Card[] }).deck;
    deck.push(c(JOKER_BIG, 0));

    // 第 2 次：甲出单 2 → 触发【石巨】第 1 次！翻出大王（红）贴给甲
    expect(engine.playCards('a', [a2.id]).ok).toBe(true);
    ask = engine.snapshotFor('y').pendingAsk!;
    expect(ask.kind).toBe('confirm');
    expect(ask.prompt).toContain('石巨');
    expect(engine.resolveAsk('y', { askId: ask.askId, choice: 'yes' }).ok).toBe(true);

    const marks1 = engine.snapshotFor('y').smokeMarks.find((e) => e.playerId === 'a')!.cards;
    expect(marks1.length).toBe(1);
    expect(marks1[0]!.rank).toBe(JOKER_BIG);

    // 烟·雪灾再次发动【烟雾】骗过甲，把【石巨】次数再 +1
    expect(engine.useSkillAction('y', { skillId: 'yan-wu' }).ok).toBe(true);
    ask = engine.snapshotFor('y').pendingAsk!;
    expect(engine.resolveAsk('y', { askId: ask.askId, choice: '要得起' }).ok).toBe(true);
    ask = engine.snapshotFor('a').pendingAsk!;
    expect(engine.resolveAsk('a', { askId: ask.askId, choice: '为真' }).ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);

    // 现在清空甲除炸弹 3×7 外的手牌，测试【石巨】亡语：甲打光最后 3 张炸弹时仍被石巨翻小王（黑）淘汰，无法获胜！
    const aHand = (engine as unknown as { hands: Map<string, Card[]> }).hands.get('a')!;
    const extras = aHand.filter((x) => x.id !== a7a.id && x.id !== a7b.id && x.id !== a7c.id);
    if (extras.length > 0) {
      (engine as unknown as { discarded: Card[] }).discarded.push(...extras);
      (engine as unknown as { hands: Map<string, Card[]> }).hands.set('a', [a7a, a7b, a7c]);
    }

    const smokeBefore = (engine.snapshotFor('y').players.find((p) => p.id === 'y')!.roleState as {
      smokeRemaining: number;
    }).smokeRemaining;

    // 固定牌堆顶为小王(黑)，验证红+黑双色立即淘汰（含亡语）
    deck.push(c(JOKER_SMALL, 0));
    expect(engine.playCards('a', [a7a.id, a7b.id, a7c.id]).ok).toBe(true);
    ask = engine.snapshotFor('y').pendingAsk!;
    expect(ask.prompt).toContain('石巨');
    expect(engine.resolveAsk('y', { askId: ask.askId, choice: 'yes' }).ok).toBe(true);

    const endSnap = engine.snapshotFor('y');
    // 甲被红黑双色淘汰，未能凭打光手牌获胜
    expect(endSnap.players.find((p) => p.id === 'a')!.eliminated).toBe(true);
    expect(endSnap.winnerId).not.toBe('a');
    // 淘汰后烟·雪灾【烟雾】次数 +1
    const smokeAfter = (endSnap.players.find((p) => p.id === 'y')!.roleState as { smokeRemaining: number })
      .smokeRemaining;
    expect(smokeAfter).toBe(smokeBefore + 1);
  });
});
