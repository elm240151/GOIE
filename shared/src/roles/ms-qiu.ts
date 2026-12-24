// 角色：秋小姐 —— 双技能【翩跹】+【共舞】（25-35.txt 第 32 号）。
// 【翩跹】每轮开始（任何人起牌、桌面还空着的时候）可摸 1 张进入翩跹；此后每出一次牌得 1 个「秋」标记；
//         回合结束可弃至多 3 个标记，每个标记指定一名其他玩家重铸一张手牌
//         （2026-12-07 用户定稿：重铸是**随机**的——秋小姐指定玩家后，由系统随机弃掉他一张手牌、
//         再补摸 1 张，被别人指定的人不能自选弃哪张）。
// 【共舞】亡语限定技：随机均分场上所有人的手牌。
//         「手牌」口径（2026-12-07 用户确认 + 类推规则）：真实手牌 + 算手牌的扣置牌
//         （范文/尖叫鸡，能回到手牌、参与空手判胜）；饼（pancake）不属于手牌、保持扣置不动。
//         均分后这些牌统一变成普通手牌。
//         亡语语义（2026-12-07 用户纠正）：亡语 = 「别人打完牌后还能让他吃到技能效果」，
//         **不是**「当场判胜」。任何人打光手牌那一刻秋小姐都能发动共舞，全场（含刚打光的人）
//         一起重分，打光的人重新拿到牌就继续打。
import type { Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, HookResult, RoleDef } from './types';

interface QiuState {
  /** 是否已进入翩跹 */
  piaoxian: boolean;
  /** 「秋」标记数 */
  marks: number;
  /** 本轮已用标记数（上限 3） */
  spent: number;
  /** 多阶段询问：target = 等「选玩家」（选完立即随机重铸，不需要目标再回答） */
  stage: 'idle' | 'target';
  /** 共舞是否已发动（限定技） */
  danceDone: boolean;
  // 【共舞】分发中：还没发出去的牌（null = 不在分发中）
  dancePool: Card[] | null;
  /** 【共舞】分发中：参与均分的接收者 */
  danceReceivers: string[];
  /** 【共舞】每人保底张数 */
  danceBase: number;
  /** 【共舞】还剩几张多出来的牌，要由秋小姐指定给谁 */
  danceExtra: number;
  /** 本轮是否已询问过【翩跹】（防止起牌顺延同轮重复问） */
  pianxianAskedThisRound?: boolean;
  /** 障目门控再入 */
  gate?: { skillId: 'pian-xian'; targetId: string } | null;
}

/** 本轮还能用几个标记 */
function canSpend(st: QiuState): boolean {
  return st.marks > 0 && st.spent < 3;
}

/** 可重铸的目标：其他未淘汰、未受保护且有手牌的玩家 */
function reforgeTargets(ctx: HookContext): string[] {
  return ctx.game.eligibleTargets(ctx.self.id, { requireHand: true });
}

/** 生成「选玩家」询问；没有可选目标返回 null */
function askTarget(ctx: HookContext, st: QiuState) {
  const targets = reforgeTargets(ctx);
  if (targets.length === 0) return null;
  st.stage = 'target';
  return {
    ok: true as const,
    ask: {
      kind: 'pickTarget' as const,
      prompt: `【翩跹】弃 1 个「秋」标记，指定一名玩家随机重铸一张手牌（本轮还可弃 ${Math.min(st.marks, 3 - st.spent)} 个）`,
      targetCandidates: targets,
      // 本轮可以弃牌，也可以放弃（2026-12-07 用户要求有「放弃」按钮）
      declineAllowed: true,
      timeoutMs: ASK_TIMEOUT.QUICK,
    },
  };
}

/** 【共舞】还差几张没定给谁时，用和星劫一样的分配面板：只定「每人多拿几张」（2026-12-07 用户要求） */
function danceAsk(st: QiuState, reason?: string): HookResult {
  return {
    ok: true,
    ask: {
      kind: 'distribute',
      prompt: `${reason ? `${reason}——` : ''}【共舞】每人保底 ${st.danceBase} 张，还需分出 ${st.danceExtra} 张：给每个玩家定多拿几张（分完点「确定」）`,
      cardCount: st.danceExtra,
      targetCandidates: [...st.danceReceivers],
      timeoutMs: ASK_TIMEOUT.EXTENDED,
    },
  };
}

/** 【共舞】分发收尾：保底 + 多拿的张数（extraOf 里没列到的按 0 算） */
function danceDeal(ctx: HookContext, st: QiuState, extraOf: Record<string, number>): void {
  const pool = st.dancePool ?? [];
  for (const id of st.danceReceivers) {
    const want = st.danceBase + (extraOf[id] ?? 0);
    const cards = pool.splice(0, Math.max(0, want));
    if (cards.length > 0) ctx.game.giveTo(id, cards);
  }
  // 兜底：若还有剩（理论上不会）全给第一个接收者，绝不丢牌
  if (pool.length > 0 && st.danceReceivers.length > 0) {
    ctx.game.giveTo(st.danceReceivers[0]!, pool.splice(0, pool.length));
  }
  st.dancePool = null;
  st.danceReceivers = [];
  st.danceBase = 0;
  st.danceExtra = 0;
  ctx.game.announce('ms-qiu', 'gong-wu', '【共舞】全场手牌随机均分');
}

