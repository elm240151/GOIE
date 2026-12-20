// 角色：钢蛋（群星署 · R.F 衍生物，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const gangDan: RoleDef = {
  id: 'gang-dan',
  name: '钢蛋',
  skills: [
    {
      id: 'she-shu',
      name: '射术',
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE],
      description: '【暂未实装】钢蛋初始手牌为（X+2）张，响应时只能打出完全一致的手牌，且不会获得牌权。',
    },
    {
      id: 'ran-hong',
      name: '染红',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '【暂未实装】钢蛋每次成功响应，可对被响应者触发一次判定，若为红色，给予被响应者一次黄牌警告，累积两张黄牌即踢出游戏；若响应钢蛋，也可触发一次判定，若为黑色，身背黄牌可撤销黄牌判罚，身上没牌可给予钢蛋黄牌警告，累积两黄即踢出游戏。',
    },
  ],
};

export default gangDan;
