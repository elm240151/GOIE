// 角色：祥瑞 —— 双技能【引吭】+【强权】（25-35.txt 第 28 号）。
// 【引吭】当场上有人一次打出三张及以上手牌时，你可以弃置一张与其花色均不相同的手牌。
// 【强权】每局限（X−1）次（X = 人数）：**在一轮结束、下一轮开始前发动**（2026-12-07 用户定稿：
//         不是随时按钮，而是轮末自动问一次），自己多摸 1 张，并取消下一轮原起牌者的起牌权、
//         改由你指定一人起牌（可以指定自己；被毙的人无额外惩罚）。
//         **牌权与摸牌一起走**：新起牌者会摸牌后再起牌，原起牌者不摸（谁起牌谁摸牌）。
import { suitChoices, type Card } from '../cards';
import type { Combo } from '../engine/combos';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface XiangRuiState {
  /** 【强权】本局已发动次数 */
  used: number;
  /** 障目门控再入 */
  gateTargetId?: string | null;
}

/** 【强权】每局次数上限：X − 1（X = 人数，至少 1 次） */
function limit(ctx: HookContext): number {
  return Math.max(1, ctx.game.realPlayerCount() - 1);
}

/** 【引吭】候选：自己手里「和这一手牌的花色全都不同」的牌（王按两种花色算，两种都不能撞） */
function yinHangCandidates(ctx: HookContext, played: Combo): Card[] {
  const yy = ctx.game.isYinYangActive();
  const playedSuits = new Set<number>();
  if (!played.suitless) {
    for (const c of played.cards) for (const s of suitChoices(c, yy)) playedSuits.add(s);
  }
  return ctx.game.handOf(ctx.self.id).filter((c) => suitChoices(c, yy).every((s) => !playedSuits.has(s)));
}

const xiangRui: RoleDef = {
  id: 'xiang-rui',
  seatOrder: 28,
  name: '祥瑞',
  skills: [
    {
      id: 'yin-hang',
      name: '引吭',
      description: '当场上有人一次打出三张及以上手牌时，你可以弃置一张与其花色均不相同的手牌',
    },
    {
      id: 'qiang-quan',
      name: '强权',
      description:
        '每局限 X−1 次（X = 人数）：每轮结束、下一轮开始前可以发动——自己多摸 1 张，并取消原起牌者的起牌权、指定一人（可以是你自己）获得下个回合牌权，他会摸牌后再起牌',
    },
  ],
  setup(): XiangRuiState {
    return { used: 0 };
  },
  hooks: {
    afterPlay(ctx, played): HookResult | void {
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (played.cards.length < 3) return;
      const candidates = yinHangCandidates(ctx, played);
      if (candidates.length === 0) return;
      const who = ctx.game.players().find((p) => p.id === ctx.game.lastPlayPhysicalId())?.name ?? '有人';
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【${who}】一次打出 ${played.cards.length} 张（${played.label}），是否发动【引吭】？弃一张与其花色都不同的手牌`,
            cards: candidates,
            min: 1,
            max: 1,
            declineAllowed: true,
            timeoutMs: ASK_TIMEOUT.FLASH,
          },
        };
      }
      if (ctx.answer.choice === 'decline') return;
      const candIds = new Set(candidates.map((c) => c.id));
      const ids = [...new Set(ctx.answer.cardIds ?? [])].filter((id) => candIds.has(id)).slice(0, 1);
      if (ids.length === 0) return;
      ctx.game.discardFromHand(ctx.self.id, ids);
      ctx.game.announce('xiang-rui', 'yin-hang', '【引吭】弃置一张花色不同的手牌');
    },

    onRoundEnd(ctx): HookResult | void {
      const st = ctx.state as XiangRuiState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      const max = limit(ctx);
      const applyQiangQuanFor = (target: string): void => {
        st.gateTargetId = null;
        if (!ctx.game.canTarget(ctx.self.id, target, { includeSelf: true })) return;
        st.used++;
        ctx.game.draw(ctx.self.id, 1);
        ctx.game.forceNextLeader(target, { roleId: 'xiang-rui', skillId: 'qiang-quan', skillName: '强权' });
        const name = ctx.game.players().find((p) => p.id === target)?.name ?? '该玩家';
        ctx.game.announce('xiang-rui', 'qiang-quan', `【强权】摸 1 张，下一轮由 ${name} 摸牌后起牌`);
      };
      // 障目再入
      if (st.gateTargetId) {
        const target = st.gateTargetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, target, 'qiang-quan', () => applyQiangQuanFor(target));
        if (g) {
          if (st.gateTargetId && !('ask' in g)) st.gateTargetId = null;
          return g;
        }
        applyQiangQuanFor(target);
        return;
      }
      // 第二拍：指定下一轮起牌者 → 现在才结算（摸牌 + 计数 + 改牌权），超时/放弃则整次不发动
      if (ctx.answer) {
        const target = ctx.answer.targetPlayerId ?? ctx.answer.choice;
        if (!target || target === 'decline' || !ctx.game.canTarget(ctx.self.id, target, { includeSelf: true })) return;
        if (target !== ctx.self.id) {
          st.gateTargetId = target;
          const g = ctx.game.zhangMuCheck(ctx.self.id, target, 'qiang-quan', () => applyQiangQuanFor(target));
          if (g) {
            if (st.gateTargetId && !('ask' in g)) st.gateTargetId = null;
            return g;
          }
          st.gateTargetId = null;
        }
        applyQiangQuanFor(target);
        return;
      }
      if (st.used >= max) return;
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            // 可以指定自己，也可以指定任何人（含原起牌者）
            prompt: `是否发动【强权】？自己摸 1 张，并指定一人获得下一轮起牌权（他会摸牌后起牌；可以是你自己；本局还可发动 ${max - st.used} 次；弃权不消耗）`,
            targetCandidates: ctx.game.eligibleTargets(ctx.self.id, { includeSelf: true }),
            declineAllowed: true,
          },
        };
      }
      return;
    },
  },
};

export default xiangRui;
