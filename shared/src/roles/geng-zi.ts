// 角色：耿子（教谕院 · 女老师，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const gengZi: RoleDef = {
  id: 'geng-zi',
  name: '耿子',
  unimplemented: true,
  skills: [
    {
      id: 'zhuo-suan',
      name: '拙算',
      locked: true,
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.DRAW_PHASE, SKILL_TIMING.PLAY_PHASE],
      description:
        '【暂未实装】锁定技。每回合第一次出牌可获得一次斗地主出牌规则。初始手牌 17 张（先手 20 张），获牌权摸 2 张，上限 25 张。手牌数并非全场最多时无法发动。',
    },
    {
      id: 'zi-yi',
      name: '自疑',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '【暂未实装】每当场上出现你无法响应的牌时，你摸一张牌。当你的手牌数并非全场最多时无法发动。（鏖战模式队友可响应而你无法响应时无需摸牌）',
    },
  ],
};

export default gengZi;
