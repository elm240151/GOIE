// 角色：中哥（教谕院 · 男老师，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const zhongGe: RoleDef = {
  id: 'zhong-ge',
  name: '中哥',
  skills: [
    {
      id: 'qiao-qiang',
      name: '敲墙',
      timing: SKILL_TIMING.DRAW_PHASE,
      description: '【暂未实装】你摸牌的数量始终为游戏人数且你没有手牌上限。',
    },
    {
      id: 'kou-fen',
      name: '扣分',
      timing: SKILL_TIMING.PLAY_PHASE,
      description: '【暂未实装】每当你打出一张牌时，你弃置两张牌；当你的牌被别人压时，你弃置一张牌。你手牌数小于游戏人数时不得以此法弃置手牌。',
    },
  ],
};

export default zhongGe;
