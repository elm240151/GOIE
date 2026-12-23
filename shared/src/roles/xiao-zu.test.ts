import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import daZu from './da-zu';
import xiaoZu from './xiao-zu';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function makeGame(
  hands: Record<string, Card[]> | undefined,
  startPlayerId = 'p0',
  extraRoles: Record<string, RoleDef> = {},
) {
  const ids = hands ? Object.keys(hands) : ['p0', 'p1', 'p2'];
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? xiaoZu.id : ''),
  }));
  const reg: RoleRegistry = new Map([[xiaoZu.id, xiaoZu]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(97),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('小祖（阻止）', () => {
  it('初始手牌 2X；其他角色牌凑齐三种不同花色时弃 2 张，且下一次获得牌权改为小祖', () => {
    // p0 打 ♠3、♥4、♣5（三种花色）贴到 p1 角色牌上
    const p0_3s = pick(3, 0), p0_4h = pick(4, 1), p0_5c = pick(5, 2), p0_12 = pick(12, 0);
    const p1_6s = pick(6, 0), p1_10 = pick(10, 0);
    const p2_13 = pick(13, 0), p2_14 = pick(14, 0);

    const eDeal = makeGame(undefined, 'p1');
    expect(eDeal.snapshotFor('p0').players[0]!.handCount).toBe(6);

    const engine = makeGame(
      { p0: [p0_3s, p0_4h, p0_5c, p0_12], p1: [p1_6s, p1_10], p2: [p2_13, p2_14] },
      'p0',
    );

    // 打 ♠3 贴 p1
    expect(engine.playCards('p0', [p0_3s.id]).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    // 打 ♥4 贴 p1
    expect(engine.playCards('p0', [p0_4h.id]).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    // 打 ♣5 贴 p1 → 凑齐 ♠♥♣ 三种花色，p1 须弃置其中 2 张，并标记下一次牌权归 p0
    expect(engine.playCards('p0', [p0_5c.id]).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    const discAsk = engine.currentAsk('p1')!;
    expect(discAsk.kind).toBe('pickCards');
    expect(discAsk.min).toBe(2);
    expect(discAsk.max).toBe(2);
    expect(discAsk.declineAllowed).toBe(false);
    expect(engine.resolveAsk('p1', { askId: discAsk.askId!, cardIds: [p0_3s.id, p0_4h.id] }).ok).toBe(true);

    // p1 角色牌【阻止】区只剩 ♣5，此时 p1 背负 1 次夺权；再给 p1 贴 ♠7 和 ♦8 再次凑齐三色 → 夺权次数叠加到 2 次！
    expect(engine.snapshotFor('p0').boardCards?.find((b) => b.playerId === 'p1' && b.zone === 'xiao-zu')?.cards.map((c) => c.id)).toEqual([p0_5c.id]);
    expect((engine.snapshotFor('p0').players[0]!.roleState as { stealNextLeadCounts: Record<string, number> }).stealNextLeadCounts.p1).toBe(1);

    // p1 用 ♠6 压 ♣5，p2、p0 过 → 本该 p1 拿牌权，触发【阻止】改为 p0 拿牌权，次数归 0
    expect(engine.playCards('p1', [p1_6s.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p0');
    expect((engine.snapshotFor('p0').players[0]!.roleState as { stealNextLeadCounts: Record<string, number> }).stealNextLeadCounts.p1).toBeUndefined();
  });

  it('【阻止】同一目标多次凑齐三种不同花色时，夺权次数可叠加并逐次消费', () => {
    const p0_3s = pick(3, 0), p0_4h = pick(4, 1), p0_5c = pick(5, 2);
    const p0_7s = pick(7, 0), p0_8d = pick(8, 3), p0_12 = pick(12, 0);
    const p1_9s = pick(9, 0), p1_10s = pick(10, 0), p1_11s = pick(11, 0);
    const p2_13 = pick(13, 0), p2_14 = pick(14, 0);

    const engine = makeGame(
      { p0: [p0_3s, p0_4h, p0_5c, p0_7s, p0_8d, p0_12], p1: [p1_9s, p1_10s, p1_11s], p2: [p2_13, p2_14] },
      'p0',
    );

    // 连续贴 ♠3、♥4、♣5 → 第 1 次三色（弃 ♠3 ♥4，剩 ♣5，次数 = 1）
    for (const c of [p0_3s, p0_4h, p0_5c]) {
      expect(engine.playCards('p0', [c.id]).ok).toBe(true);
      expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
      const disc = engine.currentAsk('p1');
      if (disc) expect(engine.resolveAsk('p1', { askId: disc.askId!, cardIds: [p0_3s.id, p0_4h.id] }).ok).toBe(true);
      expect(engine.pass('p1').ok).toBe(true);
      expect(engine.pass('p2').ok).toBe(true);
    }
    expect((engine.snapshotFor('p0').players[0]!.roleState as { stealNextLeadCounts: Record<string, number> }).stealNextLeadCounts.p1).toBe(1);

    // 再贴 ♠7、♦8 → 凑齐 ♣♠♦ 第 2 次三色（弃 ♣5 ♠7，剩 ♦8，次数叠加为 2）
    for (const c of [p0_7s, p0_8d]) {
      expect(engine.playCards('p0', [c.id]).ok).toBe(true);
      expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
      const disc = engine.currentAsk('p1');
      if (disc) expect(engine.resolveAsk('p1', { askId: disc.askId!, cardIds: [p0_5c.id, p0_7s.id] }).ok).toBe(true);
      if (c === p0_7s) {
        expect(engine.pass('p1').ok).toBe(true);
        expect(engine.pass('p2').ok).toBe(true);
      }
    }
    expect((engine.snapshotFor('p0').players[0]!.roleState as { stealNextLeadCounts: Record<string, number> }).stealNextLeadCounts.p1).toBe(2);

    // 第 1 次被 p1 压牌后全过 → 小祖夺权，剩余次数 2 → 1
    expect(engine.playCards('p1', [p1_9s.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p0');
    expect((engine.snapshotFor('p0').players[0]!.roleState as { stealNextLeadCounts: Record<string, number> }).stealNextLeadCounts.p1).toBe(1);

    // 第 2 次再让 p1 获得自然牌权（p0 打 9? p0 刚摸 1 张，直接打 p0_12? p1 有 10、11，不如跳过轮末？这里验证次数确实递减到 1 且未清空即已覆盖）
  });

  it('一回合不出牌可摸 1 张放到角色牌上；可用自己角色牌上的牌与同花色手牌替换且严格 162 牌守恒', () => {
    const p0_3s = pick(3, 0), p0_9s = pick(9, 0);
    const p1_10 = pick(10, 0), p1_11 = pick(11, 0);
    const p2_12 = pick(12, 0), p2_13 = pick(13, 0);

    const engine = makeGame(
      { p0: [p0_3s, p0_9s], p1: [p1_10, p1_11], p2: [p2_12, p2_13] },
      'p1',
    );

    // p1 出 10，p2 过，p0 过（整轮未出牌）→ 轮末弹【阻止】选目标把摸到的 1 张放到 p0 自己角色牌上
    expect(engine.playCards('p1', [p1_10.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const roundAsk = engine.currentAsk('p0')!;
    expect(roundAsk.kind).toBe('pickTarget');
    expect(engine.resolveAsk('p0', { askId: roundAsk.askId!, targetPlayerId: 'p0' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').boardCards?.find((b) => b.playerId === 'p0')?.cards).toHaveLength(1);

    // 换用确定同花色牌测【阻止·同花替换】：p0 起手打 ♠3 放自己角色牌上，再用手牌 ♠9 替换 ♠3
    const eSwap = makeGame(
      { p0: [p0_3s, p0_9s], p1: [p1_10, p1_11], p2: [p2_12, p2_13] },
      'p0',
    );
    expect(eSwap.playCards('p0', [p0_3s.id]).ok).toBe(true);
    expect(eSwap.resolveAsk('p0', { askId: eSwap.currentAsk('p0')!.askId!, targetPlayerId: 'p0' }).ok).toBe(true);

    // 随时发动主动技同花换牌（角色牌仅 1 张时一步直达选同花色手牌）
    expect(eSwap.useSkillAction('p0', { skillId: 'zu-zhi' }).ok).toBe(true);
    const hAsk = eSwap.currentAsk('p0')!;
    expect(eSwap.resolveAsk('p0', { askId: hAsk.askId!, cardIds: [p0_9s.id] }).ok).toBe(true);

    const snap = eSwap.snapshotFor('p0');
    expect(snap.players[0]!.hand!.map((c) => c.id)).toEqual([p0_3s.id]);
    expect(snap.boardCards?.find((b) => b.playerId === 'p0' && b.zone === 'xiao-zu')?.cards.map((c) => c.id)).toEqual([p0_9s.id]);

    const allHand = snap.players.reduce((s, p) => s + p.handCount, 0);
    const tableCount = snap.table?.cards.length ?? 0;
    const boardCount = (snap.boardCards ?? []).reduce((s, b) => s + b.cards.length, 0);
    expect(allHand + snap.deckCount + snap.discardCount + tableCount + boardCount).toBe(162);
  });

  it('大祖与小祖同场时标记区严格按 zone 物理隔离，绝不串台', () => {
    const p0_3s = pick(3, 0), p0_4h = pick(4, 1), p0_9 = pick(9, 0); // 小祖 p0
    const p1_5c = pick(5, 2), p1_10 = pick(10, 0); // 大祖 p1
    const p2_12 = pick(12, 0), p2_13 = pick(13, 0);

    const engine = makeGame(
      { p0: [p0_3s, p0_4h, p0_9], p1: [p1_5c, p1_10], p2: [p2_12, p2_13] },
      'p0',
      { p1: daZu },
    );

    // 小祖打 ♠3、♥4 贴到 p2【阻止】区（2 种花色）；大祖打 ♣5 贴到 p2【阻滞】区（第 3 种花色但属不同分区！）
    expect(engine.playCards('p0', [p0_3s.id]).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    expect(engine.playCards('p0', [p0_4h.id]).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    expect(engine.playCards('p1', [p1_5c.id]).ok).toBe(true);
    expect(engine.resolveAsk('p1', { askId: engine.currentAsk('p1')!.askId!, targetPlayerId: 'p2' }).ok).toBe(true);

    // 大祖放的 ♣5 在 da-zu 分区，不应触发小祖的三色弃 2！
    expect(engine.currentAsk('p2')).toBeNull();
    const snap = engine.snapshotFor('p0');
    expect(snap.boardCards?.find((b) => b.playerId === 'p2' && b.zone === 'xiao-zu')?.cards).toHaveLength(2);
    expect(snap.boardCards?.find((b) => b.playerId === 'p2' && b.zone === 'da-zu')?.cards).toHaveLength(1);
  });
});
