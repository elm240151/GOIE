// 角色：啾啾（群星署 · 女同学，暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const jiuJiu: RoleDef = {
  id: 'jiu-jiu',
  name: '啾啾',
  skills: [
    {
      id: 'qin-xue',
      name: '勤学',
      timing: SKILL_TIMING.ROUND_START,
      description:
        '【暂未实装】当你获得牌权时，若你的手牌数量大于等于 2，你可以摸一张牌，将牌权让给一名任意其他角色并交给其一张手牌。初始可使用次数一次，使用勤学可以增加一次好问次数。',
    },
    {
      id: 'hao-wen',
      name: '好问',
      timing: SKILL_TIMING.ROUND_START,
      description:
        '【暂未实装】回合开始时，若你没有获得牌权，你可以摸一张牌，并获取场上一位手牌数大于等于 2 的玩家的一张手牌并获得牌权。初始可使用次数一次，使用好问可以增加一次勤学次数。',
    },
    {
      id: 'mi-hui',
      name: '密会',
      timing: SKILL_TIMING.ROUND_START,
      description:
        '【暂未实装】限定技。回合开始时，你可以指定一名场上的教师角色，与你一同禁止出牌且禁止使用技能直至回合结束，然后你们可以重铸任意张手牌并且你获得其技能三回合。',
    },
  ],
};

export default jiuJiu;
