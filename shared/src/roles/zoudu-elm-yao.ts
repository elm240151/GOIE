// 角色：走读柱（前八席 · 圣母衍生物）—— 技能【迟醒】【走读】【跋涉】。
// ·【迟醒】：在别人打出手牌后，可打出包含该手牌全部实际点数的任意合法牌型（违纪行为，复用 ouYaCovers），
//   触发后于接下来 3 个回合进入「走读」状态（已在走读中再次触发刷新为 3 回合）。
//   特别地，若场上存在存活的角色「茕莜」，始终处于「走读」状态。
// ·【走读】：通用引擎状态——响应牌与技能均在最末位；完成响应后可选弃 1 并令被响应者摸 1（剩 1 张整条不发动、不可此法胜），
//   且响应后立刻结束本轮，不允许其余人继续响应。
// ·【跋涉】：不处于「走读」状态时获得。每回合限一次，自己出牌后可二选一：
//   ①响应自己打出的手牌（一次性自接）；②调整自己打出的非单张手牌判定点数（同修勾【答疑】合法起点口径）。
import { RANK_2, RANK_3, RANK_A } from '../cards';
import { canBeat, ouYaCovers, type Combo } from '../engine/combos';
import { ASK_TIMEOUT, SKILL_TIMING } from './skillTiming';
import { USAGE_SCOPE, type RoleDef, type SkillUsageLimit } from './types';

const BA_SHE_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };

const RANK_CHOICES = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
const RANK_OF: Record<string, number> = {
  '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
  J: 11, Q: 12, K: 13, A: 14,
};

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

interface ZouduElmYaoState {
  inZoudu: boolean;
  /** 本手出牌是通过【迟醒】违纪放行的 */
  chiXingPending: boolean;
  /** 本回合【跋涉】是否已消耗 */
  baSheUsedRound: boolean;
  /** 本手已通过【跋涉】开启一次临时自接，等待自接真正打出时结算次数 */
  baShePendingSelfFollow: boolean;
}

function hasAliveQiong(players: readonly { id: string; roleId: string }[], eliminated: (id: string) => boolean): boolean {
  return players.some((p) => p.roleId === 'qiong' && !eliminated(p.id));
}

