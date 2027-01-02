// 人机技能决策（服务端）：基于局面评分的技能释放与询问应答，不再「亮了就无脑点」。
//
// 设计原则：
// 1. 局面感知（BotSituation）：统一计算己方手数/手牌上限压力/牌堆余量/下家与全场最小手牌威胁/是否能常规管上；
// 2. 主动技评分（scoreBotSkillAction）：为每类主动技计算净收益分，仅得分 > 0 时发动，否则主动跳过/保留技能；
// 3. 询问决策（planBotAskAnswer）：
//    - confirm：区分自损/摸牌/跳回合/控制/亡语救场，结合手牌上限、牌堆余量与胜势决定发不发动；
//    - pickTarget：区分「负面控制」「增益/让权」「换手牌」「塞牌逼爆」，不再把牌权送给 1 张牌的对手；
//    - pickCards：弃牌/交牌时尽量保全炸弹/顺子/对子/2/王，拿牌时选最补牌型的牌；
//    - cutIn / selfFollow / proxyPlay：复用 bot.ts 评估器，不无脑交炸弹或拆好牌；
//    - distribute / order / guess：完整支持分配面板、星枢排序与障目猜牌，避免白白超时。
import {
  cardColor,
  defaultRules,
  getRole,
  getRoleMeta,
  isJoker,
  listPlayable,
  listPlayableDdz,
  pointValue,
  RANK_2,
  RANK_3,
  SUITS,
  suitChoices,
  yinYangSuit,
  type AskAnswer,
  type Card,
  type GameSnapshot,
  type SkillAsk,
} from '@gdys/shared';
import { estimateMoves, evaluateHand, findNextOpponentId, planBotTurn, viewFromSnapshot } from './bot';

type PlayerPublic = GameSnapshot['players'][number];

const DECLINE_WORDS = ['放弃', '不发动', '取消', '跳过'];
const RETRY_WORDS = ['重新选择', '不合法', '无法拆分', '不合要求', '无法用', '重选'];

/** 局面快照分析（纯公共视角 + 己方手牌，绝不窥视他人手牌） */
export interface BotSituation {
  me: PlayerPublic;
  myHand: readonly Card[];
  myHandCount: number;
  myMoves: number;
  handLimit: number;
  /** 手牌占比（0~1+，接近 1 表示有爆牌淘汰风险） */
  handPressure: number;
  deckCount: number;
  rev: boolean;
  /** 己方是否即将 1 手走完 */
  aboutToWin: boolean;
  /** 存活对手列表 */
  aliveOpps: PlayerPublic[];
  /** 可被普通指向性技能指定的存活对手（排除石化/睡眠/罚站/血压） */
  targetableOpps: PlayerPublic[];
  /** 场上对手最小可见手牌数（未知记为 5） */
  minOppHand: number;
  /** 场上对手最大可见手牌数 */
  maxOppHand: number;
  /** 场上对手平均可见手牌数 */
  avgOppHand: number;
  /** 当前行动方向上的下家 */
  nextOpp: PlayerPublic | null;
  /** 是否有对手 ≤ 2 张（需要积极压制） */
  urgentThreat: boolean;
  /** 下家是否 ≤ 2 张 */
  nextUrgent: boolean;
  /** 是否能不靠主动技、常规牌型直接管上当前桌面（或正处于起牌） */
  canBeatNormally: boolean;
  /** 是否无需耗费 2/王/炸弹就能稳健跟牌 */
  hasCheapNormalFollow: boolean;
}

function visibleHand(p: PlayerPublic): number {
  return p.handCount >= 0 ? p.handCount : 5;
}

function handLimitOf(me: PlayerPublic, skillsDisabled: boolean): number {
  const role = getRole(me.roleId);
  if (role?.handLimit !== undefined) return role.handLimit;
  if (skillsDisabled) return defaultRules.hand.limit;
  if (role?.noHandLimit) return 999;
  if (role?.greedy) return 30;
  if (role?.doubleSupply) return defaultRules.hand.limit * 2;
  return defaultRules.hand.limit;
}

function isTargetableOpponent(snap: GameSnapshot, oppId: string): boolean {
  const p = snap.players.find((x) => x.id === oppId);
  if (!p || p.eliminated) return false;
  if (snap.petrifiedIds?.includes(oppId)) return false;
  if (snap.asleepIds?.includes(oppId)) return false;
  if (snap.roundBannedIds?.includes(oppId)) return false;
  if (snap.bpProtectedIds?.includes(oppId)) return false;
  return true;
}

export function analyzeBotSituation(
  snap: GameSnapshot,
  botId: string,
  soloJoker = false,
): BotSituation | null {
  const me = snap.players.find((p) => p.id === botId);
  if (!me || me.eliminated) return null;

  const myHand = me.hand ?? [];
  const myHandCount = myHand.length > 0 ? myHand.length : Math.max(0, me.handCount);
  const rev = snap.orderReversed;
  const skillsDisabled =
    snap.skillsLostIds.includes(botId) ||
    (snap.roundSkillsDisabledIds?.includes(botId) ?? false) ||
    (snap.sealedSkillIds?.includes(botId) ?? false) ||
    (snap.globalSkillsDisabledRounds ?? 0) > 0;
  const myRole = getRole(me.roleId);
  const effSolo = soloJoker || (!skillsDisabled && !!myRole?.soloJoker);
  const liu2Exempt = !skillsDisabled && !!myRole?.mystic;
  const myMoves = myHand.length > 0 ? estimateMoves(myHand, defaultRules) : Math.ceil(myHandCount / 2);
  const handLimit = handLimitOf(me, skillsDisabled);
  const handPressure = handLimit >= 999 ? 0 : myHandCount / handLimit;

  const aliveOpps = snap.players.filter((p) => p.id !== botId && !p.eliminated);
  const targetableOpps = aliveOpps.filter((p) => isTargetableOpponent(snap, p.id));
  const oppHands = aliveOpps.map(visibleHand);
  const minOppHand = oppHands.length > 0 ? Math.min(...oppHands) : 99;
  const maxOppHand = oppHands.length > 0 ? Math.max(...oppHands) : 0;
  const avgOppHand = oppHands.length > 0 ? oppHands.reduce((a, b) => a + b, 0) / oppHands.length : 6;

  const nextId = findNextOpponentId(snap.players, botId, snap.turnDirection ?? 1);
  const nextOpp = nextId ? aliveOpps.find((p) => p.id === nextId) ?? null : null;
  const nextUrgent = !!nextOpp && visibleHand(nextOpp) <= 2;
  const urgentThreat = minOppHand <= 2;

  const normalPlays =
    myHand.length > 0
      ? snap.gengZiDdzActive
        ? listPlayableDdz(myHand, snap.table, defaultRules, rev)
        : listPlayable(myHand, snap.table, defaultRules, rev, effSolo, liu2Exempt)
      : [];
  const finishRank = rev ? RANK_3 : RANK_2;
  const canBeatNormally = snap.table === null ? myHand.length > 0 : normalPlays.length > 0;
  const hasCheapNormalFollow =
    snap.table !== null &&
    normalPlays.some(
      (c) =>
        c.type !== 'bomb' &&
        !c.cards.some(isJoker) &&
        !((c.type === 'single' || c.type === 'pair') && c.rank === finishRank),
    );
  const aboutToWin = myMoves <= 1 && myHandCount <= 3 && me.heldCount === 0;

  return {
    me,
    myHand,
    myHandCount,
    myMoves,
    handLimit,
    handPressure,
    deckCount: snap.deckCount,
    rev,
    aboutToWin,
    aliveOpps,
    targetableOpps,
    minOppHand,
    maxOppHand,
    avgOppHand,
    nextOpp,
    urgentThreat,
    nextUrgent,
    canBeatNormally,
    hasCheapNormalFollow,
  };
}

