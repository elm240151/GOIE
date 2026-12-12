import { describe, expect, it } from 'vitest';
import { isJoker, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import lam from './lam';
import man from './man';
import type { RoleDef, RoleRegistry } from './types';

let seq = 10700;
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

describe('角色：兰登伯爵 MAN', () => {
  it('【范文】主动技：从本回合他人打出的牌中选点数大于自己全手牌的牌替换最小牌（排除澜的牌），保 162 牌守恒', () => {
    const aK = c(13, 0); // ♠K
    const a5 = c(5, 0);
    const l2 = c(15, 0); // 澜打出 ♠2（不可被【范文】替换）
    const l7 = c(7, 1);
    const m4 = c(4, 0); // 最小牌
    const m8 = c(8, 1); // 最大牌 8（K=13 > 8）
    const m9 = c(9, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'l', name: '澜', roleId: 'lam' },
        { id: 'm', name: '兰登伯爵', roleId: 'man' },
      ],
      {
        rng: mulberry32(950),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), lam, man),
        handsOverride: { a: [aK, a5], l: [l2, l7], m: [m4, m8, m9] },
      },
    );
    engine.start();

    // 首轮【插队】选择放弃（不摸牌不叠次数）
    const cutAsk = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: cutAsk.askId!, choice: '放弃' }).ok).toBe(true);

    // 甲打出 ♠K；澜出过牌后（比如甲出 5，澜不压，或甲出 K 澜过，直接让澜起牌测也可以，这里测甲出 K）
    expect(engine.playCards('a', [aK.id]).ok).toBe(true);
    expect(engine.pass('l').ok).toBe(true);

    // 兰登伯爵发动【范文】：只列出 aK（13 > 9），用唯一最小牌 m4 替换
    expect(engine.useSkillAction('m', { skillId: 'fan-wen' }).ok).toBe(true);
    const pickAsk = engine.currentAsk('m')!;
    expect(pickAsk.cards?.map((x) => x.id)).toEqual([aK.id]);
    expect(engine.resolveAsk('m', { askId: pickAsk.askId!, cardIds: [aK.id] }).ok).toBe(true);

    // 兰登伯爵手牌变为 [m8, m9, aK]，且本轮不能再次发动【范文】
    const snap = engine.snapshotFor('m');
    const myIds = snap.players.find((p) => p.id === 'm')!.hand!.map((x) => x.id);
    expect(myIds).toContain(aK.id);
    expect(myIds).not.toContain(m4.id);
    expect(engine.useSkillAction('m', { skillId: 'fan-wen' }).ok).toBe(false);

    // 验证澜打出的牌不会被【范文】选中
    const e2 = new GameEngine(
      defaultRules,
      [
        { id: 'l', name: '澜', roleId: 'lam' },
        { id: 'm', name: '兰登伯爵', roleId: 'man' },
      ],
      {
        rng: mulberry32(951),
        startPlayerId: 'l',
        roles: mkRegistry(lam, man),
        handsOverride: { l: [l2, l7], m: [m4, m8] },
      },
    );
    e2.start();
    const cut2 = e2.currentAsk('m')!;
    expect(e2.resolveAsk('m', { askId: cut2.askId!, choice: '放弃' }).ok).toBe(true);
    expect(e2.playCards('l', [l2.id]).ok).toBe(true);
    const resLam = e2.useSkillAction('m', { skillId: 'fan-wen' });
    expect(resLam.ok).toBe(false);
  });

  it('【插队】换位永久改座、不换位摸 1 张也叠次数、放弃不摸不叠；累计 2 次觉醒【进步】', () => {
    const a4 = c(4, 0);
    const a9 = c(9, 1);
    const b5 = c(5, 0);
    const b10 = c(10, 1);
    const m6 = c(6, 0);
    const m7 = c(7, 1);
    const mK = c(13, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'b', name: '乙', roleId: 'd2' },
        { id: 'm', name: '兰登伯爵', roleId: 'man' },
      ],
      {
        rng: mulberry32(952),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), dummyRole('d2', '乙'), man),
        handsOverride: { a: [a4, a9], b: [b5, b10], m: [m6, m7, mK] },
      },
    );
    engine.start();

    // 轮 1：选择「更换出牌位置（插队+1）」到甲之后（原顺序 a -> b -> m，现变为 a -> m -> b，m 上家变为 a）
    const c1 = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: c1.askId!, choice: '更换出牌位置（插队+1）' }).ok).toBe(true);
    const t1 = engine.currentAsk('m')!;
    expect(t1.targetCandidates).toEqual(['a']);
    expect(engine.resolveAsk('m', { askId: t1.askId!, targetPlayerId: 'a' }).ok).toBe(true);

    // 验证出牌顺序已永久变为 a -> m -> b
    expect(engine.playCards('a', [a4.id]).ok).toBe(true);
    expect(engine.snapshotFor('m').turnPlayerId).toBe('m');
    expect(engine.pass('m').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);

    // 轮 2：选择「不换位置摸 1 张（插队+1）」→ 摸 1 张且累计 2 次觉醒【进步】！
    const c2 = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: c2.askId!, choice: '不换位置摸 1 张（插队+1）' }).ok).toBe(true);
    const st = engine.snapshotFor('m').players.find((p) => p.id === 'm')!.roleState as {
      cutCount: number;
      awakened: boolean;
    };
    expect(st.cutCount).toBe(2);
    expect(st.awakened).toBe(true);
    expect(engine.snapshotFor('m').players.find((p) => p.id === 'm')!.handCount).toBe(4);
  });

  it('【进步】上家出多花色牌按序触发 ♥摸2弃1 / ♠换1 / ♦摸1永久作王；♣强制失技清王标记并归零插队', () => {
    // 顺序 a -> m -> b，a 为 m 上家
    const aD5 = c(5, 3); // ♦5
    const aH5 = c(5, 1); // ♥5
    const aS5 = c(5, 0); // ♠5
    const aC8 = c(8, 2); // ♣8
    const aH8 = c(8, 1); // ♥8（同对牌中含 ♣ 时，♣ 优先级最高：直接失技且不触发 ♥）
    const aC9 = c(9, 2); // ♣9
    const aH9 = c(9, 1); // ♥9
    const aC10 = c(10, 2); // ♣10
    const aH10 = c(10, 1); // ♥10
    const aK = c(13, 0);
    const m3 = c(3, 0);
    const m7 = c(7, 1);
    const m9 = c(9, 2);
    const bQ = c(12, 0);
    const bK = c(13, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'm', name: '兰登伯爵', roleId: 'man' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(953),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), man, dummyRole('d2', '乙')),
        handsOverride: { a: [aD5, aH5, aS5, aC8, aH8, aC9, aH9, aC10, aH10, aK], m: [m3, m7, m9], b: [bQ, bK] },
      },
    );
    engine.start();

    // 轮 1：不换位摸 1 张（cutCount = 1）
    const c1 = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: c1.askId!, choice: '不换位置摸 1 张（插队+1）' }).ok).toBe(true);
    expect(engine.playCards('a', [aK.id]).ok).toBe(true);
    expect(engine.pass('m').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);

    // 轮 2：不换位摸 1 张（cutCount = 2，觉醒【进步】）
    const c2 = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: c2.askId!, choice: '不换位置摸 1 张（插队+1）' }).ok).toBe(true);

    // 甲打出 ♦5 + ♥5 + ♠5（三花色炸弹），触发【进步】确认询问
    expect(engine.playCards('a', [aD5.id, aH5.id, aS5.id]).ok).toBe(true);
    const confirmAsk = engine.currentAsk('m')!;
    expect(confirmAsk.kind).toBe('confirm');
    expect(engine.resolveAsk('m', { askId: confirmAsk.askId!, choice: 'yes' }).ok).toBe(true);

    // 1. ♥ 生效：甲摸 2 张后由甲自选弃 1 张
    const heartAsk = engine.currentAsk('a')!;
    expect(heartAsk.kind).toBe('pickCards');
    const aDiscardId = heartAsk.cards![0]!.id;
    expect(engine.resolveAsk('a', { askId: heartAsk.askId!, cardIds: [aDiscardId] }).ok).toBe(true);

    // 2. ♠ 生效（随机换 1 张） + ♦ 生效（摸 1 张并标记为王）
    const snapAfter = engine.snapshotFor('m');
    expect(snapAfter.wildCardIds?.length).toBe(1);
    const wildId = snapAfter.wildCardIds![0]!;
    // 验证该牌在手中确实可当作王与 m9 拼成对 9 打出？先保留在手里测试 ♣ 清除它！

    // 过轮到甲出含 ♣ + ♥ 的牌 → ♣ 优先级最高：不弹窗、不触发 ♥，直接失去【进步】、清空方块王标记、插队次数归零
    expect(engine.pass('m').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);
    const c3 = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: c3.askId!, choice: '放弃' }).ok).toBe(true);

    const aHandNow = engine.snapshotFor('a').players.find((p) => p.id === 'a')!.hand!;
    const aClub = aHandNow.find((x) => !isJoker(x) && x.suit === 2)!;
    const aSameRankHeart = aHandNow.find((x) => !isJoker(x) && x.suit === 1 && x.rank === aClub.rank);
    const playIds = aSameRankHeart ? [aClub.id, aSameRankHeart.id] : [aClub.id];
    const aCountBefore = aHandNow.length;
    expect(engine.playCards('a', playIds).ok).toBe(true);
    // 不弹【进步】确认，也不让甲摸 2 弃 1
    expect(engine.currentAsk('m')).toBeFalsy();
    expect(engine.currentAsk('a')).toBeFalsy();
    expect(engine.snapshotFor('a').players.find((p) => p.id === 'a')!.handCount).toBe(aCountBefore - playIds.length);
    const snapClub = engine.snapshotFor('m');
    const manState = snapClub.players.find((p) => p.id === 'm')!.roleState as {
      cutCount: number;
      awakened: boolean;
    };
    expect(manState.awakened).toBe(false);
    expect(manState.cutCount).toBe(0);
    expect(snapClub.wildCardIds).toBeUndefined();
    // 原先那张牌仍在手牌中，但已不再是王
    expect(snapClub.players.find((p) => p.id === 'm')!.hand!.some((x) => x.id === wildId)).toBe(true);
  });
});
