// 角色：烟·雪灾（YY.XUE，第五席雪灾天使的第二形态）—— 双技能【烟雾】+【石巨】。
// 【烟雾】：初始 2X 次，轮到接牌时声称「要得起/要不起」让上家猜真假。
// 【石巨】（亡语）：初始 0 次，当他人打出 2 / 倒序 3 / 炸弹 / 同性质牌（王、首席 Q、皇权）时，
//   可消耗 1 次翻牌堆顶 1 张牌作为其烟雾标记（红桃/方片/大王为红，黑桃/梅花/小王为黑）；
//   凑齐红黑双色标记立即淘汰，且烟·雪灾【烟雾】次数 +1。
import { isJoker, RANK_2, RANK_3, rankLabel, SUITS } from '../cards';
import { createSmokeState, handleSmokeAction, type SmokeSharedState } from '../engine/smokeHelper';
import { ASK_TIMEOUT } from './skillTiming';
import type { RoleDef } from './types';

type SmokeYyXueState = SmokeSharedState;

const smokeYyXue: RoleDef = {
  id: 'smoke-yy-xue',
  name: '烟·雪灾',
  // 亡语：即使对方打光最后一手牌，【石巨】仍可先翻标记，凑齐红黑双色直接淘汰阻断获胜
  deathrattleHooks: ['onPlayInterrupt'],
  skills: [
    {
      id: 'yan-wu',
      name: '烟雾',
      description:
        '初始 2X 次，轮到接牌时可声称「要得起/要不起」让上家猜真假：猜错则【石巨】+1 次；猜对且要不起摸 1 张并自动过牌；猜对且要得起交出最大响应牌。',
      remaining: (s) => (s as SmokeYyXueState).smokeRemaining,
    },
    {
      id: 'shi-ju',
      name: '石巨',
      description:
        '初始 0 次（亡语），他人打出 2、炸弹或同性质牌时可翻牌堆顶 1 张作为其烟雾标记；凑齐红黑双色即淘汰该玩家并令【烟雾】+1 次。',
      remaining: (s) => (s as SmokeYyXueState).skill2Remaining,
    },
  ],
  setup(ctx): SmokeYyXueState {
    return createSmokeState(ctx.game.realPlayerCount(), 0);
  },
  skillActions: [
    {
      skillId: 'yan-wu',
      when: 'following',
      label: '烟雾',
      remaining: (s) => (s as SmokeYyXueState).smokeRemaining,
      visible: (s) => !(s as SmokeYyXueState).smokeUsedThisTurn,
    },
  ],
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as SmokeYyXueState;
      st.smokeUsedThisTurn = false;
      st.smokePending = null;
    },
    onTurnStart(ctx) {
      const st = ctx.state as SmokeYyXueState;
      st.smokeUsedThisTurn = false;
      st.smokePending = null;
    },
    afterPlay(ctx) {
      if (ctx.game.roundLastPlayerId() === ctx.self.id) {
        (ctx.state as SmokeYyXueState).smokeUsedThisTurn = false;
      }
    },
    onPass(ctx) {
      if (ctx.game.turnPlayerId() === ctx.self.id) {
        (ctx.state as SmokeYyXueState).smokeUsedThisTurn = false;
      }
    },
    onSkillAction(ctx, req) {
      if (req.skillId !== 'yan-wu') return { ok: false, reason: '未知技能' };
      return handleSmokeAction(ctx, ctx.state as SmokeYyXueState, 'smoke-yy-xue', '【石巨】');
    },
    onPlayInterrupt(ctx, played) {
      const st = ctx.state as SmokeYyXueState;
      const owner = ctx.game.roundLastPlayerId();
      if (!owner || !ctx.game.canSkillAffect(ctx.self.id, owner)) return;
      if (st.skill2Remaining <= 0) return;

      const ownerPlayer = ctx.game.players().find((p) => p.id === owner);
      const ownerName = ownerPlayer?.name ?? owner;
      const ownerRole = ownerPlayer?.roleId;
      if (played.jinKe) return; // 金科（神女）：不触发石巨判定
      const rev = ctx.game.lastPlayOrderReversed();
      const bigRank = rev ? RANK_3 : RANK_2;
      const trigger =
        ((played.type === 'single' || played.type === 'pair') && played.rank === bigRank) ||
        played.type === 'bomb' ||
        played.type === 'singleJoker' ||
        played.type === 'jokerPair' ||
        played.ddzKind === 'rocket' ||
        played.imperial === true ||
        ((played.type === 'single' || played.type === 'pair') &&
          played.rank === 12 &&
          (ownerRole === 'skywalker' || ownerRole === 'false-skywalker'));
      if (!trigger) return;

      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【石巨】${ownerName} 打出了 ${played.label}，是否消耗 1 次【石巨】翻牌堆顶作为其烟雾标记？（剩 ${st.skill2Remaining} 次）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;

      const res = ctx.game.addSmokeMark(owner);
      if (!res) {
        ctx.game.announce('smoke-yy-xue', 'shi-ju', '【石巨】牌堆无牌可翻');
        return;
      }
      st.skill2Remaining--;
      const cardStr = isJoker(res.card)
        ? res.card.rank === 17
          ? '大王'
          : '小王'
        : `${SUITS[res.card.suit]}${rankLabel(res.card.rank)}`;
      if (res.color === 'none') {
        ctx.game.announce(
          'smoke-yy-xue',
          'shi-ju',
          `【石巨】对 ${ownerName} 翻出 ${cardStr}，受【玉律】影响无花色与颜色，未附加烟雾标记`,
        );
        return;
      }
      const colorStr = res.color === 'red' ? '红' : '黑';
      if (res.eliminated) {
        st.smokeRemaining++;
        ctx.game.announce(
          'smoke-yy-xue',
          'shi-ju',
          `【石巨】翻出 ${cardStr}（${colorStr}），${ownerName} 凑齐红黑双色烟雾标记被淘汰！【烟雾】次数 +1（现剩 ${st.smokeRemaining}）`,
          { banner: true },
        );
      } else {
        ctx.game.announce(
          'smoke-yy-xue',
          'shi-ju',
          `【石巨】翻出 ${cardStr}（${colorStr}）作为 ${ownerName} 的烟雾标记`,
        );
      }
    },
  },
};

export default smokeYyXue;
