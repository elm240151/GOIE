// 角色：晓（教谕院 · 女老师，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const xiao: RoleDef = {
  id: 'xiao',
  name: '晓',
  skills: [
    {
      id: 'zhi-hui',
      name: '指挥',
      timing: SKILL_TIMING.PLAY_PHASE,
      description: '【暂未实装】你可以让每个人将自己的手牌交给自己右边的人，并额外摸一张牌，你无需额外摸牌。（每局游戏限 X 次，X 为游戏人数）',
    },
    {
      id: 'ju-shang',
      name: '惧上',
      timing: SKILL_TIMING.DRAW_PHASE,
      description:
        '【暂未实装】若你发动【指挥】，你的下一次摸牌改为判定，直到判定到判定牌比前一张判定牌大为止，然后你拿走本次所有判定牌。若祥瑞在场，此技能更改为：你的摸牌阶段改为摸与祥瑞手牌数等量的手牌。',
    },
  ],
};

export default xiao;