/** 【共舞】续跑：处理「每人多拿几张」的答案 */
function danceStep(ctx: HookContext, st: QiuState): HookResult | void {
  const alloc = ctx.answer?.allocation;
  if (!alloc) {
    // 弃权 / 超时：多出来的按接收者顺序各 +1，不能卡住对局
    const fallback: Record<string, number> = {};
    st.danceReceivers.slice(0, st.danceExtra).forEach((id) => {
      fallback[id] = 1;
    });
    danceDeal(ctx, st, fallback);
    return;
  }
  let sum = 0;
  for (const [pid, n] of Object.entries(alloc)) {
    if (!st.danceReceivers.includes(pid)) return danceAsk(st, '只能分给本局参与均分的玩家');
    if (!Number.isInteger(n) || n < 0) return danceAsk(st, '张数必须是 0 或正整数');
    sum += n;
  }
  if (sum !== st.danceExtra) return danceAsk(st, `一共 ${st.danceExtra} 张，当前只分了 ${sum} 张`);
  danceDeal(ctx, st, alloc);
}

/** 【共舞】开始结算：全场手牌（含算手牌的扣置）合洗后均分，所有存活玩家（含刚打光的人）都参与 */
function dance(ctx: HookContext, st: QiuState): HookResult | void {
  st.danceDone = true;
  const alive = ctx.game
    .players()
    .filter((p) => !ctx.game.eliminated(p.id) && !ctx.game.isPetrified(p.id) && !ctx.game.bpProtected(p.id));
  // 均分池 = 各人真实手牌 + 算手牌的扣置牌（收回手里再一起洗）
  const pool: Card[] = [];
  for (const p of alive) {
    ctx.game.takeHeldBackOf(p.id);
    const hand = [...ctx.game.handOf(p.id)];
    if (hand.length === 0) continue;
    ctx.game.giveFrom(p.id, hand.map((c) => c.id));
    pool.push(...hand);
  }
  if (pool.length === 0) return;
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(ctx.rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  // 全员参与均分：打光手牌的人也会重新拿到牌（亡语是用来救场的，打光不等于立即取胜）
  const receivers = alive;
  if (receivers.length === 0) return;
  const base = Math.floor(pool.length / receivers.length);
  const extra = pool.length % receivers.length;
  st.dancePool = pool;
  st.danceReceivers = receivers.map((p) => p.id);
  st.danceBase = base;
  st.danceExtra = extra;
  if (extra === 0) {
    danceDeal(ctx, st, {});
    return;
  }
  return danceAsk(st);
}

const msQiu: RoleDef = {
  id: 'ms-qiu',
  seatOrder: 32,
  name: '秋小姐',
  deathrattleHooks: ['afterPlay'],
  skills: [
    {
      id: 'pian-xian',
      name: '翩跹',
      description:
        '每轮开始时（任何人起牌都行，只要本轮还没人出牌）弹一次询问：摸 1 张进入翩跹；此时每出一次牌得 1 个「秋」标记；回合结束可弃至多 3 个标记，每个标记指定一名其他玩家**随机**重铸一张手牌（弃哪张由系统随机，对方不能自选）。',
    },
    {
      id: 'gong-wu',
      name: '共舞',
      description:
        '限定技：随时可以发动一次——随机均分场上所有人的手牌。亡语：**任何人**打光手牌（手牌与扣置全空）那一刻也能发动，此时刚打光的人会重新拿到牌、游戏继续，不算赢（真实手牌 + 范文/尖叫鸡等算手牌的扣置牌；饼不算手牌、保持扣置）。',
    },
  ],
  // 主动技：只有【共舞】做成按钮（发光 → 点了再确认），不自动弹框（2026-12-07 用户要求）。
  // 【翩跹】不放按钮：它只能在回合开始时发动（见 onTurnStart），轮到自己再点会让人先看别人出了什么牌。
  skillActions: [
    {
      skillId: 'gong-wu',
      when: 'myTurn',
      anyTime: true,
      label: '共舞',
      remaining: (s) => ((s as QiuState).danceDone ? 0 : 1),
    },
  ],
  setup(): QiuState {
    return {
      piaoxian: false,
      marks: 0,
      spent: 0,
      stage: 'idle',
      danceDone: false,
      dancePool: null,
      danceReceivers: [],
      danceBase: 0,
      danceExtra: 0,
    };
  },
  hooks: {
    onRoundStart(ctx) {
      const st = ctx.state as QiuState;
      st.pianxianAskedThisRound = false;
    },
    onTurnStart(ctx) {
      const st = ctx.state as QiuState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (ctx.game.table()) return;
      if (!ctx.answer) {
        if (ctx.game.turnPlayerId() !== ctx.game.roundLeaderId()) return;
        if (st.pianxianAskedThisRound) return;
        st.pianxianAskedThisRound = true;
        st.piaoxian = false;
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: '是否发动【翩跹】？摸 1 张进入翩跹（本轮每出一次牌得 1 个「秋」标记）',
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;
      ctx.game.draw(ctx.self.id, 1);
      st.piaoxian = true;
      ctx.game.announce('ms-qiu', 'pian-xian', '【翩跹】进入翩跹');
    },
    afterPlay(ctx) {
      const st = ctx.state as QiuState;
      // 【共舞】还在「谁多拿 1 张」的分发流程里：先接着分完
      if (st.dancePool) return danceStep(ctx, st);
      const playedId = ctx.game.lastPlayPhysicalId();
      // 【翩跹】此后每出一次牌得 1 个标记（含插队）；只在首次执行时 +1，避免询问续跑重复加
      if (playedId === ctx.self.id && st.piaoxian && !ctx.answer) st.marks++;
      if (st.danceDone) return;
      // 【共舞】亡语（deathrattleHooks: afterPlay）：**任何人**打光手牌（手牌 + 扣置全空）那一刻都能发动。
      // 亡语不是锁定技、也不是「当场判胜」——它是「别人打完牌后还能让他吃到技能效果」：
      // 全场（含刚打光的人）一起重分，打光的人重新拿到牌就继续打，不算赢。
      const finisher = playedId ?? ctx.self.id;
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (ctx.game.eliminated(finisher)) return;
      if (ctx.game.handOf(finisher).length > 0) return;
      if (ctx.game.heldGroupsOf(finisher).length > 0) return;
      if (!ctx.answer) {
        const who = ctx.game.players().find((p) => p.id === finisher)?.name ?? '有人';
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【${who}】打光了手牌，是否发动亡语【共舞】？随机均分全场手牌——他会重新拿到牌、游戏继续（限定技，本局一次）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      st.danceDone = true;
      if (ctx.answer.choice !== 'yes') return;
      return dance(ctx, st);
    },

    onSkillAction(ctx, req) {
      const st = ctx.state as QiuState;
      // 【共舞】还在「每人多拿几张」的分发流程里：先接着分完
      if (st.dancePool) return danceStep(ctx, st);
      if (req.skillId !== 'gong-wu') return;
      if (st.danceDone) return { ok: false, reason: '【共舞】本局已经发动过了' };
      // 主动发动：先确认一次，避免误点（2026-12-07 用户要求：按钮发光 → 点了再弹确认）
      if (!ctx.answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: '是否发动【共舞】？随机均分场上所有人的手牌（限定技，本局一次）',
          },
        };
      }
      if (ctx.answer.choice !== 'yes') return;
      return dance(ctx, st);
    },

    onRoundEnd(ctx) {
      const st = ctx.state as QiuState;
      if (ctx.game.eliminated(ctx.self.id)) return;
      const doReforge = (target: string): HookResult | void => {
        if (!ctx.game.canTarget(ctx.self.id, target, { requireHand: true })) return;
        const hand = ctx.game.handOf(target);
        if (hand.length === 0) return;
        // 随机重铸：指定玩家后由系统随机弃一张（不能让对方自选，2026-12-07 用户定稿）
        const card = hand[Math.floor(ctx.rng() * hand.length)]!;
        ctx.game.discardFromHand(target, [card.id]);
        ctx.game.draw(target, 1);
        st.marks--;
        st.spent++;
        const pname = ctx.game.players().find((p) => p.id === target)?.name ?? '该玩家';
        ctx.game.announce('ms-qiu', 'pian-xian', `【翩跹】随机重铸 ${pname} 一张手牌`);
        if (!canSpend(st) || ctx.game.phase() !== 'playing') return;
        return askTarget(ctx, st) ?? undefined;
      };
      // 障目再入
      if (st.gate?.skillId === 'pian-xian') {
        const target = st.gate.targetId;
        const g = ctx.game.zhangMuCheck(ctx.self.id, target, 'pian-xian', () => {
          st.gate = null;
          return doReforge(target);
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
        return;
      }
      // 新一轮的轮末：重置本轮标记预算（带 answer = 上一段询问的续跑，不重置）
      if (!ctx.answer) st.spent = 0;
      // 阶段：等目标选弃牌
      if (st.stage === 'target') {
        st.stage = 'idle';
        const target = ctx.answer?.targetPlayerId ?? ctx.answer?.choice;
        if (!target || target === 'decline' || ctx.answer?.choice === 'decline') {
          // 放弃：本轮不再问（标记留到下一轮）
          st.spent = 3;
          return;
        }
        if (!ctx.game.canTarget(ctx.self.id, target, { requireHand: true })) return;
        st.gate = { skillId: 'pian-xian', targetId: target };
        const g = ctx.game.zhangMuCheck(ctx.self.id, target, 'pian-xian', () => {
          st.gate = null;
          return doReforge(target);
        });
        if (g) {
          if (st.gate && !('ask' in g)) st.gate = null;
          return g;
        }
        st.gate = null;
        return doReforge(target);
      }
      // 起始：有新的一轮标记可用就问
      if (!canSpend(st)) return;
      return askTarget(ctx, st) ?? undefined;
    },
  },
};

export default msQiu;
