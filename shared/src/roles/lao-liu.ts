// 角色：老刘（教谕院 · 男老师，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const laoLiu: RoleDef = {
  id: 'lao-liu',
  name: '老刘',
  unimplemented: true,
  skills: [
    {
      id: 'yin-yang',
      name: '阴阳',
      locked: true,
      timing: SKILL_TIMING.ANYTIME,
      description: '【暂未实装】锁定技。你在场时所有的红牌视为阳，所有的黑牌视为阴。全场判定牌同理。',
    },
    {
      id: 'guai-qi',
      name: '怪气',
      timing: [SKILL_TIMING.PLAY_PHASE, SKILL_TIMING.TURN_END],
      description:
        '【暂未实装】每回合限一次。声明发动时视本回合打出的牌触发：①“纯阳”全场弃一张手牌；②“纯阴”令一名玩家摸两张牌并弃一张；③“阴阳”获得一个“调和”标记。每弃置六个标记可获得一回合牌权。',
    },
  ],
};

export default laoLiu;
