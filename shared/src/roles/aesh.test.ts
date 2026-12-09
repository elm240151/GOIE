import { describe, expect, it } from 'vitest';
import { JOKER_BIG, type Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import patrick from './patrick';
import type { RoleDef, RoleRegistry } from './types';
import aesh from './aesh';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;
const pickBigJoker = (copy = 0): Card => deck.filter((c) => c.rank === JOKER_BIG)[copy]!;

function makeGame(hands: Record<string, Card[]>, startPlayerId = 'p0', extraRoles: Record<string, RoleDef> = {}) {
  const players: EnginePlayer[] = Object.keys(hands).map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? aesh.id : ''),
  }));
  const reg: RoleRegistry = new Map([[aesh.id, aesh]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(11),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('小尘 Aesh（涂鸦 + 球技）', () => {
  it('【涂鸦】打出 3 种花色（含大王取最大花色数）可令自己或他人摸 2 张；单花色不触发', () => {
    const s3 = pick(3, 0), h4 = pick(4, 1), bj = pickBigJoker(0), k = pick(13, 0);
    // ♠3 + ♥4 + 大王（选♦）= 3 种花色 → 摸 2 张
    const engine = makeGame(
      { p0: [s3, h4, bj, k], p1: [pick(9, 0), pick(10, 0)], p2: [pick(11, 0), pick(12, 0)] },
      'p0',
    );
    expect(engine.playCards('p0', [s3.id, h4.id, bj.id]).ok).toBe(true);
    const ask = engine.currentAsk('p0');
    expect(ask?.kind).toBe('pickTarget');
    expect(ask?.prompt).toContain('3 种花色');
    expect(ask?.targetCandidates).toContain('p0');

    const p1Before = engine.snapshotFor('p1').players[1]!.handCount;
    engine.resolveAsk('p0', { askId: ask!.askId!, targetPlayerId: 'p1' });
    expect(engine.snapshotFor('p1').players[1]!.handCount).toBe(p1Before + 2);
  });

  it('【球技】他人用单 2 压非 A 触发令摸 1 张；若其因此获得牌权，轮末可确认额外摸 X 张并取代牌权（再摸 1 张）', () => {
    const c3 = pick(3, 0), c9 = pick(9, 0);
    const c2 = pick(15, 0), c10 = pick(10, 0);
    const c11 = pick(11, 0), c12 = pick(12, 0);
    const engine = makeGame({ p0: [c3, c9], p1: [c2, c10], p2: [c11, c12] }, 'p0');

    // p0 出单 3（1 种花色不触发涂鸦）
    expect(engine.playCards('p0', [c3.id]).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();

    // p1 用单 2 压单 3（非次序应接）→ 触发【球技】询问
    expect(engine.playCards('p1', [c2.id]).ok).toBe(true);
    const ask1 = engine.currentAsk('p0');
    expect(ask1?.kind).toBe('confirm');
    expect(ask1?.prompt).toContain('球技');
    const p1Before = engine.snapshotFor('p1').players[1]!.handCount;
    engine.resolveAsk('p0', { askId: ask1!.askId!, choice: 'yes' });
    expect(engine.snapshotFor('p1').players[1]!.handCount).toBe(p1Before + 1);

    // p2 过、p0 过 → 轮末 p1 获得牌权 → 弹【球技】夺权确认
    expect(engine.pass('p2').ok).toBe(true);
    const p0Before = engine.snapshotFor('p0').players[0]!.handCount;
    expect(engine.pass('p0').ok).toBe(true);

    const ask2 = engine.currentAsk('p0');
    expect(ask2?.kind).toBe('confirm');
    expect(ask2?.prompt).toContain('额外摸 3 张');
    engine.resolveAsk('p0', { askId: ask2!.askId!, choice: 'yes' });

    const snap = engine.snapshotFor('p0');
    expect(snap.roundLeaderId).toBe('p0');
    expect(snap.turnPlayerId).toBe('p0');
    // 额外摸 3 张 + 正常牌权摸 1 张 = +4 张
    expect(snap.players[0]!.handCount).toBe(p0Before + 4);
    expect((snap.players[0]!.roleState as { seizeUsed: number }).seizeUsed).toBe(1);
  });

  it('【球技】只看牌面是否顺次：无名插队用单 4 压单 3 属于顺次接牌，不触发球技', () => {
    const c3 = pick(3, 0), c9 = pick(9, 0);
    const c10 = pick(10, 1), c11 = pick(11, 1);
    const c4 = pick(4, 0), c12 = pick(12, 1);
    const engine = makeGame(
      { p0: [c3, c9], p1: [c10, c11], p2: [c4, c12] },
      'p0',
      { p2: patrick },
    );
    // p0 出 ♠3 → 问无名（p2）插队
    expect(engine.playCards('p0', [c3.id]).ok).toBe(true);
    const cutAsk = engine.currentAsk('p2');
    expect(cutAsk?.kind).toBe('cutIn');
    // p2 用 ♠4 顺次插队压 ♠3 → 虽是技能插队但牌面 3→4 是顺次，不触发小尘【球技】
    engine.resolveAsk('p2', { askId: cutAsk!.askId!, choice: 'yes', cardIds: [c4.id] });
    expect(engine.currentAsk('p0')).toBeNull();
  });

  it('【球技】他人用单 2 压单 A 属于自然顺次（A→2），不触发球技', () => {
    const cA = pick(14, 0), c9 = pick(9, 0);
    const c2 = pick(15, 0), c10 = pick(10, 0);
    const engine = makeGame({ p0: [cA, c9], p1: [c2, c10], p2: [pick(5, 0), pick(6, 0)] }, 'p0');
    expect(engine.playCards('p0', [cA.id]).ok).toBe(true);
    expect(engine.playCards('p1', [c2.id]).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();
  });
});
