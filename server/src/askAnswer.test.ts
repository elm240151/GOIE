// 客户端询问答案 → 引擎答案的字段映射回归测试。
// 背景（2026-12-07 用户反馈「星劫点了没反应」）：room.useSkill 原先手工逐字段重建答案，
// 新增的 allocation 没同步进去，引擎拿到 undefined 就当「超时/弃权」随机分配了——
// 表现就是面板点了没反应。这里锁住每个字段都必须透传。
import { describe, expect, it } from 'vitest';
import { toAskAnswer } from './room';

describe('toAskAnswer：询问答案字段透传', () => {
  it('透传分配面板的 allocation（漏传会被当成超时随机分）', () => {
    const a = toAskAnswer({ askId: 'ask-1', allocation: { p0: 2, p1: 1 } });
    expect(a.askId).toBe('ask-1');
    expect(a.allocation).toEqual({ p0: 2, p1: 1 });
  });

  it('透传出牌 / 目标 / 猜数 / 换牌等既有字段', () => {
    const a = toAskAnswer({
      askId: 'ask-2',
      choice: 'yes',
      cardIds: [11, 12],
      targetPlayerId: 'p1',
      guess: 7,
      swapSpec: { joker: 1 },
    });
    expect(a).toMatchObject({
      askId: 'ask-2',
      choice: 'yes',
      cardIds: [11, 12],
      targetPlayerId: 'p1',
      guess: 7,
      swapSpec: { joker: 1 },
    });
  });

  it('透传排序（嘟嘟可【星枢】：漏传会丢掉玩家排好的摸牌顺序）', () => {
    const a = toAskAnswer({ askId: 'ask-3', order: [31, 12, 7] });
    expect(a.order).toEqual([31, 12, 7]);
  });
});
