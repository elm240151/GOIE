// 角色：呓述者（群星署 · 男同学）—— 双技能【如痴】+【下跪】。
// 【如痴】（锁定技）：当一轮内累计出牌次数达到 X（X = 当前存活人数）时，本轮立即结束且牌权属于最后出牌者。
// 【下跪】（非亡语，每轮限一次）：每当自己或他人打出 3 张及以上手牌时，你可以摸等量手牌并获得之（放弃不消耗次数）。
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type RoleDef, type SkillUsageLimit } from './types';

const XIA_GUI_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface DreamerState {
  xiaGuiUsedRound: boolean;
}

const dreamer: RoleDef = {
  id: 'dreamer',
  name: '呓述者',
  ruChi: true,
  skills: [
    {
      id: 'ru-chi',
      name: '如痴',
      locked: true,
      description: '锁定技。当一轮内累计出牌达到 X 次（X 为当前存活人数）时，本轮立即结束且牌权属于最后出牌者。',
    },
    {
      id: 'xia-gui',
      name: '下跪',
      description: '每轮限一次，每当自己或他人打出三张及以上手牌时，你可以摸等量手牌并获得之。',
      limit: XIA_GUI_LIMIT,
    },
  ],
  setup(): DreamerState {
    return { xiaGuiUsedRound: false };
  },
  hooks: {
    onRoundStart(ctx) {
      (ctx.state as DreamerState).xiaGuiUsedRound = false;
    },
    afterPlay(ctx, played) {
      if (!ctx.game.usage.canUse('xia-gui', XIA_GUI_LIMIT)) return;
      const owner = ctx.game.roundLastPlayerId();
      if (!owner) return;
      if (played.cards.length < 3) return;

      const n = played.cards.length;
      if (!ctx.answer) {
        const who = owner === ctx.self.id ? '你' : (ctx.game.players().find((p) => p.id === owner)?.name ?? owner);
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【下跪】${who} 打出了 ${n} 张牌，是否摸 ${n} 张牌？（每轮限 1 次）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;

      (ctx.state as DreamerState).xiaGuiUsedRound = true;
      ctx.game.usage.consume('xia-gui', XIA_GUI_LIMIT);
      ctx.game.draw(ctx.self.id, n);
      ctx.game.announce('dreamer', 'xia-gui', `【下跪】呓述者摸了 ${n} 张牌！`);
    },
  },
};

export default dreamer;
