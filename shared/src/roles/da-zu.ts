// 角色：大祖（教谕院 · 男老师，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const daZu: RoleDef = {
  id: 'da-zu',
  name: '大祖',
  skills: [
    {
      id: 'zu-zhi',
      name: '阻滞',
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE],
      description:
        '【暂未实装】你的初始手牌为 2X 张，X 为游戏人数。每当你出牌时，可以将一张你打出的手牌放在一名角色牌之上。若该角色牌上存在 6 张手牌，其在 6 张手牌中随机选取一张手牌，为红桃则被剔除游戏，否则获得剩余牌。特别地，你可以随时对自己进行判定。',
    },
  ],
};

export default daZu;
