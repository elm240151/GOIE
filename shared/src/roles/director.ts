// 角色：房导 Director（第三席·儒艮的衍生形态，前八席 · 男性）
// 【整备】第 2 轮开始时永久三选一获取奇想方式；每满 5 点奇想觉醒 1 个觉醒技并 +1 次【传道】（全觉醒后仍 +1 次【传道】）。
// 【传道】初始 1 次、上限 1 次；指定 1 名学员，下次能响应时必出且视作房导打出，出牌后结业（解除学员状态）。
// 五大觉醒技：【多人】（多选 1 人）、【超量】（传道上限 +1）、【保密】（传道时窃笑看牌）、【受业】（学员结业前技能不可指定房导）、【解惑】（等量换牌）。
// 【猿啼】普通学员非次序替打 3 次，房导失去所有技能。
// 【表彰】限定技，失去【传道】【猿啼】，指定 1 名荣誉学员（永久必出且视作房导打出）。
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

type InsightMode = 'lead' | 'idle' | 'beat';
type AwakeningId = 'duo-ren' | 'chao-liang' | 'bao-mi' | 'shou-ye' | 'jie-huo';

const AWAKENING_OPTIONS: { id: AwakeningId; label: string }[] = [
  { id: 'duo-ren', label: '【多人】传道可多指定 1 名学员' },
  { id: 'chao-liang', label: '【超量】传道限存次数 +1（上限 2）' },
  { id: 'bao-mi', label: '【保密】传道时可私密查看学员手牌' },
  { id: 'shou-ye', label: '【受业】学员结业前技能无法对你发动' },
  { id: 'jie-huo', label: '【解惑】传道时可与学员等量交换手牌' },
];

const INSIGHT_OPTIONS = [
  '（1）拥有牌权时获 3 点奇想',
  '（2）一回合未出牌获 2 点奇想',
  '（3）压别人手牌记双方张数奇想',
] as const;

interface ChuanDaoFlow {
  stage: 'pick1' | 'pick2' | 'jieHuoCount' | 'jieHuoMode' | 'jieHuoSelfPick' | 'jieHuoStudentPick';
  picked: string[];
  jieHuoIdx: number;
  k: number;
  selfPickIds: number[];
}

interface DirectorState {
  roundNum: number;
  insight: InsightMode | null;
  insightAsked: boolean;
  whimsy: number;
  awakened: AwakeningId[];
  chuanDaoCharges: number;
  pranks: number;
  honored: boolean;
  playedThisRound: boolean;
  awakenPending: boolean;
  chuanDaoFlow: ChuanDaoFlow | null;
  biaoZhangPending: boolean;
}

function maxCharges(st: DirectorState): number {
  return st.awakened.includes('chao-liang') ? 2 : 1;
}

function eligibleTargets(ctx: HookContext, exclude: string[] = []): string[] {
  const ex = new Set(exclude);
  return ctx.game
    .players()
    .filter(
      (p) =>
        p.id !== ctx.self.id &&
        !ex.has(p.id) &&
        !ctx.game.eliminated(p.id) &&
        !ctx.game.isPetrified(p.id) &&
        !ctx.game.isAsleep(p.id) &&
        !ctx.game.bpProtected(p.id) &&
        !ctx.game.isTargetBlockedByShuYao(ctx.self.id, p.id),
    )
    .map((p) => p.id);
}

