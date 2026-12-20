// 角色：晓（教谕院 · 女老师，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const xiao: RoleDef = {
  id: 'xiao',
  name: '晓',
  skills: [
    {
      id: 'coming-soon',
      name: '待实装',
      timing: SKILL_TIMING.ANYTIME,
      description: '【暂未实装】技能设计中，敬请期待。',
    },
  ],
};

export default xiao;
