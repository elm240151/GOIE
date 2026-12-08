import { RANK_2, RANK_3 } from '../cards';
import type { RoleDef } from './types';

/**
 * 巨渊 Honesty（第 27 号）
 *
 * 【暂信】（2026-12-08 用户定稿）：每轮限一次，出牌时可以把其中一张盖下、并声明它的点数；
 *   其余人同时选择「质疑 / 暂信」（互相看不到别人的选择，超时视为暂信）：
 *   - 无人质疑 → 这张牌按声明的点数照常打出（盖着打，亮牌只在有人质疑时）；
 *   - 有人质疑且声明属实 → 亮出这张牌，**这手牌照样打出**，每个质疑失败的人各摸 1 张；
 *   - 有人质疑且声明不实 → 亮出这张牌，只把它收回手里（其余手牌不动）、巨渊摸 1 张，
 *     本次出牌无效，回合仍在。
 *   任何牌型都能盖，但一手只盖一张；王不能作为盖下的牌。
 * 【晋升】：手牌 ≥7 时，盖下的牌不能被质疑（直接按声明点数打出）。
 *
 * 引擎实现：`playCards(playerId, cardIds, undefined, { cardId, rank })` + `RoleDef.declaration`。
 */
const juyuan: RoleDef = {
  id: 'juyuan',
  seatOrder: 27,
  name: '巨渊',
  skills: [
    {
      id: 'zan-xin',
      name: '暂信',
      description:
        '每轮限一次：出牌时可把其中一张盖下并声明点数，其余人同时选择质疑或暂信（超时视为暂信）。无人质疑则按声明点数照常打出；质疑属实则亮牌、这手牌照样打出、质疑者各摸 1 张；声明不实则亮牌、把这张收回手中并摸 1 张，本次出牌无效。',
    },
    {
      id: 'jin-sheng',
      name: '晋升',
      description: '手牌≥7 张时，你盖下的牌不能被质疑（直接按声明点数打出）。',
    },
  ],
  declaration: { minRank: RANK_3, maxRank: RANK_2 },
};

export default juyuan;