/** 检查奇想是否满 5 点：未全觉醒时弹窗 5 选 1 觉醒并 +1 次传道；全觉醒后直接 +1 次传道 */
function tryAwakenStep(ctx: HookContext, st: DirectorState): HookResult | void {
  if (st.awakenPending && ctx.answer) {
    st.awakenPending = false;
    const unawakened = AWAKENING_OPTIONS.filter((a) => !st.awakened.includes(a.id));
    if (unawakened.length > 0 && st.whimsy >= 5) {
      const choice = ctx.answer.choice ?? '';
      const chosen = unawakened.find((a) => a.label === choice || a.id === choice) ?? unawakened[0]!;
      st.awakened.push(chosen.id);
      st.whimsy -= 5;
      if (!st.honored) {
        st.chuanDaoCharges = Math.min(maxCharges(st), st.chuanDaoCharges + 1);
      }
      ctx.game.announce('director', 'zheng-bei', `【整备】奇想满 5 点！房导觉醒 ${chosen.label}`, { banner: true });
    }
  }

  while (st.whimsy >= 5) {
    const unawakened = AWAKENING_OPTIONS.filter((a) => !st.awakened.includes(a.id));
    if (unawakened.length === 0) {
      st.whimsy -= 5;
      if (!st.honored) {
        st.chuanDaoCharges = Math.min(maxCharges(st), st.chuanDaoCharges + 1);
      }
      ctx.game.announce('director', 'zheng-bei', '【整备】奇想再满 5 点，获得 1 次【传道】');
      continue;
    }
    if (unawakened.length === 1) {
      const chosen = unawakened[0]!;
      st.awakened.push(chosen.id);
      st.whimsy -= 5;
      if (!st.honored) {
        st.chuanDaoCharges = Math.min(maxCharges(st), st.chuanDaoCharges + 1);
      }
      ctx.game.announce('director', 'zheng-bei', `【整备】奇想满 5 点！房导觉醒 ${chosen.label}`, { banner: true });
      continue;
    }
    st.awakenPending = true;
    return {
      ok: true,
      ask: {
        kind: 'choice',
        prompt: `【整备】奇想已满 5 点（当前 ${st.whimsy} 点），请选择 1 个觉醒技觉醒并获得 1 次【传道】：`,
        options: unawakened.map((a) => a.label),
        declineAllowed: false,
      },
    };
  }
}

/** 推进【解惑】对第 idx 个新学员的换牌流程 */
function advanceJieHuo(ctx: HookContext, st: DirectorState, idx: number): HookResult {
  const flow = st.chuanDaoFlow;
  if (!flow) return { ok: true };
  for (let i = idx; i < flow.picked.length; i++) {
    const tid = flow.picked[i]!;
    if (ctx.game.eliminated(tid)) continue;
    const selfHand = ctx.game.handOf(ctx.self.id);
    const stuHand = ctx.game.handOf(tid);
    const maxK = Math.min(selfHand.length, stuHand.length);
    if (maxK <= 0) continue;

    flow.jieHuoIdx = i;
    flow.stage = 'jieHuoCount';
    flow.k = 0;
    flow.selfPickIds = [];
    const stuName = ctx.game.players().find((p) => p.id === tid)?.name ?? tid;
    const opts = ['不交换', ...Array.from({ length: maxK }, (_, n) => `${n + 1} 张`)];
    return {
      ok: true,
      ask: {
        kind: 'choice',
        prompt: `【解惑】请选择与学员 ${stuName} 等量交换的手牌张数：`,
        options: opts,
        declineAllowed: true,
      },
    };
  }
  st.chuanDaoFlow = null;
  return { ok: true };
}

/** 学员选定完毕：写入引擎学员状态、触发【保密】与【解惑】 */
function finalizeChuanDaoSelection(ctx: HookContext, st: DirectorState): HookResult {
  const flow = st.chuanDaoFlow;
  if (!flow || flow.picked.length === 0) {
    st.chuanDaoFlow = null;
    return { ok: true };
  }
  st.chuanDaoCharges = Math.max(0, st.chuanDaoCharges - 1);
  const hasShouYe = st.awakened.includes('shou-ye');
  const hasBaoMi = st.awakened.includes('bao-mi');
  const hasJieHuo = st.awakened.includes('jie-huo');
  const names: string[] = [];

  for (const tid of flow.picked) {
    ctx.game.setDirectorStudent(tid, { shouYe: hasShouYe, honorary: false });
    const name = ctx.game.players().find((p) => p.id === tid)?.name ?? tid;
    names.push(name);
    if (hasBaoMi) {
      ctx.game.peekHand(tid, { roleId: 'director', skillId: 'chuan-dao', skillName: '保密' });
    }
  }
  ctx.game.announce(
    'director',
    'chuan-dao',
    `【传道】房导指定 ${names.join('、')} 成为学员${hasShouYe ? '（受业生效中）' : ''}`,
    { banner: true },
  );
  if (hasBaoMi) {
    ctx.game.announce('director', 'chuan-dao', `【保密】房导私密查看了 ${names.join('、')} 的手牌`);
  }
  if (hasJieHuo) {
    return advanceJieHuo(ctx, st, 0);
  }
  st.chuanDaoFlow = null;
  return { ok: true };
}

