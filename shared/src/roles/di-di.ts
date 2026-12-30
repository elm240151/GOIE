// 角色：狄唙（群星署 · 男同学，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const diDi: RoleDef = {
  id: 'di-di',
  name: '狄唙',
  unimplemented: true,
  skills: [
    {
      id: 'jia-bin',
      name: '嘉宾',
      timing: SKILL_TIMING.TURN_END,
      description: '【暂未实装】每局限 X 次，在回合结束时，你可以回溯时间至回合开始，若如此做，本回合改变出牌的点数顺序。',
    },
    {
      id: 'xian-chong',
      name: '现充',
      timing: SKILL_TIMING.PLAY_PHASE,
      description: '【暂未实装】你可以用单牌接对子。',
    },
    {
      id: 'de-yu',
      name: '德育',
      timing: [SKILL_TIMING.PLAY_PHASE, SKILL_TIMING.ANYTIME],
      description:
        '【暂未实装】你可以摸一张牌，将自己的一张手牌正置在其他角色面前，当对方打出相同花色的牌时，其获得此牌，你摸两张牌（该牌算作手牌且可随时收回；嘉宾用完时改为摸 0-2 张）。若因此同时出完手牌，追加亡语其摸回该牌且你不能选 0 张。',
    },
  ],
};

export default diDi;
