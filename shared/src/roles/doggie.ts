// 角色：修勾 —— 技能【答疑】+【狂吠】。
// 【答疑】任何人（含自己）打出 ≥2 张的牌型（对/顺子/连对/炸）时，可为其答疑：
// 不改变牌型，把桌面这手牌的判定点数改为修勾任选的 3~A（顺子/连对改的是起点，
// 按当前牌序约定：正序 = 最低点、倒序 = 最高点；改点范围收缩到合法起点——
// 与用户确认 2026-10-03：保证改完仍是真实存在的牌型）。
// 每回合（轮）限一次，弃权不消耗；只影响判定，实体牌不变（巨石等按实体牌判定）。
// 【狂吠】出牌后可以立刻按正常管牌规则压自己打出的牌，可连压到放弃/压不了。
import { RANK_2, RANK_3, RANK_A } from '../cards';
import type { Combo } from '../engine/combos';
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const DA_YI_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface DoggieState {
  /** 本回合是否已用过答疑（每回合限一次，弃权不消耗） */
  answeredThisRound: boolean;
  /** 障目再入：待门控的技能、目标与已选点数 */
  gate: { skillId: 'da-yi'; targetId: string; rank: number } | null;
}

/** 可选点数 3~A（choice 选项文本 → 点数编码） */
const RANK_CHOICES = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
const RANK_OF: Record<string, number> = {
  '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  J: 11, Q: 12, K: 13, A: 14,
};

/**
 * 顺子/连对改点的合法起点范围（2026-10-03 与用户确认：限制到合法起点）。
 * 正序起点 = 最低点：[3, 15−长度]（2 不进顺子）；倒序起点 = 最高点：[3+长度−1, 14]。
 */
function rankChoicesFor(combo: Combo, rev: boolean): readonly string[] {
  if (combo.type !== 'straight' && combo.type !== 'consecutivePairs') return RANK_CHOICES;
  const span = combo.type === 'straight' ? combo.length : combo.length / 2;
  const min = rev ? RANK_3 + span - 1 : RANK_3;
  const max = rev ? RANK_A : RANK_2 - span;
  return RANK_CHOICES.filter((c) => {
    const r = RANK_OF[c]!;
    return r >= min && r <= max;
  });
}

const doggie: RoleDef = {
  id: 'doggie',
  name: '修勾',
  canSelfFollow: true,
  skills: [
    {
      id: 'da-yi',
      name: '答疑',
      description: '有人打出 ≥2 张的牌型时，你可以为其答疑：不改变牌型，把判定点数改为你选的 3~A（顺子/连对改起点，限合法范围），每回合限一次。',
      limit: DA_YI_LIMIT,
    },
    { id: 'kuang-fei', name: '狂吠', description: '你出牌后可以立刻按正常管牌规则压自己打出的牌，可连续压到放弃或压不了。' },
  ],
  setup(): DoggieState {
    return { answeredThisRound: false, gate: null };
  },
  hooks: {
    onPlayInterrupt(ctx, played) {
      // 只对 对/顺子/连对/炸：单张与王类牌型（单王/对王）无点数可改，翻面接（端庄）无单一判定点数，不触发（与技能描述一致）
      if (played.type === 'single' || played.type === 'singleJoker' || played.type === 'jokerPair' || played.type === 'gap') return;
      const owner = ctx.game.roundLastPlayerId()!;
      if (!ctx.game.canSkillAffect(ctx.self.id, owner, { includeSelf: true })) return; // 血压/定向禁技(淑瑶·受业)/不可指定统一拦截
      const st = ctx.state as DoggieState;
      // 障目再入（答疑猜牌/摸牌答案）：门控通过后照常改判
      if (st.gate?.skillId === 'da-yi') {
        const { targetId, rank } = st.gate;
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'da-yi', () => {
          st.gate = null;
          ctx.game.usage.consume('da-yi', DA_YI_LIMIT);
          ctx.game.retagTable(rank);
          ctx.game.announce('doggie', 'da-yi', `【答疑】桌面牌改按点数 ${RANK_CHOICES[rank - 3]} 判定`);
          return { ok: true };
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null; // 障目猜错/已封锁：清残留门控（防下次钩子误入再问）
          return g;
        }
        st.gate = null;
        return; // 防御
      }
      const a = ctx.answer;
      if (!a) {
        if (!ctx.game.usage.canUse('da-yi', DA_YI_LIMIT)) return;
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: `【答疑】为这手牌（${played.label}）答疑：不改变牌型，把判定点数改为你选的值（顺子/连对改起点，限合法范围；每回合限一次，弃权不消耗）`,
            options: [...rankChoicesFor(played, ctx.game.orderReversed()), '放弃'],
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (!ctx.game.usage.canUse('da-yi', DA_YI_LIMIT)) return; // 防御：同轮重复回答
      const choice = a.choice ?? '';
      const validChoices = rankChoicesFor(played, ctx.game.orderReversed());
      if (choice === 'decline' || choice === '放弃' || !validChoices.includes(choice) || !(choice in RANK_OF)) return; // 弃权或越界不消耗次数
      // 障目门控（指向性：打出者为辛歼时先猜手牌数；猜错不消耗次数）
      st.gate = { skillId: 'da-yi', targetId: owner, rank: RANK_OF[choice]! };
      const doRetag = (): HookResult => {
        ctx.game.usage.consume('da-yi', DA_YI_LIMIT);
        ctx.game.retagTable(RANK_OF[choice]!);
        ctx.game.announce('doggie', 'da-yi', `【答疑】桌面牌改按点数 ${choice} 判定`);
        return { ok: true };
      };
      const g = ctx.game.zhangMuCheck(ctx.self.id, owner, 'da-yi', () => {
        st.gate = null;
        return doRetag();
      });
      if (g) {
        if (st.gate && !('ask' in g)) st.gate = null; // 障目已封锁（猜错后对他人发动）：清残留门控
        return g;
      }
      st.gate = null;
      return doRetag(); // 直接放行
    },
    onRoundEnd(ctx) {
      (ctx.state as DoggieState).answeredThisRound = false; // 每回合（轮）限一次
    },
  },
};

export default doggie;
