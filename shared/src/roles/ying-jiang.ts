// 角色：莺酱（教谕院 · 女性，本体 · 暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const yingJiang: RoleDef = {
  id: 'ying-jiang',
  name: '莺酱',
  skills: [
    {
      id: 'xin-tu',
      name: '信徒',
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE],
      description: '【暂未实装】每局自带一个位于你上家的原生信徒（手牌下限为 3）。当你接到自己信徒的牌时，全体信徒摸一张手牌。',
    },
    {
      id: 'gan-hua',
      name: '感化',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '【暂未实装】当你压牌或被压牌时，可以感化对方，在其上家召唤一个寄生信徒（初始手牌 3）。信徒和宿主可互相透视手牌，手牌数为 0 或直接被宿主接牌时寄生消失。',
    },
  ],
};

export default yingJiang;