const zouduElmYao: RoleDef = {
  id: 'zoudu-elm-yao',
  name: '走读柱',
  skills: [
    {
      id: 'chi-xing',
      name: '迟醒',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '你可以在别人打出手牌后打出包含这一手牌点数的任意牌型，视作你进行了一次违纪行为，此时你于接下来三个回合进入「走读」状态。特别地，若场上存在角色「茕莜」，你始终处于「走读」状态。',
    },
    {
      id: 'zou-du',
      name: '走读',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '进入「走读」状态后，你一切响应行为（即响应手牌或技能）都在最末位。你每在「走读」状态完成一次响应，你可以令被响应者摸一张手牌且自己弃一张手牌（不可以此法获得胜利），并且在你响应后不允许其余人继续响应。',
    },
    {
      id: 'ba-she',
      name: '跋涉',
      timing: SKILL_TIMING.PLAY_PHASE,
      limit: BA_SHE_LIMIT,
      description:
        '不处于「走读」状态时你获得此技能。每回合限一次，你可以在以下二者中选择一项执行：你可以响应自己打出的手牌；你可以对你打出的非单张手牌进行点数的调整。',
    },
  ],
  setup(): ZouduElmYaoState {
    return { inZoudu: false, chiXingPending: false, baSheUsedRound: false, baShePendingSelfFollow: false };
  },
  hooks: {
    onDeal(ctx) {
      const st = ctx.state as ZouduElmYaoState;
      if (hasAliveQiong(ctx.game.players(), (id) => ctx.game.eliminated(id))) {
        ctx.game.enterZoudu(ctx.self.id, { immediate: true, permanent: true });
        st.inZoudu = true;
        ctx.game.announce(zouduElmYao.id, 'chi-xing', `【迟醒】场上存在茕莜，${ctx.self.name} 始终处于「走读」状态！`);
      }
    },
    onRoundStart(ctx) {
      const st = ctx.state as ZouduElmYaoState;
      st.chiXingPending = false;
      st.baShePendingSelfFollow = false;
      st.baSheUsedRound = false;
      if (hasAliveQiong(ctx.game.players(), (id) => ctx.game.eliminated(id))) {
        ctx.game.enterZoudu(ctx.self.id, { immediate: true, permanent: true });
      } else {
        ctx.game.clearZouduPermanent(ctx.self.id);
      }
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
    },
    onTurnStart(ctx) {
      const st = ctx.state as ZouduElmYaoState;
      // 一旦进入下一人回合，未执行的临时自接窗口已结束
      st.baShePendingSelfFollow = false;
      st.chiXingPending = false;
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
    },
    beforePlay(ctx, proposed) {
      if (ctx.game.turnPlayerId() !== ctx.self.id) return;
      if (!ctx.dryRun) {
        (ctx.state as ZouduElmYaoState).chiXingPending = false;
      }
      const { combo, table } = proposed;
      if (!table) return;
      if (ctx.game.tableOwnerId() === ctx.self.id) return; // 仅响应别人打出的牌
      const rev = ctx.game.orderReversed();
      if (canBeat(combo, table, ctx.game.cfg, rev)) return; // 正常可压不算违纪
      if (!ouYaCovers(combo, table)) return;
      if (!ctx.dryRun) {
        (ctx.state as ZouduElmYaoState).chiXingPending = true;
      }
      return { ok: true, allowAnyway: true };
    },
    afterPlay(ctx) {
      const st = ctx.state as ZouduElmYaoState;
      // 若之前通过【跋涉】开启了自接，仅当本手确系自己响应自己时才消耗次数
      if (st.baShePendingSelfFollow) {
        if (ctx.game.roundLastPlayerId() === ctx.self.id && ctx.game.prevTableOwnerId() === ctx.self.id) {
          st.baShePendingSelfFollow = false;
          st.baSheUsedRound = true;
          ctx.game.usage.consume('ba-she', BA_SHE_LIMIT);
          ctx.game.announce(zouduElmYao.id, 'ba-she', `【跋涉】${ctx.self.name} 响应了自己打出的手牌！`);
        } else {
          st.baShePendingSelfFollow = false;
        }
      }
      if (st.chiXingPending) {
        st.chiXingPending = false;
        if (ctx.game.lastPlayPhysicalId() === ctx.self.id) {
          ctx.game.enterZoudu(ctx.self.id, { rounds: 3 });
          ctx.game.announce(zouduElmYao.id, 'chi-xing', `【迟醒】${ctx.self.name} 违纪出牌！接下来 3 回合进入「走读」状态！`);
        }
      }
    },
    onPlayInterrupt(ctx, played) {
      const st = ctx.state as ZouduElmYaoState;
      st.inZoudu = ctx.game.isZouduActive(ctx.self.id);
      if (st.inZoudu) return; // 走读期间不拥有【跋涉】
      if (ctx.game.roundLastPlayerId() !== ctx.self.id) return;
      if (st.baSheUsedRound || !ctx.game.usage.canUse('ba-she', BA_SHE_LIMIT)) return;

      const canSelfFollow = !ctx.game.playBanned(ctx.self.id) && ctx.game.listPlayableOf(ctx.self.id).length > 0;
      const canRetag =
        played.type !== 'single' &&
        played.type !== 'singleJoker' &&
        played.type !== 'jokerPair' &&
        played.type !== 'gap';
      if (!canSelfFollow && !canRetag) return;

      // 单张无法改点：直接挂一次性自接窗口，省去多余确认步骤（放弃不消耗次数）
      if (!canRetag && canSelfFollow) {
        st.baShePendingSelfFollow = true;
        ctx.game.enableTempSelfFollow(
          ctx.self.id,
          '【跋涉】要响应自己打出的手牌吗？（每回合限一次，放弃不消耗）'
        );
        return;
      }

      const a = ctx.answer;
      const rankOpts = rankChoicesFor(played, ctx.game.orderReversed());
      if (!a) {
        const options = [...(canSelfFollow ? ['响应自己打出的手牌'] : []), ...rankOpts, '放弃'];
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: `【跋涉】选择一项（每回合限一次，放弃不消耗）：${canSelfFollow ? '响应自己打出的手牌，或' : ''}调整「${played.label}」的判定点数`,
            options,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      const choice = a.choice ?? '';
      if (choice === 'decline' || choice === '放弃') return;
      if (choice === '响应自己打出的手牌' && canSelfFollow) {
        st.baShePendingSelfFollow = true;
        ctx.game.enableTempSelfFollow(
          ctx.self.id,
          '【跋涉】选牌响应自己打出的手牌（每回合限一次，放弃不消耗）'
        );
        return { ok: true };
      }
      if (rankOpts.includes(choice) && choice in RANK_OF) {
        st.baSheUsedRound = true;
        ctx.game.usage.consume('ba-she', BA_SHE_LIMIT);
        ctx.game.retagTable(RANK_OF[choice]!);
        ctx.game.announce(zouduElmYao.id, 'ba-she', `【跋涉】${ctx.self.name} 将桌面牌改按点数 ${choice} 判定！`);
        return { ok: true };
      }
    },
    onRoundEnd(ctx) {
      const st = ctx.state as ZouduElmYaoState;
      st.chiXingPending = false;
      st.baShePendingSelfFollow = false;
      st.baSheUsedRound = false;
    },
  },
};

export default zouduElmYao;
