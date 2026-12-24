// 角色：星劫 —— 双技能【自信】+【水题】（25-35.txt 第 30 号）。
// 【自信】锁定技：你的手牌始终为明牌（引擎标志 publicHand，快照对所有人下发真实手牌）。
// 【水题】每局限 X 次（X = 游戏人数）：恰好按次序压了别人的单牌时，展示牌堆顶 K 张，
//         K = 你打出的那张单牌的「点数」（2 记 2、A 记 1、其余按牌面，2026-12-07 用户定稿）；
//         其中合法牌型最多张数为 Y，你随机获得 Y 张，剩余的牌按张数分给其他玩家
//         （2026-12-07 用户确认：只决定「每个人几张」，不给每张牌指定归属——具体哪张给谁随机）。
import { isExactFollow, listPlayable } from '../engine/combos';
import { pointValue, type Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import type { HookContext, RoleDef } from './types';

interface ShuiTiState {
  /** 本局已使用次数（上限 = 人数） */
  used: number;
  /** 多阶段询问：distribute = 等分配答案（空 = 空闲） */
  stage: 'idle' | 'distribute';
  /** 待分配的展示区牌（distribute 阶段；重新询问时原样带回牌面） */
  pending: Card[];
  /** 待分配目标（玩家 id） */
  targets: string[];
}

/** 把展示区里 pending 的牌按「每人几张」分出去；返回错误文本（null = 成功）
 *  玩家只决定张数，谁拿到哪一张由 rng 随机（2026-12-07 用户：「只能决定数量，不能每张明着给」） */
function applyAllocation(ctx: HookContext, st: ShuiTiState, alloc: Record<string, number> | undefined): string | null {
  const total = st.pending.length;
  // 先随机打乱：分给谁几张是明的，具体拿到哪张是运气
  const shuffled = [...st.pending];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(ctx.rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  if (!alloc) {
    // 弃权/超时：逐张随机分给其他玩家，防止分配询问把对局卡死
    for (const c of shuffled) {
      if (st.targets.length === 0) break;
      const pid = st.targets[Math.floor(ctx.rng() * st.targets.length)]!;
      ctx.game.giveRevealed(pid, [c.id]);
    }
    st.stage = 'idle';
    st.pending = [];
    st.targets = [];
    return null;
  }
  let sum = 0;
  for (const [pid, n] of Object.entries(alloc)) {
    if (!st.targets.includes(pid)) return '目标不合法';
    if (!Number.isInteger(n) || n < 0) return '张数只能是非负整数';
    sum += n;
  }
  if (sum !== total) return `一共 ${total} 张，当前只分配了 ${sum} 张`;
  let cursor = 0;
  for (const pid of st.targets) {
    const n = alloc[pid] ?? 0;
    if (n <= 0) continue;
    ctx.game.giveRevealed(
      pid,
      shuffled.slice(cursor, cursor + n).map((c) => c.id),
    );
    cursor += n;
  }
  st.stage = 'idle';
  st.pending = [];
  st.targets = [];
  return null;
}

function distributeAsk(ctx: HookContext, st: ShuiTiState, prompt: string) {
  return {
    ok: true as const,
    ask: {
      kind: 'distribute' as const,
      prompt,
      // 只下发总张数与目标：牌面不展示、逐张归属由角色随机
      cardCount: st.pending.length,
      targetCandidates: [...st.targets],
      timeoutMs: ASK_TIMEOUT.EXTENDED,
    },
  };
}

const starJolt: RoleDef = {
  id: 'starjolt',
  seatOrder: 30,
  name: '星劫',
  publicHand: true,
  skills: [
    { id: 'zi-xin', name: '自信', description: '锁定技：你的手牌始终为明牌。', locked: true },
    {
      id: 'shui-ti',
      name: '水题',
      description:
        '每局限 X 次（X = 人数）：恰好按次序压了别人的单牌时，展示牌堆顶数量等于你打出单牌点数的牌（2 记 2、A 记 1）；其中合法牌型最多张数为 Y，你随机获得 Y 张，其余牌由你决定每个其他玩家拿几张（具体哪张随机）。',
      remaining: (state, playerCount) => playerCount - (state as ShuiTiState).used,
    },
  ],
  setup(): ShuiTiState {
    return { used: 0, stage: 'idle', pending: [], targets: [] };
  },
  hooks: {
    afterPlay(ctx, played) {
      const st = ctx.state as ShuiTiState;
      const rev = ctx.game.lastPlayOrderReversed();
      // 第二阶段：分配答案（失败则原样重问，不吞询问）
      if (st.stage === 'distribute') {
        if (ctx.answer?.choice === 'decline') {
          applyAllocation(ctx, st, undefined);
          ctx.game.announce('starjolt', 'shui-ti', '【水题】剩余牌已随机分给其他玩家');
          return;
        }
        const err = applyAllocation(ctx, st, ctx.answer?.allocation);
        if (!err) {
          ctx.game.announce('starjolt', 'shui-ti', '【水题】剩余牌已分给其他玩家');
          return;
        }
        return distributeAsk(ctx, st, `【水题】${err}——请给其他玩家分配张数（超时随机分掉）`);
      }
      if (ctx.game.lastPlayPhysicalId() !== ctx.self.id) return;
      if (ctx.game.eliminated(ctx.self.id)) return;
      const table = ctx.game.prevTable();
      if (!table || table.type !== 'single') return;
      if (ctx.game.prevTableOwnerId() === ctx.self.id) return; // 只接别人的单牌
      if (!isExactFollow(played, table, rev)) return;
      const limit = ctx.game.realPlayerCount();
      if (st.used >= limit) return;
      // 翻牌张数 = 刚打出的这张单牌的点数（2 记 2、A 记 1、其余按牌面）
      const revealCount = pointValue(played.rank);
      const answer = ctx.answer;
      if (!answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【水题】？（你打出 ${played.label}，点数 ${revealCount}：展示牌堆顶 ${revealCount} 张，随机获得其中最大的合法牌型，其余分给别人；本局还可发动 ${limit - st.used} 次）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (answer.choice !== 'yes') return;
      const revealed = ctx.game.revealTop(revealCount, '水题');
      if (revealed.length === 0) return;
      st.used++;
      const playable = listPlayable(revealed, null, ctx.game.cfg, rev);
      const y = playable.reduce((m, c) => Math.max(m, c.cards.length), 0);
      const shuffled = [...revealed];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(ctx.rng() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
      }
      const take = shuffled.slice(0, y);
      if (take.length > 0) ctx.game.takeRevealed(ctx.self.id, take.map((c) => c.id));
      ctx.game.announce('starjolt', 'shui-ti', `【水题】翻出 ${revealed.length} 张，获得 ${take.length} 张`);
      if (ctx.game.phase() !== 'playing') {
        ctx.game.discardRevealed();
        return;
      }
      const takenIds = new Set(take.map((c) => c.id));
      const rest = revealed.filter((c) => !takenIds.has(c.id));
      if (rest.length === 0) return;
      const targets = ctx.game.eligibleTargets(ctx.self.id);
      if (targets.length === 0) {
        ctx.game.discardRevealed(rest.map((c) => c.id));
        return;
      }
      if (targets.length === 1) {
        ctx.game.giveRevealed(targets[0]!, rest.map((c) => c.id));
        return;
      }
      st.stage = 'distribute';
      st.pending = rest.map((c) => ({ ...c }));
      st.targets = targets;
      return distributeAsk(ctx, st, '【水题】把剩余牌分给其他玩家：只决定每人几张，牌随机（超时随机分掉）');
    },
  },
};

export default starJolt;
