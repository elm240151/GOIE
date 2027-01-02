// 角色：惰戈 —— 技能【亢奋】【法音】。
// 【亢奋】锁定技（引擎 RoleDef.exciteOnPlay 标志，无需询问）：场上有人打出的手牌点数和 ≥20 时
//   （点数和 = 牌面点数：2 记 2、A 记 1、J=11、Q=12、K=13；王按所当点数、单王/对王视为无穷——
//   2026-10-04 用户确认），该手牌在打出那一刻即视作惰戈打出：海棠洄游等实际出牌者技能不触发、
//   接牌轮转从惰戈下家继续（原出牌者不跳过、仍可接）、巨石/地坛等判定对惰戈生效、
//   轮末无人再接则惰戈获得牌权、打完手牌仍按实际出牌者获胜；惰戈淘汰后失效。
//   适用于一切「打出」（正常出牌/插队/狂吠连压/翻面接/茄汤强制炸弹）。
// 【法音】每当惰戈打出的牌（含亢奋归属的牌）中至少两种不同花色（王算其包含的两种花色）时，
//   惰戈可选择一位角色（含自己）弃置一张牌——被弃者自选弃哪张（弃置进弃牌堆）；
//   惰戈手牌 ≤3 时不能选自己（仍可选别人）；每次打出都可触发，无次数限制；弃权/超时无事发生。
import { suitChoices } from '../cards';
import type { HookContext, HookResult, RoleDef } from './types';

interface DuoGeState {
  /** 法音阶段二选定的弃牌目标（多阶段重跑复用） */
  target: string | null;
  /** 障目再入：待门控的弃牌目标 */
  gate: { skillId: 'fa-yin'; targetId: string } | null;
}

/** 法音弃牌询问（障目门控通过后执行）：被弃者自选弃哪张（唯一手牌直接结算，超时自动弃第一张） */
function faYinAskDiscard(ctx: HookContext, st: DuoGeState, t: string): HookResult | void {
  const hand = ctx.game.handOf(t);
  if (hand.length === 0) {
    st.target = null;
    return;
  }
  if (hand.length === 1) {
    st.target = null;
    ctx.game.discardFromHand(t, [hand[0]!.id]);
    const name = ctx.game.players().find((p) => p.id === t)?.name ?? t;
    ctx.game.announce('duo-ge', 'fa-yin', `${name} 弃置一张牌`);
    return;
  }
  st.target = t;
  return {
    ok: true,
    ask: {
      kind: 'pickCards',
      prompt: '【法音】请弃置一张牌（超时自动弃置第一张）',
      cards: [...hand],
      min: 1,
      max: 1,
      askPlayerId: t,
      declineAllowed: false, // 弃牌效果必须执行（2026-10-06 用户确认：对别人产生的效果不能弃权；超时自动弃第一张）
    },
  };
}

