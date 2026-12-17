// 角色：苗条 —— 技能【苗条】【尖叫】。
// 【苗条】锁定技：起牌时不出牌摸牌；接牌时打出 n 种不同花色的牌 → 摸 n+1 张（出牌后立即触发；王的花色灵活取
//   对苗条最有利的一种——能并进已出现的花色就并，否则只算 1 种，尽量少摸；
//   归属改写后不算自己打出——看 roundLastPlayerId；打光所有牌（手牌+扣置全空）
//   时引擎亡语门控自动跳过本技能，直接进入获胜判定）。且有能接的牌时必须打出，不能跳过。
// 【尖叫】(亡语) 每局 X+2 次（X = 人数；成功扣置才消耗次数，弃权/收回/非法提交不消耗）：每回合（轮）
//   开始前扣置手牌——范文（至多 4 张花色互不相同）/ 尖叫鸡（至多 3 张花色相同、点数无要求）；
//   扣置后手牌 ≥1；扣置牌也算手牌（手牌 + 扣置 > 上限即淘汰——引擎 checkHandLimit 同口径）。
//   已有扣置牌未收回时不询问（扣置牌跨回合保留）；非法提交提示重新选牌（重发询问，不消耗次数）。
//   触发：后续第一个打出其中花色（范文，王双花色参与匹配；一次打出几种被扣花色摸回几张对应、
//   剩余继续等下一个）或其中点数（尖叫鸡，一次发完三张）的牌的人摸回对应扣置牌——发给实际
//   打出者（引擎 lastPlayPhysicalId，归属改写前）。亡语：打光这手牌触发时先摸回、不能即刻获胜。
//   实体手牌打光但扣置仍在时不算真正打完（引擎空手口径 = 手牌 + 扣置全空）——不判胜不触发
//   亡语门控，【苗条】照常摸 n 张继续打（2026-10-06 用户修正：此前「自动收回全部扣置牌」方案作废）。
//   苗条可查看扣置牌、任意时刻收回（主动技按钮 anyTime，hidden 不进按钮行）。
import type { Card, CardRank } from '../cards';
import { distinctSuitsPossible, isJoker, jokerSuits, minSuitCount } from '../cards';
import type { Combo } from '../engine/combos';
import { ASK_TIMEOUT } from './skillTiming';
import type { HeldGroup, HookContext, HookResult, RoleDef } from './types';

interface MiaoTiaoState {
  /** 尖叫已扣置次数（每局 X+2 次；扣置行为消耗） */
  jianjiaoUsed: number;
  /** 扣置流程阶段：'idle' = 未进行；'pick' = 已选类型、等选牌 */
  holdStage: 'idle' | 'pick';
  /** 已选扣置类型 */
  holdKind: 'fanwen' | 'jianjiaoji' | null;
  /** 障目再入：待门控的发牌目标与扣置组下标 */
  gate: { skillId: 'jian-jiao'; targetId: string; groupIdx: number } | null;
}

/** 范文合法性：至多 4 张且花色互不相同（王可各挑一种花色，取对苗条最有利的挑法） */
function fanwenValid(cards: Card[]): boolean {
  if (cards.length < 1 || cards.length > 4) return false;
  return distinctSuitsPossible(cards);
}

/** 尖叫鸡合法性：至多 3 张且至少共享一种花色（王双花色参与） */
function jianjiaoValid(cards: Card[]): boolean {
  if (cards.length < 1 || cards.length > 3) return false;
  const sets = cards.map((c) => new Set<number>(jokerSuitsOf(c)));
  const first = [...sets[0]!];
  return first.some((s) => sets.every((set) => set.has(s)));
}

function jokerSuitsOf(c: Card): number[] {
  return isJoker(c) ? jokerSuits(c) : [c.suit];
}

