// 角色：弥诺陶洛斯之勇：暗影之使（前八席 · 阿毛衍生物 · 暂为实战占位格，技能待实装）
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

const shadowEnvoy: RoleDef = {
  id: 'shadow-envoy',
  name: '弥诺陶洛斯之勇：暗影之使',
  skills: [
    {
      id: 'ah-no',
      name: 'AH！NO',
      locked: true,
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '【暂未实装】锁定技。你无法失去此技能，同时失去正常游戏规则。在别人打出单牌时可打出任意同花色或同点数手牌响应（王始终视作任意花色），无法响应则摸一张牌。打出单 J 回转出牌顺序；单 Q 下家不得响应或用技能；单 K 下家摸两张；单王下家摸四张并指定下家颜色；2 可转变待打出颜色。',
    },
    {
      id: 'yong-zhe',
      name: '勇者',
      timing: SKILL_TIMING.ANYTIME,
      description: '【暂未实装】觉醒技。当你的手牌数量大于 15 的时候，你觉醒技能“乱战”。',
    },
    {
      id: 'luan-zhan',
      name: '乱战',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '【暂未实装】可使用顺子与炸弹或任何三张及以上的手牌，接牌方式与正常相同，且可响应自己打出的手牌。当且仅当手牌数为 20 时获得普通接牌规则。',
    },
    {
      id: 'bu-qu',
      name: '不屈',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '【暂未实装】当你手牌数大于 10 时，若场上打出的牌与你手中任何一张牌的花色都不相同时，你可以选择一项：弃置一张牌或令其摸一张牌。',
    },
  ],
};

export default shadowEnvoy;