const duoGe: RoleDef = {
  id: 'duo-ge',
  name: '惰戈',
  // 高于阿色（900）：亢奋归属的手被再问二次改写前，法音先按「惰戈打出」触发（打出那一刻的口径）
  priority: 950,
  // 亢奋锁定技：点数和 ≥20 的手牌打出那一刻归属改写（引擎按此标志在提交路径自动改写）
  exciteOnPlay: true,
  skills: [
    {
      id: 'kang-fen',
      name: '亢奋',
      locked: true,
      description:
        '锁定技：有人打出的手牌点数和 ≥20（2 记 2、A 记 1，王按所当点数，单王/对王视为无穷）时，该手牌打出那一刻即视为你打出：不触发实际出牌者的技能，接牌从你的下家继续（原出牌者仍可接），判定对你生效，轮末牌权归你，打完仍按实际出牌者获胜。',
    },
    {
      id: 'fa-yin',
      name: '法音',
      description:
        '每当你打出的牌中有至少两种不同花色（王算两种花色），可选择一位角色弃置一张牌（被弃者自选弃哪张）。你手牌 ≤3 时不能选自己。',
    },
  ],
  setup(): DuoGeState {
    return { target: null, gate: null };
  },
  hooks: {
    afterPlay(ctx, combo) {
      if (ctx.game.eliminated(ctx.self.id)) return;
      const st = ctx.state as DuoGeState;
      // 障目再入（法音猜牌/摸牌答案）：门控通过后进入弃牌询问
      if (st.gate?.skillId === 'fa-yin') {
        const { targetId } = st.gate;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'fa-yin', () => {
          st.gate = null;
          return faYinAskDiscard(ctx, st, targetId);
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null; // 障目猜错/已封锁：清残留门控（防下次钩子误入再问）
          return g;
        }
        st.gate = null;
        return; // 防御
      }
      // 只对算自己打出的手生效（自己实际打出 + 亢奋归属）
      if (ctx.game.roundLastPlayerId() !== ctx.self.id) return;
      // 玉律无花色牌不含任何花色
      if (combo.suitless) return;
      // 至少两种不同花色（王按包含花色双计：小王 ♠♣、大王 ♥♦；支持老刘【阴阳】2 花色）
      const yy = ctx.game.isYinYangActive();
      const suits = new Set<number>();
      for (const c of combo.cards) {
        for (const s of suitChoices(c, yy)) suits.add(s);
      }
      if (suits.size < 2) return;
      const a = ctx.answer;
      // 一步到位（2026-12-08 用户反馈）：不再先问「是否发动」，直接让玩家点目标，放弃=不发动
      if (a?.choice === 'decline') {
        st.target = null; // 弃权/超时：无事发生（法音无次数限制；重置阶段二残留，防污染下次询问）
        return;
      }
      if (!st.target) {
        // 阶段二：选目标（含自己；自己手牌 ≤3 时不可选自己）
        const t = a?.targetPlayerId;
        if (t) {
          const th = ctx.game.handOf(t);
          const okT =
            ctx.game.canTarget(ctx.self.id, t, { includeSelf: true, requireHand: true }) &&
            (t !== ctx.self.id || th.length > 3);
          if (!okT) return; // 防御：非法目标视为弃权
          // 障目门控（指向性：弃牌目标为辛歼时先猜手牌数）
          st.gate = { skillId: 'fa-yin', targetId: t };
          const g = ctx.game.zhangMuCheck(ctx.self.id, t, 'fa-yin', () => {
            st.gate = null;
            return faYinAskDiscard(ctx, st, t);
          });
          if (g) {
            if (st.gate && !('ask' in g)) st.gate = null; // 障目已封锁（猜错后对他人发动）：清残留门控
            return g;
          }
          st.gate = null;
          return faYinAskDiscard(ctx, st, t); // 直接放行
        } else {
          const candidates = ctx.game
            .eligibleTargets(ctx.self.id, { includeSelf: true, requireHand: true })
            .filter((id) => id !== ctx.self.id || ctx.game.handOf(ctx.self.id).length > 3);
          if (candidates.length === 0) return; // 无人可弃（防御）
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              prompt: '【法音】选一位角色弃一张牌（被弃者自选弃哪张）；点目标即发动，放弃=不发动',
              targetCandidates: candidates,
              declineAllowed: true,
            },
          };
        }
      }
      if (!a) return;
      // 阶段三：被弃者自选一张弃（目标是自己则问自己；弃权/超时自动弃第一张）
      if (!a.cardIds) {
        return faYinAskDiscard(ctx, st, st.target!);
      }
      const target = st.target;
      st.target = null;
      const hand = ctx.game.handOf(target);
      const card = hand.find((c) => c.id === a.cardIds![0]) ?? hand[0];
      if (!card) return; // 防御：目标已无手牌
      ctx.game.discardFromHand(target, [card.id]);
      const name = ctx.game.players().find((p) => p.id === target)?.name ?? target;
      ctx.game.announce('duo-ge', 'fa-yin', `${name} 弃置一张牌`);
    },
  },
};

export default duoGe;
