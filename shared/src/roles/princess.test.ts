import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import princess from './princess';

const deck = buildDeck(3);
const byRankSuit = (rank: number, suit: number) => deck.find((c) => c.rank === rank && c.suit === suit)!;
const seq = (rank: number, n: number) => deck.filter((c) => c.rank === rank).slice(0, n);

function mkEngine(hands: Record<string, Card[]>, roles: Record<string, RoleDef>, startPlayerId = 'p0') {
  const players: EnginePlayer[] = Object.keys(hands).map((id, i) => ({
    id,
    name: `玩家${i}`,
    roleId: roles[id]?.id ?? '',
  }));
  const registry: RoleRegistry = new Map(Object.values(roles).map((r) => [r.id, r]));
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(5),
    startPlayerId,
    roles: registry,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

const handOf = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).players.find((p) => p.id === id)!.handCount;
const askFor = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).pendingAsk as unknown as SkillAsk | null;
const stateOf = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).players.find((p) => p.id === id)!.roleState as unknown as {
    cursed: boolean;
    stage: string;
  };

/** 走完【大风】（一步式）：确认 → 同一个分配询问里提交「哪 3 张 + 每张给谁」 */
function runDaFeng(engine: GameEngine, id: string, cardIds: number[], targets: string[]) {
  const ask = askFor(engine, id)!;
  expect(ask.kind).toBe('confirm');
  const r = engine.resolveAsk(id, { askId: ask.askId!, choice: 'yes' });
  expect(r.ok).toBe(true);
  const assign = r.ok ? r.pendingAsk : null;
  expect(assign?.kind).toBe('distribute');
  expect(assign!.assignCards).toBe(true);
  const distribution: Record<string, string> = {};
  cardIds.forEach((cid, i) => {
    distribution[String(cid)] = targets[i % targets.length]!;
  });
  return engine.resolveAsk(id, { askId: assign!.askId!, cardIds, distribution });
}

describe('公主 —— 大风（压牌时）', () => {
  it('压了别人的牌且手牌 ≥4：选 3 张给 1 人，自己摸 3 张（走的是牌堆）', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...seq(9, 4)],
      p1: [byRankSuit(6, 0), ...seq(10, 4)], // 5 张
      p2: [...seq(11, 5)],
    };
    const engine = mkEngine(hands, { p1: princess });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const giveIds = hands.p1.slice(1, 4).map((c) => c.id);
    const r = runDaFeng(engine, 'p1', giveIds, ['p0']);
    expect(r.ok).toBe(true);
    // 出 1 张（5→4）、送出 3 张（→1）、摸 4−1=3 张（→4）
    expect(handOf(engine, 'p1')).toBe(4);
    expect(handOf(engine, 'p0')).toBe(5 - 1 + 3); // p0 出了 1 张、又收到 3 张
  });

  it('手牌不足 4 张不触发', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...seq(9, 3)],
      p1: [byRankSuit(6, 0), ...seq(10, 2)], // 3 张
    };
    const engine = mkEngine(hands, { p1: princess });
    engine.playCards('p0', [hands.p0[0]!.id]);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(askFor(engine, 'p1')).toBeFalsy();
  });

  it('3 张分给 2 个人 → X=2，摸 2 张', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...seq(9, 4)],
      p1: [byRankSuit(6, 0), ...seq(10, 4)], // 5 张
      p2: [...seq(11, 5)],
    };
    const engine = mkEngine(hands, { p1: princess });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const giveIds = hands.p1.slice(1, 4).map((c) => c.id);
    const r = runDaFeng(engine, 'p1', giveIds, ['p0', 'p2']);
    expect(r.ok).toBe(true);
    // 出 1（5→4）、送 3（→1）、给 2 人摸 2（→3）
    expect(handOf(engine, 'p1')).toBe(3);
    expect(handOf(engine, 'p0')).toBe(5 - 1 + 2);
    expect(handOf(engine, 'p2')).toBe(5 + 1);
  });

  it('3 张分给 3 个人 → X=3，摸 1 张', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...seq(9, 4)],
      p1: [byRankSuit(6, 0), ...seq(10, 4)],
      p2: [...seq(11, 5)],
      p3: [...seq(12, 5)],
    };
    const engine = mkEngine(hands, { p1: princess });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const giveIds = hands.p1.slice(1, 4).map((c) => c.id);
    const r = runDaFeng(engine, 'p1', giveIds, ['p0', 'p2', 'p3']);
    expect(r.ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(2); // 5−1−3+1
  });

  it('分配漏指定：原样重问，不提前给牌', () => {
    const hands = {
      p0: [byRankSuit(5, 0), ...seq(9, 4)],
      p1: [byRankSuit(6, 0), ...seq(10, 4)],
      p2: [...seq(11, 5)],
    };
    const engine = mkEngine(hands, { p1: princess });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const ask = askFor(engine, 'p1')!;
    const r1 = engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' });
    const assign = r1.ok ? r1.pendingAsk : null;
    expect(assign?.kind).toBe('distribute');
    const giveIds = hands.p1.slice(1, 4).map((c) => c.id);
    // 只给前 2 张指定目标
    const r2 = engine.resolveAsk('p1', {
      askId: assign!.askId!,
      cardIds: giveIds,
      distribution: { [String(giveIds[0])]: 'p0', [String(giveIds[1])]: 'p2' },
    });
    expect(r2.ok).toBe(true);
    const again = r2.ok ? r2.pendingAsk : null;
    expect(again?.kind).toBe('distribute');
    expect(handOf(engine, 'p1')).toBe(4); // 只出了 1 张，还没送牌
    // 补齐后正常结算
    const r3 = engine.resolveAsk('p1', {
      askId: again!.askId!,
      cardIds: giveIds,
      distribution: { [String(giveIds[0])]: 'p0', [String(giveIds[1])]: 'p2', [String(giveIds[2])]: 'p0' },
    });
    expect(r3.ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(3);
  });
});

