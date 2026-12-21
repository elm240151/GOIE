import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import jiJi from './ji-ji';
import xiaoYan from './xiao-yan';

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
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? jiJi.id : ''),
  }));
  const reg: RoleRegistry = new Map([[jiJi.id, jiJi]]);
  for (const r of Object.values(extraRoles)) reg.set(r.id, r);
  const engine = new GameEngine(defaultRules, players, {
    rng: mulberry32(43),
    startPlayerId,
    roles: reg,
    handsOverride: hands,
  });
  engine.start();
  return engine;
}

describe('吉吉（误认 + 了解）', () => {
  it('【误认】仅未出牌且未发动技能者进入候选（含自己）；获得牌权者出牌后本轮不得继续响应他人，下轮解除', () => {
    const skillRole: RoleDef = {
      id: 'test-skill',
      name: '技能桩',
      skills: [{ id: 'ping', name: '亮技', description: '测试技能' }],
      skillActions: [{ skillId: 'ping', when: 'myTurn', anyTime: true, label: '亮技' }],
      hooks: {
        onSkillAction(ctx) {
          ctx.game.announce('test-skill', 'ping', '发动了测试技能');
          return { ok: true };
        },
      },
    };

    const p0_3 = pick(3, 0), p0_9 = pick(9, 0), p0_10 = pick(10, 0);
    const p1_4 = pick(4, 0), p1_7 = pick(7, 0), p1_8 = pick(8, 0);
    const p2_5 = pick(5, 0), p2_11 = pick(11, 0), p2_12 = pick(12, 0);
    const p3_6 = pick(6, 0), p3_13 = pick(13, 0), p3_14 = pick(14, 0);

    const engine = makeGame(
      {
        p0: [p0_3, p0_9, p0_10],
        p1: [p1_4, p1_7, p1_8], // 起牌者（出过牌）
        p2: [p2_5, p2_11, p2_12], // 发动技能但不出牌
        p3: [p3_6, p3_13, p3_14], // 既未出牌又未发动技能
      },
      'p1',
      { p2: skillRole },
    );

    // 第 1 轮：p1 出 4；p2 发动技能后过牌；p3 过；p0 过 → 轮末弹【误认】
    expect(engine.playCards('p1', [p1_4.id]).ok).toBe(true);
    expect(engine.useSkillAction('p2', { skillId: 'ping' }).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p3').ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);

    const confirmAsk = engine.currentAsk('p0')!;
    expect(confirmAsk.kind).toBe('confirm');
    expect(engine.resolveAsk('p0', { askId: confirmAsk.askId!, choice: 'yes' }).ok).toBe(true);

    const targetAsk = engine.currentAsk('p0')!;
    expect(targetAsk.kind).toBe('pickTarget');
    // p1 出过牌被排除、p2 发动过技能被排除；p0 与 p3 都在候选中
    expect(targetAsk.targetCandidates).toEqual(['p0', 'p3']);

    // 指定 p3 获得下轮牌权
    const p3HandBefore = engine.snapshotFor('p3').players.find((p) => p.id === 'p3')!.handCount;
    expect(engine.resolveAsk('p0', { askId: targetAsk.askId!, targetPlayerId: 'p3' }).ok).toBe(true);

    // 第 2 轮：p3 摸 1 张并成为起牌者
    let snap = engine.snapshotFor('p3');
    expect(snap.roundLeaderId).toBe('p3');
    expect(snap.turnPlayerId).toBe('p3');
    expect(snap.players.find((p) => p.id === 'p3')!.handCount).toBe(p3HandBefore + 1);

    // p3 出 6，p0 过，p1 用 7 压 6，p2 过 → 轮回 p3，p3 手里有 8? 没有，我们换用 p0/p1 压 p3：
    // 先让 p3 出 13 → p0/p1/p2 若不压会收轮；改成 p3 出 6 → 下一手 p0/p1 压 → 再到 p3 有 14（假设桌面 13）
    // p3 有 6、13、14；p0 有 3、9、10；p1 有 7、8；p2 有 5、11、12 → p3 出 6，p0 过，p1 出 7，p2 过 → p3 无法响应，用 8? p3 没 8，给 p3 起手摸的牌不一定；不如让 p0 出 13?
    // 换用确定牌：直接测试 p3 出 6 后，p0 过，p1 用 7 压 6，p2 过，轮到 p3 时调用 playCards 会被【误认】拦下！
    expect(engine.playCards('p3', [p3_6.id]).ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);
    expect(engine.playCards('p1', [p1_7.id]).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    // 轮到 p3（已出过牌，且此时桌面为 p1 的 7）：即使打出合法牌也会先在 playGateBlocked 被【误认】拒
    const blocked = engine.playCards('p3', [p3_13.id]);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toContain('误认');

    // p3 只能过牌
    expect(engine.pass('p3').ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);

    // 轮末（p0 本轮未出牌未发动技能）弹【误认】，放弃进入第 3 轮，p3 限制自动解除
    const ask2 = engine.currentAsk('p0')!;
    expect(ask2.kind).toBe('confirm');
    expect(engine.resolveAsk('p0', { askId: ask2.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').roundLeaderId).toBe('p1');
  });

  it('【误认】受血压保护（手牌 ≥8 硝烟）不能被指定', () => {
    const bpHand = deck.slice(0, 8); // 8 张手牌触发硝烟血压保护
    const p0_3 = deck[8]!, p0_9 = deck[9]!;
    const p1_4 = deck[10]!, p1_10 = deck[11]!;
    const engine = makeGame(
      {
        p0: [p0_3, p0_9],
        p1: [p1_4, p1_10],
        p2: bpHand,
      },
      'p1',
      { p2: xiaoYan },
    );

    // p1 出牌，p2（硝烟）若有讲题询问先放弃再过牌（未出牌未发动技能，但受血压保护），p0 过
    expect(engine.playCards('p1', [p1_4.id]).ok).toBe(true);
    const jiangTiAsk = engine.currentAsk('p2');
    if (jiangTiAsk) expect(engine.resolveAsk('p2', { askId: jiangTiAsk.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);
    expect(engine.pass('p0').ok).toBe(true);

    const cAsk = engine.currentAsk('p0')!;
    expect(engine.resolveAsk('p0', { askId: cAsk.askId!, choice: 'yes' }).ok).toBe(true);
    const tAsk = engine.currentAsk('p0')!;
    expect(tAsk.kind).toBe('pickTarget');
    // p2 因血压保护被排除，候选只有 p0
    expect(tAsk.targetCandidates).toEqual(['p0']);
  });

  it('【了解】随时可发动（含选自己），重铸手牌 ≥3 者全部手牌，每局限初始人数 X 次，放弃不消耗', () => {
    const p0_3 = pick(3, 0), p0_4 = pick(4, 0), p0_5 = pick(5, 0);
    const p1_6 = pick(6, 0), p1_7 = pick(7, 0); // 仅 2 张，不满足 ≥3
    const p2_8 = pick(8, 0), p2_9 = pick(9, 0), p2_10 = pick(10, 0), p2_11 = pick(11, 0);
    const engine = makeGame(
      {
        p0: [p0_3, p0_4, p0_5],
        p1: [p1_6, p1_7],
        p2: [p2_8, p2_9, p2_10, p2_11],
      },
      'p1',
    );

    // 在 p1 回合（非吉吉回合，anyTime）发动【了解】，先放弃 → 不消耗次数
    expect(engine.useSkillAction('p0', { skillId: 'liao-jie' }).ok).toBe(true);
    const ask1 = engine.currentAsk('p0')!;
    expect(ask1.kind).toBe('pickTarget');
    expect(ask1.targetCandidates).toEqual(['p0', 'p2']); // p1 只有 2 张被排除
    expect(engine.resolveAsk('p0', { askId: ask1.askId!, choice: 'decline' }).ok).toBe(true);

    // 第 1 次：重铸 p2 全部 4 张手牌
    const p2BeforeIds = engine.snapshotFor('p2').players[2]!.hand!.map((c) => c.id).sort((a, b) => a - b);
    expect(engine.useSkillAction('p0', { skillId: 'liao-jie' }).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p2' }).ok).toBe(true);
    const snap1 = engine.snapshotFor('p2');
    const p2AfterIds = snap1.players[2]!.hand!.map((c) => c.id).sort((a, b) => a - b);
    expect(p2AfterIds).toHaveLength(4);
    expect(p2AfterIds).not.toEqual(p2BeforeIds);
    expect(snap1.stagedDiscards.some((d) => d.playerId === 'p2' && d.cards.length === 4)).toBe(true);

    // 第 2 次：重铸自己（p0）全部 3 张手牌
    expect(engine.useSkillAction('p0', { skillId: 'liao-jie' }).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p0' }).ok).toBe(true);
    expect(engine.snapshotFor('p0').players[0]!.handCount).toBe(3);

    // 第 3 次：再用一次（3 人局上限 3 次）
    expect(engine.useSkillAction('p0', { skillId: 'liao-jie' }).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, targetPlayerId: 'p2' }).ok).toBe(true);

    // 第 4 次：次数用尽被拒
    const exhausted = engine.useSkillAction('p0', { skillId: 'liao-jie' });
    expect(exhausted.ok).toBe(false);
    if (!exhausted.ok) expect(exhausted.reason).toContain('用尽');

    // 牌守恒检查：162 张
    const snap = engine.snapshotFor('p0');
    const allHand = snap.players.reduce((s, p) => s + p.handCount, 0);
    const stagedCount = snap.stagedDiscards.reduce((s, d) => s + d.cards.length, 0);
    expect(allHand + snap.deckCount + snap.discardCount + stagedCount).toBe(162);
  });
});
