// 角色：嘟嘟可 —— 双技能【星枢】+【织命】（25-35.txt 第 34 号，2026-12-09 用户多次调整）。
// 【星枢】游戏开始时随机获得 8 张牌进入「星枢」；**开局（第一轮开始前）能看到这 8 张牌面**，
//         拖动决定摸牌顺序，排好后永久暗置（之后连她自己也只看得到张数）；她的一切摸牌都从星枢取，
//         取完才回公共牌堆；星枢内至多 12 张；星枢为 0 时她失去所有技能（引擎 skillsLost）。
// 【织命】每轮二选一，本质是「接不上牌时抢牌权的手段」：
//         (1) **回合开始前**（新一轮还没人出牌）查看牌堆顶 2 张，选 1 张放进星枢，
//             另一张放回牌堆顶（跳过 = 两张原样放回，本轮仍可发动第二项）——相当于控牌堆顶；
//         (2) 她**没接上**这轮最后一手（正常接不了、已经过牌）且星枢有牌时，轮末可发动：
//             翻开星枢顶「她没接上的那手牌张数」张进弃牌堆，点数平均值更大 → 她获得牌权起下一轮；
//             否则从星枢摸 1 张。**不论哪种结果，本轮都直接结束**（2026-12-09 用户定稿）。
import { isJoker, type Card } from '../cards';
import { ASK_TIMEOUT } from './skillTiming';
import { USAGE_SCOPE, type HookContext, type RoleDef, type SkillUsageLimit } from './types';

const ZHI_MING_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1 };
const ZHI_MING_ASKED_LIMIT: SkillUsageLimit = { scope: USAGE_SCOPE.PER_ROUND, max: 1, poolKey: 'zhi-ming-asked' };

interface DukkoState {
  /** 开局拿到星枢后还没排序（第一次轮到她时先给排序面板） */
  orderPending: boolean;
  /** 本轮【织命】(1) 是否已真正用过（看过牌才算；「跳过」不算，之后仍可发动织命(2)） */
  usedZhiMing: boolean;
  /** 本轮是否已经问过【织命】(1)（跳过也记位，避免同一轮反复弹问） */
  askedZhiMing: boolean;
  /** 已私看、等着挑 1 张的牌堆顶 2 张（多阶段询问中间态；空 = 没有待挑的牌） */
  peeked: Card[];
  /** 她本轮「没接上」的那手牌的张数与平均点数（【织命】(2) 用；0 = 没接过） */
  missedCount: number;
  missedAvg: number;
}

/** 织命(2) 的点数口径：大王/小王 = 16 > 2 = 15 > A = 14 > K = 13 > … > 3（rank 正好是 3..15，王另算） */
function pivotValue(c: Card): number {
  return isJoker(c) ? 16 : c.rank;
}

function avgOf(cards: readonly Card[]): number {
  if (cards.length === 0) return 0;
  return cards.reduce((s, c) => s + pivotValue(c), 0) / cards.length;
}

function pickAsk(peeked: readonly Card[]) {
  return {
    ok: true as const,
    ask: {
      kind: 'pickCards' as const,
      prompt: '【织命】牌堆顶 2 张：选 1 张加入「星枢」（另一张放回；跳过 = 两张都放回，本轮仍可发动第二项）',
      cards: peeked.map((c) => ({ ...c })),
      min: 1,
      max: 1,
      declineAllowed: true,
      timeoutMs: ASK_TIMEOUT.QUICK,
    },
  };
}

