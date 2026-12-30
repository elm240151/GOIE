// 角色：老虎 Tiger（群星署 · 男同学，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const tiger: RoleDef = {
  id: 'tiger',
  name: '老虎',
  unimplemented: true,
  skills: [
    {
      id: 'si-jie',
      name: '司洁',
      timing: SKILL_TIMING.TURN_END,
      description:
        '【暂未实装】每回合结束时，若本回合内场上有角色因技能摸牌或进行过非规则接牌，你可以重铸你手中数量最少的一种花色的所有手牌（若存在并列最少，由你选择其中一种）。',
    },
    {
      id: 'zhi-ri',
      name: '值日',
      timing: [SKILL_TIMING.DRAW_PHASE, SKILL_TIMING.ANYTIME],
      description:
        '【暂未实装】每回合限一次。当其他角色即将因技能额外摸牌时，你可以代替其摸等量的牌；然后，你可以选择你手中非数量最多的一种花色，将该花色的所有手牌交给该角色（若你的手牌均为同一花色，则不可发动此交牌效果）。',
    },
  ],
};

export default tiger;