function cardWeight(c: Card, rev: boolean): number {
  if (isJoker(c)) return c.rank;
  return rev ? 15 - c.rank : c.rank;
}

function pickByWeight(cards: readonly Card[], count: number, rev: boolean, largest: boolean): number[] {
  const sorted = [...cards].sort((a, b) => {
    const wa = cardWeight(a, rev);
    const wb = cardWeight(b, rev);
    return largest ? wb - wa : wa - wb;
  });
  return sorted.slice(0, count).map((c) => c.id);
}

/**
 * 选出对己方手牌结构伤害最小的 count 张牌用于弃置/交出/倒置：
 * 尽量不拆炸弹、顺子、对子，并保留 2 与大小王。
 */
function pickLeastValuableCards(
  pool: readonly Card[],
  myHand: readonly Card[],
  count: number,
  rev: boolean,
  soloJoker: boolean,
  liu2Exempt: boolean,
): number[] {
  if (pool.length <= count) return pool.map((c) => c.id);
  const handIdSet = new Set(myHand.map((c) => c.id));
  const poolIsMyHand = pool.every((c) => handIdSet.has(c.id));
  if (!poolIsMyHand) {
    return pickByWeight(pool, count, rev, false);
  }

  const finishRank = rev ? RANK_3 : RANK_2;
  const chosen: number[] = [];
  let remainingHand = [...myHand];
  let remainingPool = [...pool];

  for (let step = 0; step < count; step++) {
    let bestCard = remainingPool[0]!;
    let bestCost = Infinity;
    for (const cand of remainingPool) {
      const after = remainingHand.filter((c) => c.id !== cand.id);
      let cost = evaluateHand(after, defaultRules, rev, soloJoker, liu2Exempt);
      // 尽量保留大牌/2/大小王
      if (isJoker(cand)) cost += 3.2;
      else if (cand.rank === finishRank) cost += 2.2;
      else cost += cardWeight(cand, rev) * 0.06;
      if (cost < bestCost) {
        bestCost = cost;
        bestCard = cand;
      }
    }
    chosen.push(bestCard.id);
    remainingHand = remainingHand.filter((c) => c.id !== bestCard.id);
    remainingPool = remainingPool.filter((c) => c.id !== bestCard.id);
  }
  return chosen;
}

/** 从候选展示牌中挑最能补强己方手牌的 count 张（优先王/2/补顺或成对的高牌） */
function pickMostValuableCards(
  pool: readonly Card[],
  myHand: readonly Card[],
  count: number,
  rev: boolean,
): number[] {
  if (pool.length <= count) return pool.map((c) => c.id);
  const finishRank = rev ? RANK_3 : RANK_2;
  const rankCounts = new Map<number, number>();
  for (const c of myHand) {
    if (!isJoker(c)) rankCounts.set(c.rank, (rankCounts.get(c.rank) ?? 0) + 1);
  }
  const scored = pool.map((c) => {
    let v = cardWeight(c, rev) * 0.15;
    if (isJoker(c)) v += 8;
    else if (c.rank === finishRank) v += 5;
    else {
      const owned = rankCounts.get(c.rank) ?? 0;
      if (owned >= 2) v += 4.5; // 凑炸弹
      else if (owned === 1) v += 2.4; // 凑对子
      if ((rankCounts.get(c.rank - 1) ?? 0) > 0 || (rankCounts.get(c.rank + 1) ?? 0) > 0) {
        v += 1.2; // 凑顺子
      }
    }
    return { c, v };
  });
  scored.sort((a, b) => b.v - a.v);
  return scored.slice(0, count).map((x) => x.c.id);
}

/** 检测小花【博识】当前场上可见牌面点数是否存在项数 ≥ 3 的等比数列（含公比 q=1） */
function hasVisibleGeometricSeq(snap: GameSnapshot): boolean {
  const pts: number[] = [];
  const collect = (cards: readonly Card[]) => {
    for (const c of cards) {
      if (!isJoker(c)) pts.push(pointValue(c.rank));
    }
  };
  if (snap.table) {
    for (const r of snap.table.resolved) pts.push(pointValue(r.rank));
  }
  collect(snap.tableSide ?? []);
  for (const sd of snap.stagedDiscards ?? []) collect(sd.cards);
  if (pts.length < 3) return false;

  // 公比 q = 1：任意同点数 ≥ 3 张
  const freq = new Map<number, number>();
  for (const p of pts) {
    const n = (freq.get(p) ?? 0) + 1;
    if (n >= 3) return true;
    freq.set(p, n);
  }
  // 严格递增等比 3 项：a * c === b * b
  const uniq = [...freq.keys()].sort((a, b) => a - b);
  for (let i = 0; i < uniq.length; i++) {
    for (let j = i + 1; j < uniq.length; j++) {
      for (let k = j + 1; k < uniq.length; k++) {
        if (uniq[i]! * uniq[k]! === uniq[j]! * uniq[j]!) return true;
      }
    }
  }
  return false;
}