const director: RoleDef = {
  id: 'director',
  name: '房导',
  skills: [
    {
      id: 'zheng-bei',
      name: '整备',
      description:
        '第 2 轮开始时永久三选一：得牌权 +3 奇想 / 一轮未出牌 +2 奇想 / 压他人牌叠双方张数奇想。每满 5 点奇想觉醒 1 个觉醒技（多人/超量/保密/受业/解惑）并 +1 次【传道】。',
      remaining: (state) => (state as DirectorState).whimsy,
    },
    {
      id: 'chuan-dao',
      name: '传道',
      description:
        '每局初始 1 次（上限 1，觉醒超量后为 2）：指定 1 名学员，其下次能响应时必出牌且视作房导打出，随后结业。',
      remaining: (state) => ((state as DirectorState).honored ? 0 : (state as DirectorState).chuanDaoCharges),
    },
    {
      id: 'yuan-ti',
      name: '猿啼',
      locked: true,
      description: '锁定技。学员以非次序手段替房导出牌视为捣乱，累计 3 次房导失去所有技能。',
      remaining: (state) => ((state as DirectorState).honored ? 0 : (state as DirectorState).pranks),
    },
    {
      id: 'biao-zhang',
      name: '表彰',
      description: '限定技。失去【传道】【猿啼】，指定 1 名荣誉学员，其响应时永远必出且视作房导打出。',
      remaining: (state) => ((state as DirectorState).honored ? 0 : 1),
    },
  ],
  skillActions: [
    {
      skillId: 'chuan-dao',
      when: 'myTurn',
      label: '传道',
      remaining: (state) => ((state as DirectorState).honored ? 0 : (state as DirectorState).chuanDaoCharges),
      visible: (state) => !(state as DirectorState).honored && (state as DirectorState).chuanDaoCharges > 0,
    },
    {
      skillId: 'biao-zhang',
      when: 'myTurn',
      label: '表彰',
      remaining: (state) => ((state as DirectorState).honored ? 0 : 1),
      visible: (state) => !(state as DirectorState).honored,
    },
  ],
  setup(): DirectorState {
    return {
      roundNum: 0,
      insight: null,
      insightAsked: false,
      whimsy: 0,
      awakened: [],
      chuanDaoCharges: 1,
      pranks: 0,
      honored: false,
      playedThisRound: false,
      awakenPending: false,
      chuanDaoFlow: null,
      biaoZhangPending: false,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as DirectorState;
      if (st.awakenPending && ctx.answer) {
        return tryAwakenStep(ctx, st);
      }
      if (!ctx.answer) {
        st.roundNum++;
        st.playedThisRound = false;
        if (st.roundNum >= 2 && !st.insightAsked) {
          st.insightAsked = true;
          return {
            ok: true,
            ask: {
              kind: 'choice',
              prompt: '【整备】第 2 轮顿悟时刻，请永久选择一种奇想获取方式：',
              options: [...INSIGHT_OPTIONS],
              declineAllowed: false,
            },
          };
        }
        return;
      }

      if (st.insight === null) {
        const c = ctx.answer.choice ?? '';
        if (c.startsWith('（2）')) st.insight = 'idle';
        else if (c.startsWith('（3）')) st.insight = 'beat';
        else st.insight = 'lead';
        ctx.game.announce('director', 'zheng-bei', `【整备】房导选定了奇想方式：${c || INSIGHT_OPTIONS[0]}`);
      }
    },

    afterPlay(ctx, played) {
      const st = ctx.state as DirectorState;
      if (st.awakenPending && ctx.answer) {
        return tryAwakenStep(ctx, st);
      }
      if (ctx.game.lastPlayPhysicalId() !== ctx.self.id) return;
      st.playedThisRound = true;
      if (st.insight === 'beat') {
        const prev = ctx.game.prevTable();
        const prevOwner = ctx.game.prevTableOwnerId();
        if (prev && prevOwner && prevOwner !== ctx.self.id) {
          const gain = played.cards.length + prev.cards.length;
          st.whimsy += gain;
          ctx.game.announce('director', 'zheng-bei', `【整备】压牌获得 ${gain} 点奇想（当前 ${st.whimsy} 点）`);
          return tryAwakenStep(ctx, st);
        }
      }
    },

    onRoundEnd(ctx, lastPlayerId) {
      const st = ctx.state as DirectorState;
      if (st.awakenPending && ctx.answer) {
        return tryAwakenStep(ctx, st);
      }
      if (ctx.answer) return;
      if (st.insight === 'lead' && lastPlayerId === ctx.self.id) {
        st.whimsy += 3;
        ctx.game.announce('director', 'zheng-bei', `【整备】拥有牌权获得 3 点奇想（当前 ${st.whimsy} 点）`);
      } else if (st.insight === 'idle' && !st.playedThisRound) {
        st.whimsy += 2;
        ctx.game.announce('director', 'zheng-bei', `【整备】本轮未出牌获得 2 点奇想（当前 ${st.whimsy} 点）`);
      } else {
        return;
      }
      return tryAwakenStep(ctx, st);
    },

    onDirectorStudentPlay(ctx, info) {
      const st = ctx.state as DirectorState;
      if (st.honored || info.honorary || !info.nonSequential) return;
      st.pranks++;
      if (st.pranks >= 3) {
        ctx.game.loseAllSkills(ctx.self.id, '【猿啼】学员累计三次非次序捣乱，房导心灰意冷失去所有技能！', {
      roleId: 'director',
      skillId: 'yuan-ti',
      skillName: '猿啼',
    });
      } else {
        ctx.game.announce('director', 'yuan-ti', `【猿啼】学员以非次序手段替房导出牌（捣乱 ${st.pranks}/3）`);
      }
    },

    onSkillAction(ctx, req) {
      const st = ctx.state as DirectorState;

      // ── 【表彰】限定技 ──
      if (req.skillId === 'biao-zhang') {
        if (st.honored) return { ok: false, reason: '已发动过【表彰】' };
        if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '当前未轮到你' };
        if (!st.biaoZhangPending) {
          const candidates = eligibleTargets(ctx);
          if (candidates.length === 0) return { ok: false, reason: '没有可表彰的目标' };
          st.biaoZhangPending = true;
          return {
            ok: true,
            ask: {
              kind: 'pickTarget',
              prompt: '【表彰】请选择 1 名荣誉学员（发动后失去【传道】【猿啼】）',
              targetCandidates: candidates,
              declineAllowed: true,
            },
          };
        }
        st.biaoZhangPending = false;
        const tid = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
        if (ctx.answer?.choice === 'decline' || !tid || ctx.game.eliminated(tid)) return { ok: true };
        ctx.game.clearDirectorStudents(ctx.self.id);
        ctx.game.setDirectorStudent(tid, { shouYe: false, honorary: true });
        st.honored = true;
        st.chuanDaoCharges = 0;
        const name = ctx.game.players().find((p) => p.id === tid)?.name ?? tid;
        ctx.game.announce('director', 'biao-zhang', `【表彰】${name} 成为房导的永久荣誉学员！`, { banner: true });
        return { ok: true };
      }

      // ── 【传道】主动技 ──
      if (req.skillId !== 'chuan-dao') return;
      if (st.honored) return { ok: false, reason: '已发动【表彰】，失去【传道】' };
      if (!st.chuanDaoFlow) {
        if (st.chuanDaoCharges <= 0) return { ok: false, reason: '当前没有【传道】可用次数' };
        if (ctx.game.turnPlayerId() !== ctx.self.id) return { ok: false, reason: '当前未轮到你' };
        const candidates = eligibleTargets(ctx);
        if (candidates.length === 0) return { ok: false, reason: '没有可指定为学员的目标' };
        st.chuanDaoFlow = { stage: 'pick1', picked: [], jieHuoIdx: 0, k: 0, selfPickIds: [] };
        return {
          ok: true,
          ask: {
            kind: 'pickTarget',
            prompt: '【传道】请选择 1 名玩家成为学员',
            targetCandidates: candidates,
            declineAllowed: true,
          },
        };
      }

      const flow = st.chuanDaoFlow;
      if (flow.stage === 'pick1') {
        const tid = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
        if (ctx.answer?.choice === 'decline' || !tid || ctx.game.eliminated(tid)) {
          st.chuanDaoFlow = null;
          return { ok: true };
        }
        flow.picked.push(tid);
        if (st.awakened.includes('duo-ren')) {
          const rest = eligibleTargets(ctx, flow.picked);
          if (rest.length > 0) {
            flow.stage = 'pick2';
            return {
              ok: true,
              ask: {
                kind: 'pickTarget',
                prompt: '【多人】是否再指定第 2 名学员？（可放弃只指定 1 名）',
                targetCandidates: rest,
                declineAllowed: true,
              },
            };
          }
        }
        return finalizeChuanDaoSelection(ctx, st);
      }

      if (flow.stage === 'pick2') {
        const tid = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
        if (ctx.answer?.choice !== 'decline' && tid && !ctx.game.eliminated(tid) && !flow.picked.includes(tid)) {
          flow.picked.push(tid);
        }
        return finalizeChuanDaoSelection(ctx, st);
      }

      const curStudentId = flow.picked[flow.jieHuoIdx]!;
      const curStuName = ctx.game.players().find((p) => p.id === curStudentId)?.name ?? curStudentId;

      if (flow.stage === 'jieHuoCount') {
        const c = ctx.answer?.choice ?? '';
        const match = /^(\d+)\s*张$/.exec(c);
        const k = match ? Number(match[1]) : 0;
        const maxK = Math.min(ctx.game.handOf(ctx.self.id).length, ctx.game.handOf(curStudentId).length);
        if (c === 'decline' || k <= 0 || k > maxK) {
          return advanceJieHuo(ctx, st, flow.jieHuoIdx + 1);
        }
        flow.k = k;
        flow.stage = 'jieHuoMode';
        return {
          ok: true,
          ask: {
            kind: 'choice',
            prompt: `【解惑】房导希望与你交换 ${k} 张手牌，请选择交换方式：`,
            options: ['自选交换', '随机抽取'],
            askPlayerId: curStudentId,
            declineAllowed: false,
          },
        };
      }

      if (flow.stage === 'jieHuoMode') {
        const c = ctx.answer?.choice ?? '';
        if (c === '随机抽取') {
          ctx.game.exchangeRandomCards(ctx.self.id, curStudentId, flow.k);
          ctx.game.announce('director', 'chuan-dao', `【解惑】房导与 ${curStuName} 随机互换了 ${flow.k} 张手牌`);
          return advanceJieHuo(ctx, st, flow.jieHuoIdx + 1);
        }
        const selfHand = [...ctx.game.handOf(ctx.self.id)];
        if (selfHand.length < flow.k) return advanceJieHuo(ctx, st, flow.jieHuoIdx + 1);
        flow.stage = 'jieHuoSelfPick';
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【解惑】请自选 ${flow.k} 张手牌交给 ${curStuName}`,
            cards: selfHand,
            min: flow.k,
            max: flow.k,
            declineAllowed: false,
            timeoutMs: ASK_TIMEOUT.EXTENDED,
          },
        };
      }

      if (flow.stage === 'jieHuoSelfPick') {
        const ids = ctx.answer?.cardIds ?? [];
        const selfHand = ctx.game.handOf(ctx.self.id);
        const validIds = ids.filter((id) => selfHand.some((c) => c.id === id));
        flow.selfPickIds =
          validIds.length === flow.k ? validIds : selfHand.slice(0, flow.k).map((c) => c.id);
        const stuHand = [...ctx.game.handOf(curStudentId)];
        if (stuHand.length < flow.k) return advanceJieHuo(ctx, st, flow.jieHuoIdx + 1);
        flow.stage = 'jieHuoStudentPick';
        return {
          ok: true,
          ask: {
            kind: 'pickCards',
            prompt: `【解惑】请自选 ${flow.k} 张手牌与房导交换`,
            cards: stuHand,
            min: flow.k,
            max: flow.k,
            askPlayerId: curStudentId,
            declineAllowed: false,
            timeoutMs: ASK_TIMEOUT.EXTENDED,
          },
        };
      }

      if (flow.stage === 'jieHuoStudentPick') {
        const ids = ctx.answer?.cardIds ?? [];
        const stuHand = ctx.game.handOf(curStudentId);
        const validIds = ids.filter((id) => stuHand.some((c) => c.id === id));
        const stuPickIds = validIds.length === flow.k ? validIds : stuHand.slice(0, flow.k).map((c) => c.id);
        ctx.game.exchangeCards(ctx.self.id, flow.selfPickIds, curStudentId, stuPickIds);
        ctx.game.announce('director', 'chuan-dao', `【解惑】房导与 ${curStuName} 自选互换了 ${flow.k} 张手牌`);
        return advanceJieHuo(ctx, st, flow.jieHuoIdx + 1);
      }

      st.chuanDaoFlow = null;
      return { ok: true };
    },
  },
};

export default director;