const dukko: RoleDef = {
  id: 'dukko',
  seatOrder: 34,
  name: '嘟嘟可',
  skills: [
    {
      id: 'xing-shu',
      name: '星枢',
      description:
        '游戏开始时，你随机获得 8 张牌进入「星枢」：开局（第一轮开始前）你可以看到这些牌并拖动调整摸牌顺序，排好后「星枢」永久暗置（连你自己也不知道顺序对应的点数，全场只看得到张数）。你摸牌时，若「星枢」仍有牌，你的一切摸牌都从其中获得；「星枢」内至多存在 12 张牌。若「星枢」内的牌数量为 0，你失去所有技能。',
      locked: true,
    },
    {
      id: 'zhi-ming',
      name: '织命',
      description:
        '每轮你可选择一项：(1) **回合开始前**（新一轮还没人出牌）查看牌堆顶 2 张牌，选 1 张加入「星枢」，另一张放回牌堆顶（跳过则本轮仍可发动第二项）；(2) 你没能接上这轮最后一手时（轮末结算），翻开「星枢」顶与你没接上的那手牌等数量的牌进入弃牌堆，若点数平均值更大，你即获得牌权、由你起下一轮；否则你从「星枢」摸 1 张。不论结果如何，本轮都直接结束。（点数：大王=小王 16 ＞ 2 15 ＞ A 14 ＞ K ＞ …… ＞ 3）',
    },
  ],
  setup(): DukkoState {
    return {
      orderPending: false,
      usedZhiMing: false,
      askedZhiMing: false,
      peeked: [],
      missedCount: 0,
      missedAvg: 0,
    };
  },
  hooks: {
    onDeal(ctx) {
      const st = ctx.state as DukkoState;
      // 星枢是私有暗置区：发牌后先抓 8 张进去，等她第一次回合开始时再排序
      const got = ctx.game.starPivotInit(ctx.self.id, 8);
      st.orderPending = got.length > 0;
    },

    /**
     * 一轮开始、任何人还没出牌时（引擎钩子 onRoundStart）：
     * ① 开局排序（只一次）；② 【织命】(1) 控牌堆顶。
     * 注意 2026-12-09 用户纠正：织命(1) 是「回合开始前」做的（相当于控牌堆顶），
     * 不是轮到自己出牌时才选 —— 所以不能挂在 onTurnStart 上。
     */
    onRoundStart(ctx) {
      const st = ctx.state as DukkoState;
      if (ctx.game.skillsLost(ctx.self.id)) return;
      if (ctx.game.eliminated(ctx.self.id)) return;
      // 本轮标记（askedZhiMing / usedZhiMing / missed*）统一在 onRoundEnd 末尾复位。

      // answer 是「这一次续跑」带回来的答案：每消费完一个阶段就置 null，
      // 否则后续阶段会把上一个阶段的答案误当成自己的（曾导致排序完直接跳到选牌）。
      let answer = ctx.answer ?? null;

      // ① 开局排序：拖动决定星枢的摸牌顺序（只排一次）
      if (st.orderPending) {
        if (answer?.order && answer.order.length > 0) {
          ctx.game.starPivotReorder(ctx.self.id, answer.order);
          st.orderPending = false;
          answer = null;
        } else if (answer) {
          // 放弃排序：保持随机顺序
          st.orderPending = false;
          answer = null;
        } else {
          const cards = [...ctx.game.starPivotOf(ctx.self.id)];
          if (cards.length === 0) {
            st.orderPending = false;
          } else {
            return {
              ok: true,
              ask: {
                kind: 'order',
                // 只有「第一次排序」能看到牌面——她得按点数决定摸牌顺序；排完就永久暗置（2026-12-09 用户定稿）
                prompt: '【星枢】拖动牌调整摸牌顺序：最左边最先摸到（只有这次能看到牌面，排好后点「确定」即暗置）',
                cards,
                faceDown: false,
                // 开局准备阶段：不限时（2026-12-09 用户要求，不影响后续体验）
                timeoutMs: ASK_TIMEOUT.UNLIMITED,
              },
            };
          }
        }
      }

      // ② 【织命】(1) 第二拍：已私看牌堆顶 2 张，等她挑 1 张
      if (st.peeked.length > 0) {
        if (!answer) return pickAsk(st.peeked);
        const pickId = answer.cardIds?.[0];
        const pick = pickId === undefined ? undefined : st.peeked.find((c) => c.id === pickId);
        // 放弃/超时：两张都原样放回牌堆顶，不进星枢
        const taken = pick ? [pick] : [];
        const returned = ctx.game.peekDeckFinish(
          ctx.self.id,
          taken.map((c) => c.id)
        );
        void returned;
        if (pick) {
          st.usedZhiMing = true; // 真拿了才算用掉：之后本轮不再有织命(2)
          ctx.game.usage.consume('zhi-ming', ZHI_MING_LIMIT);
          const added = ctx.game.starPivotAdd(ctx.self.id, [pick]);
          ctx.game.announce(
            'dukko',
            'zhi-ming',
            added.length > 0 ? '【织命】牌堆顶 1 张已收入星枢，另一张放回牌堆顶' : '【织命】星枢已满 12 张，这张牌放回牌堆顶'
          );
          if (added.length === 0) {
            // 星枢满了：把挑出来的这张也放回牌堆顶，牌守恒
            ctx.game.peekDeckReturn(ctx.self.id, [pick]);
          }
        } else {
          ctx.game.announce('dukko', 'zhi-ming', '【织命】两张牌都放回牌堆顶');
        }
        st.peeked = [];
        return;
      }

      // ③ 【织命】(1)：回合开始前直接亮出牌堆顶 2 张（不再先问一句「要不要看」，2026-12-09 用户要求）
      if (
        !ctx.game.usage.canUse('zhi-ming', ZHI_MING_ASKED_LIMIT) ||
        !ctx.game.usage.canUse('zhi-ming', ZHI_MING_LIMIT)
      ) {
        return;
      }
      if (ctx.game.deckCount() + ctx.game.discardCount() < 2) return;
      if (ctx.game.starPivotCount(ctx.self.id) >= 12) return;
      st.askedZhiMing = true;
      ctx.game.usage.consume('zhi-ming', ZHI_MING_ASKED_LIMIT);
      const peeked = ctx.game.peekDeckTop(ctx.self.id, 2);
      if (peeked.length === 0) return;
      if (peeked.length === 1) {
        // 牌堆只剩 1 张：先结清 peekPools 再收进星枢（防止淘汰时 peekPools 残留导致牌重复）
        ctx.game.peekDeckFinish(
          ctx.self.id,
          peeked.map((c) => c.id)
        );
        const added = ctx.game.starPivotAdd(ctx.self.id, peeked);
        if (added.length > 0) {
          st.usedZhiMing = true;
          ctx.game.usage.consume('zhi-ming', ZHI_MING_LIMIT);
          ctx.game.announce('dukko', 'zhi-ming', '【织命】牌堆只剩 1 张，直接收入星枢');
        } else {
          ctx.game.peekDeckReturn(ctx.self.id, peeked);
        }
        return;
      }
      st.peeked = peeked.map((c) => ({ ...c }));
      return pickAsk(st.peeked);
    },

    /** 她没接上这手（过牌）时记下「接不上的那手牌」的张数与平均值，供轮末【织命】(2) 比较 */
    onPass(ctx) {
      const st = ctx.state as DukkoState;
      if (ctx.game.skillsLost(ctx.self.id)) return;
      if (ctx.game.eliminated(ctx.self.id)) return;
      if (ctx.game.turnPlayerId() !== ctx.self.id) return;
      const table = ctx.game.table();
      if (!table || table.cards.length === 0) return;
      st.missedCount = table.cards.length;
      st.missedAvg = avgOf(table.cards);
    },

    onRoundEnd(ctx) {
      const st = ctx.state as DukkoState;
      // 本轮标记统一在这里复位：下一轮【织命】(1) 才能再问一次
      // （2026-12-09 用户反馈「是不是只有第一回合做了」——之前只在桌面为空时复位，轮到她时桌面通常已有牌）
      const finish = () => {
        st.askedZhiMing = false;
        st.usedZhiMing = false;
        st.missedCount = 0;
        st.missedAvg = 0;
      };
      if (ctx.game.skillsLost(ctx.self.id) || ctx.game.eliminated(ctx.self.id)) {
        finish();
        return;
      }
      const eligible =
        st.missedCount > 0 &&
        ctx.game.usage.canUse('zhi-ming', ZHI_MING_LIMIT) &&
        ctx.game.roundLastPlayerId() !== ctx.self.id && // 牌权本来就是她的就不用抢
        ctx.game.starPivotCount(ctx.self.id) > 0;
      if (!eligible) {
        finish();
        return;
      }
      const flip = Math.min(st.missedCount, ctx.game.starPivotCount(ctx.self.id));
      const base = st.missedAvg;
      const answer = ctx.answer;
      if (!answer) {
        return {
          ok: true,
          ask: {
            kind: 'confirm',
            prompt: `是否发动【织命】(2)？翻开星枢顶 ${flip} 张进弃牌堆：点数平均值大于 ${base.toFixed(2)} 就由你起下一轮，否则你从星枢摸 1 张（不论结果本轮都结束）`,
            timeoutMs: ASK_TIMEOUT.QUICK,
          },
        };
      }
      if (answer.choice !== 'yes') {
        finish();
        return;
      }
      const flipped = ctx.game.starPivotDiscardTop(ctx.self.id, flip);
      const mine = avgOf(flipped);
      finish();
      if (flipped.length === 0) return;
      if (mine > base) {
        ctx.game.forceNextLeader(ctx.self.id, { roleId: 'dukko', skillId: 'zhi-ming', skillName: '织命' });
        ctx.game.announce(
          'dukko',
          'zhi-ming',
          `【织命】翻出 ${flipped.length} 张，平均值 ${mine.toFixed(2)} > ${base.toFixed(2)}：你获得牌权，下一轮由你起牌`,
          { banner: true }
        );
        return;
      }
      ctx.game.starPivotTake(ctx.self.id, 1);
      ctx.game.announce(
        'dukko',
        'zhi-ming',
        `【织命】翻出 ${flipped.length} 张，平均值 ${mine.toFixed(2)} ≤ ${base.toFixed(2)}：你从星枢摸 1 张，本轮结束`
      );
    },
  },
};

export default dukko;
