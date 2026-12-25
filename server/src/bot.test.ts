// 人机策略单测（server/src/bot.ts）：手牌估价、死局识别、保牌/激进/过牌决策。
import { describe, expect, it } from 'vitest';
import { defaultRules, parseCombo, type Card, type CardRank, type Combo } from '@gdys/shared';
import {
  botBallotVote,
  BotMemoryTracker,
  evaluateHand,
  estimateMoves,
  findNextOpponentId,
  planBotTurn,
  type BotView,
} from './bot';

let seq = 1;
function card(rank: CardRank): Card {
  return { id: seq++, deck: 0, suit: 0, rank };
}
function hand(...ranks: CardRank[]): Card[] {
  return ranks.map((r) => card(r));
}
function single(rank: CardRank): Combo {
  const c = parseCombo([card(rank)], defaultRules);
  if (!c) throw new Error('构造单张失败');
  return c;
}
function view(cards: Card[], opts: Partial<BotView> = {}): BotView {
  return {
    selfId: 'me',
    hand: cards,
    table: null,
    tableOwnerId: null,
    orderReversed: false,
    soloJoker: false,
    liu2Exempt: false,
    heldCount: 0,
    opponents: [
      { id: 'a', handCount: 6, eliminated: false },
      { id: 'b', handCount: 6, eliminated: false },
    ],
    ...opts,
  };
}

describe('estimateMoves：剩余手数估价', () => {
  it('一整条顺子算一手', () => {
    expect(estimateMoves(hand(3, 4, 5, 6, 7))).toBe(1);
  });

  it('炸弹 + 顺子算两手', () => {
    expect(estimateMoves(hand(7, 7, 7, 3, 4, 5, 6))).toBe(2);
  });

  it('王可以补顺子缺口', () => {
    expect(estimateMoves(hand(3, 4, 5, 16))).toBe(1);
  });

  it('连对算一手', () => {
    expect(estimateMoves(hand(3, 3, 4, 4, 5, 5))).toBe(1);
  });
});

describe('evaluateHand：留 2/3 死局重罚', () => {
  it('只剩一张 2 = 死局', () => {
    const alone2 = evaluateHand(hand(15));
    expect(alone2).toBeGreaterThanOrEqual(1000);
  });

  it('只剩两张 2 = 死局', () => {
    expect(evaluateHand(hand(15, 15))).toBeGreaterThanOrEqual(1000);
  });

  it('留 2 + 王 = 死局', () => {
    expect(evaluateHand(hand(15, 16))).toBeGreaterThanOrEqual(1000);
  });

  it('倒序时留 3 才是死局', () => {
    expect(evaluateHand(hand(3), defaultRules, true)).toBeGreaterThanOrEqual(1000);
    expect(evaluateHand(hand(15), defaultRules, true)).toBeLessThan(10);
  });

  it('辛歼神秘豁免留 2 死局', () => {
    expect(evaluateHand(hand(15), defaultRules, false, false, true)).toBeLessThan(10);
  });

  it('普通散牌分正常', () => {
    expect(evaluateHand(hand(14))).toBeLessThan(10);
  });
});

