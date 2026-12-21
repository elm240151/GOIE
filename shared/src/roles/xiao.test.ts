import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { buildDeck } from '../engine/deck';
import { GameEngine, type EnginePlayer } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import type { RoleDef, RoleRegistry } from './types';
import xiao from './xiao';
import xiaoYan from './xiao-yan';
import xiangRui from './xiang-rui';
import xinJian from './xin-jian';

const deck = buildDeck(3);
const pick = (rank: number, suit: number, copy = 0): Card =>
  deck.filter((c) => c.rank === rank && c.suit === suit)[copy]!;

function makeGame(
  hands: Record<string, Card[]> | undefined,
  startPlayerId = 'p0',
  extraRoles: Record<string, RoleDef> = {},
  seed = 53,
) {
  const ids = hands ? Object.keys(hands) : ['p0', 'p1', 'p2'];
  const players: EnginePlayer[] = ids.map((id) => ({
    id,
    name: id,
    roleId: extraRoles[id]?.id ?? (id === 'p0' ? xiao.id : ''),
  }));
  const reg: RoleRegistry = new Map([[xiao.id, xiao]]);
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

describe('晓（指挥 + 惧上）', () => {
  it('【指挥】随时可发动：每人将手牌交给上家、其余人额外摸 1 张（晓不摸）、无视血压与障目、每局限 X 次且放弃不消耗', () => {
    const p0Hand = [pick(3, 0), pick(4, 0)];
    const p1Hand = deck.slice(10, 18); // 8 张：触发硝烟血压保护
    const p2Hand = [pick(7, 0), pick(8, 0), pick(9, 0)]; // 辛歼

    const engine = makeGame(
      { p0: p0Hand, p1: p1Hand, p2: p2Hand },
      'p1', // 非晓回合验证 anyTime
      { p1: xiaoYan, p2: xinJian },
    );

    // 先放弃一次 → 不消耗次数
    expect(engine.useSkillAction('p0', { skillId: 'zhi-hui' }).ok).toBe(true);
    const declineAsk = engine.currentAsk('p0')!;
    expect(declineAsk.kind).toBe('confirm');
    expect(engine.resolveAsk('p0', { askId: declineAsk.askId!, choice: 'decline' }).ok).toBe(true);
    expect((engine.snapshotFor('p0').players[0]!.roleState as { zhiHuiUsed: number }).zhiHuiUsed).toBe(0);

    // 正式发动【指挥】：不弹障目猜牌、不跳过血压硝烟
    expect(engine.useSkillAction('p0', { skillId: 'zhi-hui' }).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.currentAsk('p0')).toBeNull();

    // 轮转方向：p0 → 上家 p2，p1 → 上家 p0，p2 → 上家 p1
    // 所以：p0 拿到原 p1 的 8 张（不额外摸）；p1 拿到原 p2 的 3 张 + 摸 1 = 4 张；p2 拿到原 p0 的 2 张 + 摸 1 = 3 张
    const snapP0 = engine.snapshotFor('p0');
    const snapP1 = engine.snapshotFor('p1');
    const snapP2 = engine.snapshotFor('p2');
    expect(snapP0.players[0]!.hand!.map((c) => c.id).sort((a, b) => a - b)).toEqual(
      p1Hand.map((c) => c.id).sort((a, b) => a - b),
    );
    expect(snapP1.players[1]!.handCount).toBe(4);
    expect(snapP2.players[2]!.hand!.length).toBe(3);

    // 再发动 2 次耗尽 3 人局 3 次上限，第 4 次被拒
    for (let i = 0; i < 2; i++) {
      expect(engine.useSkillAction('p0', { skillId: 'zhi-hui' }).ok).toBe(true);
      expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, choice: 'yes' }).ok).toBe(true);
    }
    const over = engine.useSkillAction('p0', { skillId: 'zhi-hui' });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.reason).toContain('用尽');
  });

  it('【惧上】发动【指挥】后的下一次摸牌阶段连续翻牌至点数大于前一张并全部拿走（不豁免手牌上限）', () => {
    const p0_3 = pick(3, 0), p0_9 = pick(9, 0);
    const p1_7 = pick(7, 0), p1_8 = pick(8, 0);
    const p2_10 = pick(10, 0), p2_11 = pick(11, 0);
    const engine = makeGame(
      { p0: [p0_3, p0_9], p1: [p1_7, p1_8], p2: [p2_10, p2_11] },
      'p0',
      {},
      77,
    );

    // 发动【指挥】：p0 拿到原 p1 的 [7, 8]
    expect(engine.useSkillAction('p0', { skillId: 'zhi-hui' }).ok).toBe(true);
    expect(engine.resolveAsk('p0', { askId: engine.currentAsk('p0')!.askId!, choice: 'yes' }).ok).toBe(true);

    // p0 出 7，p1、p2 过 → 轮末触发【惧上】翻牌（至少翻 2 张），p0 手牌数 = 1 + 翻出张数（>= 3）
    expect(engine.playCards('p0', [p1_7.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    const snap = engine.snapshotFor('p0');
    expect(snap.roundLeaderId).toBe('p0');
    expect(snap.players[0]!.handCount).toBeGreaterThanOrEqual(3);
    expect((snap.players[0]!.roleState as { juShangPending: boolean }).juShangPending).toBe(false);

    // 牌守恒检查（162 张）
    const allHand = snap.players.reduce((s, p) => s + p.handCount, 0);
    expect(allHand + snap.deckCount + snap.discardCount).toBe(162);
  });

  it('【惧上】祥瑞存活在场时，摸牌阶段固定改为摸与祥瑞手牌数等量的牌（无需发动指挥）', () => {
    const p0_3 = pick(3, 0), p0_12 = pick(12, 0);
    const p1_5 = pick(5, 0), p1_6 = pick(6, 0), p1_7 = pick(7, 0), p1_8 = pick(8, 0), p1_9 = pick(9, 0); // 祥瑞 5 张
    const p2_10 = pick(10, 0), p2_11 = pick(11, 0);
    const engine = makeGame(
      {
        p0: [p0_3, p0_12],
        p1: [p1_5, p1_6, p1_7, p1_8, p1_9],
        p2: [p2_10, p2_11],
      },
      'p0',
      { p1: xiangRui },
    );

    // 未发动【指挥】，p0 出 3 → p1（祥瑞）、p2 过 → 祥瑞轮末【强权】放弃 → 晓摸与祥瑞等量的 5 张（1 → 6）
    expect(engine.playCards('p0', [p0_3.id]).ok).toBe(true);
    expect(engine.pass('p1').ok).toBe(true);
    expect(engine.pass('p2').ok).toBe(true);

    const xrAsk = engine.currentAsk('p1');
    if (xrAsk) expect(engine.resolveAsk('p1', { askId: xrAsk.askId!, choice: 'decline' }).ok).toBe(true);

    const snap = engine.snapshotFor('p0');
    expect(snap.roundLeaderId).toBe('p0');
    expect(snap.players[0]!.handCount).toBe(6); // 原剩 1 张 + 摸 5 张
  });
});
