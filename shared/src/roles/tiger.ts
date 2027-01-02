// 角色：老虎 Tiger（群星署 · 男同学）—— 技能【司洁】+【值日】。
// 定稿口径（2026-12-30 用户确认）：
// ·【司洁】（非亡语）：每回合结束时，若本回合内场上有角色因技能摸牌（不含发牌、轮末常规摸牌与重铸；含【值日】代摸）
//   或进行过非规则接牌（2/倒序 3 与常规炸弹属于规则接牌，不计入；柱哥 0/-1/分拆、轴承翻面、玊呕哑、杰杰 Q 越级/3 压 2、
//   党委 3 当王、橐驼单/对王、常侍顺子当炸、小花/谋小花技能接牌、吃饼/插队/狂吠/代打/暂信/皇权/茄汤/UNO 等均计入），
//   你可以重铸你手中任意一种花色的所有手牌（王的花色取对老虎最有利的一种，默认保王）。
// ·【值日】（非亡语，引擎级摸牌拦截 `tigerZhiRi: true`）：每回合限一次（放弃或障目猜错不消耗）。
//   当其他角色即将因技能额外摸牌时（不含发牌、常规摸牌阶段与重铸），你可以代替其摸等量的牌（视为对该角色的指向技，
//   受四层技能保护与辛歼【障目】约束）；然后，你可以选择你手中非数量最多的一种花色，将该花色的所有手牌交给该角色
//   （按代摸后的当前手牌计算，若手牌均为同一花色则不可交牌，保证永不会交空手牌；王的花色取对老虎最有利的一种）。
import { suitDisplayName, tigerSiJieSuitOptions } from '../cards';
import { ASK_TIMEOUT, SKILL_TIMING } from './skillTiming';
import { USAGE_SCOPE, type RoleDef } from './types';

interface TigerState {
  /** 本回合是否已消耗【值日】（由引擎在代摸成功后置位、新回合自动复位；供前端技能次数徽标读取） */
  zhiRiUsed: boolean;
}

const tiger: RoleDef = {
  id: 'tiger',
  name: '老虎',
  // 轮末优先级略低于一般轮末技能（0）：确保其他轮末摸牌技（强权/懵懂/黑肘等）及其触发的【值日】先结算完，再判【司洁】
  priority: -50,
  tigerZhiRi: true,
  skills: [
    {
      id: 'si-jie',
      name: '司洁',
      timing: SKILL_TIMING.TURN_END,
      description:
        '每回合结束时，若本回合内场上有角色因技能摸牌或进行过非规则接牌，你可以重铸你手中任意一种花色的所有手牌。',
    },
    {
      id: 'zhi-ri',
      name: '值日',
      timing: [SKILL_TIMING.DRAW_PHASE, SKILL_TIMING.ANYTIME],
      limit: { scope: USAGE_SCOPE.PER_ROUND, max: 1 },
      remaining: (state) => ((state as TigerState | undefined)?.zhiRiUsed ? 0 : 1),
      description:
        '每回合限一次。当其他角色即将因技能额外摸牌时，你可以代替其摸等量的牌；然后，你可以选择你手中非数量最多的一种花色，将该花色的所有手牌交给该角色（若你的手牌均为同一花色，则不可发动此交牌效果）。',
    },
  ],
  setup(): TigerState {
    return { zhiRiUsed: false };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as TigerState;
      st.zhiRiUsed = false;
    },
    onRoundEnd(ctx) {
      if (ctx.game.eliminated(ctx.self.id) || ctx.game.isPetrified(ctx.self.id)) return;
      if (!ctx.game.roundHadSkillDraw() && !ctx.game.roundHadNonStandardResponse()) return;

      const hand = ctx.game.handOf(ctx.self.id);
      const yy = ctx.game.isYinYangActive();
      const opts = tigerSiJieSuitOptions(hand, yy);
      if (opts.length === 0) return;

      const suitLabel = (s: number) => suitDisplayName(s, yy);
      const suitOpts = opts.map((o) => suitLabel(o.suit));
      const optionCardIds: Record<string, number[]> = {};
      for (const o of opts) {
        optionCardIds[suitLabel(o.suit)] = o.cards.map((c) => c.id);
      }

      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'suit',
            prompt: '【司洁】点选花色预览对应手牌，再点确定重铸该花色全部手牌',
            options: suitOpts,
            optionCardIds,
            declineAllowed: true,
            timeoutMs: ASK_TIMEOUT.NORMAL,
          },
        };
      }

      if (a.choice === 'decline' || a.choice === '不发动') return;

      const chosen = opts.find((o) => suitLabel(o.suit) === a.choice);
      if (!chosen) return;

      const handSet = new Set(hand.map((c) => c.id));
      const ids = chosen.cards.map((c) => c.id).filter((id) => handSet.has(id));
      if (ids.length === 0) return;

      ctx.game.discardFromHand(ctx.self.id, ids);
      ctx.game.draw(ctx.self.id, ids.length, { recast: true });
      ctx.game.announce(
        tiger.id,
        'si-jie',
        `【司洁】${ctx.self.name} 重铸了手中全部 ${suitLabel(chosen.suit)} 花色手牌（共 ${ids.length} 张）`
      );
      return { ok: true };
    },
  },
};

export default tiger;
