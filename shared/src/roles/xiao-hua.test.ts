import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { findMaxGeometricSeqLength, matchGuiCaiDivisorMultiple } from '../engine/combos';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import lam from './lam';
import xiaoHua from './xiao-hua';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;
const jokerSmall = deck.find((c) => c.rank === 16)!;

function makeGame(
  hands: Record<string, Card[]> | undefined,
  startPlayerId = 'p0',
  extraRoles: Record<string, RoleDef> = {},
) {
  const ids = hands ? Object.keys(hands) : ['p0', 'p1', 'p2'];
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? xiaoHua.id : ''),
  }));
  const reg: RoleRegistry = new Map([[xiaoHua.id, xiaoHua]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(101),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('小花（博识 + 辩才 + 鬼才：全主动技）', () => {
  it('【博识】纯函数：支持公比 q=1（相同点）、整数公比（1,2,4,8 / 3,6,12）与有理公比（4,6,9）', () => {
    expect(findMaxGeometricSeqLength([5, 5, 5])).toBe(3);
    expect(findMaxGeometricSeqLength([1, 2, 4, 8])).toBe(4);
    expect(findMaxGeometricSeqLength([3, 6, 12])).toBe(3);
    expect(findMaxGeometricSeqLength([4, 6, 9])).toBe(3);
    expect(findMaxGeometricSeqLength([3, 5, 7])).toBe(2);
  });

  it('【博识】主动声明：场上无等比数列（含澜排除）误点扣 1 次容错（2→1→0 耗尽锁定）；真有时不消耗次数并正常结算/空手获胜', () => {
    // 1. 澜克制 + 误判扣次测试：p1 为澜，打出 3456（不计入场上牌池），小花连续误点 2 次扣完容错次数
    const p1_3 = pick(3, 0), p1_4 = pick(4, 0), p1_5 = pick(5, 0), p1_6 = pick(6, 0), p1_12 = pick(12, 0);
    const eLam = makeGame(
      {
        p0: [pick(7, 0), pick(8, 0)],
        p1: [p1_3, p1_4, p1_5, p1_6, p1_12],
        p2: [pick(9, 0), pick(10, 0)],
      },
      'p1',
      { p1: lam },
    );
    expect(eLam.playCards('p1', [p1_3.id, p1_4.id, p1_5.id, p1_6.id]).ok).toBe(true);
    expect(eLam.pass('p2').ok).toBe(true);
    // 第 1 次误点：消耗 1 次（2 → 1）
    expect(eLam.useSkillAction('p0', { skillId: 'bo-shi' }).ok).toBe(true);
    expect((eLam.snapshotFor('p0').players[0]!.roleState as { boShiChances: number }).boShiChances).toBe(1);
    // 第 2 次误点：消耗 1 次（1 → 0）
    expect(eLam.useSkillAction('p0', { skillId: 'bo-shi' }).ok).toBe(true);
    expect((eLam.snapshotFor('p0').players[0]!.roleState as { boShiChances: number }).boShiChances).toBe(0);
    // 容错次数归零后无法再发动
    expect(eLam.useSkillAction('p0', { skillId: 'bo-shi' }).ok).toBe(false);

    // 2. 正常 4 项等比数列（q=1，4 张 5 炸弹）：声明成功不消耗次数（仍为 2），其余人各摸 2 张，小花弃光 2 张直接获胜！
    const p1_5a = pick(5, 0), p1_5b = pick(5, 1), p1_5c = pick(5, 2), p1_5d = pick(5, 3);
    const p0_7 = pick(7, 0), p0_9 = pick(9, 0);
    const eWin = makeGame(
      {
        p0: [p0_7, p0_9],
        p1: [p1_5a, p1_5b, p1_5c, p1_5d, pick(13, 0)],
        p2: [pick(10, 0), pick(11, 0)],
      },
      'p1',
    );
    expect(eWin.playCards('p1', [p1_5a.id, p1_5b.id, p1_5c.id, p1_5d.id]).ok).toBe(true);
    const p1Before = eWin.snapshotFor('p0').players[1]!.handCount;
    const p2Before = eWin.snapshotFor('p0').players[2]!.handCount;

    expect(eWin.useSkillAction('p0', { skillId: 'bo-shi' }).ok).toBe(true);
    const snap = eWin.snapshotFor('p0');
    expect((snap.players[0]!.roleState as { boShiChances: number }).boShiChances).toBe(2); // 声明成功不消耗次数！
    expect(snap.players[1]!.handCount).toBe(p1Before + 2);
    expect(snap.players[2]!.handCount).toBe(p2Before + 2);
    expect(snap.players[0]!.handCount).toBe(0);
    expect(snap.phase).toBe('finished');
    expect(snap.winnerId).toBe('p0');
  });

  it('【辩才】主动技（不自动弹窗）：手牌为 3 的倍数主动点摸 1，手牌为 7 的倍数主动点选人摸 1；非倍数点被拒', () => {
    // 小花起手 4 张，先点【辩才】被拒；出 1 张变 3 张 → 不自动弹窗，主动点【辩才】立刻摸 1 变 4 张
    const p0_3 = pick(3, 0), p0_7 = pick(7, 0), p0_8 = pick(8, 0), p0_9 = pick(9, 0);
    const p1_10 = pick(10, 0), p1_11 = pick(11, 0);
    const p2_12 = pick(12, 0), p2_13 = pick(13, 0);
    const engine = makeGame(
      {
        p0: [p0_3, p0_7, p0_8, p0_9],
        p1: [p1_10, p1_11],
        p2: [p2_12, p2_13],
      },
      'p0',
    );

    expect(engine.useSkillAction('p0', { skillId: 'bian-cai' }).ok).toBe(false);
    expect(engine.playCards('p0', [p0_3.id]).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull(); // 不自动弹窗！
    expect(engine.useSkillAction('p0', { skillId: 'bian-cai' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(4);

    // 7 的倍数测试：小花起手 8 张，出 1 张变 7 张 → 不自动弹窗，主动点【辩才】弹出 pickTarget 令 p2 摸 1 张
    const e7 = makeGame(
      {
        p0: deck.slice(0, 8),
        p1: [pick(10, 1), pick(11, 1)],
        p2: [pick(12, 1), pick(13, 1)],
      },
      'p0',
    );
    expect(e7.playCards('p0', [deck[0]!.id]).ok).toBe(true);
    expect(e7.currentAsk('p0')).toBeNull();
    expect(e7.useSkillAction('p0', { skillId: 'bian-cai' }).ok).toBe(true);
    const ask7 = e7.currentAsk('p0')!;
    expect(ask7.kind).toBe('pickTarget');
    expect(ask7.prompt).toContain('7 的倍数');
    expect(e7.resolveAsk('p0', { askId: ask7.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    expect(e7.snapshotFor('p0').players[2]!.handCount).toBe(3);
  });

  it('【鬼才】主动限定技整局仅限一次响应：逐张约数/倍数（含王匹配任意点）以 gap 上桌并消耗限定技', () => {
    const p1_3 = pick(3, 0), p1_4 = pick(4, 0), p1_5 = pick(5, 0), p1_13 = pick(13, 0);
    const p0_6 = pick(6, 1), p0_8 = pick(8, 1), p0_10 = pick(10, 1), p0_9 = pick(9, 1);
    const p2_11 = pick(11, 0), p2_12 = pick(12, 0);

    const engine = makeGame(
      {
        p0: [p0_6, p0_8, p0_10, jokerSmall, p0_9],
        p1: [p1_3, p1_4, p1_5, p1_13],
        p2: [p2_11, p2_12],
      },
      'p1',
    );

    expect(engine.playCards('p1', [p1_3.id, p1_4.id, p1_5.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    // 未开启【鬼才】前，[6, 8, 10] 不是合法牌型被拒
    expect(engine.playCards('p0', [p0_6.id, p0_8.id, p0_10.id]).ok).toBe(false);

    // 验证王匹配任意点纯函数也通过
    expect(matchGuiCaiDivisorMultiple([p0_6, p0_8, jokerSmall], engine.snapshotFor('p0').table)).not.toBeNull();

    // 开启【鬼才】→ 校验通过并按 gap 上桌，同时消耗限定技
    expect(engine.useSkillAction('p0', { skillId: 'gui-cai' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').guiCaiArmedId).toBe('p0');
    expect(engine.playCards('p0', [p0_6.id, p0_8.id, p0_10.id]).ok).toBe(true);

    const snap = engine.snapshotFor('p0');
    expect(snap.table?.type).toBe('gap');
    expect(snap.guiCaiArmedId).toBeNull();
    expect((snap.players[0]!.roleState as { guiCaiUsed: boolean }).guiCaiUsed).toBe(true);
  });
});
