// 皮肤目录定价一致性（《银鳞渡》同《牧云谣》）与大牌特效【洄游】倒序镜像判定测试。
import { describe, expect, it } from 'vitest';
import { RANK_2, RANK_3, type Rank } from '../cards';
import { classifyYinLinDuBigPlay, isBigPlayCombo, shouldPlayYinLinDuHuiYouVfx } from './bigPlayVfx';
import { getSkinCatalogItem } from './catalog';

describe('SKIN_CATALOG：海棠珍品传说《银鳞渡》定价与标签校验', () => {
  it('《银鳞渡》与巨渊《牧云谣》同价（1188 点数 / 258 积分 / 148 重复积分）且不含限定字样', () => {
    const myy = getSkinCatalogItem('mu-yun-yao');
    const yld = getSkinCatalogItem('yin-lin-du');
    expect(myy).toBeDefined();
    expect(yld).toBeDefined();
    expect(yld!.roleId).toBe('fishy');
    expect(yld!.name).toBe('银鳞渡');
    expect(yld!.quality).toBe('precious');
    expect(yld!.tagLabel).toBe('珍品传说');
    expect(yld!.tagLabel).not.toContain('限定');
    expect(yld!.directPrice).toBe(myy!.directPrice);
    expect(yld!.exchangePrice).toBe(myy!.exchangePrice);
    expect(yld!.dupTokens).toBe(myy!.dupTokens);
    expect(yld!.directPrice).toBe(1188);
    expect(yld!.exchangePrice).toBe(258);
    expect(yld!.dupTokens).toBe(148);
  });
});

describe('isBigPlayCombo / classifyYinLinDuBigPlay：大牌特效严格跟随【洄游】正倒序', () => {
  it('正序下仅单2/对2触发，单3/对3与普通点数不触发', () => {
    expect(isBigPlayCombo({ type: 'single', rank: RANK_2 }, false)).toBe(true);
    expect(isBigPlayCombo({ type: 'pair', rank: RANK_2 }, false)).toBe(true);
    expect(isBigPlayCombo({ type: 'single', rank: RANK_3 }, false)).toBe(false);
    expect(isBigPlayCombo({ type: 'pair', rank: RANK_3 }, false)).toBe(false);
    expect(isBigPlayCombo({ type: 'single', rank: 14 as Rank }, false)).toBe(false);
  });

  it('【洄游】倒序下仅单3/对3触发，单2/对2不再误触发（修复海棠 FMVP 倒序未随洄游切换问题）', () => {
    expect(isBigPlayCombo({ type: 'single', rank: RANK_3 }, true)).toBe(true);
    expect(isBigPlayCombo({ type: 'pair', rank: RANK_3 }, true)).toBe(true);
    expect(isBigPlayCombo({ type: 'single', rank: RANK_2 }, true)).toBe(false);
    expect(isBigPlayCombo({ type: 'pair', rank: RANK_2 }, true)).toBe(false);
    expect(isBigPlayCombo({ type: 'single', rank: 14 as Rank }, true)).toBe(false);
  });

  it('炸弹、顺子、连对、诅咒单王/对王正倒序均触发', () => {
    for (const rev of [false, true]) {
      expect(isBigPlayCombo({ type: 'bomb', rank: 7 as Rank }, rev)).toBe(true);
      expect(isBigPlayCombo({ type: 'straight', rank: 5 as Rank }, rev)).toBe(true);
      expect(isBigPlayCombo({ type: 'consecutivePairs', rank: 6 as Rank }, rev)).toBe(true);
      expect(isBigPlayCombo({ type: 'singleJoker', rank: RANK_2 }, rev)).toBe(true);
      expect(isBigPlayCombo({ type: 'jokerPair', rank: RANK_2 }, rev)).toBe(true);
    }
  });

  it('《银鳞渡》牌型特效映射：单/对跃波、顺子/连对溯江、3炸与4+/至尊炸分级', () => {
    expect(classifyYinLinDuBigPlay({ type: 'single', rank: RANK_2, length: 1 }, false)).toEqual({
      kind: 'leap',
      isPair: false,
    });
    expect(classifyYinLinDuBigPlay({ type: 'pair', rank: RANK_2, length: 2 }, false)).toEqual({
      kind: 'leap',
      isPair: true,
    });
    expect(classifyYinLinDuBigPlay({ type: 'single', rank: RANK_2, length: 1 }, true)).toBeNull();
    expect(classifyYinLinDuBigPlay({ type: 'single', rank: RANK_3, length: 1 }, true)).toEqual({
      kind: 'leap',
      isPair: false,
    });
    expect(classifyYinLinDuBigPlay({ type: 'pair', rank: RANK_3, length: 2 }, true)).toEqual({
      kind: 'leap',
      isPair: true,
    });
    expect(classifyYinLinDuBigPlay({ type: 'straight', rank: 5 as Rank, length: 3 }, false)).toEqual({
      kind: 'river-ribbon',
      isPair: false,
    });
    expect(classifyYinLinDuBigPlay({ type: 'consecutivePairs', rank: 8 as Rank, length: 4 }, true)).toEqual({
      kind: 'river-ribbon',
      isPair: false,
    });
    expect(classifyYinLinDuBigPlay({ type: 'bomb', rank: 7 as Rank, length: 3 }, false)).toEqual({
      kind: 'bomb',
      isPair: false,
    });
    expect(classifyYinLinDuBigPlay({ type: 'bomb', rank: 7 as Rank, length: 4 }, false)).toEqual({
      kind: 'grand-bomb',
      isPair: false,
    });
    expect(classifyYinLinDuBigPlay({ type: 'bomb', rank: RANK_2, length: 3 }, false)).toEqual({
      kind: 'grand-bomb',
      isPair: false,
    });
    expect(classifyYinLinDuBigPlay({ type: 'bomb', rank: RANK_2, length: 3 }, true)).toEqual({
      kind: 'bomb',
      isPair: false,
    });
    expect(classifyYinLinDuBigPlay({ type: 'bomb', rank: RANK_3, length: 3 }, true)).toEqual({
      kind: 'grand-bomb',
      isPair: false,
    });
  });

  it('《银鳞渡》【洄游】门控：海棠为起牌者或有其他特效时跳过银鱼环（仅桌布反馈），非起牌且无冲突时照常触发', () => {
    expect(
      shouldPlayYinLinDuHuiYouVfx({
        orderFlippedInRound: false,
        isLeaderOrLeadPlay: false,
        hasOtherActiveVfx: false,
      }),
    ).toBe(false);
    expect(
      shouldPlayYinLinDuHuiYouVfx({
        orderFlippedInRound: true,
        isLeaderOrLeadPlay: true,
        hasOtherActiveVfx: false,
      }),
    ).toBe(false);
    expect(
      shouldPlayYinLinDuHuiYouVfx({
        orderFlippedInRound: true,
        isLeaderOrLeadPlay: false,
        hasOtherActiveVfx: true,
      }),
    ).toBe(false);
    expect(
      shouldPlayYinLinDuHuiYouVfx({
        orderFlippedInRound: true,
        isLeaderOrLeadPlay: false,
        hasOtherActiveVfx: false,
      }),
    ).toBe(true);
  });
});
