import { describe, expect, it } from 'vitest';
import type { Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import mouPatrick from './mou-patrick';
import type { RoleDef, RoleRegistry } from './types';

let seq = 9400;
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

describe('角色：谋·圣帕特里克（无名）', () => {
  it('每轮开始可查看牌堆顶两张牌，选留一张置顶并弃另一张；响应他人时三方同花色令对方摸 X 张', () => {
    const a5s = c(5, 0); // ♠5
    const aK = c(13, 1);
    const p6s = c(6, 0); // ♠6
    const p9 = c(9, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'p', name: '谋·无名', roleId: 'mou-patrick' },
      ],
      {
        rng: mulberry32(801),
        startPlayerId: 'a',
        roles: mkRegistry(mouPatrick, dummyRole('d1', '甲')),
        handsOverride: { a: [a5s, aK], p: [p6s, p9] },
      },
    );

    const revSpade7 = c(7, 0);

    engine.start();

    const askStart = engine.currentAsk('p')!;
    expect(askStart.kind).toBe('choice');
    expect(askStart.options).toHaveLength(4);
    expect(engine.resolveAsk('p', { askId: askStart.askId!, choice: askStart.options![2]! }).ok).toBe(true);
    expect(engine.snapshotFor('p').discardCount).toBe(1);

    // 固定接下来翻牌堆顶为 ♠7
    (engine as unknown as { deck: Card[] }).deck.push(revSpade7);

    // 甲出 ♠5 → 谋·无名用 ♠6 压 → 询问是否翻牌堆顶 1 张
    expect(engine.playCards('a', [a5s.id]).ok).toBe(true);
    expect(engine.playCards('p', [p6s.id]).ok).toBe(true);

    const askResp = engine.snapshotFor('p').pendingAsk!;
    expect(askResp.kind).toBe('confirm');
    expect(engine.resolveAsk('p', { askId: askResp.askId, choice: 'yes' }).ok).toBe(true);

    // 翻出 ♠7，与被压牌 ♠5、响应牌 ♠6 存在同花色 ♠！甲摸 X=6 张（原剩 1 张 → 7 张）
    const snap = engine.snapshotFor('p');
    expect(snap.players.find((x) => x.id === 'a')!.handCount).toBe(7);
    expect(snap.discardCount).toBe(3); // 起牌弃 1 + 被压的 ♠5 + 翻出的 ♠7 均已进弃牌堆
  });

  it('响应他人时只要展示牌与己方或对方任一方存在相同花色即命中', () => {
    const a5h = c(5, 1); // ♥5
    const aK = c(13, 2);
    const p6s = c(6, 0); // ♠6
    const p9 = c(9, 2);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'p', name: '谋·无名', roleId: 'mou-patrick' },
      ],
      {
        rng: mulberry32(8010),
        startPlayerId: 'a',
        roles: mkRegistry(mouPatrick, dummyRole('d1', '甲')),
        handsOverride: { a: [a5h, aK], p: [p6s, p9] },
      },
    );

    engine.start();
    const askStart = engine.currentAsk('p')!;
    expect(engine.resolveAsk('p', { askId: askStart.askId!, choice: askStart.options![0]! }).ok).toBe(true);

    const revSpade7 = c(7, 0); // ♠7：只与响应牌 ♠6 同花色，与被压牌 ♥5 不同花色
    (engine as unknown as { deck: Card[] }).deck.push(revSpade7);

    expect(engine.playCards('a', [a5h.id]).ok).toBe(true);
    expect(engine.playCards('p', [p6s.id]).ok).toBe(true);
    const askResp = engine.snapshotFor('p').pendingAsk!;
    expect(engine.resolveAsk('p', { askId: askResp.askId, choice: 'yes' }).ok).toBe(true);

    const snap = engine.snapshotFor('p');
    expect(snap.players.find((x) => x.id === 'a')!.handCount).toBe(7); // 原剩 1 + X=6
  });
});
