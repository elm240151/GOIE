// 角色：神女（群星署 · 学生 性别自定）—— 技能【金科】【玉律】【金玉良言】。
// 定稿口径（2026-12-31 用户确认）：
// ·【金科】主动技（轮到自己出牌时可发动）：将手中 1 张 2 当作除王之外的任意单牌（3~2）打出；
//   常态 2 按正常 2 使用；仅通过主动技【金科】打出时豁免留 2 且不触发雪灾（含烟·雪灾 / 谋·雪灾）判定。
// ·【玉律】锁定技（`suitless: true`）：你的牌无花色与颜色（包括对你发动的判定牌——雪灾/谋雪灾/烟雪灾/地坛/
//   旺旺/大佛/黑肘/染红/阻滞/阻止/谋无名等判定永不命中神女；肖亡观股、儒艮与谋儒艮黑脸、企鹅骚骚不受影响；
//   神女的牌交到别人手中后恢复正常花色）。
// ·【金玉良言】每回合限一次：游戏开始时选择身份「女王」（女性）或「男王」（男性）。
//   每回合自己出牌后可指定一名其他角色（过四层保护与辛歼【障目】；无性别角色与白板人机均视为异性）：
//   ① 同性：由神女选择「摸 1 张牌」或「收回刚打出的牌」；
//   ② 异性：神女摸 1 张牌并收回刚打出的牌。
//   收回打出的牌后桌面保留虚拟残影继续轮转（162/216 牌守恒）。（鏖战组队模式联动暂留待未来模式扩展）
import { RANK_2, rankLabel, type Card, type Rank } from '../cards';
import { canBeat, type Combo } from '../engine/combos';
import { getRoleMeta } from './meta';
import { ASK_TIMEOUT, SKILL_TIMING } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type HookResult, type RoleDef, type SkillUsageLimit } from './types';

const LIANG_YAN_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };
const ALL_SINGLE_RANKS: readonly Rank[] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

interface ShenNvState {
  /** 开局选择的身份：'queen' = 女王（女性），'king' = 男王（男性） */
  identity: 'queen' | 'king' | null;
  /** 【金科】选点阶段（缓存已选中的 2 牌 id） */
  jinKeCardId: number | null;
  /** 【金玉良言】多阶段流程 */
  lyStage: 'pickTarget' | 'pickSameOpt' | null;
  lyTargetId: string | null;
  lyGateTargetId: string | null;
  lyUsedRound: boolean;
}

function isSameGender(identity: 'queen' | 'king', targetRoleId: string): boolean {
  const meta = getRoleMeta(targetRoleId);
  if (!meta) return false; // 无角色白板人机视为异性
  if (meta.gender === 'none' || meta.gender === 'custom') return false; // 无性别视为异性
  return identity === 'queen' ? meta.gender === 'female' : meta.gender === 'male';
}

/** 枚举神女当前可用【金科】声明的合法单牌点数（3~2） */
function legalJinKeRanks(ctx: HookContext, twoCard: Card): Rank[] {
  const table = ctx.game.table();
  if (!table) return [...ALL_SINGLE_RANKS];
  const rev = ctx.game.orderReversed();
  const out: Rank[] = [];
  for (const r of ALL_SINGLE_RANKS) {
    const candidate: Combo = {
      type: 'single',
      cards: [twoCard],
      rank: r,
      length: 1,
      resolved: [{ cardId: twoCard.id, rank: r }],
      label: `${rankLabel(r)}（金科）`,
      jinKe: true,
    };
    if (canBeat(candidate, table, ctx.game.cfg, rev)) out.push(r);
  }
  return out;
}

function applyLiangYanEffect(
  ctx: HookContext,
  st: ShenNvState,
  targetId: string,
  mode: 'draw' | 'reclaim' | 'both',
): HookResult {
  const tName = ctx.game.players().find((p) => p.id === targetId)?.name ?? targetId;
  st.lyUsedRound = true;
  ctx.game.usage.consume('jin-yu-liang-yan', LIANG_YAN_LIMIT);
  if (mode === 'draw') {
    ctx.game.draw(ctx.self.id, 1);
    ctx.game.announce('shen-nv', 'jin-yu-liang-yan', `【金玉良言】指定同性 ${tName}，神女选择摸 1 张牌`);
    return { ok: true };
  }
  if (mode === 'reclaim') {
    const reclaimed = ctx.game.reclaimPlayedCards(ctx.self.id, '金玉良言收回');
    ctx.game.announce(
      'shen-nv',
      'jin-yu-liang-yan',
      reclaimed.length > 0
        ? `【金玉良言】指定同性 ${tName}，神女收回刚打出的 ${reclaimed.length} 张牌（桌面保留残影）`
        : `【金玉良言】指定同性 ${tName}，桌面实体牌已移走，无牌可收回`,
    );
    return { ok: true };
  }
  ctx.game.draw(ctx.self.id, 1);
  if (ctx.game.phase() !== 'playing' || ctx.game.eliminated(ctx.self.id)) {
    ctx.game.announce('shen-nv', 'jin-yu-liang-yan', `【金玉良言】指定异性 ${tName}，神女摸 1 张牌`);
    return { ok: true };
  }
  const reclaimed = ctx.game.reclaimPlayedCards(ctx.self.id, '金玉良言收回');
  ctx.game.announce(
    'shen-nv',
    'jin-yu-liang-yan',
    reclaimed.length > 0
      ? `【金玉良言】指定异性 ${tName}，神女摸 1 张牌并收回刚打出的 ${reclaimed.length} 张牌（桌面保留残影）`
      : `【金玉良言】指定异性 ${tName}，神女摸 1 张牌`,
  );
  return { ok: true };
}

