// 角色：弥诺陶洛斯之勇：暗影之使 / 神阿毛（前八席 · 阿毛衍生物）
// 技能：【AH！NO】【勇者】【乱战】【不屈】。
import { SUITS, isJoker, suitChoices, suitDisplayName } from '../cards';
import { SKILL_TIMING } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface ShadowEnvoyState {
  /** 单王指定下家花色询问挂起的目标 id */
  jokerTargetId: string | null;
  /** 【不屈】交互阶段 */
  buQuStage: 'idle' | 'choice' | 'discard';
  buQuTargetId: string | null;
  buQuGateTarget: string | null;
}

function applyBuQuDraw(ctx: HookContext, targetId: string): HookResult {
  ctx.game.draw(targetId, 1);
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  ctx.game.announce('shadow-envoy', 'bu-qu', `${ctx.self.name} 发动【不屈】，令 ${tName} 摸 1 张牌`);
  return { ok: true };
}

const shadowEnvoy: RoleDef = {
  id: 'shadow-envoy',
  name: '弥诺陶洛斯之勇：暗影之使',
  unoRules: true,
  skills: [
    {
      id: 'ah-no',
      name: 'AH！NO',
      locked: true,
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '锁定技。失去正常游戏规则：起牌时自动从牌堆顶翻 1 张作为起始单牌（若接不上先询问他人，全员接不上再由神阿毛续摸）；面对单牌按同花色、同点数或打王响应，点过牌先摸 1 张且摸完仍可继续出牌，再点过才结束回合（自己单牌全员过回到自己时可无限续摸直至接上），面对非单牌过牌免摸；只剩 1 张手牌时须在 3.5 秒内点击常驻【AH！NO！】按钮，否则罚摸 2 张，且最后一张不能留王（留王时点完【AH！NO！】强制摸 1 张，不能以单王收尾）。单 J 跨轮反转出牌顺序；单 Q 跳过下家一次响应且期间禁技；单 K 下家摸 2 张且跳过一次出牌；单王下家摸 4 张、跳过一次出牌，并指定此王花色（按指定花色接牌；他人单王按颜色算花色）。',
    },
    {
      id: 'yong-zhe',
      name: '勇者',
      locked: true,
      timing: SKILL_TIMING.ANYTIME,
      description: '觉醒技。当你的手牌数量大于 15 时，永久觉醒技能【乱战】。',
    },
    {
      id: 'luan-zhan',
      name: '乱战',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '觉醒技效果：可使用顺子、炸弹、连对等任意三张及以上合法牌型（按正常规则接牌），并可在打出三张及以上手牌时响应自己；自己打出的三张及以上手牌若继续衔接或无人响应，可用含相同花色的单牌（或王）响应。当且仅当手牌数为 20 时临时获得全部普通接牌规则。',
    },
    {
      id: 'bu-qu',
      name: '不屈',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '当你手牌数大于 10 时，若他人打出的牌与你手中任何一张牌的花色都不相同（手中有王则不触发），你可以选择：弃置一张手牌，或令其摸一张牌。',
    },
  ],
  skillActions: [
    {
      skillId: 'ah-no',
      when: 'myTurn',
      anyTime: true,
      label: 'AH！NO！',
    },
  ],
  setup(): ShadowEnvoyState {
    return {
      jokerTargetId: null,
      buQuStage: 'idle',
      buQuTargetId: null,
      buQuGateTarget: null,
    };
  },
  hooks: {
    onSkillAction(ctx, req) {
      if (req.skillId !== 'ah-no') return;
      if (!ctx.game.isUnoCallPending(ctx.self.id)) {
        return { ok: false, reason: '请在只剩 1 张手牌（UNO）时限时点击【AH！NO！】' };
      }
      ctx.game.ackUnoCall(ctx.self.id);
      const hand = ctx.game.handOf(ctx.self.id);
      if (hand.length === 1 && isJoker(hand[0]!)) {
        ctx.game.draw(ctx.self.id, 1);
        ctx.game.announce(
          'shadow-envoy',
          'ah-no',
          `${ctx.self.name} 喊出【AH！NO！】，但最后一张不能留王，强制摸 1 张牌！`,
          { banner: true }
        );
        return { ok: true };
      }
      ctx.game.announce('shadow-envoy', 'ah-no', `${ctx.self.name} 及时喊出【AH！NO！】，逃过罚摸！`);
      return { ok: true };
    },

    afterPlay(ctx, played) {
      const st = ctx.state as ShadowEnvoyState;

      // 1. 单王指定花色续跑（下家摸 4 并跳过下一次出牌，同时设定此单王的指定花色）
      if (st.jokerTargetId) {
        const targetId = st.jokerTargetId;
        st.jokerTargetId = null;
        const yy = ctx.game.isYinYangActive();
        const choice = ctx.answer?.choice ?? (yy ? '阳（红）' : '♠');
        let chosenSuit: number;
        if (choice === '阳（红）' || choice === '阳') {
          chosenSuit = 1;
        } else if (choice === '阴（黑）' || choice === '阴') {
          chosenSuit = 0;
        } else {
          const suitIdx = SUITS.indexOf(choice as (typeof SUITS)[number]);
          chosenSuit = suitIdx >= 0 ? suitIdx : 0;
        }
        ctx.game.setTableUnoSuit(chosenSuit);
        if (ctx.game.canSkillAffect(ctx.self.id, targetId)) {
          ctx.game.draw(targetId, 4);
          if (!ctx.game.eliminated(targetId)) {
            ctx.game.skipNextResponse(
              targetId,
              {
                roleId: 'shadow-envoy',
                skillId: 'ah-no',
                skillName: 'AH！NO',
                blockReason: '【AH！NO】单王效果：跳过本次出牌',
                casterId: ctx.self.id,
              },
              { disableSkills: false }
            );
          }
        }
        const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
        ctx.game.announce(
          'shadow-envoy',
          'ah-no',
          `${ctx.self.name} 打出单王！${tName} 摸 4 张并跳过下一次出牌，指定花色为 ${suitDisplayName(chosenSuit, yy)}`,
          { banner: true }
        );
        return { ok: true };
      }

      // 2. 【不屈】障目续跑
      if (st.buQuGateTarget) {
        const tid = st.buQuGateTarget;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'bu-qu', () => {
          st.buQuGateTarget = null;
          st.buQuStage = 'idle';
          st.buQuTargetId = null;
          return applyBuQuDraw(ctx, tid);
        });
        if (g) {
          if (st.buQuGateTarget && !('ask' in g)) {
            st.buQuGateTarget = null;
            st.buQuStage = 'idle';
            st.buQuTargetId = null;
          }
          return g;
        }
        st.buQuGateTarget = null;
        st.buQuStage = 'idle';
        st.buQuTargetId = null;
        return applyBuQuDraw(ctx, tid);
      }

      // 3. 【不屈】交互续跑
      if (st.buQuStage === 'choice') {
        const a = ctx.answer;
        const targetId = st.buQuTargetId;
        if (!a || a.choice === 'decline') {
          st.buQuStage = 'idle';
          st.buQuTargetId = null;
          return { ok: true };
        }
        if (a.choice === '弃置一张牌') {
          const hand = [...ctx.game.handOf(ctx.self.id)];
          if (hand.length === 0) {
            st.buQuStage = 'idle';
            st.buQuTargetId = null;
            return { ok: true };
          }
          st.buQuStage = 'discard';
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: '【不屈】请选择 1 张手牌弃置',
              cards: hand,
              min: 1,
              max: 1,
              declineAllowed: true,
            },
          };
        }
        if (a.choice === '令对方摸一张牌' && targetId && ctx.game.canSkillAffect(ctx.self.id, targetId)) {
          st.buQuStage = 'idle';
          st.buQuTargetId = null;
          st.buQuGateTarget = targetId;
          const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'bu-qu', () => {
            st.buQuGateTarget = null;
            return applyBuQuDraw(ctx, targetId);
          });
          if (g) {
            if (st.buQuGateTarget && !('ask' in g)) st.buQuGateTarget = null;
            return g;
          }
          st.buQuGateTarget = null;
          return applyBuQuDraw(ctx, targetId);
        }
        st.buQuStage = 'idle';
        st.buQuTargetId = null;
        return { ok: true };
      }

      if (st.buQuStage === 'discard') {
        const a = ctx.answer;
        st.buQuStage = 'idle';
        st.buQuTargetId = null;
        if (!a || a.choice === 'decline') return { ok: true };
        const hand = ctx.game.handOf(ctx.self.id);
        const cid = a.cardIds?.find((id) => hand.some((c) => c.id === id));
        if (cid !== undefined) {
          ctx.game.discardFromHand(ctx.self.id, [cid]);
          ctx.game.announce('shadow-envoy', 'bu-qu', `${ctx.self.name} 发动【不屈】，弃置 1 张手牌`);
        }
        return { ok: true };
      }

      const physicalId = ctx.game.lastPlayPhysicalId();
      if (!physicalId) return;

      // 4. 神阿毛自己打出单牌 → 触发 J / Q / K / 单王特效（削弱：单 2 不再触发转色）
      if (physicalId === ctx.self.id) {
        if (played.cards.length !== 1) return;
        const card = played.cards[0]!;
        if (played.type === 'singleJoker' || isJoker(card)) {
          const nextId = ctx.game.nextSeatOf(ctx.self.id);
          if (nextId === ctx.self.id || ctx.game.eliminated(nextId)) return;
          st.jokerTargetId = nextId;
          const nextName = ctx.game.players().find((p) => p.id === nextId)?.name ?? nextId;
          const yy = ctx.game.isYinYangActive();
          return {
            ok: true,
            ask: {
              kind: 'suit',
              prompt: `【AH！NO】单王令 ${nextName} 摸 4 张并跳过下一次出牌，请指定此单王的花色`,
              options: yy ? ['阳（红）', '阴（黑）'] : [...SUITS],
              declineAllowed: false,
            },
          };
        }
        if (card.rank === 11) {
          const dir = ctx.game.reverseTurnDirection();
          ctx.game.announce(
            'shadow-envoy',
            'ah-no',
            `${ctx.self.name} 打出单 J，出牌顺序反转为${dir === -1 ? '逆时针' : '顺时针'}！`,
            { banner: true }
          );
          return { ok: true };
        }
        if (card.rank === 12) {
          const nextId = ctx.game.nextSeatOf(ctx.self.id);
          if (ctx.game.canSkillAffect(ctx.self.id, nextId)) {
            ctx.game.skipNextResponse(nextId, {
              roleId: 'shadow-envoy',
              skillId: 'ah-no',
              skillName: 'AH！NO',
              casterId: ctx.self.id,
            });
            const nextName = ctx.game.players().find((p) => p.id === nextId)?.name ?? nextId;
            ctx.game.announce(
              'shadow-envoy',
              'ah-no',
              `${ctx.self.name} 打出单 Q，${nextName} 跳过下一次响应机会且期间不得使用技能`
            );
          }
          return { ok: true };
        }
        if (card.rank === 13) {
          const nextId = ctx.game.nextSeatOf(ctx.self.id);
          if (ctx.game.canSkillAffect(ctx.self.id, nextId)) {
            ctx.game.draw(nextId, 2);
            if (!ctx.game.eliminated(nextId)) {
              ctx.game.skipNextResponse(
                nextId,
                {
                  roleId: 'shadow-envoy',
                  skillId: 'ah-no',
                  skillName: 'AH！NO',
                  blockReason: '【AH！NO】单 K 效果：跳过本次出牌',
                  casterId: ctx.self.id,
                },
                { disableSkills: false }
              );
            }
            const nextName = ctx.game.players().find((p) => p.id === nextId)?.name ?? nextId;
            ctx.game.announce('shadow-envoy', 'ah-no', `${ctx.self.name} 打出单 K，令 ${nextName} 摸 2 张牌并跳过下一次出牌`);
          }
          return { ok: true };
        }
        return;
      }

      // 5. 他人出牌 → 【不屈】（手牌 >10 且手牌无王且花色与打出牌全不相交）
      if (played.suitless || ctx.game.isSuitless(physicalId)) return;
      const hand = ctx.game.handOf(ctx.self.id);
      if (hand.length <= 10) return;
      if (hand.some((c) => isJoker(c))) return;
      const yy = ctx.game.isYinYangActive();
      const mySuits = new Set<number>(hand.flatMap((c) => suitChoices(c, yy)));
      // 王的花色取对发动者最有利的一种：对方打出的每张牌只要存在至少一个不在手牌花色集合中的可选花色，即视为全不相同
      for (const c of played.cards) {
        if (suitChoices(c, yy).every((s) => mySuits.has(s))) return;
      }

      const options = ['弃置一张牌'];
      if (ctx.game.canSkillAffect(ctx.self.id, physicalId)) {
        options.push('令对方摸一张牌');
      }
      st.buQuStage = 'choice';
      st.buQuTargetId = physicalId;
      return {
        ok: true,
        ask: {
          kind: 'choice',
          prompt: '【不屈】场上打出的牌与你所有手牌花色都不同，请选择一项（可放弃）',
          options,
          declineAllowed: true,
        },
      };
    },
  },
};

export default shadowEnvoy;
