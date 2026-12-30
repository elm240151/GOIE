// 皮肤大牌特效统一牌型判定（纯函数，前后端单测共用；严格遵循【洄游】先判后切倒序镜像口径）。
import { RANK_2, RANK_3 } from '../cards';
import type { Combo } from '../engine/combos';

export type YinLinDuBigPlayKind = 'leap' | 'river-ribbon' | 'bomb' | 'grand-bomb';

/**
 * 判断一手出牌是否触发皮肤大牌特效（FMVP / 无双 / 珍品传说 / 敦煌通用）：
 * - 炸弹、顺子、连对、诅咒单王/对王：正倒序均触发；
 * - 单张 / 对子：正序仅 2（rank 15）触发；【洄游】倒序期间仅 3（rank 3）触发，倒序打 2 不触发。
 */
export function isBigPlayCombo(combo: Pick<Combo, 'type' | 'rank'>, orderReversed: boolean): boolean {
  if (
    combo.type === 'bomb' ||
    combo.type === 'straight' ||
    combo.type === 'consecutivePairs' ||
    combo.type === 'singleJoker' ||
    combo.type === 'jokerPair'
  ) {
    return true;
  }
  if (combo.type === 'single' || combo.type === 'pair') {
    return orderReversed ? combo.rank === RANK_3 : combo.rank === RANK_2;
  }
  return false;
}

export interface HuiYouVfxGateInput {
  /** 同轮内 orderReversed 是否实际翻转 */
  orderFlippedInRound: boolean;
  /** 触发【洄游】的海棠是否为本轮起牌者，或本手为起牌第一手（prevTable === null） */
  isLeaderOrLeadPlay: boolean;
  /** 当前是否有其他大牌 / 技能 / 翻牌特效正在播放或刚触发 */
  hasOtherActiveVfx: boolean;
}

/**
 * 判断海棠《银鳞渡》【洄游】是否应播放前景银鱼水纹环：
 * - 海棠为起牌者（或起牌首手）时不播，仅通过动态桌布水流反向与边框提示；
 * - 存在其他大牌 / 技能 / 翻牌特效时自动让路，仅通过桌布反馈；
 * - 不设额外冷却。
 */
export function shouldPlayYinLinDuHuiYouVfx(input: HuiYouVfxGateInput): boolean {
  if (!input.orderFlippedInRound) return false;
  if (input.isLeaderOrLeadPlay) return false;
  if (input.hasOtherActiveVfx) return false;
  return true;
}

/** 将大牌牌型映射为海棠《银鳞渡》专属 Canvas 2D 特效档位 */
export function classifyYinLinDuBigPlay(
  combo: Pick<Combo, 'type' | 'rank' | 'length'>,
  orderReversed: boolean,
): { kind: YinLinDuBigPlayKind; isPair: boolean } | null {
  if (!isBigPlayCombo(combo, orderReversed)) return null;
  if (combo.type === 'bomb') {
    const isSupremeRank = orderReversed ? combo.rank === RANK_3 : combo.rank === RANK_2;
    return { kind: combo.length >= 4 || isSupremeRank ? 'grand-bomb' : 'bomb', isPair: false };
  }
  if (combo.type === 'jokerPair') {
    return { kind: 'grand-bomb', isPair: false };
  }
  if (combo.type === 'straight' || combo.type === 'consecutivePairs') {
    return { kind: 'river-ribbon', isPair: false };
  }
  return { kind: 'leap', isPair: combo.type === 'pair' };
}