function resolveLiangYanTarget(ctx: HookContext, st: ShenNvState, targetId: string): HookResult {
  const target = ctx.game.players().find((p) => p.id === targetId);
  const identity = st.identity ?? 'queen';
  if (!target || !isSameGender(identity, target.roleId)) {
    return applyLiangYanEffect(ctx, st, targetId, 'both');
  }
  st.lyStage = 'pickSameOpt';
  st.lyTargetId = targetId;
  return {
    ok: true,
    ask: {
      kind: 'choice',
      prompt: `【金玉良言】${target.name} 与你同性，请选择一项执行：`,
      options: ['摸 1 张牌', '收回打出的牌'],
      declineAllowed: false,
      timeoutMs: ASK_TIMEOUT.QUICK,
    },
  };
}

const shenNv: RoleDef = {
  id: 'shen-nv',
  name: '神女',
  suitless: true,
  skills: [
    {
      id: 'jin-ke',
      name: '金科',
      timing: SKILL_TIMING.PLAY_PHASE,
      description:
        '主动技：轮到你出牌时可将手中 1 张 2 当作除王之外的任意单牌（3~2）打出，豁免留 2 且不触发雪灾判定（常态 2 照常使用）。',
    },
    {
      id: 'yu-lv',
      name: '玉律',
      locked: true,
      timing: SKILL_TIMING.ANYTIME,
      description:
        '锁定技。你的牌无花色与颜色（包括对你发动的判定牌，判定永不命中你；牌交给他人后恢复正常花色）。',
    },
    {
      id: 'jin-yu-liang-yan',
      name: '金玉良言',
      timing: [SKILL_TIMING.GAME_START, SKILL_TIMING.PLAY_PHASE],
      limit: LIANG_YAN_LIMIT,
      remaining: (state) => ((state as ShenNvState | undefined)?.lyUsedRound ? 0 : 1),
      description:
        '每回合限一次。游戏开始时选择身份「女王」或「男王」。每回合自己出牌时可指定一名其他角色：① 同性由你选择摸 1 张牌或收回刚打出的牌；② 异性（含无性别）你摸 1 张牌并收回刚打出的牌（桌面保留残影继续出牌）。',
    },
  ],
  skillActions: [
    {
      skillId: 'jin-ke',
      when: 'myTurn',
      label: '金科',
    },
  ],
  setup(): ShenNvState {
    return {
      identity: null,
      jinKeCardId: null,
      lyStage: null,
      lyTargetId: null,
      lyGateTargetId: null,
      lyUsedRound: false,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as ShenNvState;
      st.jinKeCardId = null;
      st.lyStage = null;
      st.lyTargetId = null;
      st.lyGateTargetId = null;
      st.lyUsedRound = false;
      if (ctx.game.eliminated(ctx.self.id)) return;

      if (st.identity === null) {
        if (!ctx.answer) {
          return {
            ok: true,
            ask: {
              kind: 'choice',
              prompt: '【金玉良言】游戏开始：请选择你的本局身份（决定与他人的同性 / 异性关系）',
              options: ['女王（女性）', '男王（男性）'],
              declineAllowed: false,
              timeoutMs: ASK_TIMEOUT.NORMAL,
            },
          };
        }
        const choice = ctx.answer.choice ?? '';
        st.identity = choice.includes('男王') ? 'king' : 'queen';
        ctx.game.announce(
          'shen-nv',
          'jin-yu-liang-yan',
          `【金玉良言】神女选择了身份：${st.identity === 'queen' ? '女王（女性）' : '男王（男性）'}！`,
          { banner: true },
        );
      }
    },

    onSkillAction(ctx, req) {
      if (req.skillId !== 'jin-ke') return;
      const st = ctx.state as ShenNvState;
      if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '当前未轮到你' };
      const gate = ctx.game.playGateBlocked(ctx.self.id);
      if (gate) return { ok: false, reason: gate };

      const hand = ctx.game.handOf(ctx.self.id);
      // 阶段 2：选定声明点数并打出
      if (st.jinKeCardId !== null && ctx.answer) {
        const cardId = st.jinKeCardId;
        st.jinKeCardId = null;
        if (ctx.answer.choice === 'decline') return { ok: true };
        const rank = ALL_SINGLE_RANKS.find((r) => rankLabel(r) === ctx.answer?.choice);
        if (!rank) return { ok: true };
        const res = ctx.game.playJinKeSingle(cardId, rank);
        if (!res.ok) return { ok: false, reason: res.reason };
        ctx.game.announce('shen-nv', 'jin-ke', `【金科】神女将 2 当作单 ${rankLabel(rank)} 打出！`);
        return { ok: true };
      }

      // 阶段 1：检查手中是否有 2（若玩家预选了某张 2 则用它，否则自动取第一张 2）
      const prePicked =
        req.cardIds?.length === 1 ? hand.find((c) => c.id === req.cardIds![0] && c.rank === RANK_2) : undefined;
      const twoCard = prePicked ?? hand.find((c) => c.rank === RANK_2);
      if (!twoCard) return { ok: false, reason: '【金科】手中没有 2 可使用' };

      const ranks = legalJinKeRanks(ctx, twoCard);
      if (ranks.length === 0) return { ok: false, reason: '【金科】当前桌面无法用单牌响应' };

      st.jinKeCardId = twoCard.id;
      return {
        ok: true,
        ask: {
          kind: 'choice',
          prompt: ctx.game.table()
            ? '【金科】选择要将 2 当作哪张单牌响应（豁免留 2，不触发雪灾）'
            : '【金科】选择要将 2 当作哪张单牌打出（豁免留 2，不触发雪灾）',
          options: ranks.map((r) => rankLabel(r)),
          declineAllowed: true,
          timeoutMs: ASK_TIMEOUT.NORMAL,
        },
      };
    },

    afterPlay(ctx) {
      const st = ctx.state as ShenNvState;
      // 阶段 3：同性二选一结算
      if (st.lyStage === 'pickSameOpt' && st.lyTargetId && ctx.answer) {
        const tid = st.lyTargetId;
        st.lyStage = null;
        st.lyTargetId = null;
        const mode = ctx.answer.choice === '收回打出的牌' ? 'reclaim' : 'draw';
        return applyLiangYanEffect(ctx, st, tid, mode);
      }

      // 障目门控再入
      if (st.lyGateTargetId) {
        const tid = st.lyGateTargetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'jin-yu-liang-yan', () => {
          st.lyGateTargetId = null;
          return resolveLiangYanTarget(ctx, st, tid);
        });
        if (g) {
          if (st.lyGateTargetId && !('ask' in g)) st.lyGateTargetId = null;
          return g;
        }
        st.lyGateTargetId = null;
        return resolveLiangYanTarget(ctx, st, tid);
      }

      // 阶段 2：选目标答案
      if (st.lyStage === 'pickTarget' && ctx.answer) {
        st.lyStage = null;
        const tid = ctx.answer.targetPlayerId ?? ctx.answer.choice;
        if (ctx.answer.choice === 'decline' || !tid || !ctx.game.canTarget(ctx.self.id, tid)) {
          return { ok: true };
        }
        st.lyGateTargetId = tid;
        const g = ctx.game.zhangMuCheck(ctx.self.id, tid, 'jin-yu-liang-yan', () => {
          st.lyGateTargetId = null;
          return resolveLiangYanTarget(ctx, st, tid);
        });
        if (g) {
          if (st.lyGateTargetId && !('ask' in g)) st.lyGateTargetId = null;
          return g;
        }
        st.lyGateTargetId = null;
        return resolveLiangYanTarget(ctx, st, tid);
      }

      // 首次进入：仅神女自己物理出牌且本轮未发动过
      if (ctx.game.lastPlayPhysicalId() !== ctx.self.id) return;
      if (st.lyUsedRound || !ctx.game.usage.canUse('jin-yu-liang-yan', LIANG_YAN_LIMIT)) return;
      const cands = ctx.game.eligibleTargets(ctx.self.id);
      if (cands.length === 0) return;

      const identityLabel = (st.identity ?? 'queen') === 'queen' ? '女王(女)' : '男王(男)';
      st.lyStage = 'pickTarget';
      return {
        ok: true,
        ask: {
          kind: 'pickTarget',
          prompt: `【金玉良言】（当前身份：${identityLabel}）指定一名角色：同性选摸1或收回打出的牌，异性(含无性别)摸1并收回`,
          targetCandidates: cands,
          declineAllowed: true,
          timeoutMs: ASK_TIMEOUT.QUICK,
        },
      };
    },
  },
};

export default shenNv;
