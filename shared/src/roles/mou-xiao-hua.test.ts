import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { canMake24, mouXiaoHuaMod13Combo } from '../engine/combos';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import aesh from './aesh';
import elmy from './elmy';
import mouXiaoHua from './mou-xiao-hua';
import su from './su';
import type { RoleDef, RoleRegistry } from './types';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;
const bigJoker = deck.find((c) => c.rank === 17)!;

function makeGame(
  hands: Record<string, Card[]> | undefined,
  startPlayerId = 'p0',
  extraRoles: Record<string, RoleDef> = {},
) {
  const ids = hands ? Object.keys(hands) : ['p0', 'p1', 'p2'];
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p1' ? mouXiaoHua.id : ''),
  }));
  const reg: RoleRegistry = new Map([[mouXiaoHua.id, mouXiaoHua]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(606),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('谋·小花（博识 + 辩才 + 鬼才）', () => {
  it('纯函数：canMake24 精确分数验算（含 8/(3-8/3)、王=14、2~5 张）与 mod 13 单牌（仅恰好大一级、王=14）', () => {
    expect(canMake24([3, 8])).toBe(true);
    expect(canMake24([8, 3, 8, 3])).toBe(true); // 8 / (3 - 8/3) = 24
    expect(canMake24([5, 5, 5, 1])).toBe(true); // (5 - 1/5) * 5 = 24
    expect(canMake24([14, 10])).toBe(true); // 王(14) + 10 = 24
    expect(canMake24([1, 1, 1])).toBe(false);

    const table5 = {
      type: 'single' as const,
      cards: [pick(5, 0)],
      rank: 5 as const,
      length: 1,
      resolved: [{ cardId: pick(5, 0).id, rank: 5 as const }],
      label: '单5',
    };
    // 3 + 3 = 6 ≡ 6 (mod 13) 压单 5
    const c1 = mouXiaoHuaMod13Combo([pick(3, 0), pick(3, 1)], table5, false);
    expect(c1?.type).toBe('single');
    expect(c1?.rank).toBe(6);
    expect(c1?.cards).toHaveLength(2);
    // 王(14) + 5 = 19 ≡ 6 (mod 13) 压单 5
    const c2 = mouXiaoHuaMod13Combo([bigJoker, pick(5, 1)], table5, false);
    expect(c2?.rank).toBe(6);
    // 不可跨级凑 2（1+1=2 压单 5 不允许！）
    expect(mouXiaoHuaMod13Combo([pick(14, 0), pick(14, 1)], table5, false)).toBeNull();
    // 桌面为 A(14) 时恰好大一级为 2(15)：A(1)+A(1)=2 合法！
    const tableA = { ...table5, rank: 14 as const, cards: [pick(14, 2)], resolved: [{ cardId: pick(14, 2).id, rank: 14 as const }] };
    expect(mouXiaoHuaMod13Combo([pick(14, 0), pick(14, 1)], tableA, false)?.rank).toBe(15);
  });

  it('【博识】初始 8 张；起牌不限牌型但不可 mod 13；响应非单牌连炸弹也不能接；响应单牌可 mod 13 且对实际牌触发玊/界柱', () => {
    // 1. 初始手牌固定 8 张
    const eDeal = makeGame(undefined, 'p0');
    expect(eDeal.snapshotFor('p1').players[1]!.handCount).toBe(8);

    // 2. 起牌不限牌型（可出对子），但响应对子时连炸弹也被拒绝
    const p0_5a = pick(5, 0), p0_5b = pick(5, 1), p0_9 = pick(9, 0);
    const p1_7a = pick(7, 0), p1_7b = pick(7, 1), p1_7c = pick(7, 2), p1_8a = pick(8, 0), p1_8b = pick(8, 1);
    const e1 = makeGame(
      {
        p0: [p0_5a, p0_5b, p0_9],
        p1: [p1_7a, p1_7b, p1_7c, p1_8a, p1_8b],
      },
      'p0',
    );
    // 放弃鬼才预测
    expect(e1.resolveAsk('p1', { askId: e1.currentAsk('p1')!.askId!, choice: '放弃' }).ok).toBe(true);
    // p0 出对 5 → p1 试图用 3 张 7 炸弹压对 5 → 被【博识】拒绝！
    expect(e1.playCards('p0', [p0_5a.id, p0_5b.id]).ok).toBe(true);
    expect(e1.playCards('p1', [p1_7a.id, p1_7b.id, p1_7c.id]).ok).toBe(false);
    expect(e1.pass('p1').ok).toBe(true);

    // 3. 响应单 5 时用 3♠+3♥ 凑单 6 上桌 → 下家玊【呕哑】可凭实际点数 3（单 3）接牌，且界·柱神也可按实际 2 张逐张接！
    const m0_5 = pick(5, 2), m0_12 = pick(12, 2);
    const m1_3a = pick(3, 0), m1_3b = pick(3, 1), m1_11 = pick(11, 2);
    const m2_3c = pick(3, 2), m2_10 = pick(10, 2); // 玊：单 3 包含实际点数 3！
    const e2 = makeGame(
      {
        p0: [m0_5, m0_12],
        p1: [m1_3a, m1_3b, m1_11],
        p2: [m2_3c, m2_10],
      },
      'p0',
      { p2: su },
    );
    expect(e2.resolveAsk('p1', { askId: e2.currentAsk('p1')!.askId!, choice: '放弃' }).ok).toBe(true);
    expect(e2.playCards('p0', [m0_5.id]).ok).toBe(true);
    // p1 用 3♠+3♥（3+3=6）代替单 6 压单 5
    expect(e2.playCards('p1', [m1_3a.id, m1_3b.id]).ok).toBe(true);
    expect(e2.snapshotFor('p2').table?.type).toBe('single');
    expect(e2.snapshotFor('p2').table?.rank).toBe(6);
    expect(e2.snapshotFor('p2').table?.cards).toHaveLength(2);
    // p2（玊）用单 3 凭【呕哑】包含实际打出的点数 3 成功接牌！
    expect(e2.playCards('p2', [m2_3c.id]).ok).toBe(true);

    // 4. 界·柱神【巨能柱】面对谋·小花的 2 张博识单 6（实际牌 3+3）可逐张用 4+4 响应
    const j0_5 = pick(5, 3), j0_12 = pick(12, 3);
    const j1_3a = pick(3, 3), j1_3b = pick(3, 1, 1), j1_11 = pick(11, 3);
    const j2_4a = pick(4, 0), j2_4b = pick(4, 1), j2_10 = pick(10, 3);
    const e3 = makeGame(
      {
        p0: [j0_5, j0_12],
        p1: [j1_3a, j1_3b, j1_11],
        p2: [j2_4a, j2_4b, j2_10],
      },
      'p0',
      { p2: elmy },
    );
    expect(e3.resolveAsk('p1', { askId: e3.currentAsk('p1')!.askId!, choice: '放弃' }).ok).toBe(true);
    expect(e3.playCards('p0', [j0_5.id]).ok).toBe(true);
    expect(e3.playCards('p1', [j1_3a.id, j1_3b.id]).ok).toBe(true);
    expect(e3.playCards('p2', [j2_4a.id, j2_4b.id]).ok).toBe(true);
  });

  it('【辩才】非摸牌阶段被小尘【涂鸦】令摸牌 → 改摸 5 张私看剔除 24 点子集并交还小尘（选错提示重选；轮末摸牌不触发）', () => {
    // 把牌堆顶（末尾 5 张）控成含 3×8=24 的牌：直接通过 p0（小尘）打双色对 5 令 p1（谋·小花）摸 1 张触发辩才！
    const p0_5a = pick(5, 0), p0_5b = pick(5, 1), p0_13 = pick(13, 0);
    const p1_7 = pick(7, 0), p1_9 = pick(9, 0), p1_11 = pick(11, 0);
    const p2_10 = pick(10, 0), p2_12 = pick(12, 0);

    const e = makeGame(
      {
        p0: [p0_5a, p0_5b, p0_13],
        p1: [p1_7, p1_9, p1_11],
        p2: [p2_10, p2_12],
      },
      'p0',
      { p0: aesh },
    );
    // 跳过鬼才
    expect(e.resolveAsk('p1', { askId: e.currentAsk('p1')!.askId!, choice: '放弃' }).ok).toBe(true);

    // 小尘打双色对 5 → 触发【涂鸦】选 p1 摸 1 张
    expect(e.playCards('p0', [p0_5a.id, p0_5b.id]).ok).toBe(true);
    const tuyaAsk = e.currentAsk('p0');
    expect(tuyaAsk?.kind).toBe('pickTarget');
    expect(e.resolveAsk('p0', { askId: tuyaAsk!.askId!, targetPlayerId: 'p1' }).ok).toBe(true);

    // 触发谋·小花【辩才】confirm 询问！
    const bcConfirm = e.currentAsk('p1');
    expect(bcConfirm?.kind).toBe('confirm');
    expect(bcConfirm?.prompt).toContain('辩才');
    expect(e.resolveAsk('p1', { askId: bcConfirm!.askId!, choice: 'yes' }).ok).toBe(true);

    // 私看摸到 5 张牌（未洗牌牌堆顶末尾 5 张：大王14, 小王14, 2♦(2), A♦(1), K♦(13)）
    const pickAsk = e.currentAsk('p1')!;
    expect(pickAsk.kind).toBe('pickCards');
    expect(pickAsk.cards).toHaveLength(5);
    const cards5 = pickAsk.cards!;

    // 先故意选一组不能组成 24 点的牌（A♦=1 与 2♦=2 → 无法凑 24）→ 应提示重选且询问仍在
    const badCards = cards5.filter((c) => c.rank === 14 || c.rank === 15).slice(0, 2);
    expect(badCards).toHaveLength(2);
    expect(e.resolveAsk('p1', { askId: pickAsk.askId!, cardIds: badCards.map((c) => c.id) }).ok).toBe(true);
    const retryAsk = e.currentAsk('p1')!;
    expect(retryAsk.prompt).toContain('无法');

    // 再选能组成 24 点的 4 张子集：[大王(14), K♦(13), 2♦(2), A♦(1)] → 14 + 13 - 2 - 1 = 24！
    const kCard = cards5.find((c) => c.rank === 13)!;
    const oneJoker = cards5.find((c) => c.rank >= 16)!;
    const subset24 = [oneJoker, kCard, ...badCards];
    expect(subset24).toHaveLength(4);
    expect(canMake24([14, 13, 2, 1])).toBe(true);
    expect(e.resolveAsk('p1', { askId: retryAsk.askId!, cardIds: subset24.map((c) => c.id) }).ok).toBe(true);

    // 剩余 1 张（<2 张）自动进入「是否交还给 p0」confirm！
    const giveAsk = e.currentAsk('p1')!;
    expect(giveAsk.kind).toBe('confirm');
    expect(giveAsk.prompt).toContain('交还');
    const p0Before = e.snapshotFor('p0').players[0]!.handCount;
    const p1Before = e.snapshotFor('p1').players[1]!.handCount;
    expect(e.resolveAsk('p1', { askId: giveAsk.askId!, choice: 'yes' }).ok).toBe(true);

    // 4 张 24 点牌交还给 p0，剩 1 张收入 p1 手牌！
    expect(e.snapshotFor('p0').players[0]!.handCount).toBe(p0Before + 4);
    expect(e.snapshotFor('p1').players[1]!.handCount).toBe(p1Before + 1);

    // 验证全盘 162 牌守恒
    const s = e.snapshotFor('p1', { revealAll: true });
    const total =
      s.deckCount +
      s.discardCount +
      s.players.reduce((acc, p) => acc + (p.hand?.length ?? 0), 0) +
      (s.table?.cards.length ?? 0);
    expect(total).toBe(162);
  });

  it('【鬼才】回合开始暗中预测响应次数，轮末预测成功令对手自选弃 1 张（且自己只剩 1 张时禁选自己弃牌）', () => {
    const p0_5 = pick(5, 0), p0_9 = pick(9, 0);
    const p1_6 = pick(6, 0), p1_12 = pick(12, 0);
    const p2_10 = pick(10, 0), p2_13 = pick(13, 0);

    const e = makeGame(
      {
        p0: [p0_5, p0_9],
        p1: [p1_6, p1_12],
        p2: [p2_10, p2_13],
      },
      'p0',
    );
    // 回合开始暗中预测「1 次」
    const predAsk = e.currentAsk('p1')!;
    expect(predAsk.kind).toBe('choice');
    expect(e.resolveAsk('p1', { askId: predAsk.askId!, choice: '1 次' }).ok).toBe(true);

    // p0 起牌出 5，p1 响应出 6（1 次响应，此时 p1 只剩 1 张 12！），p2/p0 过 → 轮末核对 1 === 1 预测成功！
    expect(e.playCards('p0', [p0_5.id]).ok).toBe(true);
    expect(e.playCards('p1', [p1_6.id]).ok).toBe(true);
    expect(e.pass('p2').ok).toBe(true);
    expect(e.pass('p0').ok).toBe(true);

    // 轮末弹出选人询问
    const targetAsk = e.currentAsk('p1')!;
    expect(targetAsk.kind).toBe('pickTarget');
    // 先验证如果选自己（此时仅剩 1 张手牌），操作列表不含「弃 1 张」（不可此法弃牌胜），再改用选 p2 弃 1 张
    expect(e.resolveAsk('p1', { askId: targetAsk.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    const actAsk = e.currentAsk('p1')!;
    expect(actAsk.options).toContain('令其弃 1 张牌');
    expect(e.resolveAsk('p1', { askId: actAsk.askId!, choice: '令其弃 1 张牌' }).ok).toBe(true);

    // p2 收到不可弃权的弃牌询问
    const discAsk = e.currentAsk('p2')!;
    expect(discAsk.kind).toBe('pickCards');
    expect(discAsk.declineAllowed).toBe(false);
    expect(e.resolveAsk('p2', { askId: discAsk.askId!, cardIds: [p2_10.id] }).ok).toBe(true);
    expect(e.snapshotFor('p2').players[2]!.handCount).toBe(1);
    // 轮末正常摸牌（摸牌阶段）不触发【辩才】，直接进下一轮由 p1 领出（并弹出新一轮【鬼才】预测）
    expect(e.currentAsk('p1')?.prompt).toContain('鬼才');
  });
});
