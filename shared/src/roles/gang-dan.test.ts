import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import gangDan from './gang-dan';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function makeGame(
  hands: Record<string, Card[]> | undefined,
  startPlayerId = 'p0',
  extraRoles: Record<string, RoleDef> = {},
  seed = 67,
) {
  const ids = hands ? Object.keys(hands) : ['p0', 'p1', 'p2'];
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? gangDan.id : ''),
  }));
  const reg: RoleRegistry = new Map([[gangDan.id, gangDan]]);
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

describe('钢蛋（射术 + 染红）', () => {
  it('【射术】初始手牌固定为 X+2 张（不分先后手）', () => {
    // 3 人局：3 + 2 = 5 张
    const e1 = makeGame(undefined, 'p0');
    expect(e1.snapshotFor('p0').players[0]!.handCount).toBe(5);
    const e2 = makeGame(undefined, 'p1');
    expect(e2.snapshotFor('p0').players[0]!.handCount).toBe(5);
  });

  it('【射术】响应时只能打出牌型/张数/点数完全一致的手牌（不要求花色），禁用常规大一级/2/炸弹', () => {
    const p0_5h = pick(5, 1), p0_6s = pick(6, 0), p0_2s = pick(15, 0);
    const p0_9a = pick(9, 0), p0_9b = pick(9, 1), p0_9c = pick(9, 2);
    const p1_5s = pick(5, 0), p1_10 = pick(10, 0);
    const p2_11 = pick(11, 0), p2_12 = pick(12, 0);

    const engine = makeGame(
      {
        p0: [p0_5h, p0_6s, p0_2s, p0_9a, p0_9b, p0_9c],
        p1: [p1_5s, p1_10],
        p2: [p2_11, p2_12],
      },
      'p1',
    );

    // p1 出 ♠5 → p2 过 → 轮到钢蛋 p0
    expect(engine.playCards('p1', [p1_5s.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    // 常规大一级 ♠6、单 2、三张 9 炸弹均被【射术】拒绝
    const r6 = engine.playCards('p0', [p0_6s.id]);
    expect(r6.ok).toBe(false);
    if (!r6.ok) expect(r6.reason).toContain('射术');
    expect(engine.playCards('p0', [p0_2s.id]).ok).toBe(false);
    expect(engine.playCards('p0', [p0_9a.id, p0_9b.id, p0_9c.id]).ok).toBe(false);

    // 不同花色的完全一致单牌 ♥5 合法响应
    const ok5 = engine.playCards('p0', [p0_5h.id]);
    expect(ok5.ok).toBe(true);

    // p1、p2 过牌收轮 → 钢蛋不获得牌权，下轮牌权交还上一位出牌者 p1
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p1');
  });

  it('【射术】开局由钢蛋起牌且无人接牌时，允许其保留牌权继续打', () => {
    const p0_3 = pick(3, 0), p0_8 = pick(8, 0);
    const p1_10 = pick(10, 0), p1_11 = pick(11, 0);
    const p2_12 = pick(12, 0), p2_13 = pick(13, 0);

    const engine = makeGame(
      {
        p0: [p0_3, p0_8],
        p1: [p1_10, p1_11],
        p2: [p2_12, p2_13],
      },
      'p0',
    );

    expect(engine.playCards('p0', [p0_3.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    // 无上一位出牌者 → 钢蛋继续保持牌权
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p0');
  });

  it('【染红】自动翻牌展示（purpose 含「染红翻牌」不走判定快清）：累积 2 张黄牌两黄变一红踢出，且非亡语', () => {
    // 找一个能让前两张牌堆顶都是红牌的种子，验证两黄变一红踢人
    let redSeed = 1;
    let eliminatedByRed = false;
    for (let s = 1; s <= 120; s++) {
      const p0_5a = pick(5, 1), p0_7a = pick(7, 1), p0_12 = pick(12, 0);
      const p1_5b = pick(5, 0), p1_7b = pick(7, 0), p1_13 = pick(13, 0);
      const p2_10 = pick(10, 0), p2_11 = pick(11, 0);
      const e = makeGame(
        {
          p0: [p0_5a, p0_7a, p0_12],
          p1: [p1_5b, p1_7b, p1_13],
          p2: [p2_10, p2_11],
        },
        'p1',
        {},
        s,
      );
      expect(e.playCards('p1', [p1_5b.id]).ok).toBe(true);
      expect(e.pass('p2').ok).toBe(true);
      const res1 = e.playCards('p0', [p0_5a.id]);
      expect(res1.ok).toBe(true);
      // 确认公开翻牌事件 purpose 为「染红翻牌」（不含「判定」）
      if (res1.ok) {
        const revEv = res1.events.find((ev) => ev.type === 'cards:revealed');
        expect(revEv).toBeDefined();
        if (revEv && revEv.type === 'cards:revealed') expect(revEv.purpose).toBe('染红翻牌');
      }
      const y1 = (e.snapshotFor('p0').players[0]!.roleState as { yellowCards: Record<string, number> }).yellowCards.p1 ?? 0;
      if (y1 !== 1) continue;

      // 收轮（牌权交还 p1）→ 第 2 轮 p1 出 7 → p2 过 → 钢蛋用 7 再次响应
      expect(e.pass('p1').ok).toBe(true);
      expect(e.pass('p2').ok).toBe(true);
      expect(e.snapshotFor('p0').roundLeaderId).toBe('p1');
      expect(e.playCards('p1', [p1_7b.id]).ok).toBe(true);
      expect(e.pass('p2').ok).toBe(true);
      expect(e.playCards('p0', [p0_7a.id]).ok).toBe(true);
      if (e.snapshotFor('p0').players.find((p) => p.id === 'p1')!.eliminated) {
        redSeed = s;
        eliminatedByRed = true;
        // 牌守恒检查（162 张）
        const snap = e.snapshotFor('p0');
        const allHand = snap.players.reduce((sum, p) => sum + p.handCount, 0);
        const tableCount = snap.table?.cards.length ?? 0;
        expect(allHand + snap.deckCount + snap.discardCount + tableCount).toBe(162);
        break;
      }
    }
    expect(redSeed).toBeGreaterThan(0);
    expect(eliminatedByRed).toBe(true);

    // 非亡语：他人打光最后一张响应钢蛋 → 游戏直接结束，不触发【染红】
    const p0_3 = pick(3, 0), p0_9 = pick(9, 0);
    const p1_4 = pick(4, 0);
    const p2_10 = pick(10, 0), p2_11 = pick(11, 0);
    const eWin = makeGame(
      {
        p0: [p0_3, p0_9],
        p1: [p1_4],
        p2: [p2_10, p2_11],
      },
      'p0',
    );
    expect(eWin.playCards('p0', [p0_3.id]).ok).toBe(true);
    const winRes = eWin.playCards('p1', [p1_4.id]);
    expect(winRes.ok).toBe(true);
    expect(eWin.snapshotFor('p0').phase).toBe('finished');
    expect(eWin.snapshotFor('p0').winnerId).toBe('p1');
    if (winRes.ok) {
      expect(winRes.events.some((ev) => ev.type === 'cards:revealed')).toBe(false);
    }
  });
});
