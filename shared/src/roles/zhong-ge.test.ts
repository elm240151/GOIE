import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import zhongGe from './zhong-ge';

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
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? zhongGe.id : ''),
  }));
  const reg: RoleRegistry = new Map([[zhongGe.id, zhongGe]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(31),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('中哥（敲墙 + 扣分）', () => {
  it('【敲墙】开局发牌仍为正常张数（先手 6 / 后手 5），不影响发牌阶段', () => {
    const e1 = makeGame(undefined, 'p0');
    expect(e1.snapshotFor('p0').players[0]!.handCount).toBe(6);
    const e2 = makeGame(undefined, 'p1');
    expect(e2.snapshotFor('p0').players[0]!.handCount).toBe(5);
  });

  it('【敲墙】对局中摸牌（轮末摸牌 + 技能摸牌）恒为当前存活人数，且随淘汰动态减少', () => {
    // 桩角色：p1 过牌时令 p0 摸 1 张（实际应被【敲墙】改为存活人数），并可在主动技淘汰 p2
    const helperRole: RoleDef = {
      id: 'test-helper',
      name: '测试桩',
      skills: [{ id: 'help', name: '测试', description: '测试' }],
      skillActions: [{ skillId: 'help', when: 'myTurn', label: '测试' }],
      hooks: {
        onPass(ctx) {
          if (ctx.game.turnPlayerId() !== ctx.self.id) return;
          ctx.game.draw('p0', 1);
        },
        onSkillAction(ctx) {
          return { ok: true, modify: { eliminate: ['p2'] } };
        },
      },
    };

    const p0_3 = pick(3, 0), p0_9 = pick(9, 0), p0_10 = pick(10, 0);
    const p1_7 = pick(7, 0), p1_8 = pick(8, 0);
    const p2_11 = pick(11, 0), p2_12 = pick(12, 0);
    const engine = makeGame(
      {
        p0: [p0_3, p0_9, p0_10],
        p1: [p1_7, p1_8],
        p2: [p2_11, p2_12],
      },
      'p0',
      { p1: helperRole },
    );

    // p0 出 3（剩 2 张 < 存活人数 3 → 不触发【扣分】）
    expect(engine.playCards('p0', [p0_3.id]).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(2);

    // p1 过牌触发桩技能 draw('p0', 1) → 3 人存活，中哥实摸 3 张（2 → 5）
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(5);

    // p2 过牌收轮 → p0 获得牌权摸牌 → 3 人存活，中哥实摸 3 张（5 → 8）
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(8);

    // p0 出 9 → 剩 7 ≥ 3，【扣分】弃 2 → 剩 5；p1 用主动技淘汰 p2（存活变 2 人），再过牌触发 draw('p0', 1) → 实摸 2 张
    expect(engine.playCards('p0', [p0_9.id]).ok).toBe(true);
    const ask1 = engine.currentAsk('p0')!;
    expect(ask1.kind).toBe('pickCards');
    expect(ask1.min).toBe(2);
    expect(ask1.max).toBe(2);
    expect(ask1.declineAllowed).toBe(false);
    const handNow = engine.snapshotFor('p0').players[0]!.hand!;
    expect(engine.resolveAsk('p0', { askId: ask1.askId!, cardIds: [handNow[0]!.id, handNow[1]!.id] }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(5);

    // p1 淘汰 p2（存活从 3 → 2）
    expect(engine.useSkillAction('p1', { skillId: 'help' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players.find((p) => p.id === 'p2')!.eliminated).toBe(true);

    // p1 过牌触发 draw('p0', 1)（+2）并收轮摸牌（+2），共摸 4 张（5 → 9）
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(9);
  });

  it('【敲墙】没有手牌上限：手牌超过 20 张不会被淘汰', () => {
    const bigHand = deck.slice(0, 22);
    const p1Hand = [deck[22]!, deck[23]!];
    const p2Hand = [deck[24]!, deck[25]!];
    const engine = makeGame({ p0: bigHand, p1: p1Hand, p2: p2Hand }, 'p0');

    // p0 出一张 → 弃 2（22 - 1 - 2 = 19），轮末摸 3 → 22 张 > 20，不被淘汰
    const first = bigHand[0]!;
    expect(engine.playCards('p0', [first.id]).ok).toBe(true);
    const ask = engine.currentAsk('p0')!;
    const h = engine.snapshotFor('p0').players[0]!.hand!;
    expect(engine.resolveAsk('p0', { askId: ask.askId!, cardIds: [h[0]!.id, h[1]!.id] }).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    const snap = engine.snapshotFor('p0');
    expect(snap.phase).toBe('playing');
    expect(snap.players[0]!.eliminated).toBe(false);
    expect(snap.players[0]!.handCount).toBe(22);
  });

  it('【扣分】打出一次牌（含对子等非单张）且手牌 >= 存活人数时强制弃 2 张进暂存区；被压时弃 1 张', () => {
    const p0_3s = pick(3, 0), p0_3h = pick(3, 1);
    const p0_7 = pick(7, 0), p0_8 = pick(8, 0), p0_9 = pick(9, 0), p0_10 = pick(10, 0), p0_11 = pick(11, 0);
    const p1_4s = pick(4, 0), p1_4h = pick(4, 1), p1_12 = pick(12, 0);
    const p2_13 = pick(13, 0), p2_14 = pick(14, 0);
    const engine = makeGame(
      {
        p0: [p0_3s, p0_3h, p0_7, p0_8, p0_9, p0_10, p0_11],
        p1: [p1_4s, p1_4h, p1_12],
        p2: [p2_13, p2_14],
      },
      'p0',
    );

    // 1. p0 打对 3（一次牌，剩 5 张 ≥ 3）→ 强制弃 2 张，进 stagedDiscards
    expect(engine.playCards('p0', [p0_3s.id, p0_3h.id]).ok).toBe(true);
    const selfAsk = engine.currentAsk('p0')!;
    expect(selfAsk.kind).toBe('pickCards');
    expect(selfAsk.min).toBe(2);
    expect(selfAsk.max).toBe(2);
    expect(selfAsk.declineAllowed).toBe(false);
    expect(engine.resolveAsk('p0', { askId: selfAsk.askId!, cardIds: [p0_7.id, p0_8.id] }).ok).toBe(true);

    let snap = engine.snapshotFor('p0');
    expect(snap.players[0]!.handCount).toBe(3);
    expect(snap.stagedDiscards.some((d) => d.playerId === 'p0' && d.cards.length === 2)).toBe(true);

    // 2. p1 用对 4 压 p0 的对 3 → p0 此时剩 3 张 ≥ 存活人数 3 → 强制弃 1 张
    expect(engine.playCards('p1', [p1_4s.id, p1_4h.id]).ok).toBe(true);
    const beatAsk = engine.currentAsk('p0')!;
    expect(beatAsk.kind).toBe('pickCards');
    expect(beatAsk.min).toBe(1);
    expect(beatAsk.max).toBe(1);
    expect(beatAsk.declineAllowed).toBe(false);
    expect(engine.resolveAsk('p0', { askId: beatAsk.askId!, cardIds: [p0_9.id] }).ok).toBe(true);

    snap = engine.snapshotFor('p0');
    expect(snap.players[0]!.handCount).toBe(2);
    expect(snap.stagedDiscards.filter((d) => d.playerId === 'p0').reduce((s, d) => s + d.cards.length, 0)).toBe(3);

    // 牌守恒检查：手牌 + 牌堆 + 弃牌堆 + 桌面 + 暂存区 = 162
    const allHand = snap.players.reduce((s, p) => s + p.handCount, 0);
    const tableCount = (snap.table?.cards.length ?? 0) + (snap.tableSide?.length ?? 0);
    const stagedCount = snap.stagedDiscards.reduce((s, d) => s + d.cards.length, 0);
    expect(allHand + snap.deckCount + snap.discardCount + tableCount + stagedCount).toBe(162);
  });

  it('【扣分】手牌数小于当前存活人数时，出牌或被压均不触发弃牌', () => {
    const p0_3 = pick(3, 0), p0_7 = pick(7, 0), p0_8 = pick(8, 0);
    const p1_4 = pick(4, 0), p1_10 = pick(10, 0);
    const p2_11 = pick(11, 0), p2_12 = pick(12, 0);
    const engine = makeGame(
      {
        p0: [p0_3, p0_7, p0_8],
        p1: [p1_4, p1_10],
        p2: [p2_11, p2_12],
      },
      'p0',
    );

    // p0 出 3 后剩 2 张 < 3 → 不触发出牌弃 2
    expect(engine.playCards('p0', [p0_3.id]).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(2);

    // p1 出 4 压 p0 → p0 仍只有 2 张 < 3 → 不触发被压弃 1
    expect(engine.playCards('p1', [p1_4.id]).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(2);
  });

  it('【扣分】非亡语：他人打光手牌压中哥时直接获胜，不再触发弃牌', () => {
    const p0_3 = pick(3, 0), p0_7 = pick(7, 0), p0_8 = pick(8, 0), p0_9 = pick(9, 0);
    const p1_4 = pick(4, 0);
    const p2_11 = pick(11, 0), p2_12 = pick(12, 0);
    const engine = makeGame(
      {
        p0: [p0_3, p0_7, p0_8, p0_9],
        p1: [p1_4],
        p2: [p2_11, p2_12],
      },
      'p0',
    );

    // p0 出 3（剩 3 ≥ 3）→ 弃 2 剩 1；不对，为了测「p0 手牌 ≥ 3 时被 p1 打光压死」，给 p0 初始 6 张
    const p0_10 = pick(10, 0), p0_13 = pick(13, 0);
    const e2 = makeGame(
      {
        p0: [p0_3, p0_7, p0_8, p0_9, p0_10, p0_13],
        p1: [p1_4],
        p2: [p2_11, p2_12],
      },
      'p0',
    );
    expect(e2.playCards('p0', [p0_3.id]).ok).toBe(true);
    const ask = e2.currentAsk('p0')!;
    expect(e2.resolveAsk('p0', { askId: ask.askId!, cardIds: [p0_7.id, p0_8.id] }).ok).toBe(true);
    expect(e2.snapshotFor('p0').players[0]!.handCount).toBe(3);

    // p1 打出最后一张 4 压制 p0 → 游戏直接结束，p1 获胜，不再弹【扣分】询问
    expect(e2.playCards('p1', [p1_4.id]).ok).toBe(true);
    expect(e2.currentAsk('p0')).toBeNull();
    expect(e2.snapshotFor('p0').phase).toBe('finished');
    expect(e2.snapshotFor('p0').winnerId).toBe('p1');
  });
});
