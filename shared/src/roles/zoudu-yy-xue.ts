// 角色：走读雪灾（前八席 · 雪灾天使衍生物）—— 技能【传音】【走读】【追思】。
// ·【传音】：不处于「走读」状态时获得。每回合开始时可倒扣 1 张普通手牌（算手牌，至少保留 1 张可出手牌）；
//   若本回合场上出现与倒扣牌点数一致的牌，可选择收回此牌并视作王使用，且下一回合进入「走读」状态
//   （持续至【追思】有人成功响应为止）；轮末未触发则自动收回手牌（不作王）。
// ·【走读】：通用引擎状态——响应牌与技能均在最末位；完成响应后可选弃 1 并令被响应者摸 1（剩 1 张整条不发动、不可此法胜），
//   且响应后立刻结束本轮，不允许其余人继续响应。
// ·【追思】：处于「走读」状态时获得。每回合限一次，轮到自己响应桌面牌时可发动：
//   按顺位寻找场上首位能合法响应当前桌面牌的其他角色；若存在则其必须打出且视作走读雪灾打出
//   （同步触发【走读】二段弃摸与立刻收轮，且本回合结束后退出「走读」状态）；若无人可响应，则下回合继续保持「走读」。
import { isJoker, rankLabel, type CardRank } from '../cards';
import { ASK_TIMEOUT, SKILL_TIMING } from './skillTiming';
import { USAGE_SCOPE, type RoleDef, type SkillUsageLimit } from './types';

const ZHUI_SI_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

interface ZouduYyXueState {
  inZoudu: boolean;
  /** 本回合【传音】倒扣的牌 id 与点数 */
  chuanYinCardId: number | null;
  chuanYinRank: CardRank | null;
  /** 本回合【追思】是否已用 */
  zhuiSiUsedRound: boolean;
  /** 【追思】强制代打进行中（代打提交后在 afterPlay 触发退出走读） */
  zhuiSiProxyActive: boolean;
}