/** 判断 confirm 类技能询问是否值得发动 */
function decideConfirm(prompt: string, snap: GameSnapshot, sit: BotSituation): 'yes' | 'decline' {
  const { me, myHandCount, myMoves, handLimit, handPressure, deckCount, urgentThreat, aboutToWin, avgOppHand } = sit;

  // 1. 亡语救场（秋小姐【共舞】有人已空手）：必须救场
  const anyoneEmptied = snap.players.some((p) => !p.eliminated && p.id !== me.id && p.handCount === 0);
  if (prompt.includes('共舞')) {
    if (anyoneEmptied) return 'yes';
    if (aboutToWin || myHandCount <= sit.minOppHand) return 'decline';
    return myHandCount >= avgOppHand + 3 || (urgentThreat && myHandCount >= 4) ? 'yes' : 'decline';
  }

  // 2. 屿昕【档案】跳过本回合：手牌健康、未满 4 档案且无危急威胁时攒档案
  if (prompt.includes('跳过本回合')) {
    const archives = (me.roleState as { archives?: number } | undefined)?.archives ?? 0;
    const ok = myHandCount <= 10 && archives < 4 && !urgentThreat && !aboutToWin && handPressure < 0.6;
    return ok ? 'yes' : 'decline';
  }

  // 3. 高代价全弃/全局封技类
  if (prompt.includes('数略')) {
    return myHandCount >= 8 && myMoves >= 5 ? 'yes' : 'decline';
  }
  if (prompt.includes('记念')) {
    return myHandCount >= 7 || urgentThreat ? 'yes' : 'decline';
  }
  if (prompt.includes('必胜')) {
    return myHandCount <= 5 && myMoves <= 3 && !aboutToWin ? 'yes' : 'decline';
  }
  if (prompt.includes('刷透')) {
    // 全体摸 3 弃 3：自己接近手牌上限时不发动以免自爆
    if (myHandCount + 3 > handLimit) return 'decline';
    return myMoves >= 3 || urgentThreat ? 'yes' : 'decline';
  }

  // 4. 休眠/放弃出牌类（修普诺斯【眠龙】）
  if (prompt.includes('眠龙') || prompt.includes('进入睡眠')) {
    return !urgentThreat && !aboutToWin && myHandCount >= 5 ? 'yes' : 'decline';
  }
  if (prompt.includes('睡眠之家')) {
    return deckCount >= 1 ? 'yes' : 'decline';
  }

  // 5. 约等（煞蔱收回牌并均分）：自己手牌比对手多或对手快赢才发动
  if (prompt.includes('约等')) {
    if (aboutToWin || myHandCount <= sit.minOppHand) return 'decline';
    return myHandCount >= avgOppHand + 2 || urgentThreat ? 'yes' : 'decline';
  }

  // 6. 大风（公主交 3 摸 4-X）：手牌较差时换牌，快赢或手牌紧凑时保留
  if (prompt.includes('大风')) {
    if (myHandCount < 4 || aboutToWin) return 'decline';
    return myMoves >= 3 || myHandCount >= 6 ? 'yes' : 'decline';
  }

  // 7. 摸牌 / 增加手牌类（下跪、懵懂、翩跹、黑脸、观股、韬战）：严控爆牌与快赢时乱摸
  if (prompt.includes('下跪')) {
    const drawN = snap.table?.cards.length ?? 3;
    if (aboutToWin || myHandCount <= 2) return 'decline';
    if (myHandCount + drawN >= handLimit - 1) return 'decline';
    return myHandCount <= 6 && myMoves >= 3 ? 'yes' : 'decline';
  }
  if (prompt.includes('懵懂') || prompt.includes('翩跹')) {
    if (aboutToWin || handPressure >= 0.78 || deckCount === 0) return 'decline';
    return 'yes';
  }
  if (prompt.includes('黑脸')) {
    if (aboutToWin || myHandCount >= handLimit - 5 || deckCount < 2) return 'decline';
    return 'yes';
  }
  if (prompt.includes('观股')) {
    if (aboutToWin || myHandCount >= handLimit - 3 || deckCount < 5) return 'decline';
    return 'yes';
  }
  if (prompt.includes('韬战')) {
    if (handPressure >= 0.8 || deckCount < 3) return 'decline';
    return 'yes';
  }
  if (prompt.includes('隐匿') || prompt.includes('重铸') || prompt.includes('司洁')) {
    if (aboutToWin || myMoves <= 1 || deckCount === 0) return 'decline';
    return 'yes';
  }
  if (prompt.includes('值日')) {
    const m = /额外摸\s*(\d+)/.exec(prompt);
    const drawN = m ? Number(m[1]) : 1;
    // 手牌快爆或即将获胜时避免替别人摸太多牌
    if (aboutToWin || myHandCount + drawN >= handLimit - 2) return 'decline';
    return drawN <= 2 || sit.urgentThreat || myHandCount <= 4 ? 'yes' : 'decline';
  }
  if (prompt.includes('嘉宾')) {
    // 狄唙【嘉宾】：对手极度危险或自己处于严重劣势时才回溯时间反转牌序，避免无意义拖长回合
    if (aboutToWin) return 'decline';
    return (urgentThreat && myHandCount >= 5) || handPressure >= 0.78 ? 'yes' : 'decline';
  }
  if (prompt.includes('调和')) {
    // 老刘【怪气·调和】：弃 6 标记夺下轮牌权几乎恒赚
    return 'yes';
  }
  if (prompt.includes('织命')) {
    const myPivot = snap.starPivots?.find((s) => s.playerId === me.id)?.count ?? 0;
    if (myPivot <= 1) return 'decline'; // 留最后一颗星枢，避免失技
    return 'yes';
  }

  // 8. 进攻/干扰类：绝不对自己打出的牌发动负面技能（如陈正五连鞭对自己摸 1）
  if (prompt.includes('五连鞭')) {
    return snap.tableOwnerId === me.id ? 'decline' : 'yes';
  }
  if (prompt.includes('压腿')) {
    if (snap.tableOwnerId === me.id) return 'decline';
    if (handPressure >= 0.75 || deckCount < 2) return 'decline';
    return 'yes';
  }
  if (prompt.includes('答疑')) {
    if (snap.tableOwnerId === me.id) return 'decline';
    return urgentThreat || (snap.table?.cards.length ?? 0) >= 3 ? 'yes' : 'decline';
  }
  if (prompt.includes('巨石') || prompt.includes('旺旺') || prompt.includes('地坛') || prompt.includes('大佛')) {
    if (snap.tableOwnerId === me.id) return 'decline';
    if (deckCount === 0 && snap.discardCount === 0) return 'decline';
    return 'yes';
  }
  if (prompt.includes('黑肘')) {
    return deckCount + snap.discardCount >= sit.aliveOpps.length ? 'yes' : 'decline';
  }
  if (prompt.includes('冲拳')) {
    return !sit.hasCheapNormalFollow || urgentThreat || aboutToWin ? 'yes' : 'decline';
  }
  if (prompt.includes('仁德')) {
    // 摸 2 被抽 2：手牌已很顺或快赢时别乱被抽走大牌
    if (aboutToWin || myMoves <= 2 || deckCount < 2) return 'decline';
    return 'yes';
  }

  // 默认可选确认：快赢时避免节外生枝，其余常规正面/防御触发同意
  if (aboutToWin && !urgentThreat && !prompt.includes('获胜') && !prompt.includes('踢出')) {
    return 'decline';
  }
  return 'yes';
}

