import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import jiuJiu from './jiu-jiu';
import jiJi from './ji-ji';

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
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? jiuJiu.id : ''),
  }));
  const reg: RoleRegistry = new Map([[jiuJiu.id, jiuJiu]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(89),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('啾啾（勤学 + 好问 + 密会）', () => {
  it('【勤学】首回合先手即可发动：摸 1、交 1 张手牌给目标并让出牌权，好问次数 +1', () => {
    const p0_3 = pick(3, 0), p0_9 = pick(9, 0);
    const p1_4 = pick(4, 0), p1_10 = pick(10, 0);
    const p2_5 = pick(5, 0), p2_11 = pick(11, 0);

    const engine = makeGame(
      { p0: [p0_3, p0_9], p1: [p1_4, p1_10], p2: [p2_5, p2_11] },
      'p0',
    );

    // 首回合先手直接弹【勤学】选目标（省去多余确认步）
    const tAsk = engine.currentAsk('p0')!;
    expect(tAsk.kind).toBe('pickTarget');
    expect(tAsk.prompt).toContain('勤学');
    expect(tAsk.targetCandidates).toEqual(['p1', 'p2']);
    expect(engine.resolveAsk('p0', { askId: tAsk.askId!, targetPlayerId: 'p2' }).ok).toBe(true);

    // 摸了 1 张（2 → 3），选 1 张交给 p2
    const gAsk = engine.currentAsk('p0')!;
    expect(gAsk.kind).toBe('pickCards');
    expect(gAsk.cards).toHaveLength(3);
    expect(engine.resolveAsk('p0', { askId: gAsk.askId!, cardIds: [p0_3.id] }).ok).toBe(true);

    // 牌权转给 p2，p0 手牌 2 张、p2 手牌 3 张，勤学 0 次、好问 2 次
    const snap = engine.snapshotFor('p0');
    expect(snap.roundLeaderId).toBe('p2');
    expect(snap.turnPlayerId).toBe('p2');
    expect(snap.players[0]!.handCount).toBe(2);
    expect(snap.players[2]!.handCount).toBe(3);
    const st = snap.players[0]!.roleState as { qinXueLeft: number; haoWenLeft: number };
    expect(st.qinXueLeft).toBe(0);
    expect(st.haoWenLeft).toBe(2);
  });

  it('【好问】回合开始无牌权时发动：摸 1 并盲抽目标 1 张手牌夺得牌权，勤学次数 +1', () => {
    const p0_3 = pick(3, 0), p0_9 = pick(9, 0);
    const p1_4 = pick(4, 0); // 仅 1 张，不满足 ≥2
    const p2_5 = pick(5, 0), p2_11 = pick(11, 0);

    const engine = makeGame(
      { p0: [p0_3, p0_9], p1: [p1_4], p2: [p2_5, p2_11] },
      'p1', // 非先手
    );

    // 直接弹【好问】选目标
    const tAsk = engine.currentAsk('p0')!;
    expect(tAsk.kind).toBe('pickTarget');
    expect(tAsk.prompt).toContain('好问');
    expect(tAsk.targetCandidates).toEqual(['p2']); // p1 只有 1 张被排除
    expect(engine.resolveAsk('p0', { askId: tAsk.askId!, targetPlayerId: 'p2' }).ok).toBe(true);

    // 盲抽 p2 1 张
    const sAsk = engine.currentAsk('p0')!;
    expect(sAsk.kind).toBe('pickCards');
    expect(sAsk.hidden).toBe(true);
    expect(engine.resolveAsk('p0', { askId: sAsk.askId!, cardIds: [p2_5.id] }).ok).toBe(true);

    // 夺得首轮牌权，手牌 2 + 1(摸) + 1(盲抽) = 4，p2 剩 1 张，好问 0 次、勤学 2 次
    const snap = engine.snapshotFor('p0');
    expect(snap.roundLeaderId).toBe('p0');
    expect(snap.turnPlayerId).toBe('p0');
    expect(snap.players[0]!.handCount).toBe(4);
    expect(snap.players[2]!.handCount).toBe(1);
    const st = snap.players[0]!.roleState as { qinXueLeft: number; haoWenLeft: number };
    expect(st.haoWenLeft).toBe(0);
    expect(st.qinXueLeft).toBe(2);
  });

  it('【密会】主动技预约：平时回合开始不弹窗，点主动技后下回合开始触发，双方重铸、禁出禁技并获教师技能 3 回合', () => {
    const p0_3 = pick(3, 0), p0_9 = pick(9, 0), p0_10 = pick(10, 0);
    const p1_4 = pick(4, 0), p1_8 = pick(8, 0), p1_12 = pick(12, 0); // 教师：吉吉
    const p2_5 = pick(5, 0), p2_11 = pick(11, 0);

    const engine = makeGame(
      { p0: [p0_3, p0_9, p0_10], p1: [p1_4, p1_8, p1_12], p2: [p2_5, p2_11] },
      'p2',
      { p1: jiJi },
    );

    // 第 1 轮开始：跳过【好问】后，不再自动弹出【密会】打扰
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();

    // 主动点击【密会】按钮预约下回合触发
    expect(engine.useSkillAction('p0', { skillId: 'mi-hui' }).ok).toBe(true);
    expect((engine.snapshotFor('p0').players[0]!.roleState as { miHuiQueued: boolean }).miHuiQueued).toBe(true);

    // 走完第 1 轮（p2 出 5，p0 过，p1 过，跳过吉吉轮末【误认】）→ 进入第 2 轮开始
    expect(engine.playCards('p2', [p2_5.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    const wuRenAsk = engine.currentAsk('p1');
    if (wuRenAsk) expect(engine.resolveAsk('p1', { askId: wuRenAsk.askId!, choice: 'decline' }).ok).toBe(true);

    // 第 2 轮开始：先跳过【好问】 → 自动触发已预约的【密会】选教师（候选只有教师 p1）
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, choice: 'decline' }).ok).toBe(true);
    const tAsk = engine.currentAsk('p0')!;
    expect(tAsk.kind).toBe('pickTarget');
    expect(tAsk.prompt).toContain('密会');
    expect(tAsk.targetCandidates).toEqual(['p1']);
    expect(engine.resolveAsk('p0', { askId: tAsk.askId!, targetPlayerId: 'p1' }).ok).toBe(true);

    // 啾啾重铸 2 张
    const rSelf = engine.currentAsk('p0')!;
    expect(rSelf.kind).toBe('pickCards');
    expect(engine.resolveAsk('p0', { askId: rSelf.askId!, cardIds: [p0_3.id, p0_9.id] }).ok).toBe(true);

    // 教师 p1 重铸 1 张
    const rTeacher = engine.currentAsk('p1')!;
    expect(rTeacher.kind).toBe('pickCards');
    expect(engine.resolveAsk('p1', { askId: rTeacher.askId!, cardIds: [p1_4.id] }).ok).toBe(true);

    const snap = engine.snapshotFor('p0');
    expect(snap.roundPlayOnlyBannedIds).toContain('p0');
    expect(snap.roundPlayOnlyBannedIds).toContain('p1');
    expect(snap.roundSkillsDisabledIds).toContain('p0');
    expect(snap.roundSkillsDisabledIds).toContain('p1');
    expect(snap.players[0]!.handCount).toBe(3);
    expect(snap.players[1]!.handCount).toBe(3);
    expect((snap.players[0]!.roleState as { miHuiUsed: boolean }).miHuiUsed).toBe(true);
    // 确认已复制教师吉吉的技能 3 回合
    expect(snap.copiedRoles?.some((c) => c.sourcePlayerId === 'p1' && c.roleId === 'ji-ji' && c.roundsLeft === 3)).toBe(true);

    // 牌守恒检查：162 张
    const allHand = snap.players.reduce((s, p) => s + p.handCount, 0);
    const stagedCount = snap.stagedDiscards.reduce((s, d) => s + d.cards.length, 0);
    expect(allHand + snap.deckCount + snap.discardCount + stagedCount).toBe(162);
  });
});