const zouduYyXue: RoleDef = {
  id: 'zoudu-yy-xue',
  name: '走读雪灾',
  skills: [
    {
      id: 'chuan-yin',
      name: '传音',
      timing: SKILL_TIMING.TURN_START,
      description:
        '不处于「走读」状态时你获得此技能。每回合开始时你可以倒扣一张手牌（算手牌）。若场上出现与你倒扣牌点数一致的手牌，你可以收回此牌并将其视作王使用。若如此做，你下一回合进入「走读」状态（直至【追思】有人响应）。',
    },
    {
      id: 'zou-du',
      name: '走读',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '进入「走读」状态后，你一切响应行为（即响应手牌或技能）都在最末位。你每在「走读」状态完成一次响应，你可以令被响应者摸一张手牌且自己弃一张手牌（不可以此法获得胜利），并且在你响应后不允许其余人继续响应。',
    },
    {
      id: 'zhui-si',
      name: '追思',
      timing: SKILL_TIMING.PLAY_PHASE,
      limit: ZHUI_SI_LIMIT,
      description:
        '处于「走读」状态时你获得此技能。每回合限一次，轮到你响应桌面牌时可询问场上是否有人能够响应当前桌面牌：若有人能响应则首位可响应者必须打出且视作你打出（触发走读效果并结束本轮，下回合退出走读）；若无人能响应则下回合仍保持「走读」状态。',
    },
  ],
  skillActions: [
    {
      skillId: 'zhui-si',
      when: 'following',
      label: '追思',
      visible: (s) => !!(s as ZouduYyXueState | undefined)?.inZoudu,
      remaining: (s) => ((s as ZouduYyXueState | undefined)?.zhuiSiUsedRound ? 0 : 1),
    },
  ],
  setup(): ZouduYyXueState {
    return {
      inZoudu: false,
      chuanYinCardId: null,
      chuanYinRank: null,
      zhuiSiUsedRound: false,
      zhuiSiProxyActive: false,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as ZouduYyXueState;
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
      st.zhuiSiUsedRound = false;
      st.zhuiSiProxyActive = false;
      if (st.inZoudu) return; // 走读期间不拥有【传音】
      if (st.chuanYinCardId !== null) return;
      // 至少保留 1 张可出手牌
      if (ctx.self.hand.length < 2) return;
      const candidates = ctx.self.hand.filter((c) => !isJoker(c));
      if (candidates.length === 0) return;

      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            cards: [...candidates],
            min: 1,
            max: 1,
            declineAllowed: true,
            prompt: '【传音】回合开始：选择 1 张手牌倒扣（算手牌；本回合场上出现同点数牌可收回作王并下回合进入走读）',
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (a.choice === 'decline' || !a.cardIds || a.cardIds.length !== 1) return { ok: true };
      const card = candidates.find((c) => c.id === a.cardIds![0]);
      if (!card) return { ok: true };
      ctx.game.holdCards('chuanyin', [card.id]);
      st.chuanYinCardId = card.id;
      st.chuanYinRank = card.rank;
      ctx.game.announce(zouduYyXue.id, 'chuan-yin', `【传音】${ctx.self.name} 倒扣了 1 张手牌`);
      return { ok: true };
    },
    onTurnStart(ctx) {
      const st = ctx.state as ZouduYyXueState;
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
    },
    onSkillAction(ctx, req) {
      if (req.skillId !== 'zhui-si') return;
      const st = ctx.state as ZouduYyXueState;
      // 代打挂起回落（例如目标意外未能出牌而弃权/超时）：清理中间态并直接返回，避免重入报错
      if (ctx.answer) {
        st.zhuiSiProxyActive = false;
        return { ok: true };
      }
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
      if (!st.inZoudu) return { ok: false, reason: '【追思】仅处于「走读」状态时可发动' };
      if (st.zhuiSiUsedRound || !ctx.game.usage.canUse('zhui-si', ZHUI_SI_LIMIT)) {
        return { ok: false, reason: '【追思】本回合已使用过' };
      }
      const table = ctx.game.table();
      if (!table) return { ok: false, reason: '【追思】当前桌面没有可响应的牌' };
      const blocked = ctx.game.playGateBlocked(ctx.self.id);
      if (blocked) return { ok: false, reason: blocked };

      st.zhuiSiUsedRound = true;
      ctx.game.usage.consume('zhui-si', ZHUI_SI_LIMIT);

      const ownerId = ctx.game.tableOwnerId();
      const total = ctx.game.players().length;
      let responderId: string | null = null;
      let cur = ctx.game.nextSeatOf(ctx.self.id);
      const visited = new Set<string>();
      for (let i = 0; i < total; i++) {
        if (visited.has(cur)) break;
        visited.add(cur);
        if (
          cur !== ctx.self.id &&
          cur !== ownerId &&
          !ctx.game.eliminated(cur) &&
          !ctx.game.isPetrified(cur) &&
          !ctx.game.isAsleep(cur) &&
          !ctx.game.bpProtected(cur) &&
          !ctx.game.isTargetBlockedByShuYao(ctx.self.id, cur) &&
          !ctx.game.playGateBlocked(cur) &&
          ctx.game.listPlayableOf(cur).length > 0
        ) {
          responderId = cur;
          break;
        }
        cur = ctx.game.nextSeatOf(cur);
      }

      if (!responderId) {
        ctx.game.announce(
          zouduYyXue.id,
          'zhui-si',
          `【追思】场上无人能够响应「${table.label}」，${ctx.self.name} 下回合继续保持「走读」状态！`
        );
        return { ok: true };
      }

      st.zhuiSiProxyActive = true;
      const targetName = ctx.game.players().find((p) => p.id === responderId)?.name ?? responderId;
      ctx.game.announce(
        zouduYyXue.id,
        'zhui-si',
        `【追思】${ctx.self.name} 寻得首位可响应者 ${targetName}，其必须打出响应牌（视作 ${ctx.self.name} 打出）！`
      );
      return {
        ok: true,
        ask: {
          kind: 'proxyPlay',
          askPlayerId: responderId,
          declineAllowed: false,
          prompt: `【追思】${ctx.self.name} 发动【追思】：你是首位可响应「${table.label}」的玩家，必须打出一手合法响应牌（视作其打出）`,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },
    afterPlay(ctx, played) {
      const st = ctx.state as ZouduYyXueState;
      // 1. 【追思】强制代打已成功提交 → 仅当本手确系归属于自己时本回合结束后退出走读状态
      if (st.zhuiSiProxyActive) {
        st.zhuiSiProxyActive = false;
        if (ctx.game.roundLastPlayerId() === ctx.self.id) {
          ctx.game.exitZouduAfterRound(ctx.self.id);
          ctx.game.announce(
            zouduYyXue.id,
            'zhui-si',
            `【追思】代打成功！视作 ${ctx.self.name} 完成走读响应，下回合将退出「走读」状态！`
          );
          return;
        }
      }

      // 2. 【传音】场上出现与倒扣牌同点数的牌 → 可收回作王并下回合进入走读
      if (ctx.game.isZouduActive(ctx.self.id)) return;
      if (st.chuanYinCardId === null || st.chuanYinRank === null) return;
      const stillHeld = ctx.game
        .heldGroups()
        .some((g) => g.kind === 'chuanyin' && g.cards.some((c) => c.id === st.chuanYinCardId));
      if (!stillHeld) {
        st.chuanYinCardId = null;
        st.chuanYinRank = null;
        return;
      }
      const matched = played.resolved.some((r) => r.rank === st.chuanYinRank);
      if (!matched) return;

      const a = ctx.answer;
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【传音】场上出现了点数 ${rankLabel(st.chuanYinRank)} 的牌！是否收回倒扣牌并视作王使用（下回合进入「走读」状态）？`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (a.choice !== 'yes') return { ok: true };

      const cardId = st.chuanYinCardId;
      st.chuanYinCardId = null;
      st.chuanYinRank = null;
      ctx.game.takeHeldBack([cardId]);
      ctx.game.addWildCard(ctx.self.id, cardId);
      ctx.game.enterZoudu(ctx.self.id, { permanent: true });
      ctx.game.announce(
        zouduYyXue.id,
        'chuan-yin',
        `【传音】${ctx.self.name} 收回倒扣牌并视作王使用，下回合起进入「走读」状态！`
      );
      return { ok: true };
    },
    onRoundEnd(ctx) {
      const st = ctx.state as ZouduYyXueState;
      st.zhuiSiUsedRound = false;
      st.zhuiSiProxyActive = false;
      // 轮末未触发的传音倒扣牌自动收回手牌（不作王）
      if (st.chuanYinCardId !== null) {
        const cardId = st.chuanYinCardId;
        st.chuanYinCardId = null;
        st.chuanYinRank = null;
        const stillHeld = ctx.game
          .heldGroups()
          .some((g) => g.kind === 'chuanyin' && g.cards.some((c) => c.id === cardId));
        if (stillHeld) ctx.game.takeHeldBack([cardId]);
      }
    },
  },
};

export default zouduYyXue;