/** 结合提示语义与局面选择最优目标（区分「控威胁」「让权给弱者」「换少牌」「自选牌权」） */
function pickSmartTarget(
  ask: SkillAsk,
  snap: GameSnapshot,
  sit: BotSituation,
  allowDecline: boolean,
): AskAnswer {
  const askId = ask.askId!;
  const cands = ask.targetCandidates ?? [];
  if (cands.length === 0) return { askId, choice: 'decline' };

  const prompt = ask.prompt ?? '';
  const botId = sit.me.id;
  const nextId = sit.nextOpp?.id ?? null;

  // 1. 获得牌权 / 下轮起牌（强权 / 误认 / 勤学）：能选自己必选自己；只能选别人则给手牌最多的（最不危险）
  const isGrantLead =
    prompt.includes('获得下') ||
    prompt.includes('获得牌权') ||
    prompt.includes('下轮牌权') ||
    prompt.includes('起牌权') ||
    prompt.includes('让给') ||
    prompt.includes('强权') ||
    prompt.includes('误认') ||
    prompt.includes('勤学');
  if (isGrantLead) {
    if (cands.includes(botId)) return { askId, targetPlayerId: botId };
    const others = cands.filter((id) => id !== botId);
    const ranked = [...others].sort((a, b) => {
      const pa = snap.players.find((p) => p.id === a);
      const pb = snap.players.find((p) => p.id === b);
      // 给手牌最多的玩家（离赢最远），避免给下家或报单者
      const scoreA = (pa ? visibleHand(pa) : 5) - (a === nextId ? 2 : 0);
      const scoreB = (pb ? visibleHand(pb) : 5) - (b === nextId ? 2 : 0);
      return scoreB - scoreA;
    });
    return { askId, targetPlayerId: ranked[0] };
  }

  // 2. 交换/均分手牌（脚滑 / 约等）：挑手牌最少的对手；若全员手牌都比自己多且可放弃则放弃
  if (prompt.includes('交换手牌') || prompt.includes('均分手牌') || prompt.includes('脚滑') || prompt.includes('约等')) {
    const others = cands.filter((id) => id !== botId);
    if (others.length === 0) return { askId, choice: 'decline' };
    const ranked = [...others].sort((a, b) => {
      const pa = snap.players.find((p) => p.id === a);
      const pb = snap.players.find((p) => p.id === b);
      return (pa ? visibleHand(pa) : 99) - (pb ? visibleHand(pb) : 99);
    });
    const best = snap.players.find((p) => p.id === ranked[0]);
    if (allowDecline && best && visibleHand(best) >= sit.myHandCount) {
      return { askId, choice: 'decline' };
    }
    return { askId, targetPlayerId: ranked[0] };
  }

  // 3. 弃牌（法音/鬼才等）：如果允许选自己且自己手牌少、想走牌，可考虑自己；否则针对威胁对手
  if (prompt.includes('法音') || (prompt.includes('弃置') && prompt.includes('角色'))) {
    // 令别人弃牌是帮别人减手牌！所以应优先选自己（如果合法），否则选牌最多的对手！
    if (cands.includes(botId)) return { askId, targetPlayerId: botId };
    const ranked = [...cands].sort((a, b) => {
      const pa = snap.players.find((p) => p.id === a);
      const pb = snap.players.find((p) => p.id === b);
      return (pb ? visibleHand(pb) : 0) - (pa ? visibleHand(pa) : 0);
    });
    return { askId, targetPlayerId: ranked[0] };
  }

  // 4. 摸牌惩罚 / 塞牌（涂鸦/辩才/景仰/阻滞/阻止/直播）：
  //    排除自己，优先给快爆上限（≥16 张）或手牌最少/下家（拖慢走牌节奏）的对手
  const isFeedOrHarm =
    prompt.includes('摸') ||
    prompt.includes('阻滞') ||
    prompt.includes('阻止') ||
    prompt.includes('景仰') ||
    prompt.includes('涂鸦') ||
    prompt.includes('辩才');
  if (isFeedOrHarm) {
    const others = cands.filter((id) => id !== botId);
    const pool = others.length > 0 ? others : cands;
    const ranked = [...pool].sort((a, b) => {
      const pa = snap.players.find((p) => p.id === a);
      const pb = snap.players.find((p) => p.id === b);
      const ha = pa ? visibleHand(pa) : 5;
      const hb = pb ? visibleHand(pb) : 5;
      // 接近爆牌（≥16）的对手优先补刀；否则优先拖慢手牌最少的对手（下家加权）
      const scoreA = (ha >= 16 ? 100 + ha : 30 - ha) + (a === nextId ? 3 : 0);
      const scoreB = (hb >= 16 ? 100 + hb : 30 - hb) + (b === nextId ? 3 : 0);
      return scoreB - scoreA;
    });
    return { askId, targetPlayerId: ranked[0] };
  }

  // 5. 重铸全手牌（吉吉【了解】）：手牌很烂且自己可选则重铸自己，否则打乱手牌少的对手
  if (prompt.includes('了解') || prompt.includes('重铸其所有手牌')) {
    if (cands.includes(botId) && sit.myHandCount >= 5 && sit.myMoves >= 4) {
      return { askId, targetPlayerId: botId };
    }
    const others = cands.filter((id) => id !== botId);
    const pool = others.length > 0 ? others : cands;
    const ranked = [...pool].sort((a, b) => {
      const pa = snap.players.find((p) => p.id === a);
      const pb = snap.players.find((p) => p.id === b);
      return (pa ? visibleHand(pa) : 99) - (pb ? visibleHand(pb) : 99);
    });
    return { askId, targetPlayerId: ranked[0] };
  }

  // 5b. 神女【金玉良言】：优先选异性（含无性别/白板）令其同时摸 1 并拿走神女刚打出的牌；同优先级针对手牌最少的对手
  if (prompt.includes('金玉良言')) {
    const me = snap.players.find((p) => p.id === botId);
    const idn = (me?.roleState as { identity?: 'queen' | 'king' | null } | undefined)?.identity ?? 'queen';
    const isOpp = (pid: string): boolean => {
      const p = snap.players.find((x) => x.id === pid);
      const g = p ? getRoleMeta(p.roleId)?.gender : undefined;
      if (!g || g === 'none' || g === 'custom') return true;
      return idn === 'queen' ? g !== 'female' : g !== 'male';
    };
    const ranked = [...cands].sort((a, b) => {
      const oa = isOpp(a) ? 0 : 1;
      const ob = isOpp(b) ? 0 : 1;
      if (oa !== ob) return oa - ob;
      const pa = snap.players.find((p) => p.id === a);
      const pb = snap.players.find((p) => p.id === b);
      return (pa ? visibleHand(pa) : 99) - (pb ? visibleHand(pb) : 99);
    });
    return { askId, targetPlayerId: ranked[0] };
  }

  // 6. 常规控制/限制/淘汰/封技/盲抽（抽你/见习/锁喉/踢出/两面/传道/窃笑/好问等）：
  //    优先针对手牌最少的对手（同手牌优先下家），排除自己
  const others = cands.filter((id) => id !== botId);
  const pool = others.length > 0 ? others : cands;
  const ranked = [...pool].sort((a, b) => {
    const pa = snap.players.find((p) => p.id === a);
    const pb = snap.players.find((p) => p.id === b);
    const ha = pa ? visibleHand(pa) : 99;
    const hb = pb ? visibleHand(pb) : 99;
    if (ha !== hb) return ha - hb;
    return (a === nextId ? -1 : 0) - (b === nextId ? -1 : 0);
  });
  return { askId, targetPlayerId: ranked[0] };
}

/** 结合提示语义为 choice 询问选出更合理的选项 */
function pickSmartChoice(ask: SkillAsk, snap: GameSnapshot, sit: BotSituation): AskAnswer {
  const askId = ask.askId!;
  const rawOpts = ask.options ?? [];
  const opts = rawOpts.filter((o) => !DECLINE_WORDS.some((w) => o.includes(w)));
  if (opts.length === 0) return { askId, choice: 'decline' };

  const prompt = ask.prompt ?? '';

  // 1. 组长【处分】：对手手牌 ≤ 3 优先休学控场，否则检讨令其摸 2
  if (prompt.includes('处分')) {
    const xiuXue = opts.find((o) => o.includes('休学'));
    const jianTao = opts.find((o) => o.includes('检讨'));
    const owner = snap.players.find((p) => p.id === snap.tableOwnerId);
    if (xiuXue && owner && visibleHand(owner) <= 3) return { askId, choice: xiuXue };
    if (jianTao) return { askId, choice: jianTao };
  }

  // 2. 神阿毛【不屈】/ 煞蔱【直播】/ 谋小花【鬼才】：弃牌 vs 令对方摸牌
  const drawOppOpt = opts.find((o) => o.includes('对方摸') || o.includes('令其摸') || o.includes('摸 2') || o.includes('摸两张'));
  const discardSelfOpt = opts.find((o) => o.includes('弃置') || o.includes('交'));
  if (drawOppOpt && discardSelfOpt) {
    if (sit.handPressure >= 0.55 && !sit.urgentThreat) return { askId, choice: discardSelfOpt };
    return { askId, choice: drawOppOpt };
  }

  // 3. 摸 N 张选择（障目/神秘/博学/温柔）：按手牌压力动态挑张数
  const drawNumOpts = opts
    .map((o) => {
      const m = /(\d+)/.exec(o);
      return m ? { o, n: Number(m[1]) } : null;
    })
    .filter((x): x is { o: string; n: number } => x !== null);
  if (drawNumOpts.length === opts.length && (prompt.includes('摸') || prompt.includes('初始手牌') || prompt.includes('温柔'))) {
    drawNumOpts.sort((a, b) => a.n - b.n);
    if (sit.handPressure >= 0.65 || sit.aboutToWin) return { askId, choice: drawNumOpts[0]!.o };
    if (sit.myHandCount <= 3) return { askId, choice: drawNumOpts[drawNumOpts.length - 1]!.o };
    return { askId, choice: drawNumOpts[Math.floor(drawNumOpts.length / 2)]!.o };
  }

  // 4. 乐山【大佛】二选一：保牌权摸 2 vs 交牌权
  if (prompt.includes('保牌权') || opts.some((o) => o.includes('保牌权'))) {
    const keep = opts.find((o) => o.includes('保牌权') || o.includes('摸 2'));
    const give = opts.find((o) => o.includes('交给') || o.includes('牌权'));
    if (sit.handPressure >= 0.7 && give) return { askId, choice: give };
    if (keep) return { askId, choice: keep };
  }

  // 5. 兰登伯爵【插队】：手牌较多且快爆时选换位，否则摸 1 攒牌+插队
  if (prompt.includes('插队') && opts.some((o) => o.includes('摸'))) {
    const move = opts.find((o) => o.includes('更换'));
    const draw = opts.find((o) => o.includes('摸'));
    if (sit.handPressure >= 0.6 && move) return { askId, choice: move };
    if (draw) return { askId, choice: draw };
  }

  // 6. 烟雾（要得起 / 要不起）：按真实是否能管上决策
  if (opts.some((o) => o.includes('要得起')) && opts.some((o) => o.includes('要不起'))) {
    const yesOpt = opts.find((o) => o.includes('要得起'))!;
    const noOpt = opts.find((o) => o.includes('要不起'))!;
    return { askId, choice: sit.canBeatNormally ? yesOpt : noOpt };
  }

  // 7. 乐山【黑肘】：对手手牌少优先禁出摸 2，手牌健康可考虑拿牌权
  if (prompt.includes('黑肘')) {
    const banOpt = opts.find((o) => o.includes('不能再出牌') || o.includes('摸 2'));
    const takeOpt = opts.find((o) => o.includes('视作你打出'));
    if (sit.urgentThreat && banOpt) return { askId, choice: banOpt };
    if (sit.handPressure < 0.6 && takeOpt) return { askId, choice: takeOpt };
    if (banOpt) return { askId, choice: banOpt };
  }

  // 8. 神女【金玉良言】开局选身份：统计场上其余玩家性别，挑「异性」更多的身份
  if (prompt.includes('金玉良言') && opts.some((o) => o.includes('女王'))) {
    let females = 0;
    let males = 0;
    for (const p of snap.players) {
      if (p.id === sit.me.id) continue;
      const g = getRoleMeta(p.roleId)?.gender;
      if (g === 'female') females++;
      else if (g === 'male') males++;
    }
    const wantKing = females > males;
    const pick = opts.find((o) => (wantKing ? o.includes('男王') : o.includes('女王')));
    if (pick) return { askId, choice: pick };
  }

  // 9. 神女【金玉良言】同性二选一：刚打出 ≥2 张牌时塞给对手牌收益更大，否则令其摸 1 张牌
  if (prompt.includes('金玉良言') && opts.includes('令其摸 1 张牌') && opts.includes('令其拿走打出的牌')) {
    return { askId, choice: (snap.table?.length ?? 1) >= 2 ? '令其拿走打出的牌' : '令其摸 1 张牌' };
  }

  // 10. 神女【金科】选单牌点数：起牌选最小点数，跟牌优先选首个合法点数
  if (prompt.includes('金科')) {
    return { askId, choice: opts[0] };
  }

  return { askId, choice: opts[0] };
}

