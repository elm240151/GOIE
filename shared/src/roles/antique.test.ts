import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import antique from './antique';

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
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? antique.id : ''),
  }));
  const reg: RoleRegistry = new Map([[antique.id, antique]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(19),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('古董 Antique（滚出去 + 跪）', () => {
  it('【滚出去】无论先后手，初始手牌固定 8 张', () => {
    const e1 = makeGame(undefined, 'p0');
    expect(e1.snapshotFor('p0').players[0]!.handCount).toBe(8);
    const e2 = makeGame(undefined, 'p1');
    expect(e2.snapshotFor('p0').players[0]!.handCount).toBe(8);
  });

  it('【滚出去】有人压牌可令其本回合失技能且禁出并警告；警告 2 次后摸牌起轮不弹窗，主动点按钮弃 3 异花色摸 3 踢出', () => {
    const p0_3 = pick(3, 0), p0_5 = pick(5, 0), p0_6 = pick(6, 1), p0_7 = pick(7, 2), p0_9 = pick(9, 3);
    const p0_13 = pick(13, 0), p0_14 = pick(14, 2);
    const p1_4 = pick(4, 0), p1_8 = pick(8, 0), p1_10 = pick(10, 0);
    const p2_11 = pick(11, 0), p2_12 = pick(12, 0);
    const engine = makeGame(
      {
        p0: [p0_3, p0_5, p0_6, p0_7, p0_9, p0_13, p0_14],
        p1: [p1_4, p1_8, p1_10],
        p2: [p2_11, p2_12],
      },
      'p0',
    );

    // 第 1 轮：p0 出 3 → p1 压 4 → 弹【滚出去】确认 → 警告 p1 第 1 次且 p1 失技能+禁出
    expect(engine.playCards('p0', [p0_3.id]).ok).toBe(true);
    expect(engine.playCards('p1', [p1_4.id]).ok).toBe(true);
    const warnAsk1 = engine.currentAsk('p0')!;
    expect(warnAsk1.kind).toBe('confirm');
    engine.resolveAsk('p0', { askId: warnAsk1.askId!, choice: 'yes' });
    expect(engine.snapshotFor('p0').roundSkillsDisabledIds).toContain('p1');
    expect(engine.snapshotFor('p0').roundPlayOnlyBannedIds).toContain('p1');
    expect((engine.snapshotFor('p0').players[0]!.roleState as { warnings: Record<string, number> }).warnings.p1).toBe(1);

    // 跳过【跪】（3.5s 快问），正常 p2 过、p0 用 5 压 4 → p1 禁出自动过 → p2 过 → p0 摸牌起第 2 轮
    const kneelAsk = engine.currentAsk('p0');
    if (kneelAsk?.kind === 'cutIn') engine.resolveAsk('p0', { askId: kneelAsk.askId!, choice: 'decline' });
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.playCards('p0', [p0_5.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p0');

    // 第 2 轮：p0 出 7 → p1 用 8 压 7 → 警告 p1 第 2 次
    expect(engine.playCards('p0', [p0_7.id]).ok).toBe(true);
    expect(engine.playCards('p1', [p1_8.id]).ok).toBe(true);
    engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, choice: 'yes' });
    expect((engine.snapshotFor('p0').players[0]!.roleState as { warnings: Record<string, number> }).warnings.p1).toBe(2);

    const kneelAsk2 = engine.currentAsk('p0');
    if (kneelAsk2?.kind === 'cutIn') engine.resolveAsk('p0', { askId: kneelAsk2.askId!, choice: 'decline' });
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.playCards('p0', [p0_9.id]).ok).toBe(true);
    const beforeRoundEndHand = engine.snapshotFor('p0').players[0]!.handCount;
    expect(engine.pass('p2').ok).toBe(true);

    // 轮末不弹窗！古董先摸 1 张起新一轮，然后自己点【滚出去·踢人】按钮
    expect(engine.currentAsk('p0')).toBeNull();
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p0');
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p0');
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(beforeRoundEndHand + 1);

    // 主动点击按钮发动【滚出去·踢人】
    expect(engine.useSkillAction('p0', { skillId: 'gun-chu-qu' }).ok).toBe(true);
    const kickAsk = engine.currentAsk('p0');
    expect(kickAsk?.kind).toBe('pickCards');
    expect(kickAsk?.prompt).toContain('踢出游戏');

    const handNow = engine.snapshotFor('p0').players[0]!.hand!;
    const bySuit = new Map<number, Card>();
    for (const c of handNow) if (!bySuit.has(c.suit)) bySuit.set(c.suit, c);
    const three = [...bySuit.values()].slice(0, 3);
    expect(three.length).toBe(3);

    engine.resolveAsk('p0', { askId: kickAsk!.askId!, cardIds: three.map((c) => c.id) });
    expect(engine.snapshotFor('p0').players[1]!.eliminated).toBe(true);
    // 踢完照常留在自己的起牌回合继续出牌
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p0');
  });

  it('【跪】上家出牌不触发抢先；非上家出牌 3.5 秒快问，支持「本轮不问」与抢先得权减警告', () => {
    const p0_4 = pick(4, 0), p0_9 = pick(9, 1), p0_13 = pick(13, 2);
    const p1_3 = pick(3, 1), p1_10 = pick(10, 1);
    const p2_3 = pick(3, 2), p2_12 = pick(12, 2);
    // 3 人局座位序 p0 → p1 → p2，p2 是 p0 的上家
    const engine = makeGame(
      { p0: [p0_4, p0_9, p0_13], p1: [p1_3, p1_10], p2: [p2_3, p2_12] },
      'p2',
    );
    // p2（p0 上家）出 3 → 本来就轮到 p0，不弹【跪】询问，直接轮到 p0
    expect(engine.playCards('p2', [p2_3.id]).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();
    expect(engine.snapshotFor('p0').turnPlayerId).toBe('p0');

    // 新局：p1（非上家）出 3 → 弹 3.5 秒【跪】快问，用异花色 ♠4 抢先接牌并得权，令 p1 警告 −1
    const e2 = makeGame(
      { p0: [pick(4, 0, 1), pick(9, 1, 1), pick(13, 2, 1)], p1: [pick(3, 1, 1), pick(10, 1, 1)], p2: [pick(11, 2, 1), pick(12, 2, 1)] },
      'p1',
    );
    const st = e2.snapshotFor('p0').players[0]!.roleState as { warnings: Record<string, number> };
    st.warnings.p1 = 1;

    expect(e2.playCards('p1', [pick(3, 1, 1).id]).ok).toBe(true);
    const kneelAsk = e2.currentAsk('p0');
    expect(kneelAsk?.kind).toBe('cutIn');
    expect(kneelAsk?.timeoutMs).toBe(3500);

    expect(e2.resolveAsk('p0', { askId: kneelAsk!.askId!, choice: 'yes', cardIds: [pick(4, 0, 1).id] }).ok).toBe(true);
    expect(e2.pass('p1').ok).toBe(true);
    expect(e2.pass('p2').ok).toBe(true);
    expect(e2.snapshotFor('p0').roundLeaderId).toBe('p0');
    expect((e2.snapshotFor('p0').players[0]!.roleState as { warnings: Record<string, number> }).warnings.p1).toBe(0);
  });
});
