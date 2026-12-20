// 角色：吉吉（教谕院 · 男老师，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const jiJi: RoleDef = {
  id: 'ji-ji',
  name: '吉吉',
  skills: [
    {
      id: 'wu-ren',
      name: '误认',
      timing: SKILL_TIMING.ROUND_END,
      description: '【暂未实装】回合结束时，你可以令一名本回合内既未发动技能又未出牌者获得牌权。以此法获得牌权者，出牌后不得继续响应他人的牌。',
    },
    {
      id: 'liao-jie',
      name: '了解',
      timing: SKILL_TIMING.ANYTIME,
      description: '【暂未实装】每局限 X 次，你可以令一名手牌数大于等于 3 的人重铸其所有手牌。',
    },
  ],
};

export default jiJi;
