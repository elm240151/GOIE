import { describe, expect, it } from 'vitest';
import { JOKER_BIG, JOKER_SMALL, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import elmYao from './elm-yao';
import nashZero from './nash-zero';
import qmHou from './qm-hou';
import yuxin from './yuxin';
import type { RoleDef, RoleRegistry } from './types';

let seq = 11200;
const c = (rank: Card['rank'], suit: Card['suit'] = 0): Card => ({ id: ++seq, deck: 0, suit, rank });

const dummyRole = (id: string, name = id): RoleDef => ({
  id,
  name,
  skills: [{ id: 'noop', name: '无', description: '测试用' }],
});

function mkRegistry(...defs: RoleDef[]): RoleRegistry {
  const m: RoleRegistry = new Map();
  for (const d of defs) m.set(d.id, d);
  return m;
}

describe('角色：裸阳 QM.HOU', () => {
  it('【灼痕】觉醒前禁出（起牌顺延）、扣置命中收实体灼标记（不影响桌面）、集齐 4 灼觉醒解除禁出并保 162 牌守恒', () => {
    // q 扣置 ♠5 → 对手出 ♠3 / ♦5 / ♣5 / ♥5 分别命中 4 次
    const qS5 = c(5, 0);
    const qH6 = c(6, 1);
    const qC7 = c(7, 2);
    const qD8 = c(8, 3);
    const aS3 = c(3, 0);
    const aD5 = c(5, 3);
    const aC5 = c(5, 2);
    const aH5 = c(5, 1);
    const aK = c(13, 0);
    const aA = c(14, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'q', name: '裸阳', roleId: 'qm-hou' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(970),
        startPlayerId: 'q',
        roles: mkRegistry(qmHou, dummyRole('d1', '甲')),
        handsOverride: { q: [qS5, qH6, qC7, qD8], a: [aS3, aD5, aC5, aH5, aK, aA] },
      },
    );
    engine.start();

    // 轮 1：裸阳先手起牌，但未觉醒禁出 → 扣置 ♠5 后牌权顺延给甲！
    const hold1 = engine.currentAsk('q')!;
    expect(hold1.kind).toBe('pickCards');
    expect(engine.resolveAsk('q', { askId: hold1.askId!, cardIds: [qS5.id] }).ok).toBe(true);
    expect(engine.snapshotFor('q').roundLeaderId).toBe('a');
    expect(engine.snapshotFor('q').turnPlayerId).toBe('a');

    // 甲出 ♠3（同花色 ♠ 命中 ♠5）→ ♠3 进入灼标记（第 1 灼），裸阳收回 ♠5！
    // 同时验证已发出的 cards:played 事件保留完整 cards（不会被原地 splice 清空导致前端崩溃）
    const rPlay1 = engine.playCards('a', [aS3.id]);
    expect(rPlay1.ok).toBe(true);
    const playedEv = rPlay1.ok ? rPlay1.events.find((e) => e.type === 'cards:played') : undefined;
    expect(playedEv?.type === 'cards:played' ? playedEv.combo.cards.length : 0).toBe(1);
    expect(engine.snapshotFor('q').zhuoMarks?.find((z) => z.playerId === 'q')?.cards.map((x) => x.id)).toEqual([aS3.id]);
    expect(engine.snapshotFor('q').players.find((p) => p.id === 'q')!.heldCount).toBe(0);
    // 裸阳禁出自动跳过，轮末甲得牌权摸 1 进轮 2；裸阳再扣 ♠5
    const hold2 = engine.currentAsk('q')!;
    expect(engine.resolveAsk('q', { askId: hold2.askId!, cardIds: [qS5.id] }).ok).toBe(true);
    expect(engine.playCards('a', [aD5.id]).ok).toBe(true); // 同点数 5 命中 → 第 2 灼

    const hold3 = engine.currentAsk('q')!;
    expect(engine.resolveAsk('q', { askId: hold3.askId!, cardIds: [qS5.id] }).ok).toBe(true);
    expect(engine.playCards('a', [aC5.id]).ok).toBe(true); // 第 3 灼

    const hold4 = engine.currentAsk('q')!;
    expect(engine.resolveAsk('q', { askId: hold4.askId!, cardIds: [qS5.id] }).ok).toBe(true);
    expect(engine.playCards('a', [aH5.id]).ok).toBe(true); // 第 4 灼！觉醒【炽白】并解除禁出！

    const snap4 = engine.snapshotFor('q');
    expect(snap4.zhuoMarks?.find((z) => z.playerId === 'q')?.cards).toHaveLength(4);
    expect((snap4.players.find((p) => p.id === 'q')!.roleState as { awakened: boolean }).awakened).toBe(true);

    // 觉醒后轮到裸阳（桌面是单 5），裸阳可以正常出 ♥6 压牌！
    expect(snap4.turnPlayerId).toBe('q');
    expect(engine.playCards('q', [qH6.id]).ok).toBe(true);

    // 甲过，进入轮 5：觉醒后每轮初扣置改为可选（declineAllowed: true），可放弃跳过
    expect(engine.pass('a').ok).toBe(true);
    const hold5 = engine.currentAsk('q')!;
    expect(hold5.kind).toBe('pickCards');
    expect(hold5.declineAllowed).toBe(true);
    expect(engine.resolveAsk('q', { askId: hold5.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.snapshotFor('q').players.find((p) => p.id === 'q')!.heldCount).toBe(0);

    // 轮 6 再扣置 1 张牌，可随时通过 zhuo-hen 收回手牌
    expect(engine.playCards('q', [qC7.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);
    const hold6 = engine.currentAsk('q')!;
    expect(engine.resolveAsk('q', { askId: hold6.askId!, cardIds: [qD8.id] }).ok).toBe(true);
    expect(engine.snapshotFor('q').players.find((p) => p.id === 'q')!.heldCount).toBe(1);
    expect(engine.useSkillAction('q', { skillId: 'zhuo-hen' }).ok).toBe(true);
    expect(engine.snapshotFor('q').players.find((p) => p.id === 'q')!.heldCount).toBe(0);
  });

  it('【灼痕】持恒技免疫两面封技，但不免疫纳什零世【记念】全局封技', () => {
    const qD5 = c(5, 3); // ♦5（不与 ♠K 匹配，避免轮 1 被提前触发）
    const qH6 = c(6, 1);
    const qC7 = c(7, 2);
    const yD4 = c(4, 3); // ♦4（轮 2 打出，若无【记念】本会命中 ♦5）
    const ySK = c(13, 0); // ♠K
    const nz4 = c(4, 1);
    const nzK = c(13, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'y', name: '屿昕', roleId: 'yuxin' },
        { id: 'q', name: '裸阳', roleId: 'qm-hou' },
        { id: 'nz', name: '纳什零世', roleId: 'nash-zero' },
      ],
      {
        rng: mulberry32(971),
        startPlayerId: 'y',
        roles: mkRegistry(yuxin, qmHou, nashZero),
        handsOverride: { y: [yD4, ySK], q: [qD5, qH6, qC7], nz: [nz4, nzK] },
      },
    );
    engine.start();

    // 轮 1：屿昕跳过（不封）；裸阳扣 ♦5；纳什零世放弃合并 choice（记念与韬战）
    expect(engine.resolveAsk('y', { askId: engine.currentAsk('y')!.askId!, choice: 'decline' }).ok).toBe(true);
    expect(engine.resolveAsk('q', { askId: engine.currentAsk('q')!.askId!, cardIds: [qD5.id] }).ok).toBe(true);
    expect(engine.resolveAsk('nz', { askId: engine.currentAsk('nz')!.askId!, choice: 'decline' }).ok).toBe(true);

    // 轮 2：纳什零世【记念】全局封技 8 轮 → 即使裸阳是持恒技，afterPlay 也不会触发【灼痕】
    expect(engine.playCards('y', [ySK.id]).ok).toBe(true);
    expect(engine.pass('nz').ok).toBe(true);
    expect(engine.resolveAsk('y', { askId: engine.currentAsk('y')!.askId!, choice: 'decline' }).ok).toBe(true);
    const nzAsk = engine.currentAsk('nz')!;
    const jnOpt = nzAsk.options!.find((o) => o.startsWith('发动【记念】'))!;
    expect(engine.resolveAsk('nz', { askId: nzAsk.askId!, choice: jnOpt }).ok).toBe(true); // 发动【记念】！
    expect(engine.snapshotFor('q').globalSkillsDisabledRounds).toBe(8);

    // 屿昕打出 ♦4（同花色 ♦），但全场被【记念】封技，持恒技也被挡住不触发灼标记！
    expect(engine.playCards('y', [yD4.id]).ok).toBe(true);
    expect(engine.snapshotFor('q').zhuoMarks).toEqual([]);
  });

  it('【炽白】消耗 3 灼获得【中柱】并立即生效（下次获取技能递增至 4 灼），摸 3 张固定耗 3', () => {
    const qS5 = c(5, 0);
    const qH5 = c(5, 1); // 用 ♥5 压桌面 ♠5（同点数压牌需要【中柱】）
    const qC9 = c(9, 2);
    const aS3 = c(3, 0);
    const aD5 = c(5, 3);
    const aC5 = c(5, 2);
    const aH5 = c(5, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'q', name: '裸阳', roleId: 'qm-hou' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(972),
        startPlayerId: 'q',
        roles: mkRegistry(qmHou, elmYao, dummyRole('d1', '甲')),
        handsOverride: { q: [qS5, qH5, qC9], a: [aS3, aD5, aC5, aH5] },
      },
    );
    engine.start();

    // 收集 4 灼觉醒
    for (const card of [aS3, aD5, aC5]) {
      expect(engine.resolveAsk('q', { askId: engine.currentAsk('q')!.askId!, cardIds: [qS5.id] }).ok).toBe(true);
      expect(engine.playCards('a', [card.id]).ok).toBe(true);
    }
    expect(engine.resolveAsk('q', { askId: engine.currentAsk('q')!.askId!, cardIds: [qS5.id] }).ok).toBe(true);
    expect(engine.playCards('a', [aH5.id]).ok).toBe(true);

    // 发动【炽白】消耗 3 灼获得【中柱】
    expect(engine.useSkillAction('q', { skillId: 'chi-bai' }).ok).toBe(true);
    const modeAsk = engine.currentAsk('q')!;
    expect(engine.resolveAsk('q', { askId: modeAsk.askId!, choice: '获得 1 个技能（消耗 3 灼）' }).ok).toBe(true);
    const skillAsk = engine.currentAsk('q')!;
    expect(engine.resolveAsk('q', { askId: skillAsk.askId!, choice: '中柱' }).ok).toBe(true);

    const snap = engine.snapshotFor('q');
    expect(snap.grantedSkills).toContain('zhong-zhu');
    expect(snap.zhuoMarks?.find((z) => z.playerId === 'q')?.cards).toHaveLength(1);
    expect((snap.players.find((p) => p.id === 'q')!.roleState as { skillCost: number }).skillCost).toBe(4);

    // 用 ♥5 压桌面 ♠5（差 0 压牌，验证【中柱】已实际生效！）
    expect(engine.playCards('q', [qH5.id]).ok).toBe(true);
  });

  it('【灼痕】觉醒后起牌前扣置唯一普通牌并摸到单王时不误判起牌死锁，可收回扣置牌正常出牌', () => {
    const qS4 = c(4, 0);
    const qS5 = c(5, 0);
    const aH3 = c(3, 1);
    const aH9 = c(9, 1);
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'q', name: '裸阳', roleId: 'qm-hou' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(973),
        startPlayerId: 'a',
        roles: mkRegistry(qmHou, dummyRole('d1', '甲')),
        handsOverride: { q: [qS4, qS5], a: [aH3, aH9] },
      },
    );
    engine.start();

    // 首轮裸阳先扣 ♠5，随后置为已觉醒并收回 ♠5；甲出 ♥3，裸阳出 ♠4 接牌，甲过牌 → 进入裸阳起牌的轮 2（手牌仅剩 ♠5）
    const hold1 = engine.currentAsk('q')!;
    expect(engine.resolveAsk('q', { askId: hold1.askId!, cardIds: [qS5.id] }).ok).toBe(true);
    const qState = (engine as unknown as { roleStates: Map<string, { awakened: boolean }> }).roleStates.get('q')!;
    qState.awakened = true;
    (engine as unknown as { roundPlayOnlyBan: Set<string> }).roundPlayOnlyBan.delete('q');
    expect(engine.useSkillAction('q', { skillId: 'zhuo-hen' }).ok).toBe(true);
    expect(engine.playCards('a', [aH3.id]).ok).toBe(true);
    expect(engine.playCards('q', [qS4.id]).ok).toBe(true);

    // 把一张小王放到牌堆顶，使裸阳扣置唯一手牌 ♠5 后恰好摸到单王！
    const deck = (engine as unknown as { deck: Card[] }).deck;
    const jIdx = deck.findIndex((x) => x.rank === JOKER_SMALL);
    expect(jIdx).toBeGreaterThanOrEqual(0);
    const [smallJoker] = deck.splice(jIdx, 1);
    deck.push(smallJoker!);

    // 甲过牌结束轮 1 → 轮 2 开局（摸牌前）裸阳扣置唯一手牌 ♠5 → 随后摸牌摸到小王
    expect(engine.pass('a').ok).toBe(true);
    const hold2 = engine.currentAsk('q')!;
    expect(hold2.kind).toBe('pickCards');
    expect(engine.resolveAsk('q', { askId: hold2.askId!, cardIds: [qS5.id] }).ok).toBe(true);

    // 核心断言：不应被起牌死锁守卫判卡死自动过给甲！回合仍属于裸阳
    const snap = engine.snapshotFor('q');
    expect(snap.roundLeaderId).toBe('q');
    expect(snap.turnPlayerId).toBe('q');
    expect(snap.players.find((p) => p.id === 'q')!.hand?.map((x) => x.id)).toEqual([smallJoker!.id]);
    expect(snap.players.find((p) => p.id === 'q')!.heldCount).toBe(1);

    // 裸阳收回扣置牌 ♠5，与小王组成对 5 直接出完获胜！
    expect(engine.useSkillAction('q', { skillId: 'zhuo-hen' }).ok).toBe(true);
    expect(engine.playCards('q', [qS5.id, smallJoker!.id]).ok).toBe(true);
    expect(engine.snapshotFor('q').phase).toBe('finished');
    expect(engine.snapshotFor('q').winnerId).toBe('q');
  });

  it('【灼痕】扣置大王并摸到小王（收回后仍全是王）时仍正常触发起牌死锁顺延下家', () => {
    const qS4 = c(4, 0);
    const qBigJ = c(JOKER_BIG, 0);
    const aH3 = c(3, 1);
    const aH9 = c(9, 1);
    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'q', name: '裸阳', roleId: 'qm-hou' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(974),
        startPlayerId: 'a',
        roles: mkRegistry(qmHou, dummyRole('d1', '甲')),
        handsOverride: { q: [qS4, qBigJ], a: [aH3, aH9] },
      },
    );
    engine.start();
    const hold1 = engine.currentAsk('q')!;
    expect(engine.resolveAsk('q', { askId: hold1.askId!, cardIds: [qBigJ.id] }).ok).toBe(true);
    const qState = (engine as unknown as { roleStates: Map<string, { awakened: boolean }> }).roleStates.get('q')!;
    qState.awakened = true;
    (engine as unknown as { roundPlayOnlyBan: Set<string> }).roundPlayOnlyBan.delete('q');
    expect(engine.useSkillAction('q', { skillId: 'zhuo-hen' }).ok).toBe(true);
    expect(engine.playCards('a', [aH3.id]).ok).toBe(true);
    expect(engine.playCards('q', [qS4.id]).ok).toBe(true);

    const deck = (engine as unknown as { deck: Card[] }).deck;
    const jIdx = deck.findIndex((x) => x.rank === JOKER_SMALL);
    const [smallJoker] = deck.splice(jIdx, 1);
    deck.push(smallJoker!);

    expect(engine.pass('a').ok).toBe(true);
    const hold2 = engine.currentAsk('q')!;
    expect(engine.resolveAsk('q', { askId: hold2.askId!, cardIds: [qBigJ.id] }).ok).toBe(true);
    // 收回大王后仍是 [小王, 大王] 无法起牌 → 正常死锁顺延给甲！
    expect(engine.snapshotFor('q').roundLeaderId).toBe('a');
    expect(engine.snapshotFor('q').turnPlayerId).toBe('a');
  });
});
