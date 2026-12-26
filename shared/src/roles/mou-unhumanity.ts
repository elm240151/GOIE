// 角色：谋·儒艮 Unhumanity（第三席·儒艮的第二形态，前八席 · 男性）
// 【黑脸】
// ① 轮末摸牌前可发动：将牌权拥有者的摸牌阶段改为判定至出现红牌（大王红、小王黑），
//    谋·儒艮获得所有黑色判定牌（本回合免计手牌上限）；红牌由谋·儒艮决定放入弃牌堆或交给牌权拥有者。
// ② 当你的手牌从 ≤ 10 跨过 > 10 时，可再进行一次判定至出现黑牌，将所有红色判定牌与手中所有红牌随机平均分配给其他玩家。
import { cardColor, type Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { RoleDef } from './types';

interface MouUnhumanityState {
  redPending: { cardId: number; leaderId: string } | null;
}

const mouUnhumanity: RoleDef = {
  id: 'mou-unhumanity',
  name: '谋·儒艮',
  skills: [
    {
      id: 'mou-hei-lian',
      name: '黑脸',
      description:
        '轮末可将牌权拥有者摸牌改为判定至红牌：你获全部黑牌（本回合免上限），红牌由你决定弃置或交给牌权者。手牌由 ≤10 变 >10 时可再判定至黑牌，将所有红牌与红色判定牌随机均分给他人。',
    },
  ],
  setup(): MouUnhumanityState {
    return { redPending: null };
  },
  hooks: {
    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as MouUnhumanityState;

      // 若牌权拥有者受血压/定向禁技/不可指定保护，跳过不触发（不能剥夺其摸牌或塞牌；自己起牌不受限制）
      if (!ctx.game.canSkillAffect(ctx.self.id, lastPlayerId, { includeSelf: true })) return;

      // 阶段 3：选择红牌归属（放入弃牌堆 vs 交给牌权拥有者）
      if (st.redPending && ctx.answer) {
        const { cardId, leaderId } = st.redPending;
        st.redPending = null;
        if (ctx.answer.choice === '交给牌权拥有者' && !ctx.game.eliminated(leaderId)) {
          ctx.game.giveRevealed(leaderId, [cardId]);
          const leaderName = ctx.game.players().find((p) => p.id === leaderId)?.name ?? leaderId;
          ctx.game.announce('mou-unhumanity', 'mou-hei-lian', `【黑脸】将红色判定牌交给了 ${leaderName}`);
        } else {
          ctx.game.discardRevealed([cardId]);
          ctx.game.announce('mou-unhumanity', 'mou-hei-lian', '【黑脸】将红色判定牌放入弃牌堆');
        }
        ctx.game.suppressRoundDraw(leaderId);
        return { ok: true };
      }

      if (!ctx.answer) {
        const leaderName = ctx.game.players().find((p) => p.id === lastPlayerId)?.name ?? lastPlayerId;
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【黑脸】？将 ${leaderName} 的摸牌改为判定直到出现红牌`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;

      const leaderName = ctx.game.players().find((p) => p.id === lastPlayerId)?.name ?? lastPlayerId;
      const blacks: Card[] = [];
      let red: Card | null = null;
      while (ctx.game.deckCount() + ctx.game.discardCount() > 0 && !red) {
        // 将牌权拥有者的摸牌改为判定：由牌权拥有者本人翻牌
        const top = ctx.game.revealTop(
          1,
          '黑脸判定',
          [{ playerId: lastPlayerId, playerName: leaderName }],
          lastPlayerId,
        );
        const c = top[0];
        if (!c) break;
        if (cardColor(c) === 'red') red = c;
        else blacks.push(c);
      }

      if (blacks.length > 0) {
        ctx.game.takeRevealed(
          ctx.self.id,
          blacks.map((c) => c.id),
        );
      }
      ctx.game.announce(
        'mou-unhumanity',
        'mou-hei-lian',
        blacks.length > 0
          ? `【黑脸】判定获得 ${blacks.length} 张黑色判定牌${red ? '' : '（牌堆已空）'}`
          : red
            ? '【黑脸】首张即为红牌，未获得黑牌'
            : '【黑脸】牌堆已空，判定中止',
      );

      if (red) {
        st.redPending = { cardId: red.id, leaderId: lastPlayerId };
        const leaderName = ctx.game.players().find((p) => p.id === lastPlayerId)?.name ?? lastPlayerId;
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: `【黑脸】判定翻出红牌，请选择如何处理该红牌：`,
            options: ['放入弃牌堆', `交给牌权拥有者`],
            declineAllowed: false,
          },
        };
      }

      ctx.game.discardRevealed();
      ctx.game.suppressRoundDraw(lastPlayerId);
      return { ok: true };
    },

    onHandCrossTen(ctx) {
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: '【黑脸】手牌已超过 10 张！是否判定至黑牌，并将红色判定牌与手中所有红牌随机均分给其他玩家？',
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;

      const reds: Card[] = [];
      let black: Card | null = null;
      while (ctx.game.deckCount() + ctx.game.discardCount() > 0 && !black) {
        const top = ctx.game.revealTop(1, '黑脸红牌判定');
        const c = top[0];
        if (!c) break;
        if (cardColor(c) === 'black') black = c;
        else reds.push(c);
      }

      const { distributedCount, won } = ctx.game.distributeRedCardsRandomly(
        ctx.self.id,
        reds.map((c) => c.id),
      );
      ctx.game.discardRevealed();
      ctx.game.announce(
        'mou-unhumanity',
        'mou-hei-lian',
        `【黑脸】判定翻出 ${reds.length} 张红牌，共计将 ${distributedCount} 张红牌随机均分给其他玩家！${won ? '谋·儒艮空手获胜！' : ''}`,
        { banner: true },
      );
    },
  },
};

export default mouUnhumanity;
