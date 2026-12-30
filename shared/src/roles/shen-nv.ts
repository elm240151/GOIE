// 角色：神女（群星署 · 学生 性别自定，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const shenNv: RoleDef = {
  id: 'shen-nv',
  name: '神女',
  unimplemented: true,
  skills: [
    {
      id: 'jin-ke',
      name: '金科',
      timing: SKILL_TIMING.PLAY_PHASE,
      description: '【暂未实装】你的 2 可以当作除了王之外的任何单牌使用。',
    },
    {
      id: 'yu-lv',
      name: '玉律',
      timing: SKILL_TIMING.ANYTIME,
      description: '【暂未实装】你的牌无花色（包括判定牌）。',
    },
    {
      id: 'jin-yu-liang-yan',
      name: '金玉良言',
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE],
      description:
        '【暂未实装】游戏开始时选择身份“女王”或“男王”。每回合出牌时可指定角色：① 同性摸一张牌或收回打出的牌；② 异性摸一张牌并收回打出的牌。（每回合一次；鏖战模式队友为无名及其衍生时需代其出牌并可换牌）',
    },
  ],
};

export default shenNv;
