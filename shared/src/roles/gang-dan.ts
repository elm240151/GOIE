// 角色：钢蛋（群星署 · R.F 衍生物，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const gangDan: RoleDef = {
  id: 'gang-dan',
  name: '钢蛋',
  skills: [
    {
      id: 'coming-soon',
      name: '待实装',
      timing: SKILL_TIMING.ANYTIME,
      description: '【暂未实装】技能设计中，敬请期待。',
    },
  ],
};

export default gangDan;
