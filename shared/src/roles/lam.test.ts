import { describe, expect, it } from 'vitest';
import { type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import lam from './lam';
import unknown from './unknown';
import type { RoleDef, RoleRegistry } from './types';

let seq = 8000;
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

function cardTotal(snap: ReturnType<GameEngine['snapshotFor']>): number {
  return (
    snap.players.reduce((s, p) => s + p.handCount, 0) +
    (snap.table ? snap.table.cards.length : 0) +
    snap.tableSide.length +
    snap.stagedDiscards.reduce((s, e) => s + e.cards.length, 0) +
    (snap.fogCard ? 1 : 0) +
    snap.deckCount +
    snap.discardCount
  );
}

describe('角色：澜（猜想 + 景仰）', () => {
  it('【猜想】替换场上同点数牌：两牌进弃牌堆、不影响接牌与归属，若本手无人再压可在轮末发动限定技夺权（限一次）', () => {
    const a5 = c(5, 0);
    const a9 = c(9, 1);
    const l5 = c(5, 2);
    const lK = c(13, 0);
    const b8 = c(8, 0);
    const b10 = c(10, 1);

    const roles = mkRegistry(lam, dummyRole('d1', '甲'), dummyRole('d2', '乙'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
        { id: 'l', name: '澜', roleId: 'lam' },
      ],
      {
        rng: mulberry32(401),
        startPlayerId: 'a',
        roles,
        handsOverride: {
          a: [a5, a9],
          b: [b8, b10],
          l: [l5, lK],
        },
      },
    );
    engine.start();
    const initTotal = cardTotal(engine.snapshotFor('l'));

    // 甲打出单 5 → 立即弹出 4.5 秒【猜想】询问
    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    const ask1 = engine.snapshotFor('l').pendingAsk!;
    expect(ask1.kind).toBe('pickCards');
    expect(ask1.prompt).toContain('猜想');
    expect(ask1.timeoutMs).toBe(4500);

    // 澜用 l5 替换 a5：两牌公开进入牌桌弃牌暂存区（stagedDiscards），桌面归属仍是甲、判定牌型仍是单 5，轮到乙接牌
    expect(engine.resolveAsk('l', { askId: ask1.askId, cardIds: [l5.id] }).ok).toBe(true);
    const midSnap = engine.snapshotFor('l');
    expect(midSnap.table?.type).toBe('single');
    expect(midSnap.table?.rank).toBe(5);
    expect(midSnap.tableOwnerId).toBe('a');
    expect(midSnap.turnPlayerId).toBe('b');
    expect(midSnap.stagedDiscards).toEqual([{ playerId: 'l', cards: [l5, a5] }]);
    expect(midSnap.tableRemovedCards?.[a5.id]).toBe('已替换弃置');
    expect(cardTotal(midSnap)).toBe(initTotal);

    // 乙和澜都过 → 轮末询问是否发动【猜想】限定技夺权
    expect(engine.pass('b').ok).toBe(true);
    expect(engine.pass('l').ok).toBe(true);
    const askLead = engine.snapshotFor('l').pendingAsk!;
    expect(askLead.kind).toBe('confirm');
    expect(askLead.prompt).toContain('限定技');

    // 选择「是」→ 澜夺得下一轮牌权并摸 1 张牌起新轮
    expect(engine.resolveAsk('l', { askId: askLead.askId, choice: 'yes' }).ok).toBe(true);
    const nextSnap = engine.snapshotFor('l');
    expect(nextSnap.roundLeaderId).toBe('l');
    expect(nextSnap.turnPlayerId).toBe('l');
    expect(nextSnap.players.find((p) => p.id === 'l')!.handCount).toBe(2); // lK + 轮末摸的 1 张
    expect(cardTotal(nextSnap)).toBe(initTotal);
  });

  it('【猜想】替换德育·常侍【迷雾】禁令牌：当场触发替换、两牌进弃牌堆并撤回本回合迷雾禁令', () => {
    const uFog7 = c(7, 1); // ♥7
    const uHeart9 = c(9, 1); // ♥9（原被迷雾禁止，撤回后可出！）
    const uClub5 = c(5, 2);
    const l7 = c(7, 0); // ♠7
    const lQ = c(12, 0);

    const roles = mkRegistry(unknown, lam);
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'u', name: '常侍', roleId: 'unknown' },
        { id: 'l', name: '澜', roleId: 'lam' },
      ],
      {
        rng: mulberry32(402),
        startPlayerId: 'u',
        roles,
        handsOverride: {
          u: [uFog7, uHeart9, uClub5],
          l: [l7, lQ],
        },
      },
    );
    engine.start();
    const initTotal = cardTotal(engine.snapshotFor('l'));

    // 常侍发动【迷雾】置入 ♥7
    expect(engine.useSkillAction('u', { skillId: 'mi-wu' }).ok).toBe(true);
    const fogAsk = engine.snapshotFor('u').pendingAsk!;
    expect(engine.resolveAsk('u', { askId: fogAsk.askId, cardIds: [uFog7.id] }).ok).toBe(true);

    // 澜立刻收到【猜想】询问，替换迷雾禁令牌 ♥7
    const lamAsk = engine.snapshotFor('l').pendingAsk!;
    expect(lamAsk.prompt).toContain('迷雾禁令牌');
    expect(engine.resolveAsk('l', { askId: lamAsk.askId, cardIds: [l7.id] }).ok).toBe(true);

    // 迷雾禁令已被撤回（fogCard === null），常侍现在可以正常打出 ♥9！
    const snap = engine.snapshotFor('u');
    expect(snap.fogCard).toBeNull();
    expect(cardTotal(snap)).toBe(initTotal);
    expect(engine.playCards('u', [uHeart9.id]).ok).toBe(true);
  });

  it('【景仰】牌被压时可将被压的牌交给任意其他角色，并可令恰好达手牌上限的对手超限淘汰', () => {
    const l5 = c(5, 0);
    const l9 = c(9, 1);
    const a6 = c(6, 0);
    const a10 = c(10, 1);
    // 乙手牌恰好达到手牌上限（20 张）
    const bHand: Card[] = Array.from({ length: 20 }, (_, i) => c(((i % 10) + 3) as Card['rank'], (i % 4) as Card['suit']));

    const roles = mkRegistry(lam, dummyRole('d1', '甲'), dummyRole('d2', '乙'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'l', name: '澜', roleId: 'lam' },
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(403),
        startPlayerId: 'l',
        roles,
        handsOverride: {
          l: [l5, l9],
          a: [a6, a10],
          b: bHand,
        },
      },
    );
    engine.start();
    const initTotal = cardTotal(engine.snapshotFor('l'));

    // 澜领出单 5
    expect(engine.playCards('l', [l5.id]).ok).toBe(true);
    // 甲用单 6 压澜 → 触发【景仰】选目标
    expect(engine.playCards('a', [a6.id]).ok).toBe(true);
    const ask = engine.snapshotFor('l').pendingAsk!;
    expect(ask.kind).toBe('pickTarget');
    expect(ask.prompt).toContain('景仰');

    // 澜把被压的 l5 交给手牌 13 张的乙 → 乙变 14 张超上限当场淘汰！
    expect(engine.resolveAsk('l', { askId: ask.askId, targetPlayerId: 'b' }).ok).toBe(true);
    const snap = engine.snapshotFor('l');
    expect(snap.players.find((p) => p.id === 'b')!.eliminated).toBe(true);
    expect(cardTotal(snap)).toBe(initTotal);
  });

  it('【猜想】仅在他人出牌后触发，自己出同点数牌不自问自换', () => {
    const l5a = c(5, 0);
    const l5b = c(5, 1);
    const a6 = c(6, 0);
    const roles = mkRegistry(lam);
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'l', name: '澜', roleId: 'lam' },
        { id: 'a', name: '甲', roleId: 'patrick' },
      ],
      {
        rng: mulberry32(409),
        startPlayerId: 'l',
        roles,
        handsOverride: { l: [l5a, l5b], a: [a6, c(10, 0)] },
      },
    );
    engine.start();
    expect(engine.playCards('l', [l5a.id]).ok).toBe(true);
    expect(engine.snapshotFor('l').pendingAsk).toBeNull();
  });
});