describe('公主 —— 大风（轮末获得牌权）', () => {
  it('轮末把「摸牌阶段」换成给 3 张 + 摸 4−X，默认摸牌被抑制', () => {
    const hands = {
      p0: [...seq(9, 5)],
      p1: [byRankSuit(5, 0), ...seq(10, 4)], // 5 张
    };
    const engine = mkEngine(hands, { p1: princess }, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const giveIds = hands.p1.slice(1, 4).map((c) => c.id);
    const before = handOf(engine, 'p0');
    const r = runDaFeng(engine, 'p1', giveIds, ['p0']);
    expect(r.ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(5 - 1 - 3 + 3); // 出 1、送 3、摸 3
    expect(handOf(engine, 'p0')).toBe(before + 3);
  });

  it('轮末拒绝发动：默认摸牌照常（回归：不再白丢一次摸牌）', () => {
    const hands = {
      p0: [...seq(9, 5)],
      p1: [byRankSuit(5, 0), ...seq(10, 4)], // 5 张
    };
    const engine = mkEngine(hands, { p1: princess }, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const ask = askFor(engine, 'p1')!;
    expect(ask.kind).toBe('confirm');
    const r = engine.resolveAsk('p1', { askId: ask.askId!, choice: 'decline' });
    expect(r.ok).toBe(true);
    // 出 1 张（5→4）后轮末正常摸 1（→5）
    expect(handOf(engine, 'p1')).toBe(5);
  });

  it('轮末进入分配后又放弃：牌没送出去，默认摸牌照常', () => {
    const hands = {
      p0: [...seq(9, 5)],
      p1: [byRankSuit(5, 0), ...seq(10, 4)],
    };
    const engine = mkEngine(hands, { p1: princess }, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    const ask = askFor(engine, 'p1')!;
    const r1 = engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' });
    const assign = r1.ok ? r1.pendingAsk : null;
    expect(assign?.kind).toBe('distribute');
    expect(assign!.declineAllowed).toBe(true);
    const r2 = engine.resolveAsk('p1', { askId: assign!.askId!, choice: 'decline' });
    expect(r2.ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(5);
    expect(handOf(engine, 'p0')).toBe(5);
  });
});

describe('公主 —— 楼兰', () => {
  it('压了别人的牌 → 获得诅咒', () => {
    const hands = { p0: [byRankSuit(5, 0), ...seq(9, 4)], p1: [byRankSuit(6, 0), ...seq(10, 4)] };
    const engine = mkEngine(hands, { p1: princess });
    engine.playCards('p0', [hands.p0[0]!.id]);
    engine.playCards('p1', [hands.p1[0]!.id]);
    expect(stateOf(engine, 'p1').cursed).toBe(true);
  });

  it('被黑色牌压 → 获得诅咒；被纯红牌压 → 不获得', () => {
    const black = [byRankSuit(6, 0), ...seq(10, 4)]; // 6♠
    const red = [byRankSuit(6, 1), ...seq(10, 4)]; // 6♥
    const first = { p0: [byRankSuit(5, 2), ...seq(9, 4)], p1: black };
    const e1 = mkEngine(first, { p0: princess });
    e1.playCards('p0', [first.p0[0]!.id]);
    e1.playCards('p1', [first.p1[0]!.id]);
    expect(stateOf(e1, 'p0').cursed).toBe(true);

    const second = { p0: [byRankSuit(5, 2), ...seq(9, 4)], p1: red };
    const e2 = mkEngine(second, { p0: princess });
    e2.playCards('p0', [second.p0[0]!.id]);
    e2.playCards('p1', [second.p1[0]!.id]);
    expect(stateOf(e2, 'p0').cursed).toBe(false);
  });

  it('杂色（一手牌里黑红都有）也算：被杂色顺子压 → 获得诅咒；被纯红顺子压 → 不算', () => {
    const run = [byRankSuit(5, 0), byRankSuit(6, 1), byRankSuit(7, 0)]; // 黑红黑
    // 被纯红顺子压：不算黑色也不算杂色
    const redPress = [byRankSuit(6, 1), byRankSuit(7, 1), byRankSuit(8, 1)];
    const e1 = mkEngine(
      { p0: [...run, ...seq(9, 3)], p1: [...redPress, ...seq(12, 2)] },
      { p0: princess }
    );
    expect(e1.playCards('p0', run.map((c) => c.id)).ok).toBe(true);
    expect(e1.playCards('p1', redPress.map((c) => c.id)).ok).toBe(true);
    expect(stateOf(e1, 'p0').cursed).toBe(false);

    // 被杂色顺子压：黑红都有 → 获得诅咒
    const mixedPress = [byRankSuit(6, 0), byRankSuit(7, 1), byRankSuit(8, 0)];
    const e2 = mkEngine(
      { p0: [...run, ...seq(9, 3)], p1: [...mixedPress, ...seq(12, 2)] },
      { p0: princess }
    );
    expect(e2.playCards('p0', run.map((c) => c.id)).ok).toBe(true);
    expect(e2.playCards('p1', mixedPress.map((c) => c.id)).ok).toBe(true);
    expect(stateOf(e2, 'p0').cursed).toBe(true);
  });

  it('诅咒中始终最后一个接牌：别人都没接完就轮不到她', () => {
    const hands = {
      p0: [byRankSuit(6, 0), ...seq(9, 3)], // 6♠（黑色，用来压她）
      p1: [byRankSuit(5, 0), byRankSuit(7, 2), ...seq(10, 3)], // 公主
      p2: [...seq(11, 4)],
    };
    const engine = mkEngine(hands, { p1: princess }, 'p1');
    // 公主起牌出一张 → p2 过 → p0 用 6♠ 压她（黑色）→ 她获得诅咒
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(stateOf(engine, 'p1').cursed).toBe(true);
    // 本轮还没人接完 → 跳过她，先问 p2
    expect(engine.snapshotFor('p1').turnPlayerId).toBe('p2');
    // p2 也过了 → 别人都过完 → 才轮到她接（最后接牌）
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.snapshotFor('p1').turnPlayerId).toBe('p1');
  });

  it('可以摸 2 张解除诅咒', () => {
    const hands = { p0: [byRankSuit(5, 0), ...seq(9, 4)], p1: [byRankSuit(6, 0), ...seq(10, 4)] };
    const engine = mkEngine(hands, { p1: princess });
    engine.playCards('p0', [hands.p0[0]!.id]);
    engine.playCards('p1', [hands.p1[0]!.id]);
    expect(stateOf(engine, 'p1').cursed).toBe(true);
    // 压牌同时也会问【大风】（手牌 ≥4）——先放弃，再点技能按钮解除诅咒
    const dafeng = askFor(engine, 'p1')!;
    expect(dafeng.kind).toBe('confirm');
    expect(engine.resolveAsk('p1', { askId: dafeng.askId!, choice: 'decline' }).ok).toBe(true);
    const before = handOf(engine, 'p1');
    const r = engine.useSkillAction('p1', { skillId: 'lou-lan' });
    expect(r.ok).toBe(true);
    const ask = r.ok ? r.pendingAsk : null;
    expect(ask?.kind).toBe('confirm');
    expect(engine.resolveAsk('p1', { askId: ask!.askId!, choice: 'yes' }).ok).toBe(true);
    expect(stateOf(engine, 'p1').cursed).toBe(false);
    expect(handOf(engine, 'p1')).toBe(before + 2);
  });

  it('解除诅咒只控制是否显示：不显示「剩 N」次数（2026-12-08 用户反馈）', () => {
    const action = (princess.skillActions ?? []).find((a) => a.skillId === 'lou-lan')!;
    // 诅咒状态下不会被叠加诅咒 → 这不是「次数」，不能渲染成「（剩 1）」
    expect(action.remaining).toBeUndefined();
    expect(action.visible?.({ cursed: true } as never, 3)).toBe(true);
    expect(action.visible?.({ cursed: false } as never, 3)).toBe(false);
  });

  it('诅咒状态下她接上最后一手 → 不会立刻结束本轮，其余人仍可继续响应（2026-12-23 公主削弱）', () => {
    const hands = {
      p1: [byRankSuit(5, 0), byRankSuit(7, 1), ...seq(9, 2)], // 公主起牌
      p0: [byRankSuit(6, 0), ...seq(10, 3)], // 6♠ 压她（黑色）→ 诅咒
      p2: [byRankSuit(8, 0), ...seq(11, 3)], // p2 有 8♠ 可以接她的 7♥
      p3: [...seq(12, 4)],
    };
    const engine = mkEngine(hands, { p1: princess }, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    // p0 用 6♠ 压她 → 获得诅咒、成为「最后一个接牌的人」
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(stateOf(engine, 'p1').cursed).toBe(true);
    // 别人依次过牌：p2、p3 → 才轮到她
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p3').ok).toBe(true);
    expect(engine.snapshotFor('p1').turnPlayerId).toBe('p1');
    // 她接上 7 → 本轮不直接结束，顺时针依次询问 p0、p2、p3 是否继续响应
    const r = engine.playCards('p1', [hands.p1[1]!.id]);
    expect(r.ok).toBe(true);
    const ended = r.ok ? r.events.find((e) => e.type === 'round:ended') : undefined;
    expect(ended).toBeUndefined();
    expect(engine.snapshotFor('p1').turnPlayerId).toBe('p0');
    expect(engine.pass('p0').ok).toBe(true);
    expect(engine.snapshotFor('p1').turnPlayerId).toBe('p2');
    // p2 可以继续用 8♠ 压她
    expect(engine.playCards('p2', [hands.p2[0]!.id]).ok).toBe(true);
    expect(engine.snapshotFor('p1').table?.rank).toBe(8);
  });
});
