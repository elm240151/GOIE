import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleRegistry } from './types';
import zouduYyXue from './zoudu-yy-xue';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function makeGame(hands: Record<string, Card[]>, startPlayerId = 'p0') {
  const ids = Object.keys(hands);
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: id === 'p1' ? zouduYyXue.id : '',
  }));
  const reg: RoleRegistry = new Map([[zouduYyXue.id, zouduYyXue]]);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(404),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('走读雪灾（传音 + 走读 + 追思）', () => {
  it('【传音】倒扣 1 张牌→同点数牌出现收回作王且下回合入走读；【追思】迫使首位可响应者代打→触发走读弃摸与收轮并下回合退出走读', () => {
    const p0_7a = pick(7, 0), p0_5 = pick(5, 0), p0_13 = pick(13, 0);
    const p1_7b = pick(7, 1), p1_10 = pick(10, 0), p1_12 = pick(12, 0);
    const p2_6 = pick(6, 0), p2_11 = pick(11, 0), p2_14 = pick(14, 0);

    const e = makeGame(
      {
        p0: [p0_7a, p0_5, p0_13],
        p1: [p1_7b, p1_10, p1_12],
        p2: [p2_6, p2_11, p2_14],
      },
      'p0',
    );

    // R1 开局 onRoundStart：p1 发动【传音】倒扣 7♥
    const cyAsk = e.currentAsk('p1');
    expect(cyAsk?.kind).toBe('pickCards');
    expect(cyAsk?.prompt).toContain('传音');
    expect(e.resolveAsk('p1', { askId: cyAsk!.askId!, cardIds: [p1_7b.id] }).ok).toBe(true);
    expect(e.snapshotFor('p1').players[1]!.heldCount).toBe(1);

    // p0 打出 7♠ → 与倒扣牌同点数 → 询问 p1 是否收回作王并下回合进入走读
    expect(e.playCards('p0', [p0_7a.id]).ok).toBe(true);
    const recoverAsk = e.currentAsk('p1');
    expect(recoverAsk?.kind).toBe('confirm');
    expect(e.resolveAsk('p1', { askId: recoverAsk!.askId!, choice: 'yes' }).ok).toBe(true);
    expect(e.snapshotFor('p1').wildCardIds).toContain(p1_7b.id);
    expect(e.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.pending).toBe(true);

    // R1 全过结束 → R2 开启，p1 进入走读状态（不弹传音）
    expect(e.pass('p1').ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);
    expect(e.currentAsk('p1')).toBeNull();
    expect(e.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.active).toBe(true);

    // R2：p0 领出单 5；由于 p1 处于走读，先跳过 p1 问 p2 → p2 故意藏牌（手里有单 6！）点过！
    expect(e.playCards('p0', [p0_5.id]).ok).toBe(true);
    expect(e.snapshotFor('p2').turnPlayerId).toBe('p2');
    expect(e.pass('p2').ok).toBe(true);
    // 最后轮到走读中的 p1 → p1 发动【追思】！
    expect(e.snapshotFor('p1').turnPlayerId).toBe('p1');
    expect(e.useSkillAction('p1', { skillId: 'zhui-si' }).ok).toBe(true);

    // p2 是顺位首位可响应者，收到不可弃权的 proxyPlay 询问
    const proxyAsk = e.currentAsk('p2');
    expect(proxyAsk?.kind).toBe('proxyPlay');
    expect(proxyAsk?.declineAllowed).toBe(false);

    // p2 被迫打出单 6，视作 p1 打出 → 触发 p1 的【走读】二段弃 1 令 p0 摸 1 + 立刻收轮 + 下回合退出走读！
    const p0Before = e.snapshotFor('p0').players[0]!.handCount;
    expect(e.resolveAsk('p2', { askId: proxyAsk!.askId!, choice: 'yes', cardIds: [p2_6.id] }).ok).toBe(true);

    const zAsk = e.currentAsk('p1');
    expect(zAsk?.kind).toBe('pickCards');
    expect(zAsk?.prompt).toContain('走读');
    expect(e.resolveAsk('p1', { askId: zAsk!.askId!, cardIds: [p1_10.id] }).ok).toBe(true);

    // R3 开启：p0 摸了 1 张；本轮立刻收轮牌权归 p1；p1 已退出走读且 R3 轮初重新弹【传音】！
    const sR3 = e.snapshotFor('p1');
    expect(sR3.players[0]!.handCount).toBe(p0Before + 1);
    expect(sR3.zouduStates?.find((z) => z.playerId === 'p1')?.active ?? false).toBe(false);
    expect(e.currentAsk('p1')?.prompt).toContain('传音');
  });

  it('【追思】场上无人能响应时，走读雪灾下回合继续保持走读状态', () => {
    const p0_7a = pick(7, 2), p0_14 = pick(14, 2), p0_13 = pick(13, 2);
    const p1_7b = pick(7, 3), p1_4 = pick(4, 2), p1_5 = pick(5, 2);
    const p2_3 = pick(3, 2), p2_4b = pick(4, 3); // 无法接单 A(14)

    const e = makeGame(
      {
        p0: [p0_7a, p0_14, p0_13],
        p1: [p1_7b, p1_4, p1_5],
        p2: [p2_3, p2_4b],
      },
      'p0',
    );
    // R1 传音进走读
    const cyAsk = e.currentAsk('p1')!;
    expect(e.resolveAsk('p1', { askId: cyAsk.askId!, cardIds: [p1_7b.id] }).ok).toBe(true);
    expect(e.playCards('p0', [p0_7a.id]).ok).toBe(true);
    expect(e.resolveAsk('p1', { askId: e.currentAsk('p1')!.askId!, choice: 'yes' }).ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);

    // R2: p0 打单 A(14)，p2 无牌可接点过，p1 发动【追思】→ 无人可响应，继续保持走读！
    expect(e.playCards('p0', [p0_14.id]).ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);
    expect(e.useSkillAction('p1', { skillId: 'zhui-si' }).ok).toBe(true);
    expect(e.currentAsk('p2')).toBeNull();
    expect(e.pass('p1').ok).toBe(true);

    // R3: p1 仍然处于走读状态！
    expect(e.snapshotFor('p1').zouduStates?.find((z) => z.playerId === 'p1')?.active).toBe(true);
  });
});
