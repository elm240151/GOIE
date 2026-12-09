import { describe, expect, it } from 'vitest';
import { JOKER_BIG, RANK_2, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import yyXue from './yy-xue';
import unknown from './unknown';
import type { RoleDef, RoleRegistry } from './types';

let seq = 6000;
const c = (rank: Card['rank'], suit: Card['suit'] = 0): Card => ({ id: ++seq, deck: 0, suit, rank });
const bigJoker = (): Card => ({ id: ++seq, deck: 0, suit: 0, rank: JOKER_BIG });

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

describe('角色：德育·常侍（迷雾 + 无问）', () => {
  it('【迷雾】起牌时主动发动：摸 1 弃 1 公开入迷雾区，本回合禁止同花色/同点数（含自己），下轮自动清除且守恒', () => {
    const fogTarget = c(7, 1); // ♥7
    const myHeart9 = c(9, 1); // ♥9（同花色，应被禁）
    const mySpade7 = c(7, 0); // ♠7（同点数，应被禁）
    const myClub5 = c(5, 2); // ♣5（合法）
    const myClub10 = c(10, 2); // ♣10（占位不空手）

    const oppHeart6 = c(6, 1); // ♥6（同花色，应被禁）
    const oppClub6 = c(6, 2); // ♣6（合法压 ♣5）
    const oppSpade7 = c(7, 0); // ♠7（同点数，应被禁）
    const oppDiamond8 = c(8, 3); // ♦8（占位）

    const roles = mkRegistry(unknown, dummyRole('d1', '对手'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'u', name: '常侍', roleId: 'unknown' },
        { id: 'o', name: '对手', roleId: 'd1' },
      ],
      {
        rng: mulberry32(11),
        startPlayerId: 'u',
        roles,
        handsOverride: {
          u: [fogTarget, myHeart9, mySpade7, myClub5, myClub10],
          o: [oppHeart6, oppClub6, oppSpade7, oppDiamond8],
        },
      },
    );
    engine.start();
    const snapInit = engine.snapshotFor('o');
    const initialTotal =
      snapInit.players.reduce((s, p) => s + p.handCount, 0) +
      snapInit.deckCount +
      snapInit.discardCount;

    const r1 = engine.useSkillAction('u', { skillId: 'mi-wu' });
    expect(r1).toMatchObject({ ok: true, suspended: true });
    // 已先摸 1 张（5 -> 6）
    expect(engine.snapshotFor('u').players.find((p) => p.id === 'u')!.handCount).toBe(6);

    const ask = engine.snapshotFor('u').pendingAsk!;
    expect(ask.kind).toBe('pickCards');
    const r2 = engine.resolveAsk('u', { askId: ask.askId, cardIds: [fogTarget.id] });
    expect(r2.ok).toBe(true);

    // 迷雾区公开可见 ♥7
    const snap = engine.snapshotFor('o');
    expect(snap.fogCard?.id).toBe(fogTarget.id);
    // 牌守恒 162
    const total =
      snap.players.reduce((s, p) => s + p.handCount, 0) +
      snap.deckCount +
      snap.discardCount +
      (snap.fogCard ? 1 : 0);
    expect(total).toBe(initialTotal);

    // 常侍自己也不能打 ♥9（同花色）或 ♠7（同点数）
    expect(engine.playCards('u', [myHeart9.id]).ok).toBe(false);
    expect(engine.playCards('u', [mySpade7.id]).ok).toBe(false);

    // 打出合法牌 ♣5
    expect(engine.playCards('u', [myClub5.id]).ok).toBe(true);

    // 对手也不能打 ♥6（同花色）
    expect(engine.playCards('o', [oppHeart6.id]).ok).toBe(false);
    // 对手用 ♣6 压 ♣5
    expect(engine.playCards('o', [oppClub6.id]).ok).toBe(true);

    // 常侍过牌 → 轮末结束 → 下一轮迷雾自动清除，♥7 进弃牌堆
    expect(engine.pass('u').ok).toBe(true);
    const nextSnap = engine.snapshotFor('o');
    expect(nextSnap.fogCard).toBeNull();
    const totalNext =
      nextSnap.players.reduce((s, p) => s + p.handCount, 0) +
      nextSnap.deckCount +
      nextSnap.discardCount;
    expect(totalNext).toBe(initialTotal);
  });

  it('【迷雾】弃置王时全场本回合不得出牌，直接结束本轮，常侍保持牌权并摸牌起新轮', () => {
    const jk = bigJoker();
    const roles = mkRegistry(unknown, dummyRole('d1', '对手'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'u', name: '常侍', roleId: 'unknown' },
        { id: 'o', name: '对手', roleId: 'd1' },
      ],
      {
        rng: mulberry32(22),
        startPlayerId: 'u',
        roles,
        handsOverride: {
          u: [jk, c(4, 0), c(6, 2)],
          o: [c(5, 0), c(8, 1), c(9, 2)],
        },
      },
    );
    engine.start();
    const snapInit = engine.snapshotFor('o');
    const initialTotal =
      snapInit.players.reduce((s, p) => s + p.handCount, 0) +
      snapInit.deckCount +
      snapInit.discardCount;

    expect(engine.useSkillAction('u', { skillId: 'mi-wu' }).ok).toBe(true);
    const ask = engine.snapshotFor('u').pendingAsk!;
    const r = engine.resolveAsk('u', { askId: ask.askId, cardIds: [jk.id] });
    expect(r.ok).toBe(true);

    // 本轮已直接结束，进入下一轮：常侍保持牌权且摸了轮末那 1 张（3 + 1 - 1 + 1 = 4），迷雾已清
    const snap = engine.snapshotFor('u');
    expect(snap.turnPlayerId).toBe('u');
    expect(snap.roundLeaderId).toBe('u');
    expect(snap.fogCard).toBeNull();
    expect(snap.players.find((p) => p.id === 'u')!.handCount).toBe(4);
  });

  it('【无问】顺子视作同张数精确小数均数炸弹：4 张 3-4-5-6 (4.5炸) 压单 2 和 4 张 4 炸，被 4 张 5 炸压，且触发炸弹技能', () => {
    const s3 = c(3, 0);
    const s4 = c(4, 1);
    const s5 = c(5, 2);
    const s6 = c(6, 3);
    const uExtra = c(10, 0);

    const b4 = [c(4, 0), c(4, 1), c(4, 2), c(4, 3)];
    const b5 = [c(5, 0), c(5, 1), c(5, 2), c(5, 3)];
    const czExtra = c(9, 0);

    const roles = mkRegistry(unknown, yyXue);
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'u', name: '常侍', roleId: 'unknown' },
        { id: 'x', name: '雪灾', roleId: 'yy-xue' },
      ],
      {
        rng: mulberry32(33),
        startPlayerId: 'x',
        roles,
        handsOverride: {
          u: [s3, s4, s5, s6, uExtra],
          x: [...b4, ...b5, czExtra],
        },
      },
    );
    engine.start();
    const snapInit = engine.snapshotFor('o');
    const initialTotal =
      snapInit.players.reduce((s, p) => s + p.handCount, 0) +
      snapInit.deckCount +
      snapInit.discardCount;

    // 雪灾领出 4 张 4 炸
    expect(engine.playCards('x', b4.map((x) => x.id)).ok).toBe(true);

    // 常侍用 3-4-5-6 顺子（均数 4.5 的 4 炸）反压 4 张 4 炸！
    const r = engine.playCards('u', [s3.id, s4.id, s5.id, s6.id]);
    expect(r.ok).toBe(true);

    // 验证桌面 combo 为 bomb，rank=4.5，label 同时保留顺子与炸弹含义
    const snap = engine.snapshotFor('x');
    expect(snap.table?.type).toBe('bomb');
    expect(snap.table?.rank).toBe(4.5);
    expect(snap.table?.length).toBe(4);
    expect(snap.table?.label).toContain('顺子');
    expect(snap.table?.label).toContain('视作4炸(4.5)');

    // 雪灾【巨石】是炸弹相关技能（别人打炸弹时触发）→ 此时应挂起【巨石】询问！
    expect(snap.pendingAsk?.prompt).toContain('巨石');
    expect(engine.resolveAsk('x', { askId: snap.pendingAsk!.askId, choice: 'decline' }).ok).toBe(true);

    // 雪灾用 4 张 5 炸（rank 5 > 4.5）反压常侍的 4.5 炸成功！
    expect(engine.playCards('x', b5.map((x) => x.id)).ok).toBe(true);
  });

  it('【无问】顺子炸弹可压单 2', () => {
    const s3 = c(3, 0);
    const s4 = c(4, 1);
    const s5 = c(5, 2);
    const two = c(RANK_2, 0);

    const roles = mkRegistry(unknown, dummyRole('d1', '对手'));
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'u', name: '常侍', roleId: 'unknown' },
        { id: 'o', name: '对手', roleId: 'd1' },
      ],
      {
        rng: mulberry32(44),
        startPlayerId: 'o',
        roles,
        handsOverride: {
          u: [s3, s4, s5, c(9, 0)],
          o: [two, c(7, 1)],
        },
      },
    );
    engine.start();
    const snapInit = engine.snapshotFor('o');
    const initialTotal =
      snapInit.players.reduce((s, p) => s + p.handCount, 0) +
      snapInit.deckCount +
      snapInit.discardCount;

    expect(engine.playCards('o', [two.id]).ok).toBe(true);
    // 常侍 3-4-5（3 炸 均数 4）压单 2
    expect(engine.playCards('u', [s3.id, s4.id, s5.id]).ok).toBe(true);
  });
});
