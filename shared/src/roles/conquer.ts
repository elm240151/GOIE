import { cardColor } from '../cards';
import type { Combo } from '../engine/combos';
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const DA_FO_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

/**
 * 幻·乐山 Conquer（第 35 号，2026-12-08 用户口径：用「他」）
 *
 * 【大佛】每轮限一次：有人压你的牌、或有人使用炸弹时，可令那个人判定一次。
 *   黑色（♠♣，小王算黑）→ 此人本回合与下一轮「石化」；红色（♥♦，大王算红）→ 你摸回这张判定牌。
 *   石化 = 被踢掉两个整轮：轮到他直接跳过；不能以任何方式打出/弃置/获得手牌、不能用技能、
 *   也不会被技能询问；若他获得牌权则顺延下家；两轮后自动回来（手牌保留）。
 * 【黑肘】限定技：令除你外所有人各判定一次——黑色石化本回合与下一轮，红色摸 3 张；然后你获得牌权。
 */
interface ConquerState {
  /** 本轮【大佛】是否已用过 */
  usedThisRound: boolean;
  /** 限定技【黑肘】是否已用 */
  usedHeiZhou: boolean;
}

const stateOf = (ctx: HookContext): ConquerState => ctx.state as ConquerState;

const nameOf = (ctx: HookContext, id: string): string =>
  ctx.game.players().find((p) => p.id === id)?.name ?? id;

const label = (rank: number, suit: number): string => {
  const suits = ['♠', '♥', '♣', '♦'];
  const ranks: Record<number, string> = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2' };
  if (rank === 16) return '小王';
  if (rank === 17) return '大王';
  return `${ranks[rank] ?? rank}${suits[suit] ?? ''}`;
};

const conquer: RoleDef = {
  id: 'conquer',
  seatOrder: 35,
  name: '幻·乐山',
  skills: [
    {
      id: 'da-fo',
      name: '大佛',
      description:
        '每轮限一次：当有人压你的牌或使用炸弹时，你可以令其判定。黑色则令其本回合与下轮石化；否则你摸回这张判定牌。',
      limit: DA_FO_LIMIT,
    },
    {
      id: 'hei-zhou',
      name: '黑肘',
      description:
        '限定技：一轮结束、下一轮开始前发动——令除你外所有人各判定一次，黑色的人石化两个整轮、红色的人摸 3 张；然后由你摸牌起下一轮。',
    },
  ],
  setup(): ConquerState {
    return { usedThisRound: false, usedHeiZhou: false };
  },
  hooks: {
    afterPlay(ctx: HookContext, played: Combo): HookResult | void {
      const st = stateOf(ctx);
      if (!ctx.game.usage.canUse('da-fo', DA_FO_LIMIT)) return;
      const actorId = ctx.game.lastPlayPhysicalId();
      if (!actorId || !ctx.game.canTarget(ctx.self.id, actorId)) return;
      // 触发条件：他压的是我的牌（上一手牌的归属是我），或者他打了炸弹
      const beatMine = ctx.game.prevTableOwnerId() === ctx.self.id;
      const isBomb = played.type === 'bomb';
      if (!beatMine && !isBomb) return;
      if (ctx.game.deckCount() + ctx.game.discardCount() === 0) return;
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【大佛】${nameOf(ctx, actorId)} ${isBomb ? '使用了炸弹' : '压了你的牌'}——是否令其判定？（黑色石化他两轮，红色你摸回判定牌；本轮限一次）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;
      const actorName = nameOf(ctx, actorId);
      // 大佛「令其判定」：由被判定者本人翻牌
      const [judge] = ctx.game.revealTop(
        1,
        '大佛',
        [{ playerId: actorId, playerName: actorName }],
        actorId,
      );
      if (!judge) return;
      ctx.game.usage.consume('da-fo', DA_FO_LIMIT);
      if (ctx.game.isSuitless(actorId)) {
        ctx.game.discardRevealed([judge.id]);
        ctx.game.announce('conquer', 'da-fo', `【大佛】${nameOf(ctx, actorId)} 判定 ${label(judge.rank, judge.suit)}（无花色）→ 未命中`);
      } else if (cardColor(judge) === 'black') {
        ctx.game.discardRevealed([judge.id]);
        ctx.game.petrify(actorId, 2, { roleId: 'conquer', skillId: 'da-fo', skillName: '大佛' });
        ctx.game.announce('conquer', 'da-fo', `【大佛】${nameOf(ctx, actorId)} 判定 ${label(judge.rank, judge.suit)}（黑）→ 石化两轮`);
      } else {
        ctx.game.takeRevealed(ctx.self.id, [judge.id]);
        ctx.game.announce('conquer', 'da-fo', `【大佛】${nameOf(ctx, actorId)} 判定 ${label(judge.rank, judge.suit)}（红）→ 你摸回判定牌`);
      }
    },

    onRoundEnd(ctx: HookContext): HookResult | void {
      const st = stateOf(ctx);
      st.usedThisRound = false;
      // 【黑肘】改成「祥瑞【强权】同款」（2026-12-08 用户定稿）：一轮结束、下一轮开始前自动问一次；
      // 牌权转给他时摸牌也跟着走——下一轮由他摸牌后起牌（forceNextLeader，finishRoundEnd 里消费）
      if (st.usedHeiZhou) return;
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt:
              '【黑肘】（限定技，下一轮开始前发动）令除你外所有人各判定一次：黑色的人石化两个整轮，红色的人摸 3 张；然后由你摸牌起下一轮。是否发动？',
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;
      st.usedHeiZhou = true;
      const others = ctx.game
        .players()
        .filter((p) => ctx.game.canSkillAffect(ctx.self.id, p.id));
      const petrified: string[] = [];
      const reds: string[] = [];
      for (const p of others) {
        // 黑肘「令除你外所有人各判定一次」：每人各自翻出自己那张判定牌
        const [judge] = ctx.game.revealTop(
          1,
          '黑肘',
          [{ playerId: p.id, playerName: p.name }],
          p.id,
        );
        if (!judge) continue;
        ctx.game.discardRevealed([judge.id]);
        if (ctx.game.isSuitless(p.id)) {
          // 玉律（神女）：判定牌无花色无颜色，既不石化也不摸牌
        } else if (cardColor(judge) === 'black') {
          // onRoundEnd 之后立即 finishRoundEnd -> tickPetrify() 会减 1，传 3 保证完整石化两轮
          ctx.game.petrify(p.id, 3, { roleId: 'conquer', skillId: 'hei-zhou', skillName: '黑肘' });
          petrified.push(p.name);
        } else {
          ctx.game.draw(p.id, 3);
          reds.push(p.name);
        }
      }
      ctx.game.forceNextLeader(ctx.self.id, { roleId: 'conquer', skillId: 'hei-zhou', skillName: '黑肘' });
      const parts: string[] = [];
      if (petrified.length > 0) parts.push(`${petrified.join('、')} 石化两轮`);
      if (reds.length > 0) parts.push(`${reds.join('、')} 摸 3 张`);
      ctx.game.announce(
        'conquer',
        'hei-zhou',
        `【黑肘】${parts.join('；') || '无人受影响'}，下一轮由你摸牌后起牌`
      );
    },
  },
};

export default conquer;