/** 分配面板（distribute）：处理数量分配（星劫/秋小姐）与逐张指定（公主/党委） */
function planDistribute(ask: SkillAsk, snap: GameSnapshot, sit: BotSituation, soloJoker: boolean): AskAnswer {
  const askId = ask.askId!;
  const cands = ask.targetCandidates ?? [];
  if (cands.length === 0) return { askId, choice: 'decline' };

  // 排序目标：优先给接近爆牌（≥16）或手牌最少（拖慢走牌）的对手
  const nextId = sit.nextOpp?.id ?? null;
  const rankedTargets = [...cands].sort((a, b) => {
    const pa = snap.players.find((p) => p.id === a);
    const pb = snap.players.find((p) => p.id === b);
    const ha = pa ? visibleHand(pa) : 5;
    const hb = pb ? visibleHand(pb) : 5;
    const scoreA = (ha >= 16 ? 100 + ha : 25 - ha) + (a === nextId ? 2 : 0);
    const scoreB = (hb >= 16 ? 100 + hb : 25 - hb) + (b === nextId ? 2 : 0);
    return scoreB - scoreA;
  });

  // 模式 A：assignCards（公主大风 / 党委博学）
  if (ask.assignCards) {
    const pool = ask.cards ?? [];
    if (ask.assignOptional) {
      // 党委博学：只换掉手里的低价值废牌（最多换 2 张）
      const weak = pickByWeight(pool, Math.min(2, pool.length), sit.rev, false);
      const distribution: Record<number, string> = {};
      weak.forEach((cid, i) => {
        distribution[cid] = rankedTargets[i % rankedTargets.length]!;
      });
      return { askId, cardIds: weak, distribution };
    }
    const need = Math.max(1, ask.min ?? ask.cardCount ?? 1);
    if (pool.length < need) return { askId, choice: 'decline' };
    const picked = pickLeastValuableCards(pool, sit.myHand, need, sit.rev, soloJoker, false);
    // 公主大风：全给 1 个人可多摸 3 张，按手牌压力决定集中给 1 人还是分散给多人
    const targetSpan = sit.handPressure >= 0.55 ? Math.min(need, rankedTargets.length) : 1;
    const distribution: Record<number, string> = {};
    picked.forEach((cid, i) => {
      distribution[cid] = rankedTargets[i % targetSpan]!;
    });
    return { askId, cardIds: picked, distribution };
  }

  // 模式 B：只定数量 allocation（星劫水题 / 秋小姐共舞余数）
  const total = Math.max(0, ask.cardCount ?? 0);
  const allocation: Record<string, number> = {};
  for (const id of cands) allocation[id] = 0;
  for (let i = 0; i < total; i++) {
    const tid = rankedTargets[i % rankedTargets.length]!;
    allocation[tid] = (allocation[tid] ?? 0) + 1;
  }
  return { askId, allocation };
}

