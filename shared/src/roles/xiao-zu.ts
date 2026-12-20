// 角色：小祖（教谕院 · 男老师，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const xiaoZu: RoleDef = {
  id: 'xiao-zu',
  name: '小祖',
  skills: [
    {
      id: 'zu-zhi',
      name: '阻止',
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE, SKILL_TIMING.ROUND_END],
      description:
        '【暂未实装】你的初始手牌为 2X 张，X 为游戏人数。出牌时，可以将你一次打出的手牌放在一名角色牌之上。若你一回合不出牌，你可以摸一张牌并将其放在一名角色牌之上。若你的角色牌上存在牌，你可以用之与自己同花色的手牌替换；若其他角色牌上存在三种不同花色，其弃置其中两张牌，并自此回合起下一次获得牌权时改为由你获得。',
    },
  ],
};

export default xiaoZu;
