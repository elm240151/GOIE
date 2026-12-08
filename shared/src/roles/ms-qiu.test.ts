import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry, SkillAsk } from './types';
import msQiu from './ms-qiu';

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
    rng: mulberry32(11),
    startPlayerId,
    roles: registry,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

function askOf(engine: GameEngine, playerId: string): SkillAsk {
  const a = engine.snapshotFor(playerId).pendingAsk;
  expect(a).not.toBeNull();
  return a as unknown as SkillAsk;
}

const handOf = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).players.find((p) => p.id === id)!.handCount;

type QiuView = { piaoxian: boolean; marks: number; spent: number; danceDone: boolean };

const stateOf = (engine: GameEngine, id: string) =>
  engine.snapshotFor(id).players.find((p) => p.id === id)!.roleState as unknown as QiuView;

/** 共舞不能整除时会弹「每人多拿几张」的分配面板：这里把多出来的牌按顺序分给前面的候选 */
function finishDance(engine: GameEngine, asker: string, first: SkillAsk | null) {
  let ask = first;
  for (let i = 0; i < 8 && ask; i++) {
    if (ask.kind !== 'distribute') break;
    const targets = ask.targetCandidates ?? [];
    const alloc: Record<string, number> = {};
    for (let k = 0; k < (ask.cardCount ?? 0); k++) {
      const t = targets[k % targets.length]!;
      alloc[t] = (alloc[t] ?? 0) + 1;
    }
    const r = engine.resolveAsk(asker, { askId: ask.askId!, allocation: alloc });
    expect(r.ok).toBe(true);
    ask = r.ok ? ((r.pendingAsk ?? null) as unknown as SkillAsk | null) : null;
  }
}

/** 每轮开头的翩跹询问（谁起牌都会问）：默认选「不发动」，供不关心翩跹的用例跳过 */
function declinePiaoxian(engine: GameEngine, id = 'p1'): boolean {
  const ask = engine.snapshotFor(id).pendingAsk as unknown as SkillAsk | null;
  if (ask && ask.kind === 'confirm' && ask.prompt.includes('翩跹')) {
    expect(engine.resolveAsk(id, { askId: ask.askId!, choice: 'decline' }).ok).toBe(true);
    return true;
  }
  return false;
}

