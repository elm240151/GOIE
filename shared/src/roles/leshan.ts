// 角色：乐山 Conquer（幻·乐山的本体，教谕院 · 男性）
// 【大佛】每两回合限一次（发动后冷却 1 轮）：非你的牌权获得者摸牌前，可令其选择「摸 2 张保牌权」或「交出牌权（你摸 3 张）」，均取代正常摸 1 张。
// 【黑肘】每回合限一次（非亡语）：当你的牌被他人压后，可选「摸 1 张使此牌视作你打出」或「令其摸 2 张且本轮不得再出牌」。
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type RoleDef, type SkillUsageLimit } from './types';

const LESHAN_DA_FO_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.COOLDOWN_ROUNDS, max: 1 };
const LESHAN_HEI_ZHOU_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface LeshanState {
  daFoCooldown: number;
  heiZhouUsedRound: boolean;
  daFoPending: { leaderId: string } | null;
  heiZhouPending: { attackerId: string } | null;
}

const leshan: RoleDef = {
  id: 'leshan',
  priority: 920,
  name: '乐山',
  skills: [
    {
      id: 'da-fo',
      name: '大佛',
      description:
        '每两回合限一次：非你的牌权获得者摸牌前，可令其选择「摸 2 张保牌权」或「将牌权交给你（你摸 3 张）」，均取代默认摸 1 张。',
      limit: LESHAN_DA_FO_LIMIT,
    },
    {
      id: 'hei-zhou',
      name: '黑肘',
      description:
        '每回合限一次：当你的牌被他人压后，可选「摸 1 张使此牌视作你打出」或「令其摸 2 张且本轮不能再出牌」。',
      limit: LESHAN_HEI_ZHOU_LIMIT,
    },
  ],
  setup(): LeshanState {
    return { daFoCooldown: 0, heiZhouUsedRound: false, daFoPending: null, heiZhouPending: null };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as LeshanState;
      st.daFoCooldown = Math.max(0, st.daFoCooldown - 1);
      st.heiZhouUsedRound = false;
      st.daFoPending = null;
      st.heiZhouPending = null;
    },

    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as LeshanState;

      // 阶段 3：牌权获得者二选一
      if (st.daFoPending && ctx.answer) {
        const { leaderId } = st.daFoPending;
        st.daFoPending = null;
        st.daFoCooldown = 2; // 隔 1 轮才可再用（下轮开始减为 1，再下轮减为 0）
        ctx.game.usage.consume('da-fo', LESHAN_DA_FO_LIMIT);
        const leaderName = ctx.game.players().find((p) => p.id === leaderId)?.name ?? leaderId;
        if (ctx.answer.choice === '摸 2 张保牌权') {
          ctx.game.setRoundDrawCount(2);
          ctx.game.announce('leshan', 'da-fo', `【大佛】${leaderName} 选择摸 2 张牌并保留牌权！`);
        } else {
          ctx.game.forceNextLeader(ctx.self.id, { roleId: 'leshan', skillId: 'da-fo', skillName: '大佛' });
          ctx.game.setRoundDrawCount(3);
          ctx.game.announce('leshan', 'da-fo', `【大佛】${leaderName} 将牌权交予乐山，乐山摸 3 张牌起牌！`, {
            banner: true,
          });
        }
        return;
      }

      if (lastPlayerId === ctx.self.id || !ctx.game.usage.canUse('da-fo', LESHAN_DA_FO_LIMIT)) return;
      if (ctx.game.eliminated(lastPlayerId) || ctx.game.bpProtected(lastPlayerId)) return;
      if (ctx.game.isTargetBlockedByShuYao(ctx.self.id, lastPlayerId)) return;

      const leaderName = ctx.game.players().find((p) => p.id === lastPlayerId)?.name ?? lastPlayerId;
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【大佛】？令 ${leaderName} 二选一：摸 2 张保牌权 / 交出牌权让你摸 3 张`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;

      st.daFoPending = { leaderId: lastPlayerId };
      return {
        ok: true,
        ask: {
          kind: 'choice',
          prompt: '【大佛】乐山对你发动了【大佛】，请选择：',
          options: ['摸 2 张保牌权', '交出牌权（乐山摸 3 张）'],
          askPlayerId: lastPlayerId,
          declineAllowed: false,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },

    afterPlay(ctx) {
      const st = ctx.state as LeshanState;
      if (st.heiZhouPending && ctx.answer) {
        const { attackerId } = st.heiZhouPending;
        st.heiZhouPending = null;
        const c = ctx.answer.choice ?? '';
        if (c === 'decline') return;
        st.heiZhouUsedRound = true;
        ctx.game.usage.consume('hei-zhou', LESHAN_HEI_ZHOU_LIMIT);
        const attackerName = ctx.game.players().find((p) => p.id === attackerId)?.name ?? attackerId;
        if (c === '摸 1 张使此牌视作我打出') {
          ctx.game.draw(ctx.self.id, 1);
          ctx.game.attributeTable(ctx.self.id);
          ctx.game.announce('leshan', 'hei-zhou', `【黑肘】乐山摸 1 张牌，${attackerName} 打出的牌视作乐山打出！`, {
            banner: true,
          });
        } else if (c === '令其摸 2 张且本轮禁出') {
          ctx.game.draw(attackerId, 2);
          ctx.game.banPlayOnlyThisRound(attackerId, {
            roleId: 'leshan',
            skillId: 'hei-zhou',
            skillName: '黑肘',
            badgeLabel: '黑肘',
          });
          ctx.game.announce('leshan', 'hei-zhou', `【黑肘】${attackerName} 摸 2 张牌且本轮不能再出牌！`, {
            banner: true,
          });
        }
        return;
      }

      if (!ctx.game.usage.canUse('hei-zhou', LESHAN_HEI_ZHOU_LIMIT)) return;
      if (ctx.game.prevTableOwnerId() !== ctx.self.id) return;
      const attackerId = ctx.game.roundLastPlayerId();
      if (!attackerId || attackerId === ctx.self.id) return;
      if (ctx.game.eliminated(attackerId) || ctx.game.bpProtected(attackerId)) return;
      if (ctx.game.isTargetBlockedByShuYao(ctx.self.id, attackerId)) return;

      const attackerName = ctx.game.players().find((p) => p.id === attackerId)?.name ?? attackerId;
      st.heiZhouPending = { attackerId };
      return {
        ok: true,
        ask: {
          kind: 'choice',
          prompt: `【黑肘】你的牌被 ${attackerName} 压过，请选择一项：`,
          options: ['摸 1 张使此牌视作我打出', '令其摸 2 张且本轮禁出'],
          declineAllowed: true,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },
  },
};

export default leshan;