describe('planBotTurn：出牌决策', () => {
  it('起牌优先出整条顺子而不是散拆', () => {
    const plan = planBotTurn(view(hand(3, 4, 5, 6, 7, 8, 9, 9)));
    expect(plan.pass).toBe(false);
    expect(plan.plays[0]!.type).toBe('straight');
    expect(plan.plays[0]!.cards.length).toBeGreaterThanOrEqual(6);
  });

  it('跟单张用能管的最小单张，不动炸弹', () => {
    const plan = planBotTurn(view(hand(6, 7, 7, 7), { table: single(5) }));
    expect(plan.pass).toBe(false);
    expect(plan.plays[0]!.type).toBe('single');
    expect(plan.plays[0]!.rank).toBe(6);
  });

  it('跟牌只能恰好 +1：没有 6 时宁可过也不拆炸弹', () => {
    const plan = planBotTurn(view(hand(9, 9, 9, 3), { table: single(5) }));
    expect(plan.pass).toBe(true);
    expect(plan.plays[0]!.type).toBe('bomb');
  });

  it('只剩两张 2 时不跟单张（不把自己打成留 2 死局）', () => {
    const plan = planBotTurn(view(hand(15, 15), { table: single(13) }));
    expect(plan.pass).toBe(true);
  });

  it('对手只剩 1 张时敢用炸弹拦截', () => {
    const plan = planBotTurn(
      view(hand(14, 14, 14), {
        table: single(13),
        tableOwnerId: 'a',
        opponents: [
          { id: 'a', handCount: 1, eliminated: false },
          { id: 'b', handCount: 6, eliminated: false },
        ],
      })
    );
    expect(plan.pass).toBe(false);
    expect(plan.plays[0]!.type).toBe('bomb');
  });

  it('起牌必须出牌（即使只剩大牌）', () => {
    const plan = planBotTurn(view(hand(14, 15)));
    expect(plan.pass).toBe(false);
    expect(plan.plays.length).toBeGreaterThan(0);
  });

  it('压不过 2 且无炸弹时只能过', () => {
    const plan = planBotTurn(view(hand(3, 4), { table: single(15) }));
    expect(plan.pass).toBe(true);
    expect(plan.plays).toEqual([]);
  });

  it('起牌先出 2、把 3 留到最后（避免收不了尾）', () => {
    const plan = planBotTurn(view(hand(15, 3)));
    expect(plan.plays[0]!.rank).toBe(15);
  });

  it('起牌赌顺子：手持相邻两张（5,6）+ 安全牌 A 时，先出 A 保留 5-6 赌摸牌成顺', () => {
    const plan = planBotTurn(view(hand(5, 6, 14)));
    expect(plan.pass).toBe(false);
    expect(plan.plays[0]!.type).toBe('single');
    expect(plan.plays[0]!.rank).toBe(14);
  });

  it('起牌赌顺子：手持相邻两张（5,6）+ 2 时，先出 2 锁牌权赌摸牌成顺', () => {
    const plan = planBotTurn(view(hand(5, 6, 15)));
    expect(plan.pass).toBe(false);
    expect(plan.plays[0]!.type).toBe('single');
    expect(plan.plays[0]!.rank).toBe(15);
  });

  it('无相邻顺子听牌时（5,9,A），起牌仍正常出低单 5', () => {
    const plan = planBotTurn(view(hand(5, 9, 14)));
    expect(plan.plays[0]!.type).toBe('single');
    expect(plan.plays[0]!.rank).toBe(5);
  });

  it('报单防守：对手只剩 1 张时，手持 5+A 优先出 A 锁死报单对手（不送 5）', () => {
    const plan = planBotTurn(
      view(hand(5, 14), {
        opponents: [
          { id: 'a', handCount: 1, eliminated: false },
          { id: 'b', handCount: 6, eliminated: false },
        ],
      })
    );
    expect(plan.plays[0]!.type).toBe('single');
    expect(plan.plays[0]!.rank).toBe(14);
  });

  it('报单防守：对手只剩 1 张时，优先出对子（报单对手绝对接不了）', () => {
    const plan = planBotTurn(
      view(hand(5, 6, 6), {
        opponents: [
          { id: 'a', handCount: 1, eliminated: false },
          { id: 'b', handCount: 6, eliminated: false },
        ],
      })
    );
    expect(plan.plays[0]!.type).toBe('pair');
    expect(plan.plays[0]!.rank).toBe(6);
  });

  it('记牌 + 过牌预测：报单对手此前对单 7 过牌（推断无 8），优先出安全的 7 而非危险的 5', () => {
    const plan = planBotTurn(
      view(hand(5, 7), {
        opponents: [{ id: 'a', handCount: 1, eliminated: false }],
        memory: {
          seenRanks: {},
          likelyMissingSingle: { a: [8] },
          likelyMissingPair: {},
        },
      })
    );
    expect(plan.plays[0]!.type).toBe('single');
    expect(plan.plays[0]!.rank).toBe(7);
  });

  it('记牌绝张感知：所有 6（12 张）均已打出时，报单局面敢出绝张 5 而非危险的 9', () => {
    const plan = planBotTurn(
      view(hand(5, 9), {
        opponents: [{ id: 'a', handCount: 1, eliminated: false }],
        memory: {
          seenRanks: { 6: 12 },
          likelyMissingSingle: {},
          likelyMissingPair: {},
        },
      })
    );
    expect(plan.plays[0]!.type).toBe('single');
    expect(plan.plays[0]!.rank).toBe(5);
  });

  it('对手手牌健康时：不为了管普通单 5 而拆掉手中的 666 炸弹', () => {
    const plan = planBotTurn(
      view(hand(6, 6, 6, 3, 9), {
        table: single(5),
        tableOwnerId: 'a',
        opponents: [
          { id: 'a', handCount: 6, eliminated: false },
          { id: 'b', handCount: 7, eliminated: false },
        ],
      })
    );
    expect(plan.pass).toBe(true);
  });

  it('对手手牌健康时：不无脑交单 2 管普通小单张，稳健过牌保留王牌', () => {
    const plan = planBotTurn(
      view(hand(3, 9, 15), {
        table: single(7),
        tableOwnerId: 'a',
        opponents: [
          { id: 'a', handCount: 6, eliminated: false },
          { id: 'b', handCount: 6, eliminated: false },
        ],
      })
    );
    expect(plan.pass).toBe(true);
  });

  it('下家手牌 ≤ 2 时提高压制优先级：敢用单 2 主动截断不让下家顺走', () => {
    const plan = planBotTurn(
      view(hand(3, 9, 15), {
        table: single(7),
        tableOwnerId: 'a',
        nextOpponentId: 'b',
        opponents: [
          { id: 'a', handCount: 6, eliminated: false },
          { id: 'b', handCount: 1, eliminated: false },
        ],
      })
    );
    expect(plan.pass).toBe(false);
    expect(plan.plays[0]!.rank).toBe(15);
  });

  it('findNextOpponentId：支持顺时针/逆时针并跳过已淘汰座位', () => {
    const seats = [
      { id: 'p0', eliminated: false },
      { id: 'p1', eliminated: true },
      { id: 'p2', eliminated: false },
      { id: 'p3', eliminated: false },
    ];
    expect(findNextOpponentId(seats, 'p0', 1)).toBe('p2');
    expect(findNextOpponentId(seats, 'p0', -1)).toBe('p3');
  });
});

