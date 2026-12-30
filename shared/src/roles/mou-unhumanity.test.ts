import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import mouUnhumanity from './mou-unhumanity';
import type { RoleDef, RoleRegistry } from './types';

let seq = 10000;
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

describe('角色：谋·儒艮 Unhumanity', () => {
  it('【黑脸】前半段：轮末将牌权者摸牌改为判定至红牌，获得所有黑牌且可把红牌交给牌权拥有者', () => {
    const a5 = c(5, 0);
    const aK = c(13, 1);
    const m7 = c(7, 0);
    const mQ = c(12, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'm', name: '谋·儒艮', roleId: 'mou-unhumanity' },
      ],
      {
        rng: mulberry32(912),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), mouUnhumanity),
        handsOverride: { a: [a5, aK], m: [m7, mQ] },
      },
    );
    engine.start();

    // 固定牌堆顶（从末尾 pop）：顶 = ♠4(黑), 次 = ♣6(黑), 第三 = ♥8(红)
    const blk1 = c(4, 0);
    const blk2 = c(6, 2);
    const red1 = c(8, 1);
    (engine as unknown as { deck: Card[] }).deck.push(red1, blk2, blk1);

    // 甲出 5 → 谋·儒艮过 → 轮末询问是否发动【黑脸】
    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    expect(engine.pass('m').ok).toBe(true);
    const ask1 = engine.currentAsk('m')!;
    expect(ask1.kind).toBe('confirm');
    const rJudge = engine.resolveAsk('m', { askId: ask1.askId!, choice: 'yes' });
    expect(rJudge.ok).toBe(true);
    const judgeEvents = [...(rJudge.ok ? rJudge.events : []), ...engine.drainEvents()].filter(
      (e) => e.type === 'cards:revealed' && e.purpose === '黑脸判定',
    );
    expect(judgeEvents.length).toBe(3);
    for (const ev of judgeEvents) {
      if (ev.type === 'cards:revealed') {
        expect(ev.playerId).toBe('m');
        expect(ev.cardOwners).toBeUndefined();
      }
    }

    // 判定出 2 黑 + 1 红，询问红牌去向 → 选「交给牌权拥有者」
    const ask2 = engine.currentAsk('m')!;
    expect(ask2.kind).toBe('choice');
    expect(engine.resolveAsk('m', { askId: ask2.askId!, choice: '交给牌权拥有者' }).ok).toBe(true);

    const snap = engine.snapshotFor('m');
    // 谋·儒艮原 2 张 + 2 黑牌 = 4 张；甲原剩 1 张 + 收到红牌（不额外摸轮末那 1 张）= 2 张
    expect(snap.players.find((p) => p.id === 'm')!.handCount).toBe(4);
    expect(snap.players.find((p) => p.id === 'a')!.handCount).toBe(2);
    expect(snap.players.find((p) => p.id === 'a')!.hand).toBeNull();
  });

  it('【黑脸】后半段：手牌从 ≤10 跨过 >10 时触发判定至黑牌，将所有红牌与红色判定牌随机均分给他人', () => {
    const mHand = Array.from({ length: 10 }, (_, i) => c(((i % 9) + 3) as Card['rank'], (i % 2) as Card['suit']));
    const a5 = c(5, 0);
    const aK = c(13, 0);
    const b6 = c(6, 0);
    const bQ = c(12, 0);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'm', name: '谋·儒艮', roleId: 'mou-unhumanity' },
        { id: 'b', name: '乙', roleId: 'd2' },
      ],
      {
        rng: mulberry32(913),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), mouUnhumanity, dummyRole('d2', '乙')),
        handsOverride: { a: [a5, aK], m: mHand, b: [b6, bQ] },
      },
    );
    engine.start();

    // 构造牌堆顶：顶 = ♠4(黑) → 轮末发动黑脸前段拿到 ♠4 跨过 10→11；随后红牌判定：♥9(红), ♦J(红), ♣10(黑)
    const blackLead = c(4, 0);
    const redTrigger = c(8, 1);
    const redJudge1 = c(9, 1);
    const redJudge2 = c(11, 3);
    const blackStop = c(10, 2);
    (engine as unknown as { deck: Card[] }).deck.push(blackStop, redJudge2, redJudge1, redTrigger, blackLead);

    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    expect(engine.pass('m').ok).toBe(true);
    expect(engine.pass('b').ok).toBe(true);

    // 前半段黑脸判定：拿 blackLead(手牌 10→11)，redTrigger 放弃牌堆
    const ask1 = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: ask1.askId!, choice: 'yes' }).ok).toBe(true);
    const ask2 = engine.currentAsk('m')!;
    expect(engine.resolveAsk('m', { askId: ask2.askId!, choice: '放入弃牌堆' }).ok).toBe(true);

    // 跨过 10 阈值触发后半段确认询问！
    const crossAsk = engine.currentAsk('m')!;
    expect(crossAsk.kind).toBe('confirm');
    expect(engine.resolveAsk('m', { askId: crossAsk.askId!, choice: 'yes' }).ok).toBe(true);

    // 谋·儒艮原手牌中有 5 张红牌 + 2 张红色判定牌 = 7 张红牌随机均分给甲和乙（手牌全黑剩 6 张，甲乙共 +7 张）
    const snap = engine.snapshotFor('m');
    expect(snap.players.find((p) => p.id === 'm')!.handCount).toBe(6);
    const aCount = snap.players.find((p) => p.id === 'a')!.handCount;
    const bCount = snap.players.find((p) => p.id === 'b')!.handCount;
    expect(aCount + bCount).toBe(3 + 7); // 原甲 1 + 乙 2 = 3，加上分得的 7 张红牌
    expect(Math.abs((aCount - 1) - (bCount - 2))).toBeLessThanOrEqual(1);
  });
});
