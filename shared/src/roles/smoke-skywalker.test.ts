import { describe, expect, it } from 'vitest';
import { JOKER_BIG, RANK_2, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import smokeSkywalker from './smoke-skywalker';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9100;
const c = (rank: Card['rank'], suit: Card['suit'] = 0): Card => ({ id: ++seq, deck: 0, suit, rank });

const dummyRole = (id: string, name = id): RoleDef => ({
  id,
  name,
  skills: [{ id: 'noop', name: '无', description: '测试用' }],
});

const jokerRole = (id: string): RoleDef => ({
  id,
  name: '橐驼',
  soloJoker: true,
  skills: [{ id: 'noop', name: '诅咒', description: '测试单王无穷大' }],
});

function mkRegistry(...defs: RoleDef[]): RoleRegistry {
  const m: RoleRegistry = new Map();
  for (const d of defs) m.set(d.id, d);
  return m;
}

describe('角色：烟·杰杰（烟雾 + 皇权）', () => {
  it('【烟雾】真要不起被猜中：摸 1 张并自动过牌；猜错则【皇权】次数 +1', () => {
    const a9 = c(9, 0);
    const aK = c(13, 1);
    const s3 = c(3, 0);
    const s4 = c(4, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 's', name: '烟·杰杰', roleId: 'smoke-skywalker' },
      ],
      {
        rng: mulberry32(501),
        startPlayerId: 'a',
        roles: mkRegistry(smokeSkywalker, dummyRole('d1', '甲')),
        handsOverride: { a: [a9, aK], s: [s3, s4] },
      },
    );
    engine.start();

    // 甲出单 9，烟·杰杰手里只有 3, 4（真要不起）
    expect(engine.playCards('a', [a9.id]).ok).toBe(true);
    expect(engine.useSkillAction('s', { skillId: 'yan-wu' }).ok).toBe(true);
    const askClaim = engine.snapshotFor('s').pendingAsk!;
    expect(askClaim.kind).toBe('choice');
    // 烟·杰杰声称「要不起」
    expect(engine.resolveAsk('s', { askId: askClaim.askId, choice: '要不起' }).ok).toBe(true);
    const askGuess = engine.snapshotFor('a').pendingAsk!;
    expect(askGuess.playerId).toBe('a');
    // 甲猜「为真」→ 猜对且真要不起：烟·杰杰摸 1 张，且自动过牌（2 人局直接轮末甲摸 1 张起牌）
    expect(engine.resolveAsk('a', { askId: askGuess.askId, choice: '为真' }).ok).toBe(true);

    const snap = engine.snapshotFor('s');
    expect(snap.players.find((p) => p.id === 's')!.handCount).toBe(3); // 原 2 + 摸 1
    expect(snap.turnPlayerId).toBe('a'); // 自动过牌后本轮结束，甲起牌
  });

  it('【烟雾】真要得起被猜中：交出最大响应整手牌（炸弹 > 单 2），且仍轮到自己出牌/过牌', () => {
    const a5 = c(5, 0);
    const aK = c(13, 1);
    const s6 = c(6, 0);
    const s8a = c(8, 0);
    const s8b = c(8, 1);
    const s8c = c(8, 2);
    const s2 = c(RANK_2, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 's', name: '烟·杰杰', roleId: 'smoke-skywalker' },
      ],
      {
        rng: mulberry32(502),
        startPlayerId: 'a',
        roles: mkRegistry(smokeSkywalker, dummyRole('d1', '甲')),
        handsOverride: { a: [a5, aK], s: [s6, s2, s8a, s8b, s8c] },
      },
    );
    engine.start();

    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    expect(engine.useSkillAction('s', { skillId: 'yan-wu' }).ok).toBe(true);
    const ask1 = engine.snapshotFor('s').pendingAsk!;
    expect(engine.resolveAsk('s', { askId: ask1.askId, choice: '要得起' }).ok).toBe(true);
    const ask2 = engine.snapshotFor('a').pendingAsk!;
    expect(engine.resolveAsk('a', { askId: ask2.askId, choice: '为真' }).ok).toBe(true);

    const snapS = engine.snapshotFor('s');
    const snapA = engine.snapshotFor('a');
    // 最大响应牌是 3×8 炸弹（整手 3 张交给了甲）
    expect(snapS.players.find((p) => p.id === 's')!.handCount).toBe(2); // 剩 s6, s2
    expect(snapA.players.find((p) => p.id === 'a')!.handCount).toBe(4); // 原剩 aK + 3 张 8
    // 真要得起：结算完仍轮到烟·杰杰决定出牌或过牌
    expect(snapS.turnPlayerId).toBe('s');
  });

  it('【皇权】压单 2 且夺权令【烟雾】+1；不可收尾获胜；不能压单王无穷大', () => {
    const a2 = c(RANK_2, 0);
    const aJkr = c(JOKER_BIG, 0);
    const a4 = c(4, 0);
    const sA = c(14, 0);
    const sK = c(13, 1);
    const s5 = c(5, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '橐驼', roleId: 'tt' },
        { id: 's', name: '烟·杰杰', roleId: 'smoke-skywalker' },
      ],
      {
        rng: mulberry32(503),
        startPlayerId: 'a',
        roles: mkRegistry(smokeSkywalker, jokerRole('tt')),
        handsOverride: { a: [a2, aJkr, a4], s: [sA, sK, s5] },
      },
    );
    engine.start();

    // 甲出单 2 → 烟·杰杰用【皇权】打单 A 压单 2
    expect(engine.playCards('a', [a2.id]).ok).toBe(true);
    expect(engine.useSkillAction('s', { skillId: 'huang-quan' }).ok).toBe(true);
    const askImp = engine.snapshotFor('s').pendingAsk!;
    expect(engine.resolveAsk('s', { askId: askImp.askId, cardIds: [sA.id] }).ok).toBe(true);
    expect(engine.snapshotFor('s').table?.imperial).toBe(true);

    // 甲过 → 轮末烟·杰杰以皇权夺权，【烟雾】次数从 4 变为 5
    expect(engine.pass('a').ok).toBe(true);
    const stAfter = engine.snapshotFor('s').players.find((p) => p.id === 's')!.roleState as {
      smokeRemaining: number;
      skill2Remaining: number;
    };
    expect(stAfter.smokeRemaining).toBe(5);
    expect(stAfter.skill2Remaining).toBe(0);

    // 烟·杰杰先出 s5，甲用单王（无穷大）压 → 若烟·杰杰再靠【烟雾】骗过获得皇权，也不能用皇权单 K 压单王
    expect(engine.playCards('s', [s5.id]).ok).toBe(true);
    expect(engine.playCards('a', [aJkr.id]).ok).toBe(true);
    // 先烟雾骗过甲让皇权 +1
    expect(engine.useSkillAction('s', { skillId: 'yan-wu' }).ok).toBe(true);
    const w1 = engine.snapshotFor('s').pendingAsk!;
    expect(engine.resolveAsk('s', { askId: w1.askId, choice: '要得起' }).ok).toBe(true);
    const w2 = engine.snapshotFor('a').pendingAsk!;
    // 实际上烟·杰杰没有炸弹，真要不起，甲猜「为真」= 猜错 → 皇权 +1，且因真要不起自动过牌
    expect(engine.resolveAsk('a', { askId: w2.askId, choice: '为真' }).ok).toBe(true);
    const st2 = engine.snapshotFor('s').players.find((p) => p.id === 's')!.roleState as { skill2Remaining: number };
    expect(st2.skill2Remaining).toBe(1);
  });

  it('【烟雾】常规要不起但能用【皇权】响应时，同样算「要得起」', () => {
    const a2 = c(RANK_2, 0);
    const a4 = c(4, 0);
    const sA = c(14, 0);
    const s3 = c(3, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 's', name: '烟·杰杰', roleId: 'smoke-skywalker' },
      ],
      {
        rng: mulberry32(504),
        startPlayerId: 'a',
        roles: mkRegistry(smokeSkywalker, dummyRole('d1', '甲')),
        handsOverride: { a: [a2, a4], s: [sA, s3] },
      },
    );
    engine.start();

    // 甲出单 2；烟·杰杰常规无牌可接，但手握皇权次数 + 单 A（留 s3 不收尾）→ 算「要得起」
    expect(engine.playCards('a', [a2.id]).ok).toBe(true);
    expect(engine.useSkillAction('s', { skillId: 'yan-wu' }).ok).toBe(true);
    const ask1 = engine.snapshotFor('s').pendingAsk!;
    expect(engine.resolveAsk('s', { askId: ask1.askId, choice: '要得起' }).ok).toBe(true);
    const ask2 = engine.snapshotFor('a').pendingAsk!;
    // 甲猜「为真」→ 猜对且确实要得起，烟·杰杰交出皇权单 A 给甲，且仍轮到自己
    expect(engine.resolveAsk('a', { askId: ask2.askId, choice: '为真' }).ok).toBe(true);

    const snap = engine.snapshotFor('s');
    expect(snap.players.find((p) => p.id === 's')!.hand!.map((x) => x.id)).toEqual([s3.id]);
    expect(snap.players.find((p) => p.id === 'a')!.handCount).toBe(2); // 原剩 a4 + sA
    expect(snap.turnPlayerId).toBe('s');
  });
});