/** 为人机规划对当前技能询问的应答；不合条件或负收益时主动 decline */
export function planBotAskAnswer(
  ask: SkillAsk,
  snap: GameSnapshot,
  botId: string,
  soloJoker: boolean,
): AskAnswer {
  const askId = ask.askId!;
  const sit = analyzeBotSituation(snap, botId, soloJoker);
  const myHand = sit?.myHand ?? snap.players.find((p) => p.id === botId)?.hand ?? [];
  const rev = snap.orderReversed;
  const allowDecline = ask.declineAllowed !== false;
  const prompt = ask.prompt ?? '';

  // 重试提示：说明上次作答不合法，能弃权直接弃权防止死循环
  if (allowDecline && RETRY_WORDS.some((w) => prompt.includes(w))) {
    return { askId, choice: 'decline' };
  }

  switch (ask.kind) {
    case 'confirm': {
      if (!sit) return { askId, choice: allowDecline ? 'decline' : 'yes' };
      if (!allowDecline) return { askId, choice: 'yes' };
      return { askId, choice: decideConfirm(prompt, snap, sit) };
    }

    case 'choice': {
      if (!sit) {
        const opts = (ask.options ?? []).filter((o) => !DECLINE_WORDS.some((w) => o.includes(w)));
        return opts.length > 0 ? { askId, choice: opts[0] } : { askId, choice: 'decline' };
      }
      return pickSmartChoice(ask, snap, sit);
    }

    case 'suit': {
      const opts = ask.options ?? [];
      if (opts.length === 0) return { askId, choice: 'decline' };
      // 老虎【司洁】/【值日】：借助 optionCardIds 精确避开含王选项
      if (ask.optionCardIds && (prompt.includes('司洁') || prompt.includes('值日'))) {
        if (prompt.includes('司洁') && sit && (sit.aboutToWin || sit.myMoves <= 1 || sit.deckCount === 0)) {
          return { askId, choice: 'decline' };
        }
        const handById = new Map(myHand.map((c) => [c.id, c]));
        const nonJoker = opts.filter((o) => {
          const ids = ask.optionCardIds?.[o] ?? [];
          return ids.length > 0 && ids.every((id) => {
            const c = handById.get(id);
            return c ? !isJoker(c) : true;
          });
        });
        if (nonJoker.length === 0) return { askId, choice: 'decline' };
        if (prompt.includes('值日')) {
          const ranked = [...nonJoker].sort(
            (a, b) => (ask.optionCardIds?.[b]?.length ?? 0) - (ask.optionCardIds?.[a]?.length ?? 0),
          );
          return { askId, choice: ranked[0] };
        }
        return { askId, choice: nonJoker[0] };
      }
      // 选自己手牌里出现最多的花色（单王转色方便自己续牌；判定声明也一致；支持老刘【阴阳】阳/阴选项）
      const counts = new Map<string, number>();
      const isYyOpts = opts.some((o) => o.includes('阳') || o.includes('阴'));
      for (const c of myHand) {
        if (isYyOpts) {
          const isYang = yinYangSuit(c) === 1;
          for (const o of opts) {
            if ((isYang && o.includes('阳')) || (!isYang && o.includes('阴'))) {
              counts.set(o, (counts.get(o) ?? 0) + 1);
            }
          }
          continue;
        }
        if (isJoker(c)) continue;
        const sym = SUITS[c.suit];
        if (sym) counts.set(sym, (counts.get(sym) ?? 0) + 1);
      }
      let best = opts[0]!;
      let bestCnt = -1;
      for (const o of opts) {
        const cnt = counts.get(o) ?? 0;
        if (cnt > bestCnt) {
          bestCnt = cnt;
          best = o;
        }
      }
      return { askId, choice: best };
    }

    case 'pickTarget': {
      if (!sit) {
        const cands = ask.targetCandidates ?? [];
        return cands.length > 0 ? { askId, targetPlayerId: cands[0] } : { askId, choice: 'decline' };
      }
      return pickSmartTarget(ask, snap, sit, allowDecline);
    }

    case 'pickCards': {
      const pool = ask.cards ?? [];
      const min = Math.max(1, ask.min ?? 1);
      if (pool.length < min) return { askId, choice: 'decline' };

      if (ask.hidden) {
        return { askId, cardIds: pool.slice(0, min).map((c) => c.id) };
      }
      // 支枢【微面】第 1 步选明牌：必须合法且压过桌面，且留至少 2 张
      if (prompt.includes('明牌')) {
        const plays = listPlayable(pool, snap.table, defaultRules, rev, soloJoker, false);
        const valid = plays.find((p) => p.cards.length <= pool.length - 2);
        if (valid) return { askId, cardIds: valid.cards.map((c) => c.id) };
        return { askId, choice: 'decline' };
      }
      // 支枢【微面】第 2 步选暗牌：选 1 张最小非王牌（留至少 1 张）
      if (prompt.includes('暗牌')) {
        const nonJokers = pool.filter((c) => !isJoker(c));
        const src = nonJokers.length > 0 ? nonJokers : pool;
        return { askId, cardIds: pickByWeight(src, 1, rev, false) };
      }
      // 吐饼亮牌：选恰好能接上的合法组合
      if (prompt.includes('吐饼') && prompt.includes('亮')) {
        const plays = listPlayable(pool, snap.table, defaultRules, rev, soloJoker, false);
        if (plays.length > 0) return { askId, cardIds: plays[0]!.cards.map((c) => c.id) };
        return { askId, choice: 'decline' };
      }
      // 弃牌/交牌/倒置/扣置类：保护手牌结构（不拆炸弹/顺子/保留2与王）
      if (['弃', '交', '给', '换出', '倒置', '扣置'].some((w) => prompt.includes(w))) {
        return {
          askId,
          cardIds: pickLeastValuableCards(pool, myHand, min, rev, soloJoker, false),
        };
      }
      // 拿牌/大牌/获得/加入星枢类：选最能补强手牌的牌
      if (['大牌', '获得', '拿', '复制', '星枢', '加入', '自选'].some((w) => prompt.includes(w))) {
        return { askId, cardIds: pickMostValuableCards(pool, myHand, min, rev) };
      }
      const nonJokers = pool.filter((c) => !isJoker(c));
      const src = nonJokers.length >= min ? nonJokers : pool;
      return { askId, cardIds: pickLeastValuableCards(src, myHand, min, rev, soloJoker, false) };
    }

    case 'cutIn':
    case 'selfFollow':
    case 'proxyPlay': {
      if (!snap.table || myHand.length === 0) return { askId, choice: 'decline' };
      const me = snap.players.find((p) => p.id === botId);
      const role = getRole(me?.roleId ?? '');
      const effSolo = soloJoker || !!role?.soloJoker;
      const liu2 = !!role?.mystic;
      const plan = planBotTurn(viewFromSnapshot(snap, botId, { soloJoker: effSolo, liu2Exempt: liu2 }));
      const plays = plan.plays;
      if (plays.length === 0) return { askId, choice: 'decline' };

      // 若是可选插队/自接，但评估认为应该省牌（pass），主动放弃而非乱交炸弹或拆牌
      if (allowDecline && ask.kind !== 'proxyPlay' && plan.pass) {
        return { askId, choice: 'decline' };
      }

      if (ask.kind === 'cutIn' && role?.canCutIn) {
        const yy = !!snap.yinYangActive;
        const tableSuits = new Set<number>(snap.table.cards.flatMap((tc) => suitChoices(tc, yy)));
        const match = plays.find((combo) =>
          combo.cards.some((c) => suitChoices(c, yy).some((s) => tableSuits.has(s))),
        );
        if (!match) return { askId, choice: 'decline' };
        return { askId, choice: 'yes', cardIds: match.cards.map((c) => c.id) };
      }
      return { askId, choice: 'yes', cardIds: plays[0]!.cards.map((c) => c.id) };
    }

    case 'distribute': {
      if (!sit) return { askId, choice: 'decline' };
      return planDistribute(ask, snap, sit, soloJoker);
    }

    case 'order': {
      const cards = ask.cards ?? [];
      if (cards.length === 0) return { askId, choice: 'decline' };
      // 星枢排序：高价值牌（王/2/A）排前面先摸到
      const ordered = [...cards]
        .sort((a, b) => cardWeight(b, rev) - cardWeight(a, rev))
        .map((c) => c.id);
      return { askId, order: ordered };
    }

    case 'guess': {
      // 障目猜手牌数（1-20）：基于 askId 做确定性合理区间猜测（4~7，常见健康手牌数）
      let h = 2166136261;
      for (let i = 0; i < askId.length; i++) {
        h ^= askId.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      const guess = 4 + (Math.abs(h) % 4);
      return { askId, guess };
    }

    default:
      return { askId, choice: 'decline' };
  }
}

/**
 * 为候选主动技打分（> 0 才发动，≤ 0 主动跳过/保留）：
 * 综合手牌结构、剩余手数、牌堆余量、有效目标、对手威胁度与技能自身代价。
 */
export function scoreBotSkillAction(
  skillId: string,
  roleId: string,
  state: unknown,
  snap: GameSnapshot,
  sit: BotSituation,
): number {
  const {
    me,
    myHand,
    myHandCount,
    myMoves,
    handLimit,
    handPressure,
    deckCount,
    aboutToWin,
    targetableOpps,
    minOppHand,
    avgOppHand,
    nextOpp,
    urgentThreat,
    nextUrgent,
    canBeatNormally,
    hasCheapNormalFollow,
  } = sit;

  switch (skillId) {
    // 1. 神阿毛【AH！NO！】：常驻按钮平时点必报错，仅由 3.5s 报单事件自动触发，回合内绝不主动点
    case 'ah-no':
      return -100;

    // 2. 小花三主动技：严格校验触发前提，不瞎点浪费容错/限定技
    case 'bo-shi':
      return hasVisibleGeometricSeq(snap) ? 85 : -100;
    case 'bian-cai': {
      if (myHandCount > 0 && myHandCount % 7 === 0 && targetableOpps.length > 0) {
        return urgentThreat ? 70 : 45;
      }
      if (myHandCount > 0 && myHandCount % 3 === 0 && !aboutToWin && handPressure < 0.72 && deckCount > 0) {
        return myMoves >= 3 ? 35 : -10;
      }
      return -100;
    }
    case 'gui-cai': {
      // 整局仅 1 次：常规能便宜管上就留着；管不上且对手快赢或桌面是大牌型才开
      if (hasCheapNormalFollow && !urgentThreat) return -50;
      if (!canBeatNormally && (urgentThreat || (snap.table?.cards.length ?? 0) >= 2 || myHandCount <= 4)) {
        return 65;
      }
      return -20;
    }

    // 3. 关键限定技 / 全场重置类：即将走完或优势局绝不乱交
    case 'gong-wu': {
      if (aboutToWin || myHandCount <= minOppHand) return -80;
      if (urgentThreat && myHandCount >= 4) return 80;
      if (myHandCount >= avgOppHand + 3) return 55;
      return -30;
    }
    case 'shu-lue': {
      if (myHandCount >= 8 && myMoves >= 5) return 75;
      if (handPressure >= 0.55) return 60;
      return -50;
    }
    case 'bi-sheng': {
      if (aboutToWin) return -60;
      if (myHandCount <= 6 && myMoves <= 5) return 45;
      return -40;
    }
    case 'wang-zai': {
      if (aboutToWin || myHandCount <= 2) return -70;
      if (myHandCount + 1 >= handLimit) return -90;
      if (sit.maxOppHand >= 17) return 75; // 逼近上限补刀
      if (myMoves >= 4 || urgentThreat) return 50;
      return -15;
    }
    case 'zhi-hui': {
      if (aboutToWin || myHandCount <= 3) return -80;
      if (urgentThreat && myHandCount >= 5) return 70;
      if (nextOpp && myHandCount >= visibleHand(nextOpp) + 2) return 55;
      return -30;
    }
    case 'jiao-hua': {
      if (aboutToWin || targetableOpps.length === 0) return -80;
      const minTarget = Math.min(...targetableOpps.map(visibleHand));
      if (minTarget + 2 <= myHandCount || (minTarget <= 2 && myHandCount >= 4)) return 80;
      return -40;
    }
    case 'mi-hui': {
      const hasTeacher = targetableOpps.some((p) => getRoleMeta(p.roleId).faction === 'teachers');
      if (!hasTeacher || aboutToWin || myHandCount < 4 || urgentThreat) return -60;
      return 35;
    }

    // 4. 强控制 / 踢人 / 限制类：无有效目标不放，对手快赢时大幅加分
    case 'gun-chu-qu': {
      if (snap.yinYangActive) return -100;
      const suits = new Set(myHand.filter((c) => !isJoker(c)).map((c) => c.suit));
      if (suits.size < 3 || myHandCount < 4) return -100;
      return 95; // 满足 3 花色即可踢出 2 警告目标
    }
    case 'dang-an': {
      const archives = (state as { archives?: number } | undefined)?.archives ?? 0;
      if (archives < 4 || targetableOpps.length === 0) return -100;
      return urgentThreat ? 85 : 65;
    }
    case 'jian-xi': {
      if (targetableOpps.length === 0 || deckCount < 2 || handPressure >= 0.8 || aboutToWin) return -40;
      return urgentThreat || nextUrgent ? 75 : 35;
    }
    case 'fan-li-ju': {
      if (targetableOpps.length === 0 || deckCount < 2 || handPressure >= 0.72 || aboutToWin) return -40;
      return urgentThreat ? 50 : 20;
    }
    case 'chuan-dao': {
      if (targetableOpps.length === 0 || aboutToWin) return -50;
      return urgentThreat ? 70 : 40;
    }
    case 'biao-zhang': {
      if (targetableOpps.length === 0 || aboutToWin || myHandCount < 3) return -50;
      return urgentThreat ? 65 : 30;
    }
    case 'liao-jie': {
      const hasOpp3 = targetableOpps.some((p) => visibleHand(p) >= 3);
      if (myHandCount >= 6 && myMoves >= 5) return 55; // 自救重铸烂牌
      if (hasOpp3 && (urgentThreat || minOppHand === 3)) return 50;
      return -20; // 手牌健康且无急迫目标时保留次数
    }
    case 'mi-wu': {
      if (aboutToWin || myHandCount < 3 || deckCount < 1 || handPressure >= 0.85) return -40;
      return urgentThreat ? 55 : 25;
    }
    case 'qie-xiao': {
      // 纯视野信息技：只看手牌 ≤ 3 的威胁目标，常规局面不无意义连点
      if (aboutToWin || targetableOpps.length === 0) return -30;
      return urgentThreat ? 15 : -10;
    }
    case 'you-yao': {
      if (targetableOpps.length === 0 || aboutToWin || handPressure >= 0.78) return -30;
      return 45;
    }
    case 'xi-yu': {
      if (targetableOpps.length === 0 || aboutToWin || myHandCount < 2 || handPressure >= 0.8) return -30;
      return urgentThreat ? 55 : 35;
    }

    // 5. 牌型强化 / 出牌替代类：严防负收益发动
    case 'qie-tang':
    case 'mou-qie-tang': {
      const redCount = myHand.filter((c) => !isJoker(c) && cardColor(c) === 'red').length;
      const blackCount = myHand.filter((c) => !isJoker(c) && cardColor(c) === 'black').length;
      if (skillId === 'qie-tang' && (redCount < blackCount || blackCount === 0)) return -100;
      if (redCount >= blackCount && blackCount > 0) {
        if (hasCheapNormalFollow && !urgentThreat && blackCount === 1) return -25;
        return urgentThreat || blackCount >= 2 || !canBeatNormally ? 70 : 30;
      }
      // 谋·阿毛黑多红少：全场摸 1，仅当自己不接近上限且对手接近爆牌或想补牌时发动
      if (skillId === 'mou-qie-tang' && blackCount >= redCount) {
        if (aboutToWin || handPressure >= 0.75) return -50;
        return sit.maxOppHand >= 17 || myHandCount <= 3 ? 35 : -15;
      }
      return -30;
    }
    case 'sao-sao': {
      // 企鹅骚骚会取代出牌（视为过牌）：能便宜管上就绝不用，管不上且手牌有同花/同色 2 张才换
      if (hasCheapNormalFollow || aboutToWin || myHandCount < 3) return -60;
      const targetsWithHand = targetableOpps.filter((p) => visibleHand(p) >= 1);
      if (targetsWithHand.length === 0) return -80;
      const redN = myHand.filter((c) => !isJoker(c) && cardColor(c) === 'red').length;
      const blackN = myHand.filter((c) => !isJoker(c) && cardColor(c) === 'black').length;
      if (redN < 2 && blackN < 2) return -100;
      return !canBeatNormally ? 45 : -15;
    }
    case 'mou-sao-sao': {
      const targetsWithHand = targetableOpps.filter((p) => visibleHand(p) >= 1);
      if (targetsWithHand.length === 0 || aboutToWin || myHandCount < 4) return -40;
      return 40;
    }
    case 'huang-quan': {
      // 烟·杰杰皇权：必须持有 J/Q/K/A 且不能收尾（至少留 1 张）
      const hasJqka = myHand.some((c) => !isJoker(c) && c.rank >= 11 && c.rank <= 14);
      if (!hasJqka || myHandCount < 2) return -100;
      if (hasCheapNormalFollow && !urgentThreat) return -35;
      return !canBeatNormally || urgentThreat ? 70 : 20;
    }
    case 'yan-wu': {
      if (aboutToWin || handPressure >= 0.8) return -50;
      return !canBeatNormally || myMoves >= 3 ? 40 : -10;
    }
    case 'lou-lan': {
      if (handPressure >= 0.65 || deckCount < 2) return -60;
      return urgentThreat || myHandCount <= 4 ? 50 : -10;
    }
    case 'mian-long': {
      if (aboutToWin || urgentThreat || myHandCount < 5) return -60;
      return 30;
    }
    case 'chu-shi': {
      const myHouse = snap.sleepHouses?.find((h) => h.playerId === me.id)?.cards.length ?? 0;
      const isAsleep = snap.asleepIds?.includes(me.id) ?? false;
      if (isAsleep) return myHouse >= 5 && (urgentThreat || myHouse >= 6) ? 65 : -20;
      // 醒着替换会跳过出牌：手牌烂且无紧迫威胁才换
      if (aboutToWin || urgentThreat || myMoves <= 2 || myHouse === 0) return -50;
      return 20;
    }
    case 'ren-de': {
      if (aboutToWin || myMoves <= 2 || deckCount < 2 || myHandCount <= 3) return -50;
      return myMoves >= 4 ? 35 : -10;
    }
    case 'zu-zhi': {
      if (roleId === 'da-zu') {
        // 大祖【阻滞·自判】：自己角色牌上有红桃或大王绝对别自杀！
        const myBoard = snap.boardCards?.find((b) => b.playerId === me.id && b.zone === 'da-zu')?.cards ?? [];
        if (myBoard.length === 0) return -100;
        const hasDanger = !snap.yinYangActive && myBoard.some((c) => c.suit === 1 || c.rank === 17);
        if (hasDanger) return -100;
        if (myHandCount + myBoard.length - 1 >= handLimit) return -80;
        return myHandCount <= 4 && myBoard.length >= 2 ? 25 : -20;
      }
      if (roleId === 'xiao-zu') {
        // 小祖【阻止·同花替换】：必须有同花色手牌可换
        const myBoard = snap.boardCards?.find((b) => b.playerId === me.id && b.zone === 'xiao-zu')?.cards ?? [];
        if (myBoard.length === 0) return -100;
        const boardSuits = new Set(myBoard.filter((c) => !isJoker(c)).map((c) => c.suit));
        const hasMatch = myHand.some((c) => !isJoker(c) && boardSuits.has(c.suit));
        if (!hasMatch || aboutToWin) return -60;
        return 25;
      }
      return -20;
    }
    case 'fan-wen': {
      return aboutToWin ? -30 : 45;
    }
    case 'wei-mian': {
      if (myHandCount < 4 || snap.table === null || aboutToWin) return -50;
      const plays = listPlayable(myHand, snap.table, defaultRules, sit.rev, false, false);
      const valid = plays.some((p) => p.cards.length <= myHandCount - 2);
      if (!valid) return -100;
      return urgentThreat || myMoves >= 3 ? 40 : -10;
    }
    case 'chi-bai': {
      const zhuoCount = snap.zhuoMarks?.find((z) => z.playerId === me.id)?.cards.length ?? 0;
      if (zhuoCount < 3) return -100;
      return 60;
    }
    case 'wu-ming':
    case 'zhui-si': {
      if (hasCheapNormalFollow && !urgentThreat) return -30;
      return !canBeatNormally || urgentThreat ? 50 : -10;
    }
    case 'min-gan': {
      if (hasCheapNormalFollow && !urgentThreat) return -35;
      if (handPressure >= 0.75) return -60;
      return !canBeatNormally || urgentThreat ? 45 : -15;
    }
    case 'jin-ke': {
      const hasTwo = myHand.some((c) => c.rank === RANK_2);
      if (!hasTwo) return -100;
      // 只剩 1 张 2（常规留 2 不能收尾）→ 必发动金科直接获胜！
      if (myHandCount === 1) return 120;
      if (snap.table && snap.table.type !== 'single') return -100;
      if (!canBeatNormally) return 45;
      return -15;
    }
    case 'de-yu': {
      const hasActive = !!(state as { hasActiveDeYu?: boolean } | undefined)?.hasActiveDeYu;
      // 场上已有【德育】陷阱时不主动乱收回
      if (hasActive) return -50;
      if (aboutToWin || handPressure >= 0.7 || targetableOpps.length === 0 || deckCount === 0) return -60;
      return 38;
    }
    case 'guai-qi': {
      const yyState = snap.roundYinYang;
      if (!yyState || yyState === 'none') return -100;
      if (yyState === 'mixed') return 55;
      if (yyState === 'pureYang') {
        if (myHandCount <= 1 || sit.aliveOpps.some((o) => o.handCount >= 0 && o.handCount <= 1)) return -100;
        return 42;
      }
      if (targetableOpps.length === 0) return -100;
      return 48;
    }
    case 'jian-jiao':
      // 苗条尖叫收回按钮一般 hidden，不主动乱收
      return -50;

    default:
      // 未知新角色主动技：若自身快赢则跳过，否则保守小正分（仅在确实有需要时尝试）
      return aboutToWin ? -20 : 10;
  }
}

/** 挑选人机当前净收益最高的主动技 id（无正收益技能时返回 null，主动跳过保留） */
export function pickBotSkillAction(
  snap: GameSnapshot,
  botId: string,
  triedSkillIds: ReadonlySet<string>,
): string | null {
  const me = snap.players.find((p) => p.id === botId);
  if (!me || me.eliminated) return null;
  if (
    snap.skillsLostIds.includes(botId) ||
    snap.sealedSkillIds?.includes(botId) ||
    snap.roundSkillsDisabledIds?.includes(botId)
  ) {
    return null;
  }
  if ((snap.globalSkillsDisabledRounds ?? 0) > 0) return null;

  const sit = analyzeBotSituation(snap, botId);
  if (!sit) return null;

  const myTurn = snap.turnPlayerId === botId;
  const isLeader = snap.roundLeaderId === botId;
  const playerCount = snap.players.length;

  const candidates: { roleId: string; state: unknown }[] = [{ roleId: me.roleId, state: me.roleState }];
  for (const cr of snap.copiedRoles ?? []) {
    const src = snap.players.find((p) => p.id === cr.sourcePlayerId);
    candidates.push({ roleId: cr.roleId, state: src?.roleState });
  }

  let bestSkillId: string | null = null;
  let bestScore = 0; // 严格 > 0 才发动；≤ 0 主动跳过保留

  for (const cand of candidates) {
    const role = getRole(cand.roleId);
    if (!role?.skillActions) continue;
    for (const a of role.skillActions) {
      if (a.hidden) continue;
      if (triedSkillIds.has(a.skillId)) continue;
      if (a.visible && !a.visible(cand.state, playerCount)) continue;
      const skillDef = role.skills.find((s) => s.id === a.skillId);
      const remFn = a.remaining ?? skillDef?.remaining;
      if (remFn && remFn(cand.state, playerCount) === 0) continue;
      if (me.skillRemaining && me.skillRemaining[a.skillId] === 0) continue;
      if (!a.anyTime && !myTurn) continue;
      if (a.onlyWhenLeader && !isLeader) continue;
      if (a.when === 'leading' && !(myTurn && snap.table === null)) continue;
      if (a.when === 'following' && !(myTurn && snap.table !== null)) continue;

      const score = scoreBotSkillAction(a.skillId, cand.roleId, cand.state, snap, sit);
      if (score > bestScore) {
        bestScore = score;
        bestSkillId = a.skillId;
      }
    }
  }
  return bestSkillId;
}
