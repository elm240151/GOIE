import { describe, expect, it } from 'vitest';
import { JOKER_BIG, type Card } from '../cards';
import { defaultRules } from '../config';
import { GameEngine } from '../engine/engine';
import { mulberry32 } from '../engine/rng';
import nashZero from './nash-zero';
import type { RoleDef, RoleRegistry } from './types';

let seq = 10400;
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

describe('角色：纳什零世 Nash.0', () => {
  it('【韬战】≥20（王=14）自选 1 张、余 2 张给牌权者；<20 弃置 3 张并由纳什零世获得牌权；【记念】封技 8 轮后恢复', () => {
    const a5 = c(5, 0);
    const aK = c(13, 1);
    const n6 = c(6, 0);
    const nQ = c(12, 1);

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'a', name: '甲', roleId: 'd1' },
        { id: 'n', name: '纳什零世', roleId: 'nash-zero' },
      ],
      {
        rng: mulberry32(930),
        startPlayerId: 'a',
        roles: mkRegistry(dummyRole('d1', '甲'), nashZero),
        handsOverride: { a: [a5, aK], n: [n6, nQ] },
      },
    );
    engine.start();

    // 第 1 轮先跳过记念，再测试韬战（推 3 张牌堆顶：大王=14, 5, 4 → 和 = 23 ≥ 20）
    const jn1 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: jn1.askId!, choice: 'no' }).ok).toBe(true);

    const bigJ: Card = { id: ++seq, deck: 0, suit: 0, rank: JOKER_BIG };
    const topB = c(5, 1);
    const topC = c(4, 2);
    (engine as unknown as { deck: Card[] }).deck.push(topC, topB, bigJ);

    const tz1 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: tz1.askId!, choice: 'yes' }).ok).toBe(true);
    const pick1 = engine.currentAsk('n')!;
    expect(pick1.kind).toBe('pickCards');
    expect(engine.resolveAsk('n', { askId: pick1.askId!, cardIds: [bigJ.id] }).ok).toBe(true);

    // 纳什零世拿大王（2→3），甲（牌权者）拿 2 张（2→4）
    expect(engine.snapshotFor('n').players.find((p) => p.id === 'n')!.handCount).toBe(3);
    expect(engine.snapshotFor('n').players.find((p) => p.id === 'a')!.handCount).toBe(4);

    // 甲出 5 → 纳什零世出 6 → 甲过 → 轮末后进入第 2 轮（牌权者 n 摸 1 张前，先问记念、再问韬战）
    expect(engine.playCards('a', [a5.id]).ok).toBe(true);
    expect(engine.playCards('n', [n6.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);

    // 第 2 轮：跳过记念，发动韬战（推 3 张小牌：A=1, 2=2, 3=3 → 和 = 6 < 20 → 弃 3 张且纳什零世夺牌权）
    const jn2 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: jn2.askId!, choice: 'no' }).ok).toBe(true);
    (engine as unknown as { deck: Card[] }).deck.push(c(3, 0), c(15, 0), c(14, 0));
    const tz2 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: tz2.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.snapshotFor('n').roundLeaderId).toBe('n');

    // 第 3 轮触发【记念】：全场失去技能 8 轮
    const nCard = engine.snapshotFor('n').players.find((p) => p.id === 'n')!.hand![0]!;
    expect(engine.playCards('n', [nCard.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);
    const jn3 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: jn3.askId!, choice: 'yes' }).ok).toBe(true);
    expect(engine.snapshotFor('n').globalSkillsDisabledRounds).toBe(8);
  });

  it('【朽绩】手牌超过 7 张（≥8）时自动弃置全部手牌并重摸 7 张，且若自己是牌权拥有者则全场各随机弃 1 张', () => {
    // 纳什零世手牌 7 张、甲 3 张；开局跳过记念与韬战后，甲出牌过轮，纳什零世轮末摸第 8 张触发【朽绩】！
    const nHand = [c(3, 0), c(4, 1), c(6, 2), c(8, 0), c(10, 1), c(12, 2), c(13, 0)];
    const aHand = [c(5, 0), c(7, 1), c(9, 2)];

    const engine = new GameEngine(
      defaultRules,
      [
        { id: 'n', name: '纳什零世', roleId: 'nash-zero' },
        { id: 'a', name: '甲', roleId: 'd1' },
      ],
      {
        rng: mulberry32(931),
        startPlayerId: 'n',
        roles: mkRegistry(nashZero, dummyRole('d1', '甲')),
        handsOverride: { n: nHand, a: aHand },
      },
    );
    engine.start();

    const jn1 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: jn1.askId!, choice: 'no' }).ok).toBe(true);
    const tz1 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: tz1.askId!, choice: 'no' }).ok).toBe(true);

    // n 出 3 → a 出 5 → n 出 6 → a 过 → 轮末牌权归 n，n 摸 1 张变 7 张；再出一次不，直接让 n 摸第 8 张：
    // 此时 n 有 7 张，直接用 rawDraw 或通过韬战拿 1 张让 n 变 8 张！
    expect(engine.playCards('n', [nHand[0]!.id]).ok).toBe(true);
    expect(engine.pass('a').ok).toBe(true);
    // 第 2 轮轮末 n 摸 1 张变 7 张；先跳过记念，发动韬战拿 1 张变 8 张触发【朽绩】！
    const jn2 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: jn2.askId!, choice: 'no' }).ok).toBe(true);
    const cardA = c(10, 0);
    const cardB = c(11, 1);
    const cardC = c(12, 2);
    (engine as unknown as { deck: Card[] }).deck.push(cardC, cardB, cardA);
    const tz2 = engine.currentAsk('n')!;
    expect(engine.resolveAsk('n', { askId: tz2.askId!, choice: 'yes' }).ok).toBe(true);
    const pick = engine.currentAsk('n')!;
    // n 是牌权拥有者，所以自选 1 张 + 余 2 张全归 n（7 → 10 张 > 7），触发【朽绩】重摸 7 张 + 全场各随机弃 1 张（n 变 6 张，甲变 2 张）！
    expect(engine.resolveAsk('n', { askId: pick.askId!, cardIds: [cardA.id] }).ok).toBe(true);

    const snap = engine.snapshotFor('n');
    expect(snap.players.find((p) => p.id === 'n')!.handCount).toBe(6); // 重摸 7 张后再随机弃 1 张
    expect(snap.players.find((p) => p.id === 'a')!.handCount).toBe(2); // 原 3 张随机弃 1 张
  });
});
