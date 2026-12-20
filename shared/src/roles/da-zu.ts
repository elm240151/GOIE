// 角色：大祖（教谕院 · 男老师，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const daZu: RoleDef = {
  id: 'da-zu',
  name: '大祖',
  skills: [
    {
      id: 'coming-soon',
      name: '待实装',
      timing: SKILL_TIMING.ANYTIME,
      description: '【暂未实装】技能设计中，敬请期待。',
    },
  ],
};

export default daZu;