describe('BotMemoryTracker：公共信息记牌器', () => {
  it('记录出牌计数、从过牌推断缺失点数，摸牌后清空对应玩家推断', () => {
    const tracker = new BotMemoryTracker();
    const played7 = single(7);
    tracker.observe({ seq: 1, type: 'cards:played', playerId: 'p1', combo: played7 }, played7, false);
    // 同一张牌不重复计数
    tracker.observe({ seq: 2, type: 'cards:played', playerId: 'p1', combo: played7 }, played7, false);
    expect(tracker.snapshot().seenRanks[7]).toBe(1);

    // p2 对单 7 过牌 → 推断 p2 大概率缺少单 8
    tracker.observe({ seq: 3, type: 'passed', playerId: 'p2' }, played7, false);
    expect(tracker.snapshot().likelyMissingSingle['p2']).toEqual([8]);

    // p2 摸牌后清空其缺失推断
    tracker.observe({ seq: 4, type: 'cards:drawn', playerId: 'p2', count: 1 }, null, false);
    expect(tracker.snapshot().likelyMissingSingle['p2']).toBeUndefined();
  });
});

describe('botBallotVote：巨渊【暂信】同步投票的人机选择', () => {
  it('同一 askId + 座位结果稳定（确定性，不依赖 Math.random）', () => {
    const a = botBallotVote('ask-1', 'p1', 9);
    const b = botBallotVote('ask-1', 'p1', 9);
    expect(a).toBe(b);
  });

  it('不同询问/不同座位会产生质疑与暂信两种结果（不会永远一边倒）', () => {
    const votes = new Set<string>();
    for (let i = 0; i < 40; i++) votes.add(botBallotVote(`ask-${i}`, 'p2', 15));
    expect(votes.has('challenge')).toBe(true);
    expect(votes.has('accept')).toBe(true);
  });
});