/**
 * 苗条技的花色口径（2026-12-06 用户定稿）：王实际"当成哪一种花色"是灵活的，取对苗条最有利的一种。
 * 这里 n 取最小（能并进已出现花色就并，否则只算一种），尽量少摸；旧口径「王双计」已作废。
 */
const miaoTiaoSuitCount = minSuitCount;

/**
 * 尖叫匹配发牌（从指定扣置组下标继续）：逐个扣置组匹配打出花色/点数并交给打出者。
 * 每组发牌前过障目门控（指向性：打出者为辛歼时先猜手牌数；猜错该组保留，继续匹配后续组）。
 */
function jianJiaoMatch(ctx: HookContext, st: MiaoTiaoState, played: Combo, fromIdx: number): HookResult | void {
  const physical = ctx.game.lastPlayPhysicalId();
  if (!physical) return;
  const groups = ctx.game.heldGroups();
  if (groups.length === 0) return;
  if (ctx.game.eliminated(physical)) return;
  if (ctx.game.bpProtected(physical)) return; // 血压全挡：技能不能对其生效（含增益摸牌）
  if (ctx.game.isTargetBlockedByShuYao(ctx.self.id, physical)) return;
  const playedSuits = new Set<number>();
  for (const c of played.cards) {
    for (const s of jokerSuitsOf(c)) playedSuits.add(s);
  }
  const playedRanks = new Set<CardRank>();
  for (const c of played.cards) {
    if (isJoker(c)) {
      const rep = played.resolved.find((r) => r.cardId === c.id)?.rank;
      if (rep !== undefined) playedRanks.add(rep);
    } else {
      playedRanks.add(c.rank);
    }
  }
  const name = ctx.game.players().find((p) => p.id === physical)?.name ?? physical;
  for (let i = fromIdx; i < groups.length; i++) {
    const g = groups[i]!;
    const give = (ids: number[], text: string) => {
      // 障目门控（指向性：打出者为辛歼时先猜手牌数）
      st.gate = { skillId: 'jian-jiao', targetId: physical, groupIdx: i };
      const gg = ctx.game.zhangMuCheck(ctx.self.id, physical, 'jian-jiao', () => {
        st.gate = null;
        ctx.game.giveHeldTo(physical, ids);
        ctx.game.announce('miao-tiao', 'jian-jiao', text);
        return jianJiaoMatch(ctx, st, played, i + 1); // 继续后续组
      });
      if (gg) {
        if (st.gate && !('ask' in gg)) {
          st.gate = null;
          return jianJiaoMatch(ctx, st, played, i + 1); // 猜错/已封锁（本回合障目已对他人试过）：该组保留（不发给辛歼），继续后续组
        }
        return gg;
      }
      st.gate = null;
      ctx.game.giveHeldTo(physical, ids); // 直接放行
      ctx.game.announce('miao-tiao', 'jian-jiao', text);
    };
    if (g.kind === 'fanwen') {
      const matched = g.cards.filter((c) => jokerSuitsOf(c).some((s) => playedSuits.has(s)));
      if (matched.length > 0) {
        const r = give(matched.map((c) => c.id), `【尖叫】${name} 打出范文花色，摸回 ${matched.length} 张扣置牌`);
        if (r) return r; // 门控挂起（猜牌/摸牌询问）：停止循环，待回答后从记录的下标继续
      }
    } else {
      // 尖叫鸡：打出被扣点数 → 一次发完该组（王本身无固定点数，不参与点数触发）
      const matched = g.cards.filter((c) => !isJoker(c) && playedRanks.has(c.rank));
      if (matched.length > 0) {
        const r = give(g.cards.map((c) => c.id), `【尖叫】${name} 打出尖叫鸡点数，摸回全部 ${g.cards.length} 张扣置牌`);
        if (r) return r; // 门控挂起（猜牌/摸牌询问）：停止循环，待回答后从记录的下标继续
      }
    }
  }
}

