import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type ActionResult, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import type { SkillAsk } from './types';
import falseSkywalker from './false-skywalker';

const deck = buildDeck(3);
const byRank = (r: number, n: number) => deck.filter((c) => c.rank === r).slice(0, n);

function mkEngine(hands: Record<string, Card[]>, roles: Record<string, RoleDef>, startPlayerId = 'p0') {
  const players: EnginePlayer[] = Object.keys(hands).map((id, i) => ({
    id,
    name: `玩家${i}`,
    roleId: roles[id]?.id ?? '',
  }));
  const registry: RoleRegistry = new Map(Object.values(roles).map((r) => [r.id, r]));
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(1),
    startPlayerId,
    roles: registry,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

/** 取当前挂起询问 */
function askOf(engine: GameEngine, playerId: string): SkillAsk {
  const a = engine.snapshotFor(playerId).pendingAsk;
  expect(a).not.toBeNull();
  return a as unknown as SkillAsk;
}

/** 弃权当前挂起询问（没有询问时无事发生——仁德已改成按钮，不再自动弹框） */
function decline(engine: GameEngine, playerId: string) {
  const a = engine.snapshotFor(playerId).pendingAsk;
  if (!a) return null;
  const r = engine.resolveAsk(playerId, { askId: a.askId!, choice: 'decline' });
  expect(r.ok).toBe(true);
  return r;
}

const triggered = (r: ActionResult, skillId: string) =>
  r.ok && r.events.some((e) => e.type === 'skill:triggered' && e.skillId === skillId);

describe('虚假的天空行者 —— 蛋神', () => {
  it('3 可以响应 2（你的 2 可被他人用 3 压）', () => {
    const hands = {
      p0: [byRank(9, 1)[0]!, byRank(3, 1)[0]!, ...byRank(10, 3)], // 起 9，另有 3
      p1: [byRank(15, 1)[0]!, ...byRank(11, 4)], // 拥有者：单 2
    };
    const engine = mkEngine(hands, { p1: falseSkywalker });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    decline(engine, 'p1'); // 仁德询问：弃权
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true); // 单 2 压一切
    const r = engine.playCards('p0', [hands.p0[1]!.id]); // 单 3 压单 2（基础规则非法）
    expect(r.ok).toBe(true);
    expect(triggered(r, 'dan-shen')).toBe(true);
    expect(engine.snapshotFor('p0').table!.rank).toBe(3);
  });

  it('单 Q 压任何单牌（含 K）', () => {
    const hands = {
      p0: [byRank(13, 1)[0]!, ...byRank(9, 4)], // 起 K
      p1: [byRank(12, 1)[0]!, ...byRank(8, 4)], // 拥有者：单 Q
    };
    const engine = mkEngine(hands, { p1: falseSkywalker });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    decline(engine, 'p1');
    const r = engine.playCards('p1', [hands.p1[0]!.id]);
    expect(r.ok).toBe(true);
    expect(triggered(r, 'dan-shen')).toBe(true);
    expect(engine.snapshotFor('p0').table!.rank).toBe(12);
  });

  it('Q 视作无穷：打出单 Q 后他人不能再用 2 压', () => {
    const hands = {
      p0: [byRank(13, 1)[0]!, byRank(15, 1)[0]!, ...byRank(9, 3)], // 起 K，另有 2
      p1: [byRank(12, 1)[0]!, ...byRank(8, 4)], // 拥有者：单 Q
    };
    const engine = mkEngine(hands, { p1: falseSkywalker });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    decline(engine, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true); // Q 压 K
    const r = engine.playCards('p0', [hands.p0[1]!.id]); // 2 压 Q：被蛋神否决
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toContain('视作无穷');
  });

  it('Q 视作无穷：炸弹也压不了（除非后续调整口径）', () => {
    const bombIds = byRank(10, 3).map((c) => c.id);
    const hands = {
      p0: [...byRank(13, 1), ...byRank(10, 3)], // 起 K，另有 10 炸弹
      p1: [byRank(12, 1)[0]!, ...byRank(8, 4)], // 拥有者：单 Q
    };
    const engine = mkEngine(hands, { p1: falseSkywalker });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    decline(engine, 'p1');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const r = engine.playCards('p0', bombIds);
    expect(r.ok).toBe(false);
  });

  it('最后一张手牌不可为单 Q', () => {
    const hands = {
      p0: [byRank(13, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(12, 1)[0]!], // 拥有者只剩一张 Q
    };
    const engine = mkEngine(hands, { p1: falseSkywalker });
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    decline(engine, 'p1');
    const r = engine.playCards('p1', [hands.p1[0]!.id]);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toContain('最后一张手牌不可为 Q');
  });
});

describe('虚假的天空行者 —— 仁德', () => {
  it('自己回合点按钮发动：摸两张、并由指定玩家随机抽走两张（净 +0）', () => {
    const hands = {
      p0: [...byRank(9, 5)],
      p1: [...byRank(10, 5)], // 拥有者
    };
    const engine = mkEngine(hands, { p1: falseSkywalker }, 'p1');
    expect(engine.snapshotFor('p1').pendingAsk).toBeNull(); // 不再自动弹框
    const r = engine.useSkillAction('p1', { skillId: 'ren-de' });
    expect(r.ok).toBe(true);
    const a = r.ok ? (r.pendingAsk as SkillAsk | null) : null;
    expect(a?.kind).toBe('confirm');
    expect(a?.prompt).toContain('仁德');
    const yes = engine.resolveAsk('p1', { askId: a!.askId!, choice: 'yes' });
    expect(yes.ok).toBe(true);
    const pick = yes.ok ? (yes.pendingAsk as SkillAsk | null) : null;
    expect(pick?.kind).toBe('pickTarget');
    expect(engine.snapshotFor('p1').players.find((p) => p.id === 'p1')!.handCount).toBe(5); // 选定目标后才摸 2 并抽走 2（防弃权白嫖）
    const pickAsk = askOf(engine, 'p1');
    const done = engine.resolveAsk('p1', { askId: pickAsk.askId!, targetPlayerId: 'p0' });
    expect(done.ok).toBe(true);
    const blind = engine.currentAsk('p0');
    expect(blind?.kind).toBe('pickCards');
    expect(blind?.hidden).toBe(true);
    expect(blind?.cards?.length).toBe(7); // 5 + 摸 2
    const done2 = engine.resolveAsk('p0', {
      askId: blind!.askId!,
      cardIds: [blind!.cards![0]!.id, blind!.cards![1]!.id],
    });
    expect(done2.ok).toBe(true);
    const snap = engine.snapshotFor('p1');
    expect(snap.players.find((p) => p.id === 'p1')!.handCount).toBe(5); // 被抽走 2
    expect(snap.players.find((p) => p.id === 'p0')!.handCount).toBe(7); // 抽到的 2 张
  });

  it('弃权不发动：手牌数不变', () => {
    const hands = { p0: [...byRank(9, 5)], p1: [...byRank(10, 5)] };
    const engine = mkEngine(hands, { p1: falseSkywalker }, 'p1');
    const r = engine.useSkillAction('p1', { skillId: 'ren-de' });
    const a = r.ok ? (r.pendingAsk as SkillAsk | null) : null;
    expect(engine.resolveAsk('p1', { askId: a!.askId!, choice: 'decline' }).ok).toBe(true);
    const snap = engine.snapshotFor('p1');
    expect(snap.players.find((p) => p.id === 'p1')!.handCount).toBe(5);
    expect(snap.pendingAsk).toBeNull();
  });
});
