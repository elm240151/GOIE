// 角色：晓（教谕院 · 女老师）—— 技能【指挥】【惧上】。
import { isJoker, pointValue, type Card } from '../cards';
import { SKILL_TIMING } from './skillTiming';
import type { RoleDef } from './types';

interface XiaoState {
  zhiHuiUsed: number;
  juShangPending: boolean;
}

/** 牌面点数比较值：A=1, 2=2, 3..10=3..10, J=11, Q=12, K=13, 小王=14, 大王=15 */
function faceValue(c: Card): number {
  return isJoker(c) ? (c.rank === 17 ? 15 : 14) : pointValue(c.rank);
}

const xiao: RoleDef = {
  id: 'xiao',
  name: '晓',
  skills: [
    {
      id: 'zhi-hui',
      name: '指挥',
      timing: SKILL_TIMING.ANYTIME,
      description:
        '随时可发动（每局游戏限 X 次，X 为初始游戏人数）。你可以让每个人将自己的手牌交给自己上家，并额外摸一张牌，你无需额外摸牌（无视血压与障目）。',
      remaining: (s, n) => Math.max(0, n - ((s as XiaoState | undefined)?.zhiHuiUsed ?? 0)),
    },
    {
      id: 'ju-shang',
      name: '惧上',
      locked: true,
      timing: SKILL_TIMING.DRAW_PHASE,
      description:
        '锁定技。若你发动【指挥】，你的下一次摸牌阶段改为连续翻牌，直到翻出比前一张牌面点数更大的牌为止，然后你拿走本次所有翻出的牌（计入手牌上限）。若祥瑞存活在场，此技能更改为：你的摸牌阶段改为摸与祥瑞手牌数等量的手牌。',
    },
  ],
  skillActions: [
    {
      skillId: 'zhi-hui',
      when: 'myTurn',
      anyTime: true,
      label: '指挥',
      remaining: (s, n) => Math.max(0, n - ((s as XiaoState | undefined)?.zhiHuiUsed ?? 0)),
    },
  ],
  setup(): XiaoState {
    return {
      zhiHuiUsed: 0,
      juShangPending: false,
    };
  },
  hooks: {
    onSkillAction(ctx, req) {
      if (req.skillId !== 'zhi-hui') return;
      const st = ctx.state as XiaoState;
      const maxUses = ctx.game.realPlayerCount();
      if (st.zhiHuiUsed >= maxUses) {
        return { ok: false, reason: '【指挥】本局次数已用尽' };
      }
      const participants = ctx.game
        .players()
        .filter((p) => !ctx.game.eliminated(p.id) && !ctx.game.isPetrified(p.id))
        .map((p) => p.id);
      if (participants.length < 2) {
        return { ok: false, reason: '场上可参与轮转的玩家不足 2 人' };
      }

      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【指挥】（剩 ${maxUses - st.zhiHuiUsed} 次）？所有人将手牌交给上家，其余人各额外摸 1 张`,
          },
        };
      }
      if (a.choice === 'decline') {
        return { ok: true };
      }
      if (a.choice === 'yes') {
        ctx.game.rotateHandsToPrev(participants);
        for (const id of participants) {
          if (id === ctx.self.id) continue;
          if (ctx.game.phase() !== 'playing') break;
          if (!ctx.game.eliminated(id)) ctx.game.draw(id, 1);
        }
        st.zhiHuiUsed++;
        st.juShangPending = true;
        ctx.game.announce(
          'xiao',
          'zhi-hui',
          `${ctx.self.name} 发动【指挥】，所有人将手牌交给上家，其余人各额外摸 1 张`
        );
        return { ok: true };
      }
    },

    onRoundEnd(ctx, lastPlayerId) {
      if (lastPlayerId !== ctx.self.id) return;
      const st = ctx.state as XiaoState;

      // 分支一：祥瑞存活在场 → 摸牌阶段改为摸与祥瑞手牌数等量的牌
      const xiangRui = ctx.game
        .players()
        .find((p) => p.roleId === 'xiang-rui' && !ctx.game.eliminated(p.id));
      if (xiangRui) {
        st.juShangPending = false;
        const count = ctx.game.handOf(xiangRui.id).length;
        if (count > 0) ctx.game.draw(ctx.self.id, count);
        ctx.game.announce(
          'xiao',
          'ju-shang',
          `${ctx.self.name} 触发【惧上】（祥瑞在场），摸与祥瑞手牌数等量的 ${count} 张牌`
        );
        return { ok: true, modify: { suppressDraw: true } };
      }

      // 分支二：发动过【指挥】后的下一次摸牌阶段 → 连续翻牌直到牌面点数大于前一张，拿走全部（计入手牌上限）
      if (!st.juShangPending) return;
      st.juShangPending = false;

      const revealed: Card[] = [];
      let prevVal: number | null = null;
      while (true) {
        const batch = ctx.game.revealTop(1, '惧上翻牌');
        if (batch.length === 0) break;
        const card = batch[0]!;
        revealed.push(card);
        const curVal = faceValue(card);
        if (prevVal !== null && curVal > prevVal) break;
        prevVal = curVal;
      }

      if (revealed.length > 0) {
        ctx.game.giveRevealed(
          ctx.self.id,
          revealed.map((c) => c.id)
        );
      }
      ctx.game.announce(
        'xiao',
        'ju-shang',
        `${ctx.self.name} 触发【惧上】，共翻出 ${revealed.length} 张牌并全部收入手牌`
      );
      return { ok: true, modify: { suppressDraw: true } };
    },
  },
};

export default xiao;