const miaoTiao: RoleDef = {
  id: 'miao-tiao',
  name: '苗条',
  mustFollowIfAble: true,
  skills: [
    {
      id: 'miao-tiao',
      name: '苗条',
      locked: true,
      description: '锁定技：起牌时不摸牌；接牌时打出 n 种不同花色的牌 → 摸 n+1 张（王按对其最有利的单花色计）；有能接的牌时必须打出，不能跳过。',
    },
    {
      id: 'jian-jiao',
      name: '尖叫',
      description:
        '每局 X+2 次：回合开始前扣置手牌（范文至多 4 张花色互异 / 尖叫鸡至多 3 张花色相同），已有扣置牌未收回时不再询问；后续第一个打出其中花色或点数的牌的人摸回对应扣置牌（扣置牌也算手牌，打完实体手牌不算获胜，照常摸牌）；可任意时刻查看/收回。',
    },
  ],
  // hidden：不在主动技按钮行渲染（查看/收回走手牌上方扣置区弹窗）；动作入口保留供弹窗收回调用
  skillActions: [{ skillId: 'jian-jiao', when: 'myTurn', anyTime: true, hidden: true, label: '查看/收回扣置牌' }],
  deathrattleHooks: ['onPlayInterrupt'],
  setup(): MiaoTiaoState {
    return { jianjiaoUsed: 0, holdStage: 'idle', holdKind: null, gate: null };
  },
  hooks: {
    afterPlay(ctx, played) {
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (ctx.game.roundLastPlayerId() !== ctx.self.id) return; // 归属改写后不算我打出
      if (ctx.game.respondedTo() === null) return; // 起牌（领出）不摸牌
      const n = miaoTiaoSuitCount(played.cards);
      if (n < 1) return;
      const drawN = n + 1;
      ctx.game.draw(ctx.self.id, drawN);
      ctx.game.announce('miao-tiao', 'miao-tiao', `【苗条】接牌打出 ${n} 种花色，摸 ${drawN} 张牌`);
    },
    onPlayInterrupt(ctx, played) {
      const st = ctx.state as MiaoTiaoState;
      // 障目再入（尖叫猜牌/摸牌答案）：门控通过后从记录的下标继续匹配发牌
      if (st.gate?.skillId === 'jian-jiao') {
        const { groupIdx } = st.gate;
        st.gate = null;
        return jianJiaoMatch(ctx, st, played, groupIdx);
      }
      return jianJiaoMatch(ctx, st, played, 0);
    },
    onTurnStart(ctx) {
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (ctx.game.turnPlayerId() !== ctx.game.roundLeaderId()) return;
      if (ctx.game.table()) return; // 只在回合（轮）开始前：桌面为空 = 新一轮起牌；轮回到自己时桌面非空不再问
      const st = ctx.state as MiaoTiaoState;
      const a = ctx.answer;
      const total = ctx.game.players().length + 2;
      // 选牌阶段：校验并扣置
      if (st.holdStage === 'pick') {
        const kind = st.holdKind!;
        const hand = [...ctx.game.handOf(ctx.self.id)];
        const ids = (a?.cardIds ?? []).filter((id) => hand.some((c) => c.id === id));
        if (ids.length === 0) {
          // 选牌阶段放弃：回到类型选择（可改选另一种类型或最终放弃；不消耗次数）
          st.holdStage = 'idle';
          st.holdKind = null;
          const options: string[] = [];
          if (hand.length >= 2) options.push('范文（至多 4 张花色互不相同）');
          options.push('尖叫鸡（至多 3 张花色相同）');
          options.push('放弃');
          return {
            ok: true,
            ask: { kind: 'choice', prompt: '【尖叫】选择扣置类型：', options },
          };
        }
        const cards = ids.map((id) => hand.find((c) => c.id === id)!);
        const ok = (kind === 'fanwen' ? fanwenValid : jianjiaoValid)(cards);
        if (!ok || cards.length >= hand.length) {
          // 非法提交（或扣后手牌为空）：不消耗次数，提示重新选牌（重发询问）
          ctx.game.announce(
            'miao-tiao',
            'jian-jiao',
            `【尖叫】所选牌不合要求，请重新选择（${kind === 'fanwen' ? '范文花色互不相同' : '尖叫鸡花色相同'}，且扣置后手牌 ≥1）`
          );
          const max = Math.min(kind === 'fanwen' ? 4 : 3, hand.length - 1);
          return {
            ok: true,
            ask: {
              kind: 'pickCards',
              prompt: `【尖叫】请重新选择要扣置的 ${kind === 'fanwen' ? '范文（花色互不相同）' : '尖叫鸡（花色相同）'} 牌（至多 ${max} 张）：`,
              cards: hand,
              min: 1,
              max,
            },
          };
        }
        st.jianjiaoUsed++; // 成功扣置才消耗次数
        st.holdStage = 'idle';
        st.holdKind = null;
        ctx.game.holdCards(kind, ids);
        ctx.game.announce(
          'miao-tiao',
          'jian-jiao',
          `【尖叫】扣置 ${cards.length} 张${kind === 'fanwen' ? '范文' : '尖叫鸡'}`
        );
        return { ok: true };
      }
      if (st.jianjiaoUsed >= total) return;
      if (ctx.game.heldGroups().length > 0) return; // 已有扣置牌（跨回合保留）→ 不再询问
      if (ctx.game.handOf(ctx.self.id).length < 2) return; // 扣置后手牌须 ≥ 1，至少需要 2 张手牌
      if (!a) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `【尖叫】回合开始前：是否扣置手牌？（本局还可扣置 ${total - st.jianjiaoUsed} 次；弃权不消耗）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (a.choice === 'decline') return; // 弃权不消耗
      if (a.choice === 'yes') {
        const hand = ctx.game.handOf(ctx.self.id);
        const options: string[] = [];
        if (hand.length >= 2) options.push('范文（至多 4 张花色互不相同）');
        options.push('尖叫鸡（至多 3 张花色相同）');
        options.push('放弃');
        return {
          ok: true,
          ask: { kind: 'choice', prompt: '【尖叫】选择扣置类型：', options },
        };
      }
      const choice = a.choice ?? '';
      const kind = choice.startsWith('范文') ? 'fanwen' : choice.startsWith('尖叫鸡') ? 'jianjiaoji' : null;
      if (!kind) return; // 放弃（不消耗）
      st.holdStage = 'pick'; // 次数在选牌成功扣置时才消耗
      st.holdKind = kind;
      const hand = [...ctx.game.handOf(ctx.self.id)];
      const max = Math.min(kind === 'fanwen' ? 4 : 3, hand.length - 1); // 扣置后手牌 ≥1
      return {
        ok: true,
        ask: {
          kind: 'pickCards',
          prompt: `【尖叫】选择要扣置的 ${kind === 'fanwen' ? '范文（花色互不相同）' : '尖叫鸡（花色相同）'} 牌（至多 ${max} 张）：`,
          cards: hand,
          min: 1,
          max,
        },
      };
    },
    onSkillAction(ctx, req) {
      const groups: HeldGroup[] = ctx.game.heldGroups();
      if (groups.length === 0) return { ok: false, reason: '没有扣置牌' };
      const ids = (req.cardIds ?? []).filter((id) => groups.some((g) => g.cards.some((c) => c.id === id)));
      let n = 0;
      if (ids.length > 0) {
        ctx.game.takeHeldBack(ids);
        n = ids.length;
      } else {
        n = groups.reduce((s, g) => s + g.cards.length, 0);
        ctx.game.takeHeldBack();
      }
      ctx.game.announce('miao-tiao', 'jian-jiao', `【尖叫】收回 ${n} 张扣置牌`);
      return { ok: true };
    },
  },
};

export default miaoTiao;
