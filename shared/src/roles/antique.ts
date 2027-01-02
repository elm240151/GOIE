// 角色：古董 Antique —— 技能【滚出去】+【跪】。
// 定稿口径（2026-12-09 用户确认与二次优化）：
// ·【滚出去】（非亡语）：初始手牌固定 8 张（不分先后手）。当有人压你的牌时，可令其本回合失去所有技能且不得出牌，
//   并警告其 1 次。拥有牌权并摸牌进入自己起牌回合后，主动点击【滚出去·踢人】按钮（不弹窗打扰）：弃置 3 张不同花色
//   手牌并摸 3 张牌，选择 1 名已警告 ≥2 次的存活角色踢出游戏。
// ·【跪】：每回合限一次（放弃不消耗），跳过他人抢先接牌（不限花色；上家出牌本来就轮到自己时不触发；3.5 秒快问
//   + 支持「本轮不问」）。若【跪】打出的那一手直接获得牌权，轮末令被你压的那个人警告次数 −1（最低 0）。
import { distinctSuitsPossible, maxSuitCount, type Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { RoleDef } from './types';

interface AntiqueState {
  warnings: Record<string, number>;
  /** 本轮【跪】插队时压住的对手 id；若被后续出牌覆盖则清空 */
  kneelVictimId: string | null;
  /** 踢人多阶段暂存：已选定的踢出目标 */
  kickTargetId: string | null;
  /** 踢人预选 3 张不同花色牌（先选牌再点按钮时暂存，仅首次进入读取） */
  kickPrepickedIds?: number[] | null;
  /** 障目猜牌门控暂存 */
  gate:
    | { kind: 'warn'; targetId: string }
    | { kind: 'kick'; targetId: string; discardIds: number[] }
    | null;
}

const antique: RoleDef = {
  id: 'antique',
  name: '古董',
  initialHandCount: 8,
  canFreeCutIn: true,
  skills: [
    {
      id: 'gun-chu-qu',
      name: '滚出去',
      description:
        '初始手牌 8 张。有人压你的牌时，可令其本回合失去所有技能且不得出牌并警告 1 次；拥有牌权（起牌回合）时可主动发动：弃 3 张不同花色手牌并摸 3 张，选择 1 名已警告 ≥2 次的角色踢出游戏。',
    },
    {
      id: 'gui',
      name: '跪',
      description: '每回合限一次，可跳过他人抢先接牌（不限花色，上家出牌不触发）；若因此获得牌权，令被你压的人警告次数 −1。',
    },
  ],
  skillActions: [
    {
      skillId: 'gun-chu-qu',
      when: 'myTurn',
      onlyWhenLeader: true,
      label: '滚出去·踢人',
      visible: (state) => Object.values((state as AntiqueState | undefined)?.warnings ?? {}).some((n) => n >= 2),
    },
  ],
  setup(): AntiqueState {
    return { warnings: {}, kneelVictimId: null, kickTargetId: null, gate: null };
  },
  hooks: {
    afterPlay(ctx) {
      const st = ctx.state as AntiqueState;

      // 障目猜牌续跑
      if (st.gate?.kind === 'warn') {
        const targetId = st.gate.targetId;
        const finishWarn = () => {
          st.gate = null;
          if (ctx.game.bpProtected(targetId) || ctx.game.isPetrified(targetId)) {
            ctx.game.announce(antique.id, 'gun-chu-qu', '目标受保护，【滚出去】无效');
            return { ok: true as const };
          }
          ctx.game.disableSkillsThisRound(targetId, {
            roleId: 'antique',
            skillId: 'gun-chu-qu',
            skillName: '滚出去',
          });
          ctx.game.banPlayOnlyThisRound(targetId, {
            roleId: 'antique',
            skillId: 'gun-chu-qu',
            skillName: '滚出去',
            badgeLabel: '滚出去',
          });
          st.warnings[targetId] = (st.warnings[targetId] ?? 0) + 1;
          const name = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
          ctx.game.announce(
            antique.id,
            'gun-chu-qu',
            `${ctx.self.name} 对 ${name} 发动【滚出去】！其本回合失去所有技能且不得出牌（警告 ×${st.warnings[targetId]}）`,
          );
          return { ok: true as const };
        };
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'gun-chu-qu', finishWarn);
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        return finishWarn();
      }

      const actorId = ctx.game.roundLastPlayerId();
      const prevOwner = ctx.game.prevTableOwnerId();

      // 首次进入本手 afterPlay 时更新【跪】追踪
      if (!ctx.answer) {
        if (ctx.game.lastPlayWasCutIn() && actorId === ctx.self.id) {
          st.kneelVictimId = prevOwner;
        } else {
          st.kneelVictimId = null;
        }
      }

      // 有人压古董的牌 → 询问【滚出去】警告 + 本回合失技能 + 禁出
      if (prevOwner !== ctx.self.id || !actorId || !ctx.game.canTarget(ctx.self.id, actorId)) return;

      const a = ctx.answer;
      const actorName = ctx.game.players().find((p) => p.id === actorId)?.name ?? actorId;
      const curWarn = st.warnings[actorId] ?? 0;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【滚出去】？令 ${actorName} 本回合失去所有技能且不得出牌，并警告其一次（当前警告 ${curWarn} 次）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (a.choice !== 'yes') return;

      const finishWarn = () => {
        st.gate = null;
        ctx.game.disableSkillsThisRound(actorId, {
          roleId: 'antique',
          skillId: 'gun-chu-qu',
          skillName: '滚出去',
        });
        ctx.game.banPlayOnlyThisRound(actorId, {
          roleId: 'antique',
          skillId: 'gun-chu-qu',
          skillName: '滚出去',
          badgeLabel: '滚出去',
        });
        st.warnings[actorId] = (st.warnings[actorId] ?? 0) + 1;
        ctx.game.announce(
          antique.id,
          'gun-chu-qu',
          `${ctx.self.name} 对 ${actorName} 发动【滚出去】！其本回合失去所有技能且不得出牌（警告 ×${st.warnings[actorId]}）`,
        );
        return { ok: true as const };
      };
      st.gate = { kind: 'warn', targetId: actorId };
      const g = ctx.game.zhangMuCheck(ctx.self.id, actorId, 'gun-chu-qu', finishWarn);
      if (g) {
        if (st.gate && !('ask' in g)) st.gate = null;
        return g;
      }
      return finishWarn();
    },

    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as AntiqueState;
      st.kickTargetId = null;
      // 仅结算【跪】获得牌权 → 被压者警告 −1；踢人改为摸牌起轮后主动点按钮，不弹窗打扰
      if (st.kneelVictimId && lastPlayerId === ctx.self.id) {
        const v = st.kneelVictimId;
        const prev = st.warnings[v] ?? 0;
        if (prev > 0) {
          st.warnings[v] = prev - 1;
          const vName = ctx.game.players().find((p) => p.id === v)?.name ?? v;
          ctx.game.announce(
            antique.id,
            'gui',
            `${ctx.self.name} 因【跪】获得牌权，${vName} 的警告次数减一（当前 ×${st.warnings[v]}）`,
          );
        }
      }
      st.kneelVictimId = null;
    },

    onSkillAction(ctx, req) {
      if (req.skillId !== 'gun-chu-qu') return { ok: false, reason: '未知技能' };
      const st = ctx.state as AntiqueState;

      // 障目猜牌续跑（踢人阶段）
      if (st.gate?.kind === 'kick') {
        const { targetId, discardIds } = st.gate;
        const finishKick = () => {
          st.gate = null;
          st.kickTargetId = null;
          delete st.warnings[targetId];
          ctx.game.discardFromHand(ctx.self.id, discardIds);
          ctx.game.draw(ctx.self.id, 3);
          const name = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
          ctx.game.announce(
            antique.id,
            'gun-chu-qu',
            `${ctx.self.name} 弃 3 张不同花色牌摸 3 张，将多次警告的 ${name} 踢出游戏！`,
            { banner: true },
          );
          return { ok: true as const, modify: { eliminate: [targetId] } };
        };
        const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'gun-chu-qu', finishKick);
        if (g) {
          if (st.gate && !('ask' in g)) {
            st.gate = null;
            st.kickTargetId = null;
          }
          return g;
        }
        return finishKick();
      }

      const hand = [...ctx.self.hand];
      const kickCandidates = ctx.game
        .eligibleTargets(ctx.self.id)
        .filter((id) => (st.warnings[id] ?? 0) >= 2);
      if (kickCandidates.length === 0) return { ok: false, reason: '场上没有已警告 ≥2 次的可踢出角色' };
      const yy = ctx.game.isYinYangActive();
      if (hand.length < 3 || maxSuitCount(hand, yy) < 3) return { ok: false, reason: '手牌不足 3 张不同花色的牌' };

      const a = ctx.answer;
      // 首次进入且无中间态时检查是否预选了 3 张不同花色手牌
      if (!a && st.kickTargetId === null && !st.kickPrepickedIds && req.cardIds?.length === 3) {
        const uniquePre = [...new Set(req.cardIds)];
        const preChosen = uniquePre.map((id) => hand.find((c) => c.id === id)).filter((c): c is Card => !!c);
        if (preChosen.length === 3 && distinctSuitsPossible(preChosen, yy)) {
          st.kickPrepickedIds = preChosen.map((c) => c.id);
        }
      }

      // 多名警告 ≥2 时先选目标；仅 1 名直接进入弃牌或直接结算（若已预选 3 张）
      if (st.kickTargetId === null && kickCandidates.length > 1) {
        if (!a) {
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              targetCandidates: kickCandidates,
              declineAllowed: true,
              prompt: '【滚出去】选择 1 名已警告 ≥2 次的角色踢出游戏（随后弃 3 张不同花色手牌并摸 3 张）',
            },
          };
        }
        if (a.choice === 'decline' || !a.targetPlayerId || !kickCandidates.includes(a.targetPlayerId)) {
          st.kickTargetId = null;
          st.kickPrepickedIds = null;
          return { ok: true };
        }
        st.kickTargetId = a.targetPlayerId;
        if (st.kickPrepickedIds && st.kickPrepickedIds.length === 3) {
          // 已预选 3 张异花色牌且目标已定：跳过 pickCards 直接进入结算
        } else {
          const tName = ctx.game.players().find((p) => p.id === st.kickTargetId)?.name ?? st.kickTargetId;
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              cards: hand,
              min: 3,
              max: 3,
              declineAllowed: true,
              prompt: `【滚出去】选择 3 张不同花色的手牌弃置并摸 3 张，将 ${tName} 踢出游戏（放弃则取消）`,
              timeoutMs: ASK_TIMEOUT.EXTENDED,
            },
          };
        }
      }

      const targetId = st.kickTargetId ?? kickCandidates[0]!;
      const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
      const prepicked = st.kickPrepickedIds;
      let chosen: Card[] = [];
      if (prepicked && prepicked.length === 3) {
        chosen = prepicked.map((id) => hand.find((c) => c.id === id)).filter((c): c is Card => !!c);
        st.kickPrepickedIds = null;
      } else {
        if (!a) {
          st.kickTargetId = targetId;
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              cards: hand,
              min: 3,
              max: 3,
              declineAllowed: true,
              prompt: `【滚出去】选择 3 张不同花色的手牌弃置并摸 3 张，将 ${tName}（警告 ×${st.warnings[targetId]}）踢出游戏（放弃则取消）`,
              timeoutMs: ASK_TIMEOUT.EXTENDED,
            },
          };
        }
        if (a.choice === 'decline' || !a.cardIds) {
          st.kickTargetId = null;
          st.kickPrepickedIds = null;
          return { ok: true };
        }
        const uniquePicked = [...new Set(a.cardIds)];
        chosen = uniquePicked.map((id) => hand.find((c) => c.id === id)).filter((c): c is Card => !!c);
      }
      if (chosen.length !== 3 || !distinctSuitsPossible(chosen, yy)) {
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            cards: hand,
            min: 3,
            max: 3,
            declineAllowed: true,
            prompt: '【滚出去】所选 3 张牌花色必须互不相同，请重选 3 张不同花色牌（放弃则取消）',
            timeoutMs: ASK_TIMEOUT.EXTENDED,
          },
        };
      }

      const discardIds = chosen.map((c) => c.id);
      const finishKick = () => {
        st.gate = null;
        st.kickTargetId = null;
        delete st.warnings[targetId];
        ctx.game.discardFromHand(ctx.self.id, discardIds);
        ctx.game.draw(ctx.self.id, 3);
        ctx.game.announce(
          antique.id,
          'gun-chu-qu',
          `${ctx.self.name} 弃 3 张不同花色牌摸 3 张，将多次警告的 ${tName} 踢出游戏！`,
          { banner: true },
        );
        return { ok: true as const, modify: { eliminate: [targetId] } };
      };
      st.gate = { kind: 'kick', targetId, discardIds };
      const g = ctx.game.zhangMuCheck(ctx.self.id, targetId, 'gun-chu-qu', finishKick);
      if (g) {
        if (st.gate && !('ask' in g)) {
          st.gate = null;
          st.kickTargetId = null;
        }
        return g;
      }
      return finishKick();
    },
  },
};

export default antique;
