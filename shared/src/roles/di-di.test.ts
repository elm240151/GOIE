import { describe, expect, it } from 'vitest';
import { JOKER_BIG, JOKER_SMALL, RANK_2, RANK_3, type Card, type CardRank, type Suit } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import diDi from './di-di';
import shenNv from './shen-nv';
import type { RoleDef, RoleRegistry } from './types';
import xinJian from './xin-jian';
import yyXue from './yy-xue';

const deck = buildDeck(3);
function pickCard(rank: CardRank, suit?: Suit, skip = 0): Card {
  const list = deck.filter((c) => c.rank === rank && (suit === undefined || c.suit === suit));
  const card = list[skip];
  if (!card) throw new Error(`missing card rank=${rank} suit=${suit} skip=${skip}`);
  return card;
}

function mkEngine(
  hands: Record<string, Card[]>,
  roles: Record<string, RoleDef>,
  startPlayerId = 'p0',
  seed = 77,
): GameEngine {
  const players: EnginePlayer[] = Object.keys(hands).map((id, i) => ({
    id,
    name: `玩家${i}`,
    roleId: roles[id]?.id ?? '',
  }));
  const registry: RoleRegistry = new Map(Object.values(roles).map((r) => [r.id, r]));
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(seed),
    startPlayerId,
    roles: registry,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

function totalCards(engine: GameEngine): number {
  const anyE = engine as unknown as {
    hands: Map<string, Card[]>;
    deck: Card[];
    discarded: Card[];
    privateDeck: Card[];
    privateDiscard: Card[];
    tableCombo: { cards: Card[] } | null;
    tableSide: Card[];
    revealedPool: Card[];
    stagedDiscards: { cards: Card[] }[];
    boardCards: Map<string, Card[]>;
    smokeMarks: Map<string, Card[]>;
    held: Map<string, { cards: Card[] }[]>;
    peekPools: Map<string, Card[]>;
  };
  let n =
    anyE.deck.length +
    anyE.discarded.length +
    anyE.privateDeck.length +
    anyE.privateDiscard.length +
    anyE.tableSide.length +
    anyE.revealedPool.length +
    anyE.stagedDiscards.reduce((s, e) => s + e.cards.length, 0);
  if (anyE.tableCombo) n += anyE.tableCombo.cards.filter((c) => c.id >= 0).length;
  for (const h of anyE.hands.values()) n += h.length;
  for (const b of anyE.boardCards.values()) n += b.length;
  for (const s of anyE.smokeMarks.values()) n += s.length;
  for (const gs of anyE.held.values()) for (const g of gs) n += g.cards.length;
  for (const p of anyE.peekPools.values()) n += p.length;
  return n;
}

describe('狄唙 —— 【现充】', () => {
  it('正序可用恰好大一级的单牌或单 2 接对子（不含对 2 与对王），接完桌面按单牌继续，留 2 照常生效', () => {
    const p0Hand = [pickCard(5, 0), pickCard(5, 1), pickCard(7, 0), pickCard(RANK_2, 0), pickCard(RANK_2, 1)]; // 对手
    const p1Hand = [pickCard(6, 0), pickCard(8, 0), pickCard(RANK_2, 2), pickCard(9, 0)]; // 狄唙
    const e = mkEngine({ p0: p0Hand, p1: p1Hand }, { p1: diDi }, 'p0');

    // p0 出对 5
    expect(e.playCards('p0', [p0Hand[0]!.id, p0Hand[1]!.id]).ok).toBe(true);
    // 狄唙不能用单 8 跨级接对 5
    expect(e.playCards('p1', [p1Hand[1]!.id]).ok).toBe(false);
    // 狄唙用单 6 接对 5 → 成功，桌面变为单 6
    expect(e.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(e.snapshotFor('p0').table?.type).toBe('single');
    expect(e.snapshotFor('p0').table?.rank).toBe(6);
    // p0 照常用单 7 接单 6
    expect(e.playCards('p0', [p0Hand[2]!.id]).ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    // 新回合前跳过【嘉宾】
    const jb1 = e.currentAsk('p1');
    if (jb1) expect(e.resolveAsk('p1', { askId: jb1.askId!, choice: 'decline' }).ok).toBe(true);

    // 下一轮 p0 出对 2 → 狄唙不能用单 2 接对 2
    expect(e.playCards('p0', [p0Hand[3]!.id, p0Hand[4]!.id]).ok).toBe(true);
    expect(e.playCards('p1', [p1Hand[2]!.id]).ok).toBe(false);
    expect(totalCards(e)).toBe(162);

    // 单 2 可压任意非 2 对子，但只剩最后一张单 2 受留 2 限制不能收尾
    const a0 = [pickCard(5, 2), pickCard(5, 3), pickCard(10, 0)];
    const a1 = [pickCard(RANK_2, 3), pickCard(11, 0)];
    const e2 = mkEngine({ p0: a0, p1: a1 }, { p1: diDi }, 'p0');
    expect(e2.playCards('p0', [a0[0]!.id, a0[1]!.id]).ok).toBe(true);
    expect(e2.playCards('p1', [a1[0]!.id]).ok).toBe(true); // 留 11 在手，单 2 压对 5 成功

    const b0 = [pickCard(5, 0, 1), pickCard(5, 1, 1), pickCard(10, 1)];
    const b1 = [pickCard(RANK_2, 0, 1)]; // 狄唙只剩最后 1 张 2
    const e3 = mkEngine({ p0: b0, p1: b1 }, { p1: diDi }, 'p0');
    expect(e3.playCards('p0', [b0[0]!.id, b0[1]!.id]).ok).toBe(true);
    expect(e3.playCards('p1', [b1[0]!.id]).ok).toBe(false); // 留 2 禁收尾
    expect(totalCards(e3)).toBe(162);
  });

  it('【嘉宾】回溯进入倒序后，【现充】镜像生效：单 4 接对 5、单 3 接任意非 3 对子', () => {
    const p0Hand = [pickCard(5, 0), pickCard(5, 1), pickCard(10, 0)];
    const p1Hand = [pickCard(4, 0), pickCard(RANK_3, 0), pickCard(12, 0)];
    const e = mkEngine({ p0: p0Hand, p1: p1Hand }, { p1: diDi }, 'p0');

    // 先打完第 1 轮（p0 出 10，p1 过）→ 轮末发动【嘉宾】回溯到本轮初并反转成倒序
    expect(e.playCards('p0', [p0Hand[2]!.id]).ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    const jb = e.currentAsk('p1')!;
    expect(jb.prompt).toContain('嘉宾');
    expect(e.resolveAsk('p1', { askId: jb.askId!, choice: 'yes' }).ok).toBe(true);
    expect(e.snapshotFor('p0').orderReversed).toBe(true);

    // 倒序下 p0 出对 5 → 狄唙可用单 4 接对 5
    expect(e.playCards('p0', [p0Hand[0]!.id, p0Hand[1]!.id]).ok).toBe(true);
    expect(e.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    expect(e.snapshotFor('p0').table?.type).toBe('single');
    expect(e.snapshotFor('p0').table?.rank).toBe(4);
    expect(totalCards(e)).toBe(162);
  });
});

describe('狄唙 —— 【德育】虚拟贴牌与亡语', () => {
  it('贴牌留在自己手牌内、可随时收回或打出清标记；对手出同花色抽走并摸 2；遇神女无花色不触发', () => {
    const p0Hand = [pickCard(7, 1), pickCard(9, 0)]; // 狄唙：♥7、♠9
    const p1Hand = [pickCard(4, 1), pickCard(10, 0), pickCard(11, 0)]; // p1：♥4（触发 ♥7）、♠10、♠J
    const p2Hand = [pickCard(5, 1), pickCard(12, 0)]; // p2：神女
    const e = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p0: diDi, p2: shenNv }, 'p0');
    // 神女选身份
    const snAsk = e.currentAsk('p2')!;
    expect(e.resolveAsk('p2', { askId: snAsk.askId!, choice: '女王（女性）' }).ok).toBe(true);

    // 狄唙发动【德育】指定 p1 → 摸 1 张（手牌变 3）→ 选 ♥7 贴到 p1 面前
    expect(e.useSkillAction('p0', { skillId: 'de-yu' }).ok).toBe(true);
    const tAsk = e.currentAsk('p0')!;
    expect(tAsk.kind).toBe('pickTarget');
    expect(e.resolveAsk('p0', { askId: tAsk.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    const cAsk = e.currentAsk('p0')!;
    expect(cAsk.kind).toBe('pickCards');
    expect(e.resolveAsk('p0', { askId: cAsk.askId!, cardIds: [p0Hand[0]!.id] }).ok).toBe(true);

    // 虚拟贴牌：♥7 仍在狄唙手牌里（3 张），同时公开挂在 snap.deYuMarks
    const snap1 = e.snapshotFor('p0');
    expect(snap1.players.find((p) => p.id === 'p0')!.hand!.some((c) => c.id === p0Hand[0]!.id)).toBe(true);
    expect(snap1.deYuMarks).toHaveLength(1);
    expect(snap1.deYuMarks![0]!.targetId).toBe('p1');
    expect(snap1.deYuMarks![0]!.card.id).toBe(p0Hand[0]!.id);
    expect(totalCards(e)).toBe(162);

    // 狄唙先随便出 ♠9，轮到 p1
    expect(e.playCards('p0', [p0Hand[1]!.id]).ok).toBe(true);
    // p1 过 → p2 过 → 轮末拒绝【嘉宾】进入新轮由 p0 摸牌起牌 → p0 主动收回标记再测试打出清标记
    expect(e.pass('p1').ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);
    const jb = e.currentAsk('p0')!;
    expect(e.resolveAsk('p0', { askId: jb.askId!, choice: 'decline' }).ok).toBe(true);

    // 随时点【收回德育】→ 虚拟标记清除，♥7 仍在手牌中
    expect(e.useSkillAction('p0', { skillId: 'de-yu' }).ok).toBe(true);
    expect(e.snapshotFor('p0').deYuMarks).toBeUndefined();
    expect(e.snapshotFor('p0').players.find((p) => p.id === 'p0')!.hand!.some((c) => c.id === p0Hand[0]!.id)).toBe(true);

    // 本轮重新贴 ♥7 到神女 p2 面前，再由自己直接打出 ♥7 → 标记自动消失
    expect(e.useSkillAction('p0', { skillId: 'de-yu' }).ok).toBe(true);
    const tAsk2 = e.currentAsk('p0')!;
    expect(e.resolveAsk('p0', { askId: tAsk2.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    const cAsk2 = e.currentAsk('p0')!;
    expect(e.resolveAsk('p0', { askId: cAsk2.askId!, cardIds: [p0Hand[0]!.id] }).ok).toBe(true);
    expect(e.snapshotFor('p0').deYuMarks).toHaveLength(1);
    expect(e.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(e.snapshotFor('p0').deYuMarks).toBeUndefined();
    expect(totalCards(e)).toBe(162);

    // 单独验证：贴 ♥7 给 p1，p1 打出 ♥4 → 触发【德育】，♥7 从狄唙手牌转入 p1，狄唙摸 2 张
    const d0 = [pickCard(7, 1, 1), pickCard(3, 0, 1)];
    const d1 = [pickCard(4, 1, 1), pickCard(12, 0, 1)];
    const eTrig = mkEngine({ p0: d0, p1: d1 }, { p0: diDi }, 'p0');
    expect(eTrig.useSkillAction('p0', { skillId: 'de-yu' }).ok).toBe(true);
    expect(eTrig.resolveAsk('p0', { askId: eTrig.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    expect(eTrig.resolveAsk('p0', { askId: eTrig.currentAsk('p0')!.askId!, cardIds: [d0[0]!.id] }).ok).toBe(true);
    const p0BeforeTrig = eTrig.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount; // 3
    expect(eTrig.playCards('p0', [d0[1]!.id]).ok).toBe(true); // 狄唙出 ♠3（剩 2 张含 ♥7）
    expect(eTrig.playCards('p1', [d1[0]!.id]).ok).toBe(true); // p1 打 ♥4 接 ♠3 → 触发德育！
    const p0After = eTrig.snapshotFor('p0').players.find((p) => p.id === 'p0')!.hand!;
    const p1After = eTrig.snapshotFor('p1').players.find((p) => p.id === 'p1')!.hand!;
    expect(p0After.some((c) => c.id === d0[0]!.id)).toBe(false);
    expect(p0After).toHaveLength(p0BeforeTrig - 1 - 1 + 2); // -出♠3 -给♥7 +摸2 = 3
    expect(p1After.some((c) => c.id === d0[0]!.id)).toBe(true);
    expect(p1After).toHaveLength(2); // 剩 ♠Q + 拿走 ♥7
    expect(eTrig.snapshotFor('p0').deYuMarks).toBeUndefined();
    expect(totalCards(eTrig)).toBe(162);

    // 单独验证：贴 ♥7 给神女，神女出 ♥4（玉律无花色）不触发【德育】
    const s0 = [pickCard(7, 1, 2), pickCard(3, 0, 2)];
    const s1 = [pickCard(4, 1, 2), pickCard(12, 0, 2)];
    const eShen = mkEngine({ p0: s0, p1: s1 }, { p0: diDi, p1: shenNv }, 'p0');
    expect(eShen.resolveAsk('p1', { askId: eShen.currentAsk('p1')!.askId!, choice: '女王（女性）' }).ok).toBe(true);
    expect(eShen.useSkillAction('p0', { skillId: 'de-yu' }).ok).toBe(true);
    expect(eShen.resolveAsk('p0', { askId: eShen.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    expect(eShen.resolveAsk('p0', { askId: eShen.currentAsk('p0')!.askId!, cardIds: [s0[0]!.id] }).ok).toBe(true);
    expect(eShen.playCards('p0', [s0[1]!.id]).ok).toBe(true);
    expect(eShen.playCards('p1', [s1[0]!.id]).ok).toBe(true);
    // 跳过金玉良言
    const ly = eShen.currentAsk('p1');
    if (ly) expect(eShen.resolveAsk('p1', { askId: ly.askId!, choice: 'decline' }).ok).toBe(true);
    // 标记未触发、仍在狄唙手中
    expect(eShen.snapshotFor('p0').deYuMarks).toHaveLength(1);
    expect(totalCards(eShen)).toBe(162);
  });

  it('嘉宾用完后：非同时出完选摸 0 张且交出最后一张直接获胜；对方打光同花色触发亡语拦胜且不可选 0 张', () => {
    // 场景 1：非同时出完，狄唙嘉宾已用完，只剩贴牌 ♥7 → 对手出 ♥4 拿走 ♥7 → 狄唙选摸 0 张归零直接获胜！
    const p0Hand = [pickCard(7, 1), pickCard(3, 0)];
    const p1Hand = [pickCard(4, 1), pickCard(10, 0)];
    const e1 = mkEngine({ p0: p0Hand, p1: p1Hand }, { p0: diDi }, 'p0');
    // 手动将嘉宾次数置为已用完，并直接用内部门面给 p1 贴上 ♥7，保留 [♥7, ♠3]
    const st1 = (e1 as unknown as { roleStates: Map<string, { jiaBinUsed: number; hasActiveDeYu: boolean }> }).roleStates.get('p0')!;
    st1.jiaBinUsed = 2;
    (e1 as unknown as { setDeYuMark: (o: string, t: string, id: number) => boolean }).setDeYuMark('p0', 'p1', p0Hand[0]!.id);
    // 狄唙打出 ♠3（剩最后 1 张 ♥7），p1 打出 ♥4（p1 仍剩 ♠10，非同时出完）
    expect(e1.playCards('p0', [p0Hand[1]!.id]).ok).toBe(true);
    expect(e1.playCards('p1', [p1Hand[0]!.id]).ok).toBe(true);
    const drawAsk1 = e1.currentAsk('p0')!;
    expect(drawAsk1.kind).toBe('choice');
    expect(drawAsk1.options).toEqual(['摸 0 张', '摸 1 张', '摸 2 张']);
    expect(e1.resolveAsk('p0', { askId: drawAsk1.askId!, choice: '摸 0 张' }).ok).toBe(true);
    expect(e1.isFinished).toBe(true);
    expect(e1.snapshotFor('p0').winnerId).toBe('p0');
    expect(totalCards(e1)).toBe(162);

    // 场景 2：亡语！对手 p1 只剩 ♥4 打光最后一手 → 触发【德育·亡语】令 p1 摸回 ♥7 阻止 p1 获胜，且嘉宾已用完时狄唙不能选 0 张！
    const q0Hand = [pickCard(7, 1, 1), pickCard(3, 0, 1)];
    const q1Hand = [pickCard(4, 1, 1)]; // p1 最后一张 ♥4
    const e2 = mkEngine({ p0: q0Hand, p1: q1Hand }, { p0: diDi }, 'p0');
    const st2 = (e2 as unknown as { roleStates: Map<string, { jiaBinUsed: number; hasActiveDeYu: boolean }> }).roleStates.get('p0')!;
    st2.jiaBinUsed = 2;
    (e2 as unknown as { setDeYuMark: (o: string, t: string, id: number) => boolean }).setDeYuMark('p0', 'p1', q0Hand[0]!.id);
    expect(e2.playCards('p0', [q0Hand[1]!.id]).ok).toBe(true); // 狄唙出 ♠3（剩最后 1 张 ♥7）
    expect(e2.playCards('p1', [q1Hand[0]!.id]).ok).toBe(true); // p1 打光最后 1 张 ♥4！
    expect(e2.isFinished).toBe(false); // 亡语拦截了 p1 获胜！
    const drawAsk2 = e2.currentAsk('p0')!;
    expect(drawAsk2.kind).toBe('choice');
    expect(drawAsk2.options).toEqual(['摸 1 张', '摸 2 张']); // 禁止选 0 张！
    expect(e2.resolveAsk('p0', { askId: drawAsk2.askId!, choice: '摸 1 张' }).ok).toBe(true);
    expect(e2.isFinished).toBe(false);
    expect(e2.snapshotFor('p1').players.find((p) => p.id === 'p1')!.hand!.some((c) => c.id === q0Hand[0]!.id)).toBe(true);
    expect(e2.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(1);
    expect(totalCards(e2)).toBe(162);
  });

  it('【德育】指向辛歼时先过【障目】门控：猜错不消耗次数也不白摸牌；王按对狄唙最有利花色触发', () => {
    const p0Hand = [pickCard(JOKER_BIG), pickCard(3, 0)]; // 大王(♥♦)
    const p1Hand = [pickCard(4, 3), pickCard(10, 0)]; // 辛歼：♦4
    const e = mkEngine({ p0: p0Hand, p1: p1Hand }, { p0: diDi, p1: xinJian }, 'p0');

    expect(e.useSkillAction('p0', { skillId: 'de-yu' }).ok).toBe(true);
    expect(e.resolveAsk('p0', { askId: e.currentAsk('p0')!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);
    const guess = e.currentAsk('p0')!;
    expect(guess.kind).toBe('guess');
    expect(e.resolveAsk('p0', { askId: guess.askId!, guess: 19 }).ok).toBe(true); // 猜错
    // 未消耗次数、未白摸牌
    expect(e.snapshotFor('p0').players.find((p) => p.id === 'p0')!.handCount).toBe(2);
    expect(totalCards(e)).toBe(216);

    // 单独验证：贴大王(♥♦)给 p1，p1 打 ♦4 → 大王取有利花色 ♦ 触发【德育】
    const j0 = [pickCard(JOKER_BIG, undefined, 1), pickCard(3, 0, 1)];
    const j1 = [pickCard(4, 3, 1), pickCard(10, 0, 1)];
    const eJ = mkEngine({ p0: j0, p1: j1 }, { p0: diDi }, 'p0');
    (eJ as unknown as { setDeYuMark: (o: string, t: string, id: number) => boolean }).setDeYuMark('p0', 'p1', j0[0]!.id);
    expect(eJ.playCards('p0', [j0[1]!.id]).ok).toBe(true);
    expect(eJ.playCards('p1', [j1[0]!.id]).ok).toBe(true);
    expect(eJ.snapshotFor('p1').players.find((p) => p.id === 'p1')!.hand!.some((c) => c.id === j0[0]!.id)).toBe(true);
    expect(totalCards(eJ)).toBe(162);
  });
});

describe('狄唙 —— 【嘉宾】真时间倒流', () => {
  it('第 2 轮轮末回溯：连同轮初摸牌与牌堆顺序一并倒流、复活本轮被淘汰玩家、反转牌序，且永久扣除嘉宾次数与守恒 162', () => {
    // 3 人局：p0=白板, p1=雪灾, p2=狄唙
    const p0Hand = [pickCard(5, 0), pickCard(RANK_2, 0), pickCard(9, 0)];
    const p1Hand = [pickCard(10, 0), pickCard(11, 0)];
    const p2Hand = [pickCard(6, 0), pickCard(12, 0)];
    const e = mkEngine({ p0: p0Hand, p1: p1Hand, p2: p2Hand }, { p1: yyXue, p2: diDi }, 'p0');

    // 第 1 轮：p0 出 ♠5 → p1 过、p2 过 → 轮末狄唙拒绝【嘉宾】 → 进入第 2 轮（p0 摸牌堆顶那张牌）
    expect(e.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);
    const jbR1 = e.currentAsk('p2')!;
    expect(e.resolveAsk('p2', { askId: jbR1.askId!, choice: 'decline' }).ok).toBe(true);

    // 记录第 2 轮开始时 p0 摸到的那张牌，以及牌堆顶
    const p0Round2Hand = e.snapshotFor('p0').players.find((p) => p.id === 'p0')!.hand!;
    expect(p0Round2Hand).toHaveLength(3);
    const drawnCardId = p0Round2Hand.find((c) => !p0Hand.some((orig) => orig.id === c.id))!.id;
    const roundSeqBefore = e.snapshotFor('p0').roundSeq!;

    // 强制牌堆顶为 ♥8，让雪灾在第 2 轮用【巨石】淘汰 p0
    const deckArr = (e as unknown as { deck: Card[] }).deck;
    const heart8 = deckArr.find((c) => c.suit === 1 && c.rank === 8)!;
    deckArr.splice(deckArr.indexOf(heart8), 1);
    deckArr.push(heart8);

    // 第 2 轮 p0 出 ♠2 → 雪灾【巨石】声明 ♥ 命中，淘汰 p0！随后雪灾摸 1 张夺权起新轮？
    // 等等：为测试轮末回溯，先让 p0 出 ♠9、全员过结束第 2 轮，再另测淘汰复活！
    // 改为在本次测试中直接让 p0 在第 2 轮打出一手后因超上限/巨石被淘汰（或先测回溯重摸同一张牌与复活）
    expect(e.playCards('p0', [p0Hand[2]!.id]).ok).toBe(true); // p0 出 ♠9
    expect(e.pass('p1').ok).toBe(true); // 轮到 p2
    // 模拟本轮中途 p1 被淘汰（如技能淘汰），然后 p2 过结束第 2 轮
    (e as unknown as { eliminate: (id: string, reason: string) => void }).eliminate('p1', '测试淘汰');
    expect(e.snapshotFor('p0').players.find((p) => p.id === 'p1')!.eliminated).toBe(true);
    expect(e.pass('p2').ok).toBe(true);

    // 第 2 轮结束：狄唙发动【嘉宾】真时间倒流！
    const jbR2 = e.currentAsk('p2')!;
    expect(jbR2.prompt).toContain('嘉宾');
    expect(e.resolveAsk('p2', { askId: jbR2.askId!, choice: 'yes' }).ok).toBe(true);

    const afterRewind = e.snapshotFor('p0');
    // 1. 被本轮淘汰的 p1 成功复活！
    expect(afterRewind.players.find((p) => p.id === 'p1')!.eliminated).toBe(false);
    expect(afterRewind.players.find((p) => p.id === 'p1')!.handCount).toBe(2);
    // 2. 真时间倒流保持同一副牌堆顺序：p0 再次摸到完全相同的那张牌，且 ♠9 回到 p0 手中！
    const p0RewoundHand = afterRewind.players.find((p) => p.id === 'p0')!.hand!;
    expect(p0RewoundHand).toHaveLength(3);
    expect(p0RewoundHand.some((c) => c.id === drawnCardId)).toBe(true);
    expect(p0RewoundHand.some((c) => c.id === p0Hand[2]!.id)).toBe(true);
    // 3. 本回合牌序切换为倒序，roundSeq 递增
    expect(afterRewind.orderReversed).toBe(true);
    expect(afterRewind.roundSeq!).toBeGreaterThan(roundSeqBefore);
    // 4. 狄唙【嘉宾】已消耗 1 次（3 人局剩 2 次），未随回溯恢复
    const diDiState = afterRewind.players.find((p) => p.id === 'p2')!.roleState as { jiaBinUsed: number };
    expect(diDiState.jiaBinUsed).toBe(1);
    expect(totalCards(e)).toBe(162);

    // 同一轮再次发动【嘉宾】：牌序从倒序翻回正序，已用次数增至 2
    expect(e.playCards('p0', [p0Hand[2]!.id]).ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);
    const jbR2Again = e.currentAsk('p2')!;
    expect(jbR2Again.prompt).toContain('剩 2 次');
    expect(e.resolveAsk('p2', { askId: jbR2Again.askId!, choice: 'yes' }).ok).toBe(true);
    expect(e.snapshotFor('p0').orderReversed).toBe(false);
    expect((e.snapshotFor('p0').players.find((p) => p.id === 'p2')!.roleState as { jiaBinUsed: number }).jiaBinUsed).toBe(2);
    expect(totalCards(e)).toBe(162);
  });

  it('【嘉宾】非亡语：对手打光最后一手直接获胜，不弹【嘉宾】回溯', () => {
    const p0Hand = [pickCard(5, 0)];
    const p1Hand = [pickCard(7, 0), pickCard(8, 0)];
    const e = mkEngine({ p0: p0Hand, p1: p1Hand }, { p1: diDi }, 'p0');
    expect(e.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(e.isFinished).toBe(true);
    expect(e.snapshotFor('p0').winnerId).toBe('p0');
    expect(e.currentAsk('p1')).toBeNull();
    expect(totalCards(e)).toBe(162);
  });

  it('【嘉宾】限制每局 X 次（2 人局最多 2 次，用尽后不再询问）', () => {
    const p0Hand = [pickCard(5, 0), pickCard(9, 0), pickCard(JOKER_SMALL)];
    const p1Hand = [pickCard(7, 0), pickCard(8, 0)];
    const e = mkEngine({ p0: p0Hand, p1: p1Hand }, { p1: diDi }, 'p0');

    // 第 1 次发动
    expect(e.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect(e.resolveAsk('p1', { askId: e.currentAsk('p1')!.askId!, choice: 'yes' }).ok).toBe(true);
    // 第 2 次发动
    expect(e.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect(e.resolveAsk('p1', { askId: e.currentAsk('p1')!.askId!, choice: 'yes' }).ok).toBe(true);
    // 第 3 次轮末：次数已耗尽（2/2），不再询问直接进下一轮
    expect(e.playCards('p0', [p0Hand[0]!.id]).ok).toBe(true);
    expect(e.pass('p1').ok).toBe(true);
    expect(e.currentAsk('p1')).toBeNull();
    expect(totalCards(e)).toBe(162);
  });
});
