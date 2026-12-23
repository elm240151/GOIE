import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleRegistry } from './types';
import zouduPatrick from './zoudu-patrick';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;
const bigJoker = deck.find((c) => c.rank === 17)!;

function makeGame(hands: Record<string, Card[]>, startPlayerId = 'p0') {
  const ids = Object.keys(hands);
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: id === 'p1' ? zouduPatrick.id : '',
  }));
  const reg: RoleRegistry = new Map([[zouduPatrick.id, zouduPatrick]]);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(505),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('走读无名（只身 + 走读 + 无名）', () => {
  it('【只身】恰有 1 次常规响应获 1 独、0 次或 ≥2 次不获独；有独时禁出单张；满 3 独不消耗标记永久进入走读', () => {
    const p0_3 = pick(3, 0), p0_7 = pick(7, 0), p0_9 = pick(9, 0), p0_11 = pick(11, 0), p0_13 = pick(13, 0);
    const p1_5 = pick(5, 0), p1_6 = pick(6, 0), p1_8a = pick(8, 0), p1_8b = pick(8, 1), p1_14 = pick(14, 0);
    const p2_4 = pick(4, 0), p2_10 = pick(10, 0), p2_12 = pick(12, 0), p2_15 = pick(15, 0);

    const e = makeGame(
      {
        p0: [p0_3, p0_7, p0_9, p0_11, p0_13],
        p1: [p1_5, p1_6, p1_8a, p1_8b, p1_14],
        p2: [p2_4, p2_10, p2_12, p2_15],
      },
      'p0',
    );

    // R1：p0 打 3，p1 过，p2 打 4（1 次响应），全过收轮 → p1 获得第 1 个「独」标记
    expect(e.playCards('p0', [p0_3.id]).ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect(e.playCards('p2', [p2_4.id]).ok).toBe(true);
    expect(e.pass('p0').ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect((e.snapshotFor('p1').players[1]!.roleState as { duMarks: number }).duMarks).toBe(1);
    expect(e.snapshotFor('p1').minPlayCards).toBe(2);

    // R2：p2 领出 10，p0 压 11（第 1 次），p1 有「独」标记试图出单张 12/单张被禁！
    expect(e.playCards('p2', [p2_10.id]).ok).toBe(true);
    expect(e.playCards('p0', [p0_11.id]).ok).toBe(true);
    // p1 试图打单张（即使点数能压也会因 <2 张被拒）
    expect(e.playCards('p1', [p1_5.id]).ok).toBe(false);
    expect(e.pass('p1').ok).toBe(true);
    // p2 再压 12（第 2 次响应，总响应=2 ≠ 1）→ 轮末不获得「独」
    expect(e.playCards('p2', [p2_12.id]).ok).toBe(true);
    expect(e.pass('p0').ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect((e.snapshotFor('p1').players[1]!.roleState as { duMarks: number }).duMarks).toBe(1);

    // R3：p2 领出 15(2)，全过（0 次响应）→ 轮末不获得「独」
    expect(e.playCards('p2', [p2_15.id]).ok).toBe(true);
    expect(e.pass('p0').ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect((e.snapshotFor('p1').players[1]!.roleState as { duMarks: number }).duMarks).toBe(1);
  });

  it('【只身】集齐 3 独不消耗标记并永久进入走读，失去【无名】', () => {
    const p0_3 = pick(3, 2), p0_7 = pick(7, 2), p0_11 = pick(11, 2), p0_13 = pick(13, 2);
    const p1_9a = pick(9, 2), p1_9b = pick(9, 3), p1_10a = pick(10, 2), p1_10b = pick(10, 3);
    const p2_4 = pick(4, 2), p2_6 = pick(6, 2), p2_12 = pick(12, 2), p2_14 = pick(14, 2);
    const g = makeGame(
      {
        p0: [p0_3, p0_7, p0_11, p0_13],
        p1: [p1_9a, p1_9b, p1_10a, p1_10b],
        p2: [p2_4, p2_6, p2_12, p2_14],
      },
      'p0',
    );
    // R1: p0 打 3 → p1 过 → p2 打 4 → 全过 → 1 独（p2 领）
    expect(g.playCards('p0', [p0_3.id]).ok).toBe(true);
    expect(g.pass('p1').ok).toBe(true);
    expect(g.playCards('p2', [p2_4.id]).ok).toBe(true);
    expect(g.pass('p0').ok).toBe(true);
    expect(g.pass('p1').ok).toBe(true);
    expect((g.snapshotFor('p1').players[1]!.roleState as { duMarks: number }).duMarks).toBe(1);

    // R2: p2 打 6 → p0 打 7 → 全过 → 2 独（p0 领）
    expect(g.playCards('p2', [p2_6.id]).ok).toBe(true);
    expect(g.playCards('p0', [p0_7.id]).ok).toBe(true);
    expect(g.pass('p1').ok).toBe(true);
    expect(g.pass('p2').ok).toBe(true);
    expect((g.snapshotFor('p1').players[1]!.roleState as { duMarks: number }).duMarks).toBe(2);

    // R3: p0 打 11 → p1 过 → p2 打 12 → 全过 → 3 独 → R4 回合开始永久进入走读，标记仍为 3！
    expect(g.playCards('p0', [p0_11.id]).ok).toBe(true);
    expect(g.pass('p1').ok).toBe(true);
    expect(g.playCards('p2', [p2_12.id]).ok).toBe(true);
    expect(g.pass('p0').ok).toBe(true);
    expect(g.pass('p1').ok).toBe(true);

    const snap = g.snapshotFor('p1');
    expect((snap.players[1]!.roleState as { duMarks: number; inZoudu: boolean }).duMarks).toBe(3);
    expect(snap.zouduStates?.find((z) => z.playerId === 'p1')?.active).toBe(true);
    expect(snap.zouduStates?.find((z) => z.playerId === 'p1')?.permanent).toBe(true);
    // 走读期间无法发动【无名】
    expect(g.playCards('p2', [p2_14.id]).ok).toBe(true);
    expect(g.pass('p0').ok).toBe(true);
    expect(g.snapshotFor('p1').turnPlayerId).toBe('p1');
    expect(g.useSkillAction('p1', { skillId: 'wu-ming' }).ok).toBe(false);
  });

  it('【无名】消耗 1 个「独」作虚拟王拼对子打出（保 162 牌守恒）+ 博弈同花色（含王=14）令对手摸点数之和 & 异花色换全部手牌', () => {
    // 场景 1：同花色博弈（大王 ♥/♦ 配 ♥5 → 同花色，14 + 5 = 19 张！）
    const p0_3 = pick(3, 0), p0_5h = pick(5, 1), p0_10s = pick(10, 0);
    const p1_5s = pick(5, 0), p1_8c = pick(8, 2);
    const p2_4 = pick(4, 0), p2_13d = pick(13, 3);
    const e1 = makeGame(
      {
        p0: [p0_3, p0_5h, p0_10s],
        p1: [p1_5s, p1_8c, bigJoker],
        p2: [p2_4, p2_13d],
      },
      'p0',
    );
    // R1 攒 1 独：p0 打 3 → p1 过 → p2 打 4 → 全过（p2 领）
    expect(e1.playCards('p0', [p0_3.id]).ok).toBe(true);
    expect(e1.pass('p1').ok).toBe(true);
    expect(e1.playCards('p2', [p2_4.id]).ok).toBe(true);
    expect(e1.pass('p0').ok).toBe(true);
    expect(e1.pass('p1').ok).toBe(true);
    expect((e1.snapshotFor('p1').players[1]!.roleState as { duMarks: number }).duMarks).toBe(1);

    // 换 R2 让 p1 领出或接牌：p2 打 p2_13d（单 K），p0 过，轮到 p1 接不住单 K；改让 p2 打对子不太可控，直接在 R2 p0 压 1 轮不对；
    // 让 R1 是 p1 自己正常接对子获牌权！重新构牌更干净：
    const a0_3a = pick(3, 0), a0_3b = pick(3, 1), a0_5h = pick(5, 1), a0_10s = pick(10, 0);
    const a1_4a = pick(4, 0), a1_4b = pick(4, 1), a1_7s = pick(7, 0), a1_8c = pick(8, 2);
    const a2_9c = pick(9, 2), a2_13d = pick(13, 3);
    const eSame = makeGame(
      {
        p0: [a0_3a, a0_3b, a0_5h, a0_10s],
        p1: [a1_4a, a1_4b, a1_7s, a1_8c, bigJoker],
        p2: [a2_9c, a2_13d],
      },
      'p0',
    );
    // R1: p0 打对 3，p1 打对 4（恰 1 次响应），p2/p0 过 → p1 获得 1 独且获得 R2 牌权！
    expect(eSame.playCards('p0', [a0_3a.id, a0_3b.id]).ok).toBe(true);
    expect(eSame.playCards('p1', [a1_4a.id, a1_4b.id]).ok).toBe(true);
    expect(eSame.pass('p2').ok).toBe(true);
    expect(eSame.pass('p0').ok).toBe(true);
    expect((eSame.snapshotFor('p1').players[1]!.roleState as { duMarks: number }).duMarks).toBe(1);
    expect(eSame.snapshotFor('p1').turnPlayerId).toBe('p1');

    // R2: p1 发动【无名】消耗 1 个「独」作王 + 实体 7♠ → 拼出「对 7」打出！
    expect(eSame.useSkillAction('p1', { skillId: 'wu-ming' }).ok).toBe(true);
    const pickHand = eSame.currentAsk('p1');
    expect(pickHand?.kind).toBe('pickCards');
    expect(eSame.resolveAsk('p1', { askId: pickHand!.askId!, cardIds: [a1_7s.id] }).ok).toBe(true);

    // 桌面已打出对 7，且弹出博弈选人询问！
    expect(eSame.snapshotFor('p1').table?.type).toBe('pair');
    expect(eSame.snapshotFor('p1').table?.rank).toBe(7);
    expect((eSame.snapshotFor('p1').players[1]!.roleState as { duMarks: number }).duMarks).toBe(0);
    const pickTarget = eSame.currentAsk('p1');
    expect(pickTarget?.kind).toBe('pickTarget');
    expect(eSame.resolveAsk('p1', { askId: pickTarget!.askId!, targetPlayerId: 'p0' }).ok).toBe(true);

    // 双方同时暗选展示牌：p1 选大王（♥/♦，点 14），p0 选 5♥（♥，点 5）→ 同花色！p0 摸 14+5=19 张（原 2 张→21 张超上限淘汰！）
    const p1DuelAsk = eSame.currentAsk('p1');
    const p0DuelAsk = eSame.currentAsk('p0');
    expect(p1DuelAsk?.kind).toBe('pickCards');
    expect(p0DuelAsk?.kind).toBe('pickCards');
    expect(eSame.resolveAsk('p1', { askId: p1DuelAsk!.askId!, cardIds: [bigJoker.id] }).ok).toBe(true);
    expect(eSame.resolveAsk('p0', { askId: p0DuelAsk!.askId!, cardIds: [a0_5h.id] }).ok).toBe(true);

    expect(eSame.snapshotFor('p1').players[0]!.eliminated).toBe(true);

    // 场景 2：异花色博弈 → 交换双方全部手牌，且虚拟王离桌消散严格保 162 牌守恒！
    const b0_3a = pick(3, 2), b0_3b = pick(3, 3), b0_5h = pick(5, 3), b0_10h = pick(10, 1);
    const b1_4a = pick(4, 2), b1_4b = pick(4, 3), b1_7s = pick(7, 2), b1_8s = pick(8, 0);
    const b2_9c = pick(9, 0), b2_13d = pick(13, 1);
    const eDiff = makeGame(
      {
        p0: [b0_3a, b0_3b, b0_5h, b0_10h],
        p1: [b1_4a, b1_4b, b1_7s, b1_8s],
        p2: [b2_9c, b2_13d],
      },
      'p0',
    );
    expect(eDiff.playCards('p0', [b0_3a.id, b0_3b.id]).ok).toBe(true);
    expect(eDiff.playCards('p1', [b1_4a.id, b1_4b.id]).ok).toBe(true);
    expect(eDiff.pass('p2').ok).toBe(true);
    expect(eDiff.pass('p0').ok).toBe(true);

    expect(eDiff.useSkillAction('p1', { skillId: 'wu-ming' }).ok).toBe(true);
    expect(eDiff.resolveAsk('p1', { askId: eDiff.currentAsk('p1')!.askId!, cardIds: [b1_7s.id] }).ok).toBe(true);
    expect(eDiff.resolveAsk('p1', { askId: eDiff.currentAsk('p1')!.askId!, targetPlayerId: 'p0' }).ok).toBe(true);

    const p1BeforeIds = eDiff.snapshotFor('p1').players[1]!.hand!.map((c) => c.id).sort((a, b) => a - b);
    const p0BeforeIds = eDiff.snapshotFor('p0').players[0]!.hand!.map((c) => c.id).sort((a, b) => a - b);
    // p1 亮 8♠ (黑桃)，p0 亮 5♦ (方块) → 异花色 → 交换全部手牌！
    const d1 = eDiff.currentAsk('p1')!;
    const d0 = eDiff.currentAsk('p0')!;
    expect(eDiff.resolveAsk('p1', { askId: d1.askId!, cardIds: [b1_8s.id] }).ok).toBe(true);
    expect(eDiff.resolveAsk('p0', { askId: d0.askId!, cardIds: [b0_5h.id] }).ok).toBe(true);

    const p1AfterIds = eDiff.snapshotFor('p1').players[1]!.hand!.map((c) => c.id).sort((a, b) => a - b);
    const p0AfterIds = eDiff.snapshotFor('p0').players[0]!.hand!.map((c) => c.id).sort((a, b) => a - b);
    expect(p1AfterIds).toEqual(p0BeforeIds);
    expect(p0AfterIds).toEqual(p1BeforeIds);

    // 本轮结束收牌，验证总实体牌数严格 162 张（虚拟王已消散）
    expect(eDiff.pass('p2').ok).toBe(true);
    expect(eDiff.pass('p0').ok).toBe(true);
    const sEnd = eDiff.snapshotFor('p1', { revealAll: true });
    const totalPhysical =
      sEnd.deckCount +
      sEnd.discardCount +
      sEnd.players.reduce((s, p) => s + (p.hand?.length ?? 0), 0) +
      (sEnd.table?.cards.filter((c) => c.id >= 0).length ?? 0);
    expect(totalPhysical).toBe(162);
  });
});