describe('秋小姐 —— 翩跹', () => {
  it('回合开始时自动询问：确认后摸 1 张进入翩跹（2026-12-07 用户定稿：只能在回合开始发动）', () => {
    const hands = { p0: [...byRank(9, 2), ...byRank(11, 3)], p1: [...byRank(10, 2), ...byRank(12, 3)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p1');
    const ask = askOf(engine, 'p1'); // 起牌前就有询问，不再是「点按钮才问」
    expect(ask.kind).toBe('confirm');
    expect(ask.prompt).toContain('翩跹');
    const before = handOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(before + 1);
    expect(stateOf(engine, 'p1').piaoxian).toBe(true);
    // 不再是按钮技：轮到自己后不能再手动发动
    expect(engine.useSkillAction('p1', { skillId: 'pian-xian' }).ok).toBe(false);
  });

  it('别人起牌时也能发动：本轮还没人出牌，秋小姐可以先摸 1 张进入翩跹（2026-12-07 m05656）', () => {
    const hands = { p0: [byRank(5, 1)[0]!, ...byRank(9, 4)], p1: [...byRank(10, 5)] };
    const engine = mkEngine(hands, { p1: msQiu }); // p0 起牌、秋小姐不是起牌者
    const ask = askOf(engine, 'p1');
    expect(ask.kind).toBe('confirm');
    expect(ask.prompt).toContain('翩跹');
    const before = handOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(before + 1);
    expect(stateOf(engine, 'p1').piaoxian).toBe(true);
    // 询问挂起期间起牌者出不了牌，她答完 p0 才能出
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
  });

  it('别人已出牌、轮到自己时不弹询问（防止看过牌再决定）', () => {
    const hands = { p0: [byRank(5, 1)[0]!, ...byRank(9, 4)], p1: [...byRank(10, 5)] };
    const engine = mkEngine(hands, { p1: msQiu });
    expect(declinePiaoxian(engine)).toBe(true); // 本轮开头问过一次（那会儿还没人出牌）
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    expect(engine.snapshotFor('p1').pendingAsk ?? null).toBeNull();
    expect(engine.useSkillAction('p1', { skillId: 'pian-xian' }).ok).toBe(false);
    expect(stateOf(engine, 'p1').piaoxian).toBe(false);
  });

  it('每轮都能发动：新一轮开头再问一次（标记跨轮保留）', () => {
    const hands = { p0: [byRank(5, 1)[0]!, ...byRank(9, 4)], p1: [byRank(6, 1)[0]!, ...byRank(10, 4)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p1');
    const a1 = askOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: a1.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(stateOf(engine, 'p1').marks).toBe(1);
    // 一圈过完 → 轮末（p1 是最后出牌者）：先把弃标记的询问放弃掉
    expect(engine.pass('p0').ok).toBe(true);
    const spend = engine.snapshotFor('p1').pendingAsk as unknown as SkillAsk | null;
    if (spend && spend.kind === 'pickTarget') {
      expect(engine.resolveAsk('p1', { askId: spend.askId!, choice: 'decline' }).ok).toBe(true);
    }
    // 新一轮开头：翩跹状态复位，但会再问一次
    expect(stateOf(engine, 'p1').piaoxian).toBe(false);
    const before = handOf(engine, 'p1');
    const a2 = askOf(engine, 'p1');
    expect(a2.kind).toBe('confirm');
    expect(engine.resolveAsk('p1', { askId: a2.askId!, choice: 'yes' }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(before + 1);
    expect(stateOf(engine, 'p1').marks).toBe(1);
  });

  it('回合开始时弃权：不摸牌、不进入翩跹', () => {
    const hands = { p0: [...byRank(9, 5)], p1: [...byRank(10, 5)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p1');
    const ask = askOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, choice: 'decline' }).ok).toBe(true);
    expect(handOf(engine, 'p1')).toBe(5);
    expect(stateOf(engine, 'p1').piaoxian).toBe(false);
  });

  it('翩跹状态下每出一次牌得 1 个「秋」标记', () => {
    const hands = { p0: [byRank(5, 1)[0]!, ...byRank(9, 4)], p1: [byRank(6, 1)[0]!, ...byRank(10, 4)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p1');
    const ask = askOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: ask.askId!, choice: 'yes' }).ok).toBe(true);
    expect(stateOf(engine, 'p1').marks).toBe(0);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(stateOf(engine, 'p1').marks).toBe(1);
  });

  it('回合结束可弃标记：选人后由系统随机重铸一张（对方不能自选）', () => {
    const hands = { p0: [byRank(5, 1)[0]!, ...byRank(9, 4)], p1: [byRank(6, 1)[0]!, ...byRank(10, 4)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p1');
    const px = askOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: px.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true); // 一圈全过 → 轮末
    const pickTarget = askOf(engine, 'p1');
    expect(pickTarget.kind).toBe('pickTarget');
    expect(pickTarget.prompt).toContain('随机');
    const p0Before = handOf(engine, 'p0');
    const toTarget = engine.resolveAsk('p1', { askId: pickTarget.askId!, targetPlayerId: 'p0' });
    expect(toTarget.ok).toBe(true);
    // 指定玩家后立即随机弃 1 摸 1：不再给目标弹「自己选弃哪张」的询问
    const p0Ask = engine.snapshotFor('p0').pendingAsk as unknown as SkillAsk | null;
    expect(p0Ask?.kind ?? null).not.toBe('pickCards');
    expect(handOf(engine, 'p0')).toBe(p0Before); // 弃 1 摸 1，张数不变
    expect(engine.snapshotFor('p1').discardCount).toBeGreaterThan(0); // 确实弃掉了一张
    expect(stateOf(engine, 'p1').marks).toBe(0);
  });

  it('轮末可以放弃：有「放弃」选项，放弃后不再问、标记留着', () => {
    const hands = { p0: [byRank(5, 1)[0]!, ...byRank(9, 4)], p1: [byRank(6, 1)[0]!, ...byRank(10, 4)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p1');
    const px = askOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: px.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const passRes = engine.pass('p0'); // 一圈全过 → 轮末
    expect(passRes.ok).toBe(true);
    const pickTarget = passRes.ok ? passRes.pendingAsk! : null;
    expect(pickTarget!.kind).toBe('pickTarget');
    expect(pickTarget!.declineAllowed).toBe(true); // 有放弃按钮
    const marksBefore = stateOf(engine, 'p1').marks;
    expect(engine.resolveAsk('p1', { askId: pickTarget!.askId!, choice: 'decline' }).ok).toBe(true);
    // 放弃后本轮不再追问弃标记；新一轮开头问的是翩跹（不是弃标记的）
    const after = engine.snapshotFor('p1').pendingAsk as unknown as SkillAsk | null;
    expect(after?.kind ?? null).not.toBe('pickTarget');
    expect(stateOf(engine, 'p1').marks).toBe(marksBefore); // 标记没用掉
  });
});

describe('秋小姐 —— 共舞', () => {
  it('亡语：任何人打光手牌都能发动，全场重分后打光的人重新拿到牌、游戏继续', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(6, 1)[0]!], // 秋小姐：只剩一张，恰好接 5
      p2: [...byRank(11, 4)],
    };
    const engine = mkEngine(hands, { p1: msQiu });
    declinePiaoxian(engine); // 本轮开头会问翩跹，这里不发动
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    const pool = handOf(engine, 'p0') + handOf(engine, 'p2');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    // 共舞不是锁定技：先问秋小姐要不要发动
    const dance = askOf(engine, 'p1');
    expect(dance.kind).toBe('confirm');
    expect(dance.prompt).toContain('共舞');
    const danced = engine.resolveAsk('p1', { askId: dance.askId!, choice: 'yes' });
    expect(danced.ok).toBe(true);
    finishDance(engine, 'p1', danced.ok ? ((danced.pendingAsk ?? null) as unknown as SkillAsk | null) : null); // 余数由秋小姐指定
    const snap = engine.snapshotFor('p0');
    // 亡语是「救场」不是「判胜」：重分后秋小姐重新拿到牌，游戏继续
    expect(snap.winnerId).toBeNull();
    expect(snap.phase).toBe('playing');
    expect(handOf(engine, 'p1')).toBeGreaterThan(0);
    const rest = handOf(engine, 'p0') + handOf(engine, 'p1') + handOf(engine, 'p2');
    expect(rest).toBe(pool + 1); // 牌守恒：三人分摊全部，另加新一轮起牌摸的 1 张
    expect(Math.abs(handOf(engine, 'p0') - handOf(engine, 'p2'))).toBeLessThanOrEqual(1);
  });

  it('别人打光手牌时也能发动亡语：给对方重新分到牌，他不算赢', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!], // 一张就打完
      p1: [...byRank(10, 3)],
    };
    const engine = mkEngine(hands, { p1: msQiu });
    declinePiaoxian(engine);
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    const dance = askOf(engine, 'p1'); // 由秋小姐决定要不要救场
    expect(dance.kind).toBe('confirm');
    expect(dance.prompt).toContain('共舞');
    const r = engine.resolveAsk('p1', { askId: dance.askId!, choice: 'yes' });
    expect(r.ok).toBe(true);
    finishDance(engine, 'p1', r.ok ? ((r.pendingAsk ?? null) as unknown as SkillAsk | null) : null);
    expect(engine.snapshotFor('p0').winnerId).toBeNull();
    expect(handOf(engine, 'p0')).toBeGreaterThan(0); // 刚打光的人又拿到牌
    expect(handOf(engine, 'p0') + handOf(engine, 'p1')).toBe(4); // 原有 3 张 + 新一轮起牌摸 1
  });

  it('共舞可以不打：选「不发动」则不重分手牌', () => {
    const hands = {
      p0: [byRank(5, 1)[0]!, ...byRank(9, 4)],
      p1: [byRank(6, 1)[0]!],
      p2: [...byRank(11, 4)],
    };
    const engine = mkEngine(hands, { p1: msQiu });
    declinePiaoxian(engine);
    expect(engine.playCards('p0', [hands.p0[0]!.id]).ok).toBe(true);
    const p0Hand = handOf(engine, 'p0');
    expect(engine.playCards('p1', [hands.p1[0]!.id]).ok).toBe(true);
    const dance = askOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: dance.askId!, choice: 'no' }).ok).toBe(true);
    expect(handOf(engine, 'p0')).toBe(p0Hand); // 没有重分
    expect(engine.snapshotFor('p0').winnerId).toBe('p1');
    expect(stateOf(engine, 'p1').danceDone).toBe(true); // 选不发动也算用掉（本局不再问）
  });

  it('共舞可以随时主动发动（不限自己回合），整局一次', () => {
    const hands = { p0: [...byRank(9, 4)], p1: [...byRank(10, 4)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p0'); // 本轮开头秋小姐会被问翩跹，先放弃
    declinePiaoxian(engine);
    const before = handOf(engine, 'p0') + handOf(engine, 'p1');
    const r = engine.useSkillAction('p1', { skillId: 'gong-wu' });
    expect(r.ok).toBe(true);
    const ask = r.ok ? r.pendingAsk : null;
    expect(ask?.kind).toBe('confirm');
    // 确认前不结算
    expect(handOf(engine, 'p0') + handOf(engine, 'p1')).toBe(before);
    expect(engine.resolveAsk('p1', { askId: ask!.askId!, choice: 'yes' }).ok).toBe(true);
    expect(handOf(engine, 'p0') + handOf(engine, 'p1')).toBe(before); // 牌守恒
    expect(Math.abs(handOf(engine, 'p0') - handOf(engine, 'p1'))).toBeLessThanOrEqual(1); // 均分
    expect(stateOf(engine, 'p1').danceDone).toBe(true);
    expect(engine.useSkillAction('p1', { skillId: 'gong-wu' }).ok).toBe(false); // 本局一次
  });

  it('主动共舞可以先不发动：选「不发动」不结算、次数还在', () => {
    const hands = { p0: [...byRank(9, 4)], p1: [...byRank(10, 4)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p0');
    declinePiaoxian(engine);
    const r = engine.useSkillAction('p1', { skillId: 'gong-wu' });
    const ask = r.ok ? r.pendingAsk : null;
    expect(engine.resolveAsk('p1', { askId: ask!.askId!, choice: 'no' }).ok).toBe(true);
    expect(handOf(engine, 'p0')).toBe(4);
    expect(handOf(engine, 'p1')).toBe(4);
    expect(stateOf(engine, 'p1').danceDone).toBe(false);
    // 之后还能再申请一次
    expect(engine.useSkillAction('p1', { skillId: 'gong-wu' }).ok).toBe(true);
  });

  it('均分不能整除时：用分配面板决定每人多拿几张（和星劫同一套）', () => {
    const hands = { p0: [...byRank(9, 5)], p1: [...byRank(10, 4)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p0');
    declinePiaoxian(engine);
    const before = handOf(engine, 'p0') + handOf(engine, 'p1');
    const r = engine.useSkillAction('p1', { skillId: 'gong-wu' });
    const ask = r.ok ? r.pendingAsk : null;
    const res1 = engine.resolveAsk('p1', { askId: ask!.askId!, choice: 'yes' });
    expect(res1.ok).toBe(true);
    // 9 张分 2 人：每人保底 4 张，多出 1 张用分配面板定给谁
    const dist = res1.ok ? res1.pendingAsk! : null;
    expect(dist!.kind).toBe('distribute');
    expect(dist!.cardCount).toBe(1);
    expect(dist!.prompt).toContain('多拿');
    expect(dist!.targetCandidates).toEqual(['p0', 'p1']);
    const res = engine.resolveAsk('p1', { askId: dist!.askId!, allocation: { p0: 1 } });
    expect(res.ok).toBe(true);
    expect(handOf(engine, 'p0')).toBe(5); // 被点名的人多 1 张
    expect(handOf(engine, 'p1')).toBe(4);
    expect(handOf(engine, 'p0') + handOf(engine, 'p1')).toBe(before); // 牌守恒
    expect(engine.snapshotFor('p1').pendingAsk ?? null).toBeNull();
  });

  it('均分不整除时放弃/超时：多出来的按顺序发掉，不卡住对局', () => {
    const hands = { p0: [...byRank(9, 5)], p1: [...byRank(10, 4)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p0');
    declinePiaoxian(engine);
    const r = engine.useSkillAction('p1', { skillId: 'gong-wu' });
    const ask = r.ok ? r.pendingAsk : null;
    expect(engine.resolveAsk('p1', { askId: ask!.askId!, choice: 'yes' }).ok).toBe(true);
    const dist = askOf(engine, 'p1');
    expect(engine.resolveAsk('p1', { askId: dist.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.snapshotFor('p1').pendingAsk ?? null).toBeNull();
    expect(handOf(engine, 'p0') + handOf(engine, 'p1')).toBe(9);
  });

  it('分配面板分错张数会原样重问（不会把牌弄丢）', () => {
    const hands = { p0: [...byRank(9, 5)], p1: [...byRank(10, 4)] };
    const engine = mkEngine(hands, { p1: msQiu }, 'p0');
    declinePiaoxian(engine);
    const before = handOf(engine, 'p0') + handOf(engine, 'p1');
    const r = engine.useSkillAction('p1', { skillId: 'gong-wu' });
    const ask = r.ok ? r.pendingAsk : null;
    const res1 = engine.resolveAsk('p1', { askId: ask!.askId!, choice: 'yes' });
    const dist = res1.ok ? res1.pendingAsk! : null;
    // 只分 0 张 → 重问
    const bad = engine.resolveAsk('p1', { askId: dist!.askId!, allocation: { p0: 0 } });
    expect(bad.ok).toBe(true);
    const again = bad.ok ? bad.pendingAsk : null;
    expect(again?.kind).toBe('distribute');
    expect(again?.prompt).toContain('只分了 0 张');
    // 分对 1 张 → 结算
    expect(engine.resolveAsk('p1', { askId: again!.askId!, allocation: { p1: 1 } }).ok).toBe(true);
    expect(handOf(engine, 'p0') + handOf(engine, 'p1')).toBe(before);
    expect(handOf(engine, 'p1')).toBe(5);
  });
});
