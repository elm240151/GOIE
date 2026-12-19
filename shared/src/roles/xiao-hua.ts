// 角色：小花（群星署 · 男学生，本体 · 暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const xiaoHua: RoleDef = {
  id: 'xiao-hua',
  name: '小花',
  skills: [
    {
      id: 'bo-shi',
      name: '博识',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '【暂未实装】每回合内，若场上出现的牌可以形成一个项数为 n 的等比数列，则你可以声明，并使场上所有人都摸 n 张手牌，你弃置 [n/2] 张牌。你可以通过此方法获得胜利。',
    },
    {
      id: 'bian-cai',
      name: '辩才',
      timing: SKILL_TIMING.ANYTIME,
      description:
        '【暂未实装】每回合限一次，当你的手牌数量变为 3 的倍数时，你可以摸一张牌；当你的手牌数变为 7 的倍数时，你可以让场上任意一名角色摸一张牌。',
    },
    {
      id: 'gui-cai',
      name: '鬼才',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '【暂未实装】限定技。你需要响应别人的手牌的时候，你可以分别响应每一张牌。你可以使用一张点数为亟待响应的牌的约数或倍数的牌响应。',
    },
  ],
};

export default xiaoHua;
