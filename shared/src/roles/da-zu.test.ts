import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import daZu from './da-zu';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function makeGame(
  hands: Record<string, Card[]> | undefined,
  startPlayerId = 'p0',
  extraRoles: Record<string, RoleDef> = {},
  seed = 71,
) {
  const ids = hands ? Object.keys(hands) : ['p0', 'p1', 'p2'];
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? daZu.id : ''),
  }));
  const reg: RoleRegistry = new Map([[daZu.id, daZu]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(seed),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('大祖（阻滞）', () => {
  it('初始手牌为 2X 张（不分先后手）', () => {
    const e1 = makeGame(undefined, 'p0');
    expect(e1.snapshotFor('p0').players[0]!.handCount).toBe(6);
    const e2 = makeGame(undefined, 'p1');
    expect(e2.snapshotFor('p0').players[0]!.handCount).toBe(6);
  });

  it('出单张或多张牌均直接弹 pickTarget 一步将整手牌放上角色牌；桌面牌型判定不变且严格 162 牌守恒', () => {
    const p0_3s = pick(3, 0), p0_3c = pick(3, 2), p0_9 = pick(9, 0);
    const p1_4s = pick(4, 0), p1_4c = pick(4, 2), p1_10 = pick(10, 0);
    const p2_11 = pick(11, 0), p2_12 = pick(12, 0);

    const engine = makeGame(
      { p0: [p0_3s, p0_3c, p0_9], p1: [p1_4s, p1_4c, p1_10], p2: [p2_11, p2_12] },
      'p0',
    );

    // 打出一对 3 → 直接弹 pickTarget，整手 2 张牌一起贴到 p1 角色牌上
    expect(engine.playCards('p0', [p0_3s.id, p0_3c.id]).ok).toBe(true);
    const ask = engine.currentAsk('p0')!;
    expect(ask.kind).toBe('pickTarget');
    expect(ask.targetCandidates).toEqual(['p0', 'p1', 'p2']);
    expect(engine.resolveAsk('p0', { askId: ask.askId!, targetPlayerId: 'p1' }).ok).toBe(true);

    // p1 角色牌【阻滞】区有 2 张牌，且桌面仍按对 3 正常被 p1 的对 4 压过
    let snap = engine.snapshotFor('p0');
    expect(snap.boardCards?.find((b) => b.playerId === 'p1' && b.zone === 'da-zu')?.cards.map((c) => c.id)).toEqual([p0_3s.id, p0_3c.id]);
    expect(engine.playCards('p1', [p1_4s.id, p1_4c.id]).ok).toBe(true);

    // 牌守恒：手牌 + 牌堆 + 弃牌堆 + 桌面 + 角色牌上的牌 = 162
    snap = engine.snapshotFor('p0');
    const allHand = snap.players.reduce((s, p) => s + p.handCount, 0);
    const tableCount = snap.table?.cards.length ?? 0;
    const boardCount = (snap.boardCards ?? []).reduce((s, b) => s + b.cards.length, 0);
    expect(allHand + snap.deckCount + snap.discardCount + tableCount + boardCount).toBe(162);
  });

  it('角色牌满 6 张时由被判定者亲自对着洗乱后的牌背盲抽 1 张：红桃踢出游戏，非红桃获得剩余 5 张', () => {
    // 用例 A：6 张全红桃放 p1 身上 → 第 6 张放完弹出由 p1 亲自盲抽的 hidden pickCards，抽完踢出 p1
    const hearts = [pick(3, 1), pick(4, 1), pick(5, 1), pick(6, 1), pick(7, 1), pick(8, 1)];
    const p0Extra = pick(13, 0);
    const p1Hand = [pick(10, 0), pick(11, 0)];
    const p2Hand = [pick(12, 0), pick(14, 0)];
    const eRed = makeGame(
      { p0: [...hearts, p0Extra], p1: p1Hand, p2: p2Hand },
      'p0',
    );
    for (let i = 0; i < 6; i++) {
      expect(eRed.playCards('p0', [hearts[i]!.id]).ok).toBe(true);
      const a = eRed.currentAsk('p0')!;
      expect(eRed.resolveAsk('p0', { askId: a.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
      if (i < 5) {
        expect(eRed.pass('p1').ok).toBe(true);
        expect(eRed.pass('p2').ok).toBe(true);
      }
    }
    const blindRed = eRed.currentAsk('p1')!;
    expect(blindRed.kind).toBe('pickCards');
    expect(blindRed.hidden).toBe(true);
    expect(blindRed.declineAllowed).toBe(false);
    expect(blindRed.cards).toHaveLength(6);
    expect(eRed.resolveAsk('p1', { askId: blindRed.askId!, cardIds: [blindRed.cards![0]!.id] }).ok).toBe(true);

    const snapRed = eRed.snapshotFor('p0');
    expect(snapRed.players.find((p) => p.id === 'p1')!.eliminated).toBe(true);
    expect(snapRed.boardCards?.find((b) => b.playerId === 'p1' && b.zone === 'da-zu')).toBeUndefined();

    // 用例 B：6 张全黑桃放 p1 身上 → p1 亲自盲抽 1 张后存活并获得剩余 5 张牌（2 → 7 张）
    const spades = [pick(3, 0), pick(4, 0), pick(5, 0), pick(6, 0), pick(7, 0), pick(8, 0)];
    const eBlack = makeGame(
      { p0: [...spades, pick(13, 2)], p1: [pick(10, 2), pick(11, 2)], p2: [pick(12, 2), pick(14, 2)] },
      'p0',
    );
    for (let i = 0; i < 6; i++) {
      expect(eBlack.playCards('p0', [spades[i]!.id]).ok).toBe(true);
      const a = eBlack.currentAsk('p0')!;
      expect(eBlack.resolveAsk('p0', { askId: a.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
      if (i < 5) {
        expect(eBlack.pass('p1').ok).toBe(true);
        expect(eBlack.pass('p2').ok).toBe(true);
      }
    }
    const blindBlack = eBlack.currentAsk('p1')!;
    expect(blindBlack.hidden).toBe(true);
    expect(eBlack.resolveAsk('p1', { askId: blindBlack.askId!, cardIds: [blindBlack.cards![0]!.id] }).ok).toBe(true);

    const snapBlack = eBlack.snapshotFor('p0');
    expect(snapBlack.players.find((p) => p.id === 'p1')!.eliminated).toBe(false);
    expect(snapBlack.players.find((p) => p.id === 'p1')!.handCount).toBe(7);
  });

  it('随时可发动主动技对自己盲抽判定（不足 6 张也可触发）', () => {
    const p0_3s = pick(3, 0), p0_4s = pick(4, 0), p0_9 = pick(9, 0);
    const p1_10 = pick(10, 0), p1_11 = pick(11, 0);
    const p2_12 = pick(12, 0), p2_13 = pick(13, 0);
    const engine = makeGame(
      { p0: [p0_3s, p0_4s, p0_9], p1: [p1_10, p1_11], p2: [p2_12, p2_13] },
      'p0',
    );

    // 放 2 张黑桃到自己角色牌上
    expect(engine.playCards('p0', [p0_3s.id]).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p0' }).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.playCards('p0', [p0_4s.id]).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p0' }).ok).toBe(true);

    const handBefore = engine.snapshotFor('p0').players[0]!.handCount;
    // 在 p1 回合（anyTime）随时自判：弹出牌背盲抽，选 1 张翻开后剩 1 张回手牌
    expect(engine.useSkillAction('p0', { skillId: 'zu-zhi' }).ok).toBe(true);
    const selfBlind = engine.currentAsk('p0')!;
    expect(selfBlind.kind).toBe('pickCards');
    expect(selfBlind.hidden).toBe(true);
    expect(selfBlind.cards).toHaveLength(2);
    expect(engine.resolveAsk('p0', { askId: selfBlind.askId!, cardIds: [selfBlind.cards![0]!.id] }).ok).toBe(true);

    const snap = engine.snapshotFor('p0');
    expect(snap.players[0]!.eliminated).toBe(false);
    expect(snap.players[0]!.handCount).toBe(handBefore + 1);
    expect(snap.boardCards?.find((b) => b.playerId === 'p0' && b.zone === 'da-zu')).toBeUndefined();
  });
});
