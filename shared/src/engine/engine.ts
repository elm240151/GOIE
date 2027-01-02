// 游戏引擎：状态机 + 回合/轮循环 + 角色钩子分发 + 事件。
// 原则：
// - 服务端权威，客户端只渲染
// - 所有随机走注入 RNG（可复现）
// - 技能优先：每个判定点 = 基础规则校验 → 角色钩子覆写（allowAnyway 放行 / ok:false 否决）
// - 角色只能通过 EngineFacade + ActionMods 有界改牌，无法破坏引擎不变量
// - 技能询问：钩子可返回 ask 挂起动作，服务端询问玩家后 resolveAsk 重跑提问钩子（钩子须纯：返回 ask 前不得改状态）
import { JOKER_BIG, RANK_2, RANK_3, RANK_A, SUITS, cardColor, cardLabel, isJoker, isRank, jokerSuits, pointValue, rankLabel, suitChoices, suitDisplayName, tigerZhiRiGiveOptions, yinYangSuit, type Card, type CardRank, type Rank } from '../cards';
import { type RuleConfig } from '../config';
import { canBeat, canDdzBeat, canMake24, canSingleBeatPair, cardMatchesUnoForcedSuit, comboKey, elmySplitResponseCombo, exactFollows, findOneElmySplitCombo, findOneGuiCaiCombo, findOneMouXiaoHuaMod13Combo, guiCaiResponseCombo, isExactFollow, isExactSameCombo, isInOrderResponse, isUnoSingleBeat, listPlayable, listPlayableDdz, matchGuiCaiDivisorMultiple, mouXiaoHuaMod13Combo, mouXiaoHuaPoint, ouYaCovers, parseCombo, parseDdzCombo, relabelCombo, straightAsBombCombo, validateFlipResponse, yaoWuCovers, type Combo } from './combos';
import { buildDeck, shuffle } from './deck';
import { type GameEvent, type GameEventData } from './events';
import { type Rng } from './rng';
import { type BelieverMeta, type GameSnapshot } from './snapshot';
import { SkillUsageTracker, type UsageBucket } from './usageTracker';
import { ASK_TIMEOUT, USAGE_SCOPE } from '../roles/skillTiming';
import {
  type ActionMods,
  type AskAnswer,
  type DevCardSpec,
  type EngineFacade,
  type GrantedSkillKey,
  type HeldGroup,
  type HookContext,
  type HookResult,
  type PlayerView,
  type RoleDef,
  type RoleHooks,
  type RoleRegistry,
  type SkillActionRequest,
  type SkillAsk,
  type SkillOriginMeta,
  type SkillUsageLimit,
  type TargetQueryOpts,
} from '../roles/types';

export interface EnginePlayer {
  id: string;
  name: string;
  roleId: string;
  /** 信徒（莺酱）：召唤出的信徒座位元信息 */
  believer?: BelieverMeta;
}

export interface EngineOptions {
  rng: Rng;
  startPlayerId: string;
  roles: RoleRegistry;
  /** 跨局累计分（新局在其上累加） */
  scores?: Record<string, number>;
  /** 测试用：直接指定手牌（跳过发牌），剩余牌进牌堆 */
  handsOverride?: Record<string, Card[]>;
  /** 自定义摸牌（Elm 开发者账号）：开局即开启换牌询问的玩家 id */
  devDrawPlayerIds?: string[];
}

export type ActionResult =
  | { ok: true; events: GameEvent[]; suspended?: boolean; pendingAsk?: SkillAsk }
  | { ok: false; reason: string };

type Phase = 'dealing' | 'playing' | 'finished';

/** 空集常量：没有「视作王」技能时反复 new Set() 没必要 */
const EMPTY_WILD: ReadonlySet<number> = new Set<number>();

interface HookEntry {
  playerId: string;
  role: RoleDef;
  priority: number;
  hook: (...args: never[]) => HookResult | void;
  /** 共享状态所有者（如屿昕【两面】复制老师技能时指向原老师 playerId） */
  stateOwnerId?: string;
  /** 授予技能独立状态键（裸阳【炽白】获得的技能使用独立状态） */
  grantedStateKey?: string;
}

type HookOutcome =
  | { vetoed: false; result?: { ok: true; modify?: ActionMods; allowAnyway?: boolean; ask?: SkillAsk } }
  | { vetoed: true; reason: string };

interface PendingAsk {
  ask: SkillAsk;
  /** 被询问的玩家 */
  playerId: string;
  /** 内部调度标签：'hook' = 重跑提问钩子；'cutIn' = 插队；'pancake' = 吐饼多阶段；'proxyPlay' = 讲题代打；
   *  'engine' = 引擎级询问（神秘初始手牌/摸牌 1-2 选择），不走钩子重跑 */
  kind: 'hook' | 'cutIn' | 'pancake' | 'proxyPlay' | 'engine';
  entry: HookEntry | null;
  hookName: keyof RoleHooks | null;
  args: unknown[];
  /** 恢复执行（带答案重跑钩子后的续跑逻辑） */
  resume: (outcome: HookOutcome) => void;
  /** kind='engine' 时的答复处理（直接拿 AskAnswer，不经钩子） */
  onResolve?: (answer: AskAnswer) => void;
  /** 同步投票（巨渊【暂信】/ 谋·雪灾【巨石】）：玩家 → 选项 */
  votes?: Map<string, string>;
  /** 同步投票：还没投的玩家（票齐即结算） */
  pendingVoters?: string[];
  /** 同步投票：票齐后的结算（拿最终票型） */
  onVotes?: (votes: Map<string, string>) => void;
  /** 盲抽（hidden pickCards）：虚拟负数 token → 真实 card.id 映射，防止抓包反推牌面 */
  hiddenTokenMap?: Map<number, number>;
}

export class GameEngine {
  private readonly cfg: RuleConfig;
  private readonly players: EnginePlayer[];
  /** 开局真实玩家人数（排除动态召唤的信徒，用于记分/阿摩发牌/技能次数） */
  private readonly realPlayerCount: number;
  private believerSeq = 0;
  private readonly roles: RoleRegistry;
  private readonly rng: Rng;
  private readonly startPlayerId: string;
  private readonly handsOverride?: Record<string, Card[]>;

  private phase: Phase = 'dealing';
  private hands = new Map<string, Card[]>();
  private deck: Card[] = [];
  private discarded: Card[] = [];
  private tableCombo: Combo | null = null;
  /** 当前桌面一手牌的逻辑原始牌面快照（密贱/猜想/灼痕/阻滞抽走实体牌后仍保留供花色/点数/吃饼判定，物理弃置仍以 tableCombo.cards 为准） */
  private tableLogicalCards: Card[] = [];
  private tableLogicalResolved: Combo['resolved'] = [];
  /** 当前桌面一手牌是谁出的（无名插队的受害者、巨石驱逐的对象；归属可被技能改写） */
  private tableOwnerId = '';
  /** 明置桌旁的边牌（再问补打等：随当前一手牌一起进弃牌堆，公开） */
  private tableSide: Card[] = [];
  /** 端庄（轴承）翻面：桌旁展示的翻面牌 id（渲染为牌背；随当前一手牌一起进弃牌堆） */
  private tableSideHidden: number[] = [];
  /** 弃牌暂存区（2026-10-06 用户规则）：本回合（轮）内公开弃置的牌，全场可见；轮末随桌面牌一起进弃牌堆 */
  private stagedDiscards: { playerId: string; cards: Card[] }[] = [];
  /** 本回合已离开桌面/暂存区的实体牌 id → 去向提示（客户端隐藏实体牌面，仅保留原牌文字提示） */
  private tableRemovedCards = new Map<number, string>();
  /** 响应限制（抽你）：当前桌面一手牌只能由该玩家响应；null = 无限制 */
  private tableResponderRestrict: string | null = null;
  /** 上一手被压的玩家（无名普通响应加牌的对象；新一轮起牌时重置） */
  private prevTableOwnerId: string | null = null;
  /** 上一手被压的牌的花色集合（无名加牌：响应牌与被压牌同花色即触发，X = 同花色响应牌点数总和） */
  private prevTableSuits: Set<number> = new Set();
  /** 上一手被压的牌型（楠王回味：与当前手牌型计算点数总和差；起牌时 null） */
  private prevTableCombo: Combo | null = null;
  private turnPlayerId: string | null = null;
  private roundLeaderId = '';
  /** 强权（祥瑞）：下一轮起牌权被强制改到该玩家；轮末结算时消费一次 */
  private forcedLeaderId: string | null = null;
  private forcedLeaderMeta: SkillOriginMeta | null = null;
  private passCount = 0;
  /** 本手已过牌（或 endTurn）的玩家集合，供楼兰/走读末位响应调度使用 */
  private passedThisTable = new Set<string>();
  /** 通用【走读】状态表：支持多人同时处于走读、定时轮数/永久常驻、下回合待生效与本轮结束退出 */
  private zouduState = new Map<
    string,
    {
      active: boolean;
      roundsLeft: number;
      permanent: boolean;
      pendingRounds: number;
      pendingPermanent: boolean;
      exitAfterRound: boolean;
    }
  >();
  /** 本手由走读玩家完成响应：待结算【走读】二段弃 1 令对方摸 1 询问 */
  private zouduResponsePending: { responderId: string; victimId: string | null } | null = null;
  /** 本手由走读玩家完成响应：结算完毕后立刻结束本轮（不允许其余人继续响应） */
  private zouduEndRound = false;
  /** 走读柱【跋涉】：本手牌临时允许一次自接 */
  private tempSelfFollow: { playerId: string; prompt?: string } | null = null;
  /** 走读无名【只身】：本回合依照常规规则打出响应牌的总次数（不含起牌领出、不含技能出牌） */
  private roundNormalResponseCountVal = 0;
  /** 谋·小花【鬼才】：本回合一切接牌响应总次数（不含起牌领出，含正常接牌、技能接牌与吃饼） */
  private roundTotalResponseCountVal = 0;
  /** 老虎【司洁】：本回合内是否发生过非规则接牌（2/倒序 3 与常规炸弹属于规则接牌，不计入） */
  private roundNonStandardResponseVal = false;
  /** 老虎【司洁】：本回合内是否有角色因技能摸牌（不含发牌、常规摸牌阶段与纯重铸；含【值日】代摸） */
  private roundSkillDrawOccurredVal = false;
  /** 老刘【怪气】：本回合截至目前已打出含阳（红）/阴（黑）属性的牌（仅计打出的牌，不含判定牌与神女无花色牌） */
  private roundPlayedHasYang = false;
  private roundPlayedHasYin = false;
  /** 老虎【值日】：本回合已消耗【值日】的玩家集合（放弃或障目猜错不计入，轮末新轮重置） */
  private zhiRiUsedRound = new Set<string>();
  /** 老虎【值日】：拒绝/障目失败后正常补摸时绕过拦截防重入 */
  private inZhiRiBypass = false;
  /** 老虎【值日】：待处理的技能额外摸牌 / 判定牌摸回拦截队列 */
  private pendingZhiRiDraws: {
    targetId: string;
    count: number;
    sourcePlayerId: string | null;
    revealedCards?: Card[];
    exemptHandLimit?: boolean;
    onOriginalDrawn?: (cards: Card[]) => void;
    onSettled?: (originalDrew: number) => void;
  }[] = [];
  /** 老虎【值日】：当前询问挂起中的待交接判定牌（终局兜底弃置保 162/216 牌守恒） */
  private zhiRiActiveCards: Card[] = [];
  /** 谋·小花【辩才】：当前是否处于轮末摸牌阶段（摸牌阶段不触发辩才） */
  private inRoundEndDraw = false;
  /** 谋·小花【辩才】：拒绝辩才后正常补摸时绕过拦截防重入 */
  private inBianCaiBypass = false;
  /** 谋·小花【辩才】：待处理的非摸牌阶段摸牌队列 */
  private pendingBianCaiDraws: { playerId: string; count: number; sourcePlayerId: string | null }[] = [];
  /** 谋·小花【辩才】：私看摸出的 5 张临时池（仅本人可见，结算完必清空保 162 牌守恒） */
  private bianCaiPool: Card[] = [];
  /** 谋·小花【辩才】：已凑成 24 点剔除待交还或弃置的临时牌（终局兜底弃置保守恒） */
  private bianCaiRemoved: Card[] = [];
  /** 本手牌已拒绝插队的玩家集合（多角色均可插队时按顺位依次级联询问） */
  private cutInDeclinedThisTable = new Set<string>();
  /** 走读无名【只身】：某玩家每次出牌的最少总张数限制（>0 生效） */
  private minPlayCardCount = new Map<string, number>();
  /** 虚拟王牌（走读无名「独」作王）自增负数 id，离桌自动消散，严守 162 牌守恒 */
  private virtualCardSeq = 1000;
  /** 楼兰（公主）诅咒：他始终最后一个接牌——转到他时先跳过，等别人都过完再交给他 */
  private deferredResponderId: string | null = null;
  /** 本轮延迟接牌者是否已经轮过一次（每次有人出新牌就复位） */
  private deferConsumed = false;
  /** 楼兰（公主）诅咒：是否在本轮接上后立刻收轮（2026-12-23 公主削弱后默认为 false；留供【走读】状态复用） */
  private deferEndsRound = false;
  private deferRoundEnd = false;
  /** round:ended 的 byDeferred 标记（轮末结算可能被神秘等挂起，留到真正广播时用） */
  private roundEndByDeferred = false;
  /** round:ended 的 byRuChi 标记（如痴瞬间收轮，客户端/人机据此留出视觉缓冲） */
  private roundEndByRuChi = false;
  /** 回合（轮）序号：每次新回合开始（正常收轮、巨石夺权、约等收回起牌手等）单调递增 */
  private roundSeq = 0;
  /** 本次出牌打光了手牌（亡语可能把他救回来）——没判胜就立即收轮，不再给别人响应机会
   *  （2026-12-08 用户定稿：亡语触发时「该回合已经算结束了），直接进下一轮摸牌） */
  private finishingThisPlay = false;
  private roundLastPlayerId: string | null = null;
  private winnerId: string | null = null;
  private scores: Record<string, number>;
  private scoreDeltas: Record<string, number> = {};
  private roleStates = new Map<string, unknown>();
  private pendingMods = new Map<string, ActionMods>();
  private forcedPass = new Set<string>();
  /** 红楼梦（地坛）/ 休学（组长）：本轮不得出牌的玩家（轮末生效、下轮结束清除） */
  private activeBan = new Set<string>();
  private activeBanMeta = new Map<string, SkillOriginMeta>();
  /** 红楼梦（地坛）/ 休学（组长）：本轮判定成功、下一轮生效的诅咒（被诅咒者 → 取而代之的诅咒者） */
  private pendingBan = new Map<string, string>();
  private pendingBanMeta = new Map<string, SkillOriginMeta>();
  /** 见习（陈正）：本回合罚站不得出牌的玩家——出牌被拒、不能被技能选为目标；自己的技能仍可用（回合结束清除） */
  private roundBanned = new Set<string>();
  private roundBannedMeta = new Map<string, SkillOriginMeta>();
  /** 锁喉（南丁格尔）/ 滚出去（古董）/ 黑肘（乐山）：本回合仅不得出牌的玩家（不免疫别人技能；新轮开始前清除） */
  private roundPlayOnlyBan = new Set<string>();
  private roundPlayOnlyBanMeta = new Map<string, SkillOriginMeta>();
  /** 滚出去（古董）：本回合失去所有技能的玩家（跳过被动钩子、拒绝主动技；新轮开始前清除） */
  private roundSkillsDisabled = new Set<string>();
  private roundSkillsDisabledMeta = new Map<string, SkillOriginMeta>();
  private petrifiedMeta = new Map<string, SkillOriginMeta>();
  private skillsLostMeta = new Map<string, SkillOriginMeta>();
  /** 跪（古董）：本轮已使用过自由插队的玩家（每轮限一次，放弃不消耗） */
  private freeCutInUsedRound = new Set<string>();
  /** 跪（古董）：本轮选择「本轮不再问」的玩家（仅交互降噪，轮末清空） */
  private freeCutInSkippedRound = new Set<string>();
  /** 本轮即将起牌的玩家（finishRoundEnd 跑 onRoundStart 期间供锁喉等技能读取） */
  private pendingRoundLeaderId: string | null = null;
  private pendingEvents: GameEvent[] = [];
  private seq = 0;
  private startRoundDepth = 0;
  private askSeq = 0;
  /** 已淘汰玩家（座位保留但跳过；手牌进弃牌堆、记 −1） */
  private eliminated = new Set<string>();
  /** 翻牌展示区（角色技能必须清空，动作结束断言） */
  private revealedPool: Card[] = [];
  /** 本回合判定牌豁免数（黑脸）；prev = 上一轮遗留 */
  private handLimitExempt = new Map<string, number>();
  private handLimitExemptPrev = new Map<string, number>();
  /** 桌面是否插队打出（无名） */
  private lastPlayWasCutIn = false;
  /** 答疑改点（修勾）：当前桌面一手牌的判定点数被改写（牌型不变；换桌/新一轮时清除） */
  private tableRankNote: { rank: number } | null = null;
  /** 插队后续处理模式与受害者 */
  private aftermathMode: 'normal' | 'cutIn' = 'normal';
  private cutInVictimId: string | null = null;
  private pendingAsk: PendingAsk | null = null;
  /** 牌序切换计数（海棠洄游）：本轮内每打一手 +1，奇数 = 倒序；每轮开始清零（轮末恢复正序） */
  private orderFlipCount = 0;
  /** 如痴（呓述者）：本轮内累计出牌次数（startRound 清零，每次出牌/插队/狂吠/翻面接 +1） */
  private roundPlayCount = 0;
  /** 刚打出的这一手在哪个牌序下判定（洄游先判后切：提交前记录，巨石触发等按此镜像） */
  private lastPlayOrderReversed = false;
  /** 出牌即切换牌序的角色（RoleDef.flipsOrderOnPlay，按物理出牌者计，含插队） */
  private orderFlippers = new Set<string>();
  /** 亢奋（惰戈，RoleDef.exciteOnPlay）：点数和 ≥20 的手牌打出那一刻归属改写的角色 */
  private exciteOwners = new Set<string>();
  /** 吐饼（R.F）：各玩家倒置成饼的牌——牌背朝上永久留桌，公开张数、牌面对所有人（含自己）不可见；
   *  不参与弃牌/摸回，任何技能不可拿回或弃置；饼数 ≥ 手牌数立即获胜（胜利判定在每次吃饼结算后） */
  private pancakes = new Map<string, Card[]>();
  /** 吐饼（R.F）：吃饼后的轮末起牌权（无人再接由其起牌；有人接上/新一轮开始即清除） */
  private provisionalLeadId: string | null = null;
  /** 吐饼（R.F）：本手已吃饼的玩家——响应轮转到他时不能过（只能打 2/炸弹，没有则自动过）；换手/换轮清除 */
  private pancakeNoPassId: string | null = null;
  /** 吐饼（R.F）多阶段：0 = 确认询问挂起；1 = 已同意、待自选一组恰好牌亮出；2 = 已亮牌摸牌、待自选倒置成饼 */
  private pancakeStage = 0;
  /** 吐饼（R.F）：本手吃饼应倒置的张数（= 实际摸到的张数 min(N, 牌堆)，阶段 2 校验用） */
  private pancakeFlipCount = 0;
  /** 温柔（组长）：本回合的「宝贝」成员——不得响应组长的出牌（压牌/插队/吃饼等）；轮末清空 */
  private babies = new Set<string>();
  /** 温柔（组长）：宝贝禁响应的基准——桌面这手牌归组长所有时生效（与 tableOwnerId 比较） */
  private babyOwnerId: string | null = null;
  /** 尖叫（苗条）：各玩家扣置的范文/尖叫鸡牌（牌背公开张数、只有苗条可见牌面；可发给打出者、可收回） */
  private held = new Map<string, HeldGroup[]>();
  /** 当前桌面一手牌的实际打出者（归属改写前）——尖叫（苗条）发牌给实际打出者：打光手牌的人摸回扣置牌后才能避免获胜 */
  private lastPlayPhysicalId: string | null = null;
  /** 神秘（辛歼）：独立牌堆（54 张一整副，id 独立于公共三副；摸空时独立弃牌堆洗回） */
  private privateDeck: Card[] = [];
  /** 神秘（辛歼）：独立弃牌堆（含他牌面 id 的一切弃置都进这里，不参与公共洗回） */
  private privateDiscard: Card[] = [];
  /** 神秘（辛歼）：独立牌堆的牌 id 集合（弃置按牌面 id 路由进独立弃牌堆） */
  private privateCardIds = new Set<number>();
  /** 神秘（辛歼）玩家 id（房间至多一人） */
  private mysticPlayerId: string | null = null;
  /** 石化（幻·乐山）：玩家 → 剩余整轮数（被踢掉两轮，轮到他直接跳过；两轮后自动回来） */
  private petrified = new Map<string, number>();
  /** 暂信（巨渊）：本轮已经用过【暂信】的玩家（每轮限一次，startRound 重置） */
  private declareUsedRound = new Set<string>();
  /** 眠龙（修普诺斯）：处于睡眠状态的玩家（不能出牌/响应、不能被技能指定） */
  private asleep = new Set<string>();
  /** 眠龙（修普诺斯）：睡眠之家——明置的私人区（至多 6 张、不算手牌、全场可见） */
  private sleepHouse = new Map<string, Card[]>();
  /** 星枢（嘟嘟可）：私有暗置区——只有本人在开局看过并排过序，之后所有人（含本人）都看不到牌面；
   *  index 0 = 星枢顶（最先摸到）；张数公开、上限 12 张；她的一切摸牌都从这里取 */
  private starPivot = new Map<string, Card[]>();
  /** 星枢（嘟嘟可）：已失去所有技能的玩家（星枢被摸空/翻空后触发：被动钩子不再跑、主动技不可用） */
  private skillsLost = new Set<string>();
  /** 房导【传道】/【表彰】：学员 id → { directorId, shouYe, honorary } */
  private directorStudents = new Map<string, { directorId: string; shouYe: boolean; honorary: boolean }>();
  /** 脚滑男【务国】：国务卿 id 与脚滑男本人 id */
  private secretaryIdVal: string | null = null;
  private secretaryOwnerId: string | null = null;
  /** onAnyDraw 防递归重入 */
  private inAnyDraw = false;
  /** 谋·儒艮【黑脸】：追踪每位玩家上次已知手牌数（用于检测从 ≤10 跨过 >10） */
  private lastHandCounts = new Map<string, number>();
  private pendingHandCrossTen: { playerId: string; prevCount: number; curCount: number }[] = [];
  /** 乐山【大佛】：覆盖本轮轮末摸牌张数（2 或 3，取代默认 1 张） */
  private roundDrawCountOverride: number | null = null;
  /** 支枢【微面】：扣置或已翻开的暗牌 */
  private pivotHidden: { ownerId: string; combo: Combo; revealed: boolean } | null = null;
  /** 纳什零世【记念】：全场玩家失去技能剩余轮数 */
  private globalSkillsDisabledRounds = 0;
  /** 纳什零世【朽绩】：防止重摸时递归触发 */
  private inXiuJi = false;
  private pendingHandOverSeven = new Set<string>();
  /** 小花【辩才】：动作收尾待触发的手牌数变化通知队列 */
  private pendingHandCountChanged: { playerId: string; prevCount: number; curCount: number }[] = [];
  /** 小花【博识】：本回合场上出现的牌的牌面点数（A=1..K=13，王按所当点数；澜 playedCardsEnterDiscard 排除） */
  private roundVisiblePoints: number[] = [];
  /** 小花【鬼才】：当前开启一次性逐张约数/倍数响应的玩家 id（打出或过牌/收轮自动清除） */
  private guiCaiArmedId: string | null = null;
  /** 神阿毛【AH！NO】单 J：全局出牌方向（1 = 顺时针，-1 = 逆时针，跨轮保持） */
  private turnDirectionVal: 1 | -1 = 1;
  /** 神阿毛【AH！NO】单 Q / 单 K / 单王：跳过下一次响应机会的玩家集合（disableSkills !== false 时跳过期间同步禁技） */
  private skipNextResponseIds = new Map<string, SkillOriginMeta & { disableSkills?: boolean }>();
  /** 神阿毛【AH！NO】单王：当前桌面单王指定的花色（0=♠,1=♥,2=♣,3=♦；有新牌打出或收轮清除） */
  private tableUnoSuit: number | null = null;
  /** 神阿毛【AH！NO】：当前回合是否已通过过牌摸过 1 张（摸完仍可继续出牌，再点过牌才真正结束回合） */
  private unoDrawnThisTurn = false;
  /** 神阿毛【AH！NO】：当前桌面牌是否为起牌翻出的起始单牌且尚未询问过其他玩家 */
  private unoStarterAwaitingOthers = false;
  /** 神阿毛【勇者】：已觉醒【乱战】（手牌曾 >15）的玩家集合 */
  private unoAwakenedIds = new Set<string>();
  /** 神阿毛【AH！NO】：当前处于 3.5s 报单限时喊牌窗口中的玩家集合 */
  private unoCallPending = new Set<string>();
  /** 私看牌堆顶（嘟嘟可【织命】(1)）：玩家 → 已取下、只给他看的牌（挑完剩下的放回牌堆顶） */
  private peekPools = new Map<string, Card[]>();
  /** 障目（辛歼）门控状态：key = 'casterId:skillId'。pending = 猜牌/摸牌阶段中；passed = 本回合已猜中通过；
   *  blocked = 本回合已猜错（不能对其他人发动，对辛歼重试可再猜） */
  private zhangMuPending = new Map<string, 'guess' | 'draw'>();
  private zhangMuPassed = new Set<string>();
  private zhangMuBlocked = new Set<string>();
  /** 障目延迟摸牌挂账（2026-10-07 用户反馈）：技能先生效、摸 1-3 延后到动作收尾兑现 */
  private zhangMuDrawQueue: number[] = [];
  /** 自定义摸牌（Elm 开发者账号，2026-10-07）：开关开启的玩家——摸牌照常随机，动作收尾逐张询问换牌 */
  private devDrawOn = new Set<string>();
  /** 自定义摸牌待换牌记录：玩家 → 刚摸到的牌（含各自来源堆，逐张换完后清空） */
  private devPending = new Map<string, { cards: { card: Card; source: 'deck' | 'private' }[]; swapIndex: number }>();
  /** 当前正在运行的钩子条目（zhangMuCheck 续跑 applyOutcome 用） */
  private runningEntry: HookEntry | null = null;
  /** 通用技能次数追踪器（独立于角色私有 state，轮末/回合切换无条件重置） */
  private usage: SkillUsageTracker;
  /** 迷雾（德育·常侍）：本回合公开置入迷雾展示区的牌（全场可见；本轮禁止打出同花色/同点数牌，弃王直接结束本轮；轮末进弃牌堆） */
  private roundFogCard: Card | null = null;
  /** 本回合迷雾刚置入非王牌标记（供 finishSkillAction 触发 onFogPlaced 给澜【猜想】当场替换撤回） */
  private fogJustPlaced = false;
  /** 猜想（澜）：本回合之前已打在牌桌暂存区（后被压入弃牌堆）的牌，供「替换暂存区所有牌」查找；轮末清空 */
  private roundPrevCards: Card[] = [];
  /** 范文（兰登伯爵）：本回合已打出且未直接进弃牌堆的牌 id → 实际打出者 id */
  private roundPlayedOwnerByCard = new Map<number, string>();
  /** 误认（吉吉）：本回合内出过牌的物理出牌者 id（每轮清空） */
  private roundPlayedIds = new Set<string>();
  /** 误认（吉吉）：本回合内发动过技能的玩家 id（每轮清空） */
  private roundSkillUsedIds = new Set<string>();
  /** 误认（吉吉）：下一轮生效的「出牌后本轮不得再响应他人」目标集合 */
  private pendingNoResponseAfterPlay = new Set<string>();
  private pendingNoResponseMeta = new Map<string, SkillOriginMeta>();
  /** 误认（吉吉）：本轮处于「出牌后即禁响应」监控中的玩家 */
  private roundNoResponsePendingPlay = new Set<string>();
  /** 误认（吉吉）：本轮已出过牌、禁响应已激活的玩家 */
  private roundNoResponseActive = new Set<string>();
  private roundNoResponseMeta = new Map<string, SkillOriginMeta>();
  /** 进步（兰登伯爵）：各玩家手牌中被技能标记为「视作王」的牌 id */
  private playerWildCardIds = new Map<string, Set<number>>();
  /** 两面（屿昕）：玩家 → 叠加复制的老师技能列表（共享原老师 roleState） */
  private copiedRoles = new Map<string, { sourcePlayerId: string; roleId: string; roundsLeft: number }[]>();
  /** 两面（屿昕）：被封锁技能的学生 playerId → { 施放者, 剩余轮数 } */
  private sealedSkills = new Map<string, { byPlayerId: string; roundsLeft: number }>();
  /** 必胜（屿昕）：玩家 → 剩余轮数（期间无视接牌顺位且两面不衰减，归 0 淘汰） */
  private yuxinBiShengRounds = new Map<string, number>();
  /** 灼痕（裸阳）：各玩家身上的「灼」标记实体牌（明置、不算手牌，弃置/淘汰归回弃牌堆） */
  private zhuoMarks = new Map<string, Card[]>();
  /** 角色牌上的牌（按 `${zone}:${playerId}` 物理隔离，如 'da-zu' 与 'xiao-zu' 独立互不干扰；明置公开、不计手牌、淘汰归回弃牌堆） */
  private boardCards = new Map<string, Card[]>();
  /** 炽白（裸阳）：各玩家永久获得的 8 选 1 技能集合 */
  private grantedSkills = new Map<string, Set<GrantedSkillKey>>();
  /** 炽白（裸阳）：授予技能的独立私有状态（key = `${playerId}:${skillKey}`） */
  private grantedSkillStates = new Map<string, unknown>();
  /** 石巨（烟·雪灾）：各玩家身上的烟雾标记牌（明置，不计手牌，淘汰时回弃牌堆；红+黑双色即淘汰） */
  private smokeMarks = new Map<string, Card[]>();
  /** 诱瑶（茕莜）：当前「淑瑶」身份（permanent=true 时第二席及其衍生物全场常驻，否则轮末清除） */
  private shuYao: { targetId: string | null; masterId: string | null; permanent: boolean } = {
    targetId: null,
    masterId: null,
    permanent: false,
  };
  /** 德育（狄唙）：正置在他人面前的虚拟贴牌标记（ownerId → { targetId, cardId, card }；实体牌仍留在手牌内，离手自动清除） */
  private deYuMarks = new Map<string, { targetId: string; cardId: number; card: Card }>();
  /** 嘉宾（狄唙）：本回合开始前的全量状态快照（供真时间倒流回溯，保留牌堆顺序与全场状态） */
  private roundCheckpoint: {
    hasRoundDraw: boolean;
    lastId: string;
    drawId: string;
    takeoverKind?: 'curse' | 'forceLeader' | 'eliminated';
    takeoverSkillName?: string;
    suppressDraw: boolean;
    roundDrawCountOverride: number | null;
    rewindFlipCount: number;
    state: Record<string, unknown>;
    usageState: Map<string, UsageBucket>;
  } | null = null;
  /** 嘉宾（狄唙）：下一轮 startRound 注入的初始牌序反转计数（0=正序，1=倒序） */
  private pendingRewindOrderFlip = 0;
  /** 嘉宾（狄唙）：处于回溯重开回合流程中（避免覆盖正在使用的 roundCheckpoint） */
  private inRewindStart = false;

  constructor(cfg: RuleConfig, players: EnginePlayer[], opts: EngineOptions) {
    if (players.length < cfg.players.min || players.length > cfg.players.max)
      throw new Error(`玩家人数需在 ${cfg.players.min}-${cfg.players.max} 之间`);
    if (!players.some((p) => p.id === opts.startPlayerId)) throw new Error('先手玩家不在房间内');
    this.cfg = cfg;
    this.players = players;
    this.realPlayerCount = players.length;
    this.usage = new SkillUsageTracker(this.realPlayerCount);
    this.roles = opts.roles;
    this.rng = opts.rng;
    this.startPlayerId = opts.startPlayerId;
    this.handsOverride = opts.handsOverride;
    this.scores = {};
    for (const p of players) this.scores[p.id] = opts.scores?.[p.id] ?? 0;
    for (const p of players) {
      if (this.roles.get(p.roleId)?.flipsOrderOnPlay) this.orderFlippers.add(p.id);
      if (this.roles.get(p.roleId)?.exciteOnPlay) this.exciteOwners.add(p.id);
    }
    // 自定义摸牌（Elm 开发者账号）：开局即开启的玩家
    for (const id of opts.devDrawPlayerIds ?? []) this.devDrawOn.add(id);
    // 神秘（辛歼）：独立牌堆 = 一整副 54 张，id 接在公共三副之后（162..215）、deck 字段 3
    const mystic = players.find((p) => this.roles.get(p.roleId)?.mystic);
    if (mystic) {
      this.mysticPlayerId = mystic.id;
      this.privateDeck = shuffle(
        buildDeck(1).map((c, i) => ({ ...c, id: 162 + i, deck: 3 })),
        this.rng
      );
      for (const c of this.privateDeck) this.privateCardIds.add(c.id);
    }
  }

  // ---------- 对外接口 ----------

  /** 开局：发牌（辛歼先问初始手牌数）→ 角色 setup → onDeal 钩子 → 进入第一轮 */
  start(): void {
    if (this.phase !== 'dealing') return;
    for (const p of this.players) this.hands.set(p.id, []);
    if (this.handsOverride) {
      this.applyHandsOverride();
    } else {
      this.deck = shuffle(buildDeck(this.cfg.deck.count), this.rng);
      for (const p of this.players) {
        // 神秘（辛歼）：初始手牌数自选（先手 5-7、其他 4-6），挂起询问后再发
        if (p.id === this.mysticPlayerId) continue;
        // 贪婪（阿摩）：初始手牌 = 2×全场真实人数张；固定张数（古董 8 张）：不分先后手
        const roleDef = this.roles.get(p.roleId);
        const n = roleDef?.greedy
          ? this.realPlayerCount * 2
          : roleDef?.initialHandFirst !== undefined && roleDef?.initialHandOther !== undefined
            ? p.id === this.startPlayerId
              ? roleDef.initialHandFirst
              : roleDef.initialHandOther
            : roleDef?.initialHandMult !== undefined
              ? this.realPlayerCount * roleDef.initialHandMult
              : roleDef?.initialHandCount !== undefined
                ? roleDef.initialHandCount
                : roleDef?.initialHandPlus !== undefined
                  ? this.realPlayerCount + roleDef.initialHandPlus
                  : p.id === this.startPlayerId
                    ? this.cfg.deal.leaderCards
                    : this.cfg.deal.others;
        this.rawDraw(p.id, n); // 两倍（玊）：发牌 ×2（先手 6×2=12、其余 5×2=10）在 rawDraw 内统一处理
      }
    }
    if (this.mysticPlayerId && !this.handsOverride) {
      // 神秘（辛歼）：开局询问初始手牌数（超时取正常张数——先手 6/其他 5）
      const isLeader = this.mysticPlayerId === this.startPlayerId;
      this.suspendEngine(
        this.mysticPlayerId,
        {
          kind: 'choice',
          prompt: '【神秘】选择你的初始手牌数',
          options: isLeader ? ['6 张', '5 张', '7 张'] : ['5 张', '4 张', '6 张'],
          declineAllowed: false,
        },
        (answer) => {
          const n = Number.parseInt(answer.choice ?? '', 10) || (isLeader ? 6 : 5);
          this.rawDraw(this.mysticPlayerId!, n);
          this.finishStart();
        }
      );
      return;
    }
    // 自定义摸牌（Elm 开发者账号）：发牌后逐张询问换牌，全部答完再收尾开局
    if (this.startDevSwapAsk(() => this.finishStart())) return;
    this.finishStart();
  }

  /** 发牌完成后的开局收尾：角色 setup → onDeal 钩子 → 进入第一轮 */
  private finishStart(): void {
    // 角色 setup（发牌后可见手牌）
    for (const p of this.players) {
      const role = this.roles.get(p.roleId);
      if (role?.setup) {
        const ctx = this.makeCtx(p.id);
        const state = role.setup({ game: ctx.game, self: ctx.self, rng: this.rng });
        try {
          JSON.stringify(state);
        } catch {
          throw new Error(`角色 ${role.name} 的 setup 状态必须 JSON 安全`);
        }
        this.roleStates.set(p.id, state);
      }
    }
    // onDeal 钩子（发牌本身不可被否决，veto 只忽略其效果）
    for (const entry of this.orderedHooks('onDeal', this.startPlayerId)) {
      const r = this.runHook(entry, []);
      if (!r.vetoed && r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (r.result.modify.extraDealCards && r.result.modify.extraDealCards > 0)
          this.rawDraw(entry.playerId, r.result.modify.extraDealCards);
      }
    }
    this.phase = 'playing';
    for (const p of this.players) {
      this.lastHandCounts.set(p.id, this.hands.get(p.id)?.length ?? 0);
    }
    this.emit({ type: 'game:started', leaderId: this.startPlayerId });
    this.emit({ type: 'deal:done' });
    this.checkYaoWu(); // 耀武（阿摩）：发牌时就满足 → 立即获胜（phase 已置 playing，rawDraw 内的检查在发牌期跳过）
    if (this.phase !== 'playing') return;
    this.startRound(this.startPlayerId);
  }

  /** 出牌（基础规则校验 → beforePlay 钩子覆写 → 执行 → afterPlay/打断钩子）；flippedCardId = 端庄翻面（轴承）；
   *  declared = 巨渊【暂信】（其中一张盖下并声明点数，其余人同时选择质疑/暂信） */
  playCards(
    playerId: string,
    cardIds: number[],
    flippedCardId?: number,
    declared?: { cardId: number; rank: number }
  ): ActionResult {
    if (this.phase !== 'playing') return fail('游戏已结束');
    if (this.pendingAsk) return fail('等待技能响应');
    if (playerId !== this.turnPlayerId) return fail('不是你的回合');
    // 统一出牌门控：禁打（罚站/诅咒，血压豁免）→ 抽你响应限制 → 宝贝守卫（温柔）；
    // 讲题（硝烟）发动门控复用同一口径——「让人替他出牌本质是硝烟出牌」（2026-10-06 用户确认）
    const gate = this.playGateBlocked(playerId);
    if (gate) return fail(gate);
    const hand = this.hands.get(playerId)!;
    if (cardIds.length === 0) return fail('请选择要出的牌');
    const cards: Card[] = [];
    for (const id of cardIds) {
      const c = hand.find((x) => x.id === id);
      if (!c) return fail('手牌中没有这张牌');
      if (cards.includes(c)) return fail('重复选择了同一张牌');
      cards.push(c);
    }
    const rev = this.orderReversed();
    if (flippedCardId !== undefined) return this.playFlipResponse(playerId, cards, flippedCardId, rev);
    if (declared) return this.playDeclared(playerId, cards, declared, rev);
    // 谋·小花【博识】：只能响应单牌（起牌不限，响应非单牌连炸弹也不能接）
    if (this.mouBoShiActiveFor(playerId) && this.tableCombo && this.tableCombo.type !== 'single') {
      return fail('【博识】你只能响应单牌');
    }
    const combo = this.parseForPlayer(playerId, cards);
    if (!combo) return fail('这不是合法牌型（王不能单独打出）');
    const fogReason = this.fogBlockedReason(cards, combo.resolved);
    if (fogReason) return fail(fogReason);
    const unoActive = this.unoActiveFor(playerId);
    const unoHand20 = unoActive && hand.length === 20;
    const unoAwakened = unoActive && this.unoAwakenedIds.has(playerId);
    // 神阿毛单王指定花色校验（非神阿毛玩家响应桌面单王时，打出的牌须含指定花色；神阿毛自己走 isUnoSingleBeat；神女无花色无法匹配）
    const yy = this.isYinYangActive();
    if (
      this.tableUnoSuit !== null &&
      !unoActive &&
      (this.isSuitless(playerId) || !cardMatchesUnoForcedSuit(cards, this.tableUnoSuit, yy))
    ) {
      return fail(`【AH！NO】单王已指定花色 ${suitDisplayName(this.tableUnoSuit, yy)}，打出的牌须包含该花色`);
    }
    const exactMatch = this.exactMatchResponseFor(playerId);
    if (exactMatch && this.tableCombo && !isExactSameCombo(combo, this.tableCombo)) {
      return fail('【射术】响应时只能打出与桌面牌型、张数、点数完全一致的手牌');
    }
    const unoOwnMulti = this.unoOwnMultiTable(playerId);
    if (unoActive && hand.length === 1 && cards.length === 1 && isJoker(cards[0]!)) {
      return fail('【AH！NO】最后一张不能留王，不能以单王收尾');
    }
    const unoSingleLegal =
      unoActive &&
      cards.length === 1 &&
      isUnoSingleBeat(cards[0]!, this.tableCombo, this.tableUnoSuit, unoOwnMulti, yy);
    if (unoActive && !unoHand20) {
      if (cards.length === 1) {
        if (!unoSingleLegal) {
          return fail(
            unoOwnMulti
              ? '【AH！NO】衔接自己的三张及以上手牌时，须打出含其中任意花色的单牌或王'
              : this.tableUnoSuit !== null
                ? `【AH！NO】桌面单王已指定花色 ${suitDisplayName(this.tableUnoSuit, yy)}，只能打出该花色单牌或王`
                : '【AH！NO】只能用同花色、同点数或王响应桌面单牌'
          );
        }
      } else if (unoAwakened && cards.length >= 3) {
        if (this.tableUnoSuit !== null && !cardMatchesUnoForcedSuit(cards, this.tableUnoSuit, yy)) {
          return fail(`【AH！NO】桌面单王已指定花色 ${suitDisplayName(this.tableUnoSuit, yy)}，打出的牌须包含该花色`);
        }
        if (!canBeat(combo, this.tableCombo, this.cfg, rev)) {
          return fail('【乱战】三张及以上牌型须按正常管牌规则压过桌面');
        }
      } else {
        return fail(unoAwakened ? '【AH！NO / 乱战】仅可打出单牌或三张及以上合法牌型' : '【AH！NO】未觉醒时只能打出单牌');
      }
    } else if (unoHand20 && !unoSingleLegal && this.tableUnoSuit !== null && !cardMatchesUnoForcedSuit(cards, this.tableUnoSuit, yy)) {
      return fail(`【AH！NO】桌面单王已指定花色 ${suitDisplayName(this.tableUnoSuit, yy)}，打出的牌须包含该花色`);
    }
    const ddzActive = this.gengZiDdzActiveFor(playerId);
    const baseLegal =
      unoActive && !unoHand20
        ? unoSingleLegal || (unoAwakened && cards.length >= 3 && canBeat(combo, this.tableCombo, this.cfg, rev))
        : unoHand20
          ? unoSingleLegal || canBeat(combo, this.tableCombo, this.cfg, rev)
          : ddzActive
            ? canDdzBeat(combo, this.tableCombo, this.cfg, rev)
            : exactMatch && this.tableCombo
              ? isExactSameCombo(combo, this.tableCombo)
              : canBeat(combo, this.tableCombo, this.cfg, rev);
    // 呕哑（玊）：接牌时可打出包含桌面全部实际点数的任意合法牌型，无视管牌规则（单王/对王桌面不可发动）
    const ouYaLegal =
      !this.hasSkillsDisabled(playerId) &&
      !this.isPetrified(playerId) &&
      this.hasRoleFlag(playerId, 'ouYa') &&
      ouYaCovers(combo, this.tableCombo);
    // 现充（狄唙）：可以用单牌接对子（不含对王）
    const xianChongLegal =
      this.singleBeatsPairFor(playerId) && canSingleBeatPair(combo, this.tableCombo, this.cfg, rev);
    // 鬼才（小花）：开启限定技后当手允许逐张约数/倍数响应（无视普通管牌规则）
    const guiCaiLegal =
      this.guiCaiArmedId === playerId &&
      !!this.tableCombo &&
      !!matchGuiCaiDivisorMultiple(cards, this.tableCombo);
    // 留 X 禁止收尾：以单 2/对 2（倒序：单 3/对 3）打完手牌 → 拒绝（技能优先：钩子可 allowAnyway 放行；
    // 辛歼【神秘】与耿子【拙算】斗地主规则手豁免）
    const finishSpecial =
      !this.liu2ExemptFor(playerId) &&
      !ddzActive &&
      cards.length === hand.length &&
      (combo.type === 'single' || combo.type === 'pair') &&
      combo.rank === (rev ? RANK_3 : RANK_2);
    // 吐饼（R.F）无牌权限制：响应他人时只能直接打 2（正序单2/对2、倒序镜像单3/对3）或炸弹，
    // 其余恰好接上的普通牌只能靠吃饼；有牌权（领出/桌面归属自己）或作为房导学员/荣誉学员强制出牌时不受限
    if (
      baseLegal &&
      !this.hasSkillsDisabled(playerId) &&
      !this.isPetrified(playerId) &&
      this.hasRoleFlag(playerId, 'pancake') &&
      this.tableCombo &&
      this.tableOwnerId !== playerId &&
      !this.isActiveDirectorStudent(playerId) &&
      combo.type !== 'bomb' &&
      !((combo.type === 'single' || combo.type === 'pair') && combo.rank === (rev ? RANK_3 : RANK_2))
    ) {
      return fail(
        rev ? '【吐饼】无牌权时只能打出 3 或炸弹（其余恰好接上的牌请用吃饼）' : '【吐饼】无牌权时只能打出 2 或炸弹（其余恰好接上的牌请用吃饼）'
      );
    }
    // 走读无名【只身】：有「独」标记时每次至少打出 2 张手牌
    const minCards = this.minPlayCardsFor(playerId);
    if (minCards > 1 && combo.length < minCards) {
      return fail(`【只身】拥有「独」标记时，每次至少打出 ${minCards} 张手牌`);
    }
    const isNormalRuleResp = this.tableCombo !== null && baseLegal && !ouYaLegal && !xianChongLegal && !guiCaiLegal;
    const stdCombo = this.tableCombo !== null ? parseCombo(cards, this.cfg, rev, false) : null;
    const isStandardRuleResp =
      this.tableCombo !== null && stdCombo !== null && canBeat(stdCombo, this.tableCombo, this.cfg, rev);
    return this.runBeforePlayHooks(
      playerId,
      combo,
      (baseLegal || ouYaLegal || xianChongLegal || guiCaiLegal) && !finishSpecial,
      0,
      false,
      finishSpecial,
      (pid, c) => this.commitPlay(pid, c, undefined, isNormalRuleResp, isStandardRuleResp)
    );
  }

  /** 暂信（巨渊）：盖下一张牌并声明点数，其余人同时选择「质疑 / 暂信」 */
  private playDeclared(playerId: string, cards: Card[], declared: { cardId: number; rank: number }, rev: boolean): ActionResult {
    const me = this.players.find((p) => p.id === playerId)!;
    const rule = this.declarationFor(playerId);
    if (!rule) return fail('你没有【暂信】技能');
    const real = cards.find((c) => c.id === declared.cardId);
    if (!real) return fail('要盖下的牌必须在这次要打出的牌里');
    if (isJoker(real)) return fail('【暂信】王不能作为盖下的牌');
    if (!isRank(declared.rank as CardRank) || declared.rank < rule.minRank || declared.rank > rule.maxRank) {
      return fail('【暂信】声明的点数不合法');
    }
    const claimed = declared.rank as CardRank;
    if (this.declareUsedRound.has(playerId)) return fail('【暂信】每轮限一次');
    if (this.mouBoShiActiveFor(playerId) && this.tableCombo && this.tableCombo.type !== 'single') {
      return fail('【博识】你只能响应单牌');
    }
    const hand = this.hands.get(playerId)!;
    // 按「声明点数」解析：把盖下那张换成声明点数的副本用于解析；combo.cards 保持真实实体牌防洗回永久改点
    const subst = cards.map((c) => (c.id === declared.cardId ? ({ ...c, rank: claimed } as Card) : c));
    const parsed = this.parseForPlayer(playerId, subst);
    if (!parsed) return fail('按声明的点数也凑不出合法牌型');
    const combo: Combo = { ...parsed, cards: [...cards] };
    const fogReason = this.fogBlockedReason(subst, combo.resolved);
    if (fogReason) return fail(fogReason);
    const unoActive = this.unoActiveFor(playerId);
    const yyDecl = this.isYinYangActive();
    if (this.tableUnoSuit !== null && !unoActive && !cardMatchesUnoForcedSuit(cards, this.tableUnoSuit, yyDecl)) {
      return fail(`【AH！NO】单王已指定花色 ${suitDisplayName(this.tableUnoSuit, yyDecl)}，打出的牌须包含该花色`);
    }
    const exactMatch = this.exactMatchResponseFor(playerId);
    if (exactMatch && this.tableCombo && !isExactSameCombo(combo, this.tableCombo)) {
      return fail('【射术】响应时只能打出与桌面牌型、张数、点数完全一致的手牌');
    }
    const minCards = this.minPlayCardsFor(playerId);
    if (minCards > 1 && combo.length < minCards) {
      return fail(`【只身】拥有「独」标记时，每次至少打出 ${minCards} 张手牌`);
    }
    const baseLegal =
      exactMatch && this.tableCombo ? isExactSameCombo(combo, this.tableCombo) : canBeat(combo, this.tableCombo, this.cfg, rev);
    const ouYaLegal =
      !this.hasSkillsDisabled(playerId) &&
      !this.isPetrified(playerId) &&
      this.hasRoleFlag(playerId, 'ouYa') &&
      ouYaCovers(combo, this.tableCombo);
    const xianChongLegal =
      this.singleBeatsPairFor(playerId) && canSingleBeatPair(combo, this.tableCombo, this.cfg, rev);
    const finishSpecial =
      !this.liu2ExemptFor(playerId) &&
      cards.length === hand.length &&
      (combo.type === 'single' || combo.type === 'pair') &&
      combo.rank === (rev ? RANK_3 : RANK_2);
    if (
      baseLegal &&
      !this.hasSkillsDisabled(playerId) &&
      !this.isPetrified(playerId) &&
      this.hasRoleFlag(playerId, 'pancake') &&
      this.tableCombo &&
      this.tableOwnerId !== playerId &&
      !this.isActiveDirectorStudent(playerId) &&
      combo.type !== 'bomb' &&
      !((combo.type === 'single' || combo.type === 'pair') && combo.rank === (rev ? RANK_3 : RANK_2))
    ) {
      return fail(
        rev ? '【吐饼】无牌权时只能打出 3 或炸弹（其余恰好接上的牌请用吃饼）' : '【吐饼】无牌权时只能打出 2 或炸弹（其余恰好接上的牌请用吃饼）'
      );
    }
    // 消费本轮【暂信】次数与发起投票前先预检出牌合法性（干跑 beforePlay：仅当存在可能放行/询问的钩子时允许进入投票）
    if (!(baseLegal || ouYaLegal || xianChongLegal) || finishSpecial) {
      let mayAllow = false;
      for (const entry of this.orderedHooks('beforePlay', playerId)) {
        const r = this.runHook(entry, [{ combo, table: this.tableCombo }], { dryRun: true });
        if (r.vetoed) return fail(r.reason);
        if (r.result?.allowAnyway || entry.role.id === 'toto' || entry.role.id === 'zoudu-elm-yao') {
          mayAllow = true;
        }
      }
      if (!mayAllow) return fail(this.beatFailReason(combo, finishSpecial));
    }
    const play = (): ActionResult =>
      this.runBeforePlayHooks(playerId, combo, (baseLegal || ouYaLegal || xianChongLegal) && !finishSpecial, 0, false, finishSpecial);
    this.declareUsedRound.add(playerId);
    // 【晋升】：手牌 ≥7 时盖下的牌不能被质疑
    if (hand.length >= 7) {
      this.emit({
        type: 'skill:triggered',
        playerId,
        roleId: me.roleId,
        skillId: 'jin-sheng',
        text: `【晋升】手牌 ≥7，盖下的牌不可被质疑，按声明「${rankLabel(claimed)}」打出`,
      });
      return play();
    }
    const voters = this.players.filter((p) => p.id !== playerId && !this.eliminated.has(p.id) && !this.isPetrified(p.id));
    if (voters.length === 0) return play();
    const ask: SkillAsk = {
      kind: 'ballot',
      prompt: `【暂信】${me.name} 盖下一张牌并声称它是「${rankLabel(claimed)}」，你要质疑吗？`,
      options: ['challenge', 'accept'],
      voters: voters.map((v) => v.id),
      declaredRank: declared.rank,
      declineAllowed: false,
    };
    ask.askId = this.newAskId();
    ask.timeoutMs = this.cfg.timeout.skillAskMs;
    this.pendingAsk = {
      ask,
      playerId: voters[0]!.id,
      kind: 'engine',
      entry: null,
      hookName: null,
      args: [],
      resume: () => {},
      votes: new Map(),
      pendingVoters: voters.map((v) => v.id),
      onVotes: (votes) => {
        if (this.phase !== 'playing') return;
        const challengers = [...votes.entries()].filter(([, v]) => v === 'challenge').map(([id]) => id);
        const truth = real.rank === claimed;
        const nameOf = (id: string) => this.players.find((p) => p.id === id)?.name ?? id;
        const canStillPlay = (): boolean => {
          if (this.phase !== 'playing' || this.eliminated.has(playerId) || this.isPetrified(playerId)) return false;
          const curHand = this.hands.get(playerId) ?? [];
          return cards.every((c) => curHand.some((h) => h.id === c.id));
        };
        if (challengers.length === 0) {
          if (canStillPlay()) this.finishResumed(play(), playerId);
          return;
        }
        this.emit({ type: 'cards:revealed', playerId, cards: [real], purpose: '【暂信】亮牌', source: 'hand' });
        if (truth) {
          this.emit({
            type: 'skill:triggered',
            playerId,
            roleId: me.roleId,
            skillId: 'zan-xin',
            text: `【暂信】属实（${this.cardFaceLabel(real)}）：${challengers.map(nameOf).join('、')} 质疑失败，各摸 1 张`,
          });
          for (const id of challengers) {
            if (this.phase !== 'playing') return;
            this.drawCards(id, 1, playerId);
          }
          if (canStillPlay()) this.finishResumed(play(), playerId);
        } else {
          this.emit({
            type: 'skill:triggered',
            playerId,
            roleId: me.roleId,
            skillId: 'zan-xin',
            text: `【暂信】被识破：声称「${rankLabel(claimed)}」、实际是 ${this.cardFaceLabel(real)}——收回这张牌并摸 1 张`,
          });
          this.drawCards(playerId, 1);
        }
      },
    };
    return this.suspendedOk();
  }


  private playFlipResponse(playerId: string, cards: Card[], flippedCardId: number, rev: boolean): ActionResult {
    if (!this.canFlipFor(playerId)) return fail('你没有【端庄】技能');
    const hand = this.hands.get(playerId)!;
    const res = validateFlipResponse(
      this.tableCombo,
      this.prevTableCombo,
      flippedCardId,
      cards,
      this.cfg,
      rev,
      this.soloJokerAllowed(playerId)
    );
    if (!res.ok) return fail(res.reason);
    const fogReason = this.fogBlockedReason(cards, res.combo.resolved);
    if (fogReason) return fail(fogReason);
    // 留 X 禁止收尾同样适用于翻面接牌（后继 gap 牌型免于此限：多点数无法判定收尾；辛歼【神秘】豁免）
    const finishSpecial =
      !this.liu2ExemptFor(playerId) &&
      cards.length === hand.length &&
      (res.combo.type === 'single' || res.combo.type === 'pair') &&
      res.combo.rank === (rev ? RANK_3 : RANK_2);
    return this.runBeforePlayHooks(
      playerId,
      res.combo,
      !finishSpecial,
      0,
      false,
      finishSpecial,
      (pid, combo) => this.commitFlipPlay(pid, combo, flippedCardId, res.pressedKind)
    );
  }

  /** 过牌 */
  pass(playerId: string): ActionResult {
    if (this.phase !== 'playing') return fail('游戏已结束');
    if (this.pendingAsk) return fail('等待技能响应');
    if (playerId !== this.turnPlayerId) return fail('不是你的回合');
    if (this.tableCombo === null) return fail('新一轮起牌者必须出牌');
    if (this.tableCombo !== null && this.isDirectorMustPlay(playerId)) {
      return fail('【传道】作为房导学员，能响应时必须打出手牌');
    }
    if (this.tableCombo !== null && this.isRoleMustPlay(playerId)) {
      return fail('【苗条】有能接的牌时必须打出，不能跳过');
    }
    if (!this.cfg.follow.voluntaryPassAllowed && this.legalResponses(playerId).length > 0) {
      return fail('有牌能管，必须出牌');
    }
    this.forcedPass.delete(playerId);
    if (this.guiCaiArmedId === playerId) this.guiCaiArmedId = null;
    // 神阿毛【AH！NO】UNO 过牌机制：
    // - 桌面为非单牌（对子/顺子/炸弹等）：网开一面不摸牌，直接过牌；
    // - 桌面为单牌：
    //   ① 自己打出的单牌全员过后回到自己（tableOwnerId === playerId && !unoStarterAwaitingOthers）：
    //      每次点过摸 1 张且回合留在神阿毛手里，摸完能出就出，不能出继续摸直至接上（或淘汰/牌堆空）；
    //   ② 响应他人单牌 或 起牌翻出起始单牌尚未问他人：
    //      第 1 次点过摸 1 张且回合留在自己手里（摸起来的牌可以直接出！）；
    //      若摸完仍不出、再点一次过牌，则不重复摸牌并真正结束本回合把机会交给下家
    //      （起牌起始牌此时不计 passCount，让其余所有人都先有机会接牌，若全员接不上再交回神阿毛无限续摸）。
    let starterPassToOthers = false;
    if (this.unoActiveFor(playerId) && this.tableCombo) {
      const isTableSingle = this.tableCombo.type === 'single' || this.tableCombo.type === 'singleJoker';
      const isOwnMulti = this.tableOwnerId === playerId && this.tableCombo.length >= 3;
      if (isTableSingle || isOwnMulti) {
        const isInfiniteLoop = this.tableOwnerId === playerId && !this.unoStarterAwaitingOthers;
        if (isInfiniteLoop) {
          const drew = this.rawDraw(playerId, 1);
          if (drew > 0) this.emit({ type: 'cards:drawn', playerId, count: drew });
          if (this.phase !== 'playing') return this.ok();
          if (!this.eliminated.has(playerId)) {
            if (drew > 0) {
              this.emit({ type: 'turn:started', playerId });
              return this.ok();
            }
            this.endRound();
            return this.ok();
          }
        } else if (!this.unoDrawnThisTurn) {
          const drew = this.rawDraw(playerId, 1);
          if (drew > 0) this.emit({ type: 'cards:drawn', playerId, count: drew });
          if (this.phase !== 'playing') return this.ok();
          if (!this.eliminated.has(playerId) && drew > 0) {
            this.unoDrawnThisTurn = true;
            this.emit({ type: 'turn:started', playerId });
            return this.ok();
          }
          // 牌堆已空没摸到牌且为起始单牌首次过牌：直接交由其余玩家响应
          if (!this.eliminated.has(playerId) && this.tableOwnerId === playerId && this.unoStarterAwaitingOthers) {
            this.unoStarterAwaitingOthers = false;
            starterPassToOthers = true;
          }
        } else {
          this.unoDrawnThisTurn = false;
          if (this.tableOwnerId === playerId && this.unoStarterAwaitingOthers) {
            this.unoStarterAwaitingOthers = false;
            starterPassToOthers = true;
          }
        }
      }
    }
    for (const entry of this.orderedHooks('onPass', playerId)) {
      const r = this.runHook(entry, []);
      if (r.vetoed) return fail(r.reason);
      if (r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (this.phase !== 'playing') return this.ok();
      }
    }
    // 吐饼（R.F）：过牌钩子结算后立即判定获胜（2026-10-06 用户定稿）
    if (this.checkPancakeWin()) return this.ok();
    // 空手获胜：手牌+扣置全空 → 立即判胜（同上口径，2026-10-06 用户定稿）
    if (this.checkEmptyHandWin()) return this.ok();
    this.emit({ type: 'passed', playerId });
    if (starterPassToOthers) {
      // 起牌起始单牌：神阿毛首次过牌后不累计 passCount，保证其余所有存活玩家都先获得一次接牌机会
      this.advanceTurn();
      return this.ok();
    }
    this.advanceAfterPass(playerId);
    return this.ok();
  }

  /** 主动技动作（game:useSkill → onSkillAction） */
  useSkillAction(playerId: string, req: SkillActionRequest): ActionResult {
    if (this.phase !== 'playing') return fail('游戏已结束');
    const isAhNoBtn = req.skillId === 'ah-no' && this.unoActiveFor(playerId);
    if (this.pendingAsk && !isAhNoBtn) return fail('等待技能响应');
    if (this.eliminated.has(playerId)) return fail('已淘汰，无法发动技能');
    // 石化（幻·乐山）：被石化的人无法使用技能
    if (this.isPetrified(playerId)) return fail('【石化】被石化，无法使用技能');
    // 神阿毛单 Q：跳过下一次响应机会期间不得使用技能（单 K/单王 disableSkills === false 不禁技）
    const skipMetaForAction = this.skipNextResponseIds.get(playerId);
    if (skipMetaForAction && skipMetaForAction.disableSkills !== false && !this.bpProtected(playerId)) {
      return fail('【AH！NO】单 Q 效果生效中，本次跳过期间不得使用技能');
    }
    // 失去所有技能或被封技时不能使用主动技
    if (this.hasSkillsDisabled(playerId)) return fail('当前已失去所有技能，无法发动');
    let role = this.roles.get(this.players.find((p) => p.id === playerId)!.roleId);
    let action =
      role?.skillActions?.find(
        (a) => a.skillId === req.skillId && (!a.visible || a.visible(this.roleStates.get(playerId), this.realPlayerCount)),
      ) ?? role?.skillActions?.find((a) => a.skillId === req.skillId);
    let stateOwnerId: string | undefined;
    if (!action) {
      for (const rec of this.copiedRoles.get(playerId) ?? []) {
        const cr = this.roles.get(rec.roleId);
        const ca = cr?.skillActions?.find((a) => a.skillId === req.skillId);
        if (cr && ca) {
          role = cr;
          action = ca;
          stateOwnerId = rec.sourcePlayerId;
          break;
        }
      }
    }
    if (!role || !action) return fail('技能不存在');
    // anyTime（尖叫收回扣置牌等）：不受「轮到出牌」限制，随时可用（有挂起询问时除外）
    if (!action.anyTime && playerId !== this.turnPlayerId) return fail('不是你的回合');
    if (action.when === 'following' && !this.tableCombo) return fail('现在不能发动该技能');
    if (action.when === 'leading' && this.tableCombo) return fail('只能在起牌前发动该技能');
    // 见习/反力矩（陈正）：只有拥有牌权（本回合起牌者）时才能发动
    if (action.onlyWhenLeader && this.roundLeaderId !== playerId) return fail('只有拥有牌权（起牌回合）时才能发动');
    const skillDef = role.skills.find((s) => s.id === req.skillId);
    if (skillDef?.limit) {
      const check = this.usage.check(stateOwnerId ?? playerId, req.skillId, skillDef.limit);
      if (!check.ok) return fail(check.reason ?? '该技能次数已用尽');
    }
    const hook = role.hooks?.onSkillAction;
    if (!hook) return fail('技能无法发动');
    const entry: HookEntry = { playerId, role, priority: role.priority ?? 0, hook, stateOwnerId };
    const r = this.runHook(entry, [req]);
    if (r.vetoed) return fail(r.reason);
    if (r.result?.ask) {
      const resume = (outcome: HookOutcome): void => {
        if (!outcome.vetoed && outcome.result?.ask) {
          // 多阶段询问：重挂起
          this.suspend(entry.playerId, entry, 'onSkillAction', [req], resume, outcome.result.ask);
          return;
        }
        if (outcome.vetoed) {
          this.emit({ type: 'game:error', playerId: entry.playerId, reason: outcome.reason });
        }
        this.applyOutcome(entry, outcome);
        if (this.phase !== 'playing' || this.pendingAsk) return;
        this.finishSkillAction(entry.playerId);
      };
      this.suspend(entry.playerId, entry, 'onSkillAction', [req], resume, r.result.ask);
      return this.suspendedOk();
    }
    if (r.result?.modify) {
      this.applyMods(playerId, r.result.modify);
      if (this.phase !== 'playing') return this.ok();
    }
    if (this.pendingAsk) return this.ok();
    this.finishSkillAction(playerId);
    return this.ok();
  }

  /** 回答技能询问：重跑提问钩子（带 answer）或处理插队 */
  resolveAsk(playerId: string, answer: AskAnswer): ActionResult {
    const p = this.pendingAsk;
    if (!p) return fail('没有待处理的技能询问');
    // 引擎级询问（神秘初始手牌/自定义摸牌等）在发牌期即可作答；对局结束一律拒绝（含同步投票）
    if (this.phase === 'finished' || (this.phase !== 'playing' && p.kind !== 'engine')) return fail('游戏已结束');
    // 同步投票（巨渊【暂信】/ 谋·雪灾【巨石】）或同步暗选展示牌（走读无名【无名】博弈）：任一待投玩家都可作答，全员交齐才结算；过程互不可见
    if (p.votes && p.pendingVoters) {
      if (p.ask.askId !== answer.askId) return fail('询问已失效');
      if (!p.pendingVoters.includes(playerId)) return fail('你已经提交过了');
      let chosen: string;
      if (p.ask.kind === 'pickCards') {
        const hand = this.hands.get(playerId) ?? [];
        const pickedId = answer.cardIds?.[0];
        if (pickedId !== undefined && hand.some((c) => c.id === pickedId)) {
          chosen = String(pickedId);
        } else if (hand.length > 0) {
          chosen = String(hand[0]!.id);
        } else {
          chosen = '-1';
        }
      } else {
        const opts = p.ask.options ?? ['challenge', 'accept'];
        chosen =
          answer.choice && opts.includes(answer.choice)
            ? answer.choice
            : opts.includes('accept')
              ? 'accept'
              : opts[0]!;
      }
      p.votes.set(playerId, chosen);
      p.pendingVoters = p.pendingVoters.filter((id) => id !== playerId);
      if (p.pendingVoters.length > 0) {
        p.playerId = p.pendingVoters[0]!;
        return this.suspendedOk();
      }
      const votesObj = Object.fromEntries(p.votes);
      const onVotes = p.onVotes;
      const votes = p.votes;
      this.pendingAsk = null;
      if (onVotes) {
        onVotes(votes);
      } else if (p.entry) {
        const outcome = this.runHook(p.entry, p.args, { votes: votesObj });
        p.resume(outcome);
      }
      return this.ok();
    }
    if (p.playerId !== playerId) return fail('不是你的技能询问');
    if (p.ask.askId !== answer.askId) return fail('询问已失效');
    this.pendingAsk = null;
    if (p.hiddenTokenMap && answer.cardIds?.length) {
      // 盲抽严格映射虚拟负数 token，禁止传入真实 cardId 绕过盲抽，并顺手去重
      const mapped: number[] = [];
      const seen = new Set<number>();
      for (const id of answer.cardIds) {
        const realId = p.hiddenTokenMap.get(id);
        if (realId === undefined || seen.has(realId)) continue;
        seen.add(realId);
        mapped.push(realId);
      }
      answer = { ...answer, cardIds: mapped };
    }
    // 引擎级询问：直接交给答复处理（神秘初始手牌/摸牌 1-2 等，不走钩子重跑）
    if (p.kind === 'engine') {
      p.onResolve?.(this.effectiveAnswer(p.ask, answer));
      return this.ok();
    }
    // suspend() 会把 PendingAsk.kind 设为 'hook'/'cutIn'/'pancake'/'proxyPlay'（内部调度标签），此处须看 ask.kind
    if (p.ask.kind === 'selfFollow') {
      return this.resolveSelfFollow(playerId, answer);
    }
    if (p.kind === 'proxyPlay') return this.resolveProxyPlay(playerId, answer, p);
    if (p.kind === 'pancake') return this.resolvePancake(playerId, answer);
    if (p.kind === 'cutIn') {
      if (answer.choice !== 'yes') {
        if (answer.choice === 'skipRound') {
          if (this.hasRoleFlag(playerId, 'canFreeCutIn')) this.freeCutInSkippedRound.add(playerId);
        }
        this.cutInDeclinedThisTable.add(playerId);
        return this.offerCutIn();
      }
      const cutGate = this.playGateBlocked(playerId);
      if (cutGate) return this.reaskCutIn(playerId, cutGate);
      if (!answer.cardIds?.length) return this.reaskCutIn(playerId, '请选择要打出的牌');
      const hand = this.hands.get(playerId)!;
      const cards: Card[] = [];
      for (const id of answer.cardIds) {
        const c = hand.find((x) => x.id === id);
        if (!c) return this.reaskCutIn(playerId, '手牌中没有这张牌');
        if (cards.includes(c)) return this.reaskCutIn(playerId, '重复选择了同一张牌');
        cards.push(c);
      }
      const rev = this.orderReversed();
      // 谋·小花【博识】：只能响应单牌（起牌不限，响应非单牌连炸弹也不能接）
      if (this.mouBoShiActiveFor(playerId) && this.tableCombo && this.tableCombo.type !== 'single') {
        return this.reaskCutIn(playerId, '【博识】你只能响应单牌');
      }
      const combo = this.parseForPlayer(playerId, cards);
      if (!combo) return this.reaskCutIn(playerId, '这不是合法牌型');
      const fogReason = this.fogBlockedReason(cards, combo.resolved);
      if (fogReason) return this.reaskCutIn(playerId, fogReason);
      const unoActive = this.unoActiveFor(playerId);
      const yyCut = this.isYinYangActive();
      if (this.tableUnoSuit !== null && !unoActive && !cardMatchesUnoForcedSuit(cards, this.tableUnoSuit, yyCut)) {
        return this.reaskCutIn(playerId, `【AH！NO】单王已指定花色 ${suitDisplayName(this.tableUnoSuit, yyCut)}，打出的牌须包含该花色`);
      }
      const exactMatch = this.exactMatchResponseFor(playerId);
      if (exactMatch && this.tableCombo && !isExactSameCombo(combo, this.tableCombo)) {
        return this.reaskCutIn(playerId, '【射术】响应时只能打出与桌面牌型、张数、点数完全一致的手牌');
      }
      const minCards = this.minPlayCardsFor(playerId);
      if (minCards > 1 && combo.length < minCards) {
        return this.reaskCutIn(playerId, `【只身】拥有「独」标记时，每次至少打出 ${minCards} 张手牌`);
      }
      const baseLegal = exactMatch && this.tableCombo ? isExactSameCombo(combo, this.tableCombo) : canBeat(combo, this.tableCombo, this.cfg, rev);
      const ouYaLegal =
        !this.hasSkillsDisabled(playerId) &&
        !this.isPetrified(playerId) &&
        this.hasRoleFlag(playerId, 'ouYa') &&
        ouYaCovers(combo, this.tableCombo);
      const xianChongLegal =
        this.singleBeatsPairFor(playerId) && canSingleBeatPair(combo, this.tableCombo, this.cfg, rev);
      const finishSpecial =
        !this.liu2ExemptFor(playerId) &&
        cards.length === hand.length &&
        (combo.type === 'single' || combo.type === 'pair') &&
        combo.rank === (rev ? RANK_3 : RANK_2);
      const hasFreeCut =
        (this.hasRoleFlag(playerId, 'canFreeCutIn') &&
          !this.freeCutInUsedRound.has(playerId) &&
          !this.freeCutInSkippedRound.has(playerId)) ||
        (this.yuxinBiShengRounds.get(playerId) ?? 0) > 0;
      if (!hasFreeCut && (this.hasRoleFlag(playerId, 'canCutIn') || this.hasGrantedSkill(playerId, 'wu-ming'))) {
        const playedSuits = this.tableCombo?.suitless ? new Set<number>() : this.suitsOf(this.effectiveTableCards());
        const sameSuit = !this.isSuitless(playerId) && combo.cards.some((c) => this.suitsMatch(playedSuits, c));
        if (!sameSuit) {
          return this.reaskCutIn(playerId, '响应牌中需要与被压的牌相同花色的牌（王按颜色算）');
        }
      }
      const r = this.runBeforePlayHooks(
        playerId,
        combo,
        (baseLegal || ouYaLegal || xianChongLegal) && !finishSpecial,
        0,
        false,
        finishSpecial,
        (pid, c) => {
          if (this.hasRoleFlag(pid, 'canFreeCutIn') && !(this.yuxinBiShengRounds.get(pid) ?? 0)) {
            this.freeCutInUsedRound.add(pid);
          }
          return this.commitCutIn(pid, c);
        }
      );
      if (!r.ok) return this.reaskCutIn(playerId, r.reason);
      this.requeue(r);
      return this.ok();
    }
    // 统一规范化 pickTarget 答案：若仅传了 choice（且为合法玩家 id），自动补填 targetPlayerId
    if (
      p.ask.kind === 'pickTarget' &&
      !answer.targetPlayerId &&
      answer.choice &&
      answer.choice !== 'decline' &&
      this.players.some((pl) => pl.id === answer.choice)
    ) {
      answer = { ...answer, targetPlayerId: answer.choice };
    }
    // 权威入参校验 + 不可弃权询问（declineAllowed: false）兜底
    const outcome = this.runHook(p.entry!, p.args, { answer: this.effectiveAnswer(p.ask, answer) });
    p.resume(outcome);
    return this.ok();
  }

  /** 询问答案权威规范化 + 不可弃权默认作答（防止恶意入参绕过候选约束或跳过必选惩罚） */
  private effectiveAnswer(ask: SkillAsk, raw: AskAnswer): AskAnswer {
    let answer: AskAnswer = { ...raw };
    if (ask.kind === 'guess' && answer.guess !== undefined && !Number.isInteger(answer.guess)) {
      answer.guess = undefined;
    }
    if (ask.kind === 'pickTarget') {
      if (ask.targetCandidates) {
        const candSet = new Set(ask.targetCandidates);
        if (answer.targetPlayerId && !candSet.has(answer.targetPlayerId)) {
          answer.targetPlayerId = undefined;
          if (answer.choice && answer.choice !== 'decline') answer.choice = undefined;
        }
      }
      if (ask.declineAllowed === false && !answer.targetPlayerId && ask.targetCandidates?.[0]) {
        answer = { ...answer, choice: undefined, targetPlayerId: ask.targetCandidates[0] };
      }
      return answer;
    }
    if (ask.kind === 'choice' || ask.kind === 'suit') {
      if (ask.options?.length) {
        if (
          answer.choice &&
          answer.choice !== 'decline' &&
          !ask.options.some((opt) => opt === answer.choice || opt.startsWith(answer.choice!))
        ) {
          answer.choice = undefined;
        }
        if (ask.declineAllowed === false && (!answer.choice || answer.choice === 'decline')) {
          answer = { ...answer, choice: ask.options[0] };
        }
      }
      return answer;
    }
    if (ask.kind === 'confirm') {
      if (ask.declineAllowed === false && answer.choice !== 'yes') {
        answer = { ...answer, choice: 'yes' };
      }
      return answer;
    }
    if (ask.kind === 'pickCards' && ask.cards?.length) {
      const allowedIds = new Set(ask.cards.map((c) => c.id));
      const deduped: number[] = [];
      const seen = new Set<number>();
      for (const id of answer.cardIds ?? []) {
        if (allowedIds.has(id) && !seen.has(id)) {
          seen.add(id);
          deduped.push(id);
        }
      }
      answer.cardIds = deduped;
      if (ask.declineAllowed === false) {
        const min = Math.min(Math.max(ask.min ?? 1, 1), ask.cards.length);
        const max = ask.max ?? ask.cards.length;
        if (answer.choice === 'decline' || deduped.length < min || deduped.length > max) {
          answer = { ...answer, choice: undefined, cardIds: ask.cards.slice(0, min).map((c) => c.id) };
        }
      }
      return answer;
    }
    return answer;
  }

  /** 真实终局判定（dealing 期快照会报 finished——房间判终局/计分必须看这里，不能用快照 phase） */
  get isFinished(): boolean {
    return this.phase === 'finished';
  }

  /** 当前挂起的完整询问（服务端重连时重发给被询问者；非本人返回 null） */
  currentAsk(playerId: string): SkillAsk | null {
    const p = this.pendingAsk;
    if (!p) return null;
    // 同步投票/同步暗选牌（暂信 / 走读无名博弈）：所有待提交玩家都要拿到自己的询问
    const isVoter = !!p.pendingVoters?.includes(playerId);
    if (p.playerId !== playerId && !isVoter) return null;
    if (p.ask.kind === 'pickCards' && isVoter) {
      // 同步暗选：按查看者本人手牌动态下发，双方互不可见
      return { ...p.ask, cards: [...(this.hands.get(playerId) ?? [])] };
    }
    // 盲抽（hidden pickCards）：只暴露牌背——使用虚拟负数 token，彻底杜绝抓包从真实 card.id 反推花色点数
    if (p.ask.hidden && p.ask.cards) {
      const masked = p.ask.cards.map((_, idx) => ({ id: -(idx + 1), deck: 0, rank: 0, suit: 0 }) as unknown as Card);
      return { ...p.ask, cards: masked };
    }
    return p.ask;
  }

  /** 同步投票的待投玩家（服务端按人广播暂信询问）；非投票询问返回 null */
  get pendingBallotVoters(): string[] | null {
    return this.pendingAsk?.pendingVoters ?? null;
  }

  /** 同步投票/同步暗选超时：未提交的按默认项处理后结算 */
  expireBallot(): ActionResult {
    if (this.phase !== 'playing') return fail('游戏已结束');
    const p = this.pendingAsk;
    if (!p || !p.votes || !p.pendingVoters) return fail('没有待处理的投票');
    if (p.ask.kind === 'pickCards') {
      for (const id of p.pendingVoters) {
        const firstId = this.hands.get(id)?.[0]?.id;
        p.votes.set(id, firstId !== undefined ? String(firstId) : '-1');
      }
    } else {
      const opts = p.ask.options ?? [];
      const fallback = opts.includes('accept') ? 'accept' : (opts[0] ?? 'accept');
      for (const id of p.pendingVoters) p.votes.set(id, fallback);
    }
    p.pendingVoters = [];
    const votesObj = Object.fromEntries(p.votes);
    const onVotes = p.onVotes;
    const votes = p.votes;
    this.pendingAsk = null;
    if (onVotes) {
      onVotes(votes);
    } else if (p.entry) {
      const outcome = this.runHook(p.entry, p.args, { votes: votesObj });
      p.resume(outcome);
    }
    return this.ok();
  }

  /** 当前挂起询问的玩家 id（无则 null） */
  get pendingAskPlayerId(): string | null {
    return this.pendingAsk?.playerId ?? null;
  }

  /** 当前轮到行动的玩家 id（供服务端代操路由使用） */
  currentTurnPlayerId(): string | null {
    return this.turnPlayerId;
  }

  /** 操作控制者：信徒返回所属莺酱 id，真实玩家返回自己 */
  controllerOf(playerId: string): string {
    const p = this.players.find((x) => x.id === playerId);
    return p?.believer?.ownerId ?? playerId;
  }

  /** 是否为信徒座位 */
  private isBeliever(playerId: string): boolean {
    return !!this.players.find((x) => x.id === playerId)?.believer;
  }

  /** 查看者能否看到目标手牌（含信徒与宿主互透） */
  private canSeeHand(viewerId: string, target: EnginePlayer, revealAll: boolean, isFinished: boolean): boolean {
    if (target.id === viewerId || revealAll || isFinished || this.publicHandFor(target.id)) return true;
    if (target.believer?.ownerId === viewerId) return true;
    if (target.believer?.hostId === viewerId) return true;
    return this.players.some(
      (b) => b.believer?.kind === 'parasitic' && b.believer.ownerId === viewerId && b.believer.hostId === target.id
    );
  }

  /** 在宿主上家召唤一个信徒座位（不计入真实人数/记分，永不获胜） */
  private summonBeliever(
    ownerId: string,
    opts: { hostId: string; kind: 'native' | 'parasitic'; initialCards: number; minHand?: number }
  ): string | null {
    const hostIdx = this.players.findIndex((p) => p.id === opts.hostId);
    if (hostIdx < 0) return null;
    const host = this.players[hostIdx]!;
    if (this.eliminated.has(host.id)) return null;
    if (opts.kind === 'parasitic') {
      if (host.believer) return null;
      if (this.hasParasiticBeliever(host.id)) return null;
    }
    const id = `believer:${ownerId}:${++this.believerSeq}`;
    const name = opts.kind === 'native' ? '原生信徒' : `寄生信徒·${host.name}`;
    const believer: BelieverMeta = {
      ownerId,
      hostId: host.id,
      kind: opts.kind,
      ...(opts.minHand !== undefined ? { minHand: opts.minHand } : {}),
    };
    const player: EnginePlayer = { id, name, roleId: '', believer };
    // 顺时针插入在宿主下标处、逆时针插入在宿主后一位，确保当前方向下 nextSeat(believerId) === hostId（位于宿主上家）
    const insertIdx = this.turnDirectionVal === 1 ? hostIdx : hostIdx + 1;
    this.players.splice(insertIdx, 0, player);
    this.hands.set(id, []);
    const drawn = this.rawDraw(id, opts.initialCards, null, { isInitialDeal: true });
    this.lastHandCounts.set(id, drawn);
    if (this.phase === 'playing' && drawn > 0) {
      this.emit({ type: 'cards:drawn', playerId: id, count: drawn });
    }
    this.emit({
      type: 'believer:summoned',
      believerId: id,
      ownerId,
      hostId: host.id,
      kind: opts.kind,
      name,
    });
    return id;
  }

  /** 移除信徒座位：剩余手牌/标记牌直进弃牌堆，清理引用，修正 passCount */
  private removeBeliever(believerId: string, reason: string): void {
    const idx = this.players.findIndex((p) => p.id === believerId);
    if (idx < 0) return;
    const p = this.players[idx]!;
    if (!p.believer) return;
    const nextAfter = this.nextSeat(believerId);
    const meta = p.believer;
    if (this.roundLeaderId === believerId) this.roundLeaderId = nextAfter;
    if (this.roundLastPlayerId === believerId) this.roundLastPlayerId = nextAfter;
    if (this.forcedLeaderId === believerId) this.forcedLeaderId = null;
    if (this.provisionalLeadId === believerId) this.provisionalLeadId = null;
    if (this.pendingRoundLeaderId === believerId) this.pendingRoundLeaderId = nextAfter;
    if (this.tableOwnerId === believerId) this.tableResponderRestrict = null;
    if (this.turnPlayerId === believerId) {
      this.turnPlayerId = nextAfter !== believerId ? nextAfter : null;
    }
    const hand = this.hands.get(believerId) ?? [];
    this.hands.delete(believerId);
    const heldCards = (this.held.get(believerId) ?? []).flatMap((g) => g.cards);
    this.held.delete(believerId);
    const smokeCards = this.smokeMarks.get(believerId) ?? [];
    this.smokeMarks.delete(believerId);
    const zhuoCards = this.zhuoMarks.get(believerId) ?? [];
    this.zhuoMarks.delete(believerId);
    const sleepCards = this.sleepHouse.get(believerId) ?? [];
    this.sleepHouse.delete(believerId);
    const starCards = this.starPivot.get(believerId) ?? [];
    this.starPivot.delete(believerId);
    const peekCards = this.peekPools.get(believerId) ?? [];
    this.peekPools.delete(believerId);
    const placedCards: Card[] = [];
    for (const [key, cards] of [...this.boardCards.entries()]) {
      if (key.endsWith(`:${believerId}`)) {
        placedCards.push(...cards);
        this.boardCards.delete(key);
      }
    }
    const allDisc = [...hand, ...heldCards, ...smokeCards, ...zhuoCards, ...sleepCards, ...starCards, ...peekCards, ...placedCards];
    if (allDisc.length > 0) this.discardCards(allDisc);
    this.directorStudents.delete(believerId);
    this.babies.delete(believerId);
    if (this.shuYao.targetId === believerId) {
      this.shuYao = { targetId: null, masterId: null, permanent: false };
    }
    if (this.deferredResponderId === believerId) this.setDeferredResponder(null);
    if (this.guiCaiArmedId === believerId) this.guiCaiArmedId = null;
    this.eliminated.delete(believerId);
    this.petrified.delete(believerId);
    this.asleep.delete(believerId);
    this.yuxinBiShengRounds.delete(believerId);
    this.devPending.delete(believerId);
    this.skipNextResponseIds.delete(believerId);
    this.minPlayCardCount.delete(believerId);
    this.playerWildCardIds.delete(believerId);
    this.zouduState.delete(believerId);
    this.passedThisTable.delete(believerId);
    this.lastHandCounts.delete(believerId);
    this.pendingMods.delete(believerId);
    this.forcedPass.delete(believerId);
    this.activeBan.delete(believerId);
    this.activeBanMeta.delete(believerId);
    this.pendingBan.delete(believerId);
    this.pendingBanMeta.delete(believerId);
    this.roundBanned.delete(believerId);
    this.roundBannedMeta.delete(believerId);
    this.roundPlayOnlyBan.delete(believerId);
    this.roundPlayOnlyBanMeta.delete(believerId);
    this.roundSkillsDisabled.delete(believerId);
    this.roundSkillsDisabledMeta.delete(believerId);
    this.petrifiedMeta.delete(believerId);
    this.handLimitExempt.delete(believerId);
    this.handLimitExemptPrev.delete(believerId);
    this.players.splice(idx, 1);
    this.passCount = Math.min(this.passCount, Math.max(0, this.activeCount() - 1));
    this.emit({
      type: 'believer:removed',
      believerId,
      ownerId: meta.ownerId,
      hostId: meta.hostId,
      kind: meta.kind,
      reason,
    });
  }

  private hasParasiticBeliever(hostId: string): boolean {
    return this.players.some((p) => p.believer?.kind === 'parasitic' && p.believer.hostId === hostId);
  }

  /** 确保带下限的信徒（原生信徒）手牌补足至 minHand */
  private ensureBelieverMinHands(): void {
    if (this.phase !== 'playing') return;
    for (const p of [...this.players]) {
      const minHand = p.believer?.minHand;
      if (minHand === undefined || this.eliminated.has(p.id)) continue;
      const hand = this.hands.get(p.id);
      if (!hand || hand.length >= minHand) continue;
      const drawn = this.rawDraw(p.id, minHand - hand.length);
      if (drawn > 0) this.emit({ type: 'cards:drawn', playerId: p.id, count: drawn });
    }
  }

  /** 手牌归零的寄生信徒直接消失（不判胜） */
  private cleanupZeroHandParasiticBelievers(): void {
    if (this.phase !== 'playing') return;
    for (const p of [...this.players]) {
      if (p.believer?.kind !== 'parasitic') continue;
      if (this.handHeldTotal(p.id) === 0) {
        this.removeBeliever(p.id, '手牌归零，寄生消失');
      }
    }
  }

  /** 真实存活玩家数（排除信徒） */
  private realActiveCount(): number {
    return this.players.filter((p) => !p.believer && !this.eliminated.has(p.id)).length;
  }

  /** 按查看者过滤的完整快照（其他人只发手牌数）。
   *  revealAll：开发者账号（Elm / 挂哥）测试用，把所有人的手牌与真实手牌数一并下发。 */
  snapshotFor(viewerId: string, opts: { revealAll?: boolean } = {}): GameSnapshot {
    const revealAll = opts.revealAll === true;
    const isFinished = this.phase === 'finished';
    return {
      phase: this.phase === 'playing' ? 'playing' : 'finished',
      roundSeq: this.roundSeq,
      players: this.players.map((p) => {
        const canSee = this.canSeeHand(viewerId, p, revealAll, isFinished);
        return {
          id: p.id,
          name: p.name,
          roleId: p.roleId,
          // 神秘（辛歼）：手牌数不可探查——对其他玩家发 -1（客户端显示 ??）；被互透或终局摊牌时公开真实张数
          handCount:
            !canSee && p.id === this.mysticPlayerId
              ? -1
              : this.hands.get(p.id)?.length ?? 0,
          hand: canSee ? [...(this.hands.get(p.id) ?? [])] : null,
          connected: true,
          eliminated: this.eliminated.has(p.id),
          roleState: this.sanitizeRoleState(
            this.roleStates.get(p.id),
            p.id === viewerId || revealAll || isFinished || p.believer?.ownerId === viewerId
          ),
          skillRemaining: (() => {
            const role = this.roles.get(p.roleId);
            if (!role) return undefined;
            const map: Record<string, number | null> = {};
            let any = false;
            for (const s of role.skills) {
              if (s.limit) {
                map[s.id] = this.usage.remaining(p.id, s.id, s.limit);
                any = true;
              }
            }
            return any ? map : undefined;
          })(),
          /** 吐饼（R.F）：倒置成饼的张数（公开张数、牌面对所有人不可见） */
          pancakeCount: this.pancakes.get(p.id)?.length ?? 0,
          /** 尖叫（苗条）：扣置张数（公开张数；牌面只对苗条自己可见） */
          heldCount: (this.held.get(p.id) ?? []).reduce((s, g) => s + g.cards.length, 0),
          held: p.id === viewerId ? (this.held.get(p.id) ?? []).map((g) => ({ kind: g.kind, cards: [...g.cards] })) : null,
          /** 尖叫（苗条）：扣置组公开信息（类型 + 张数所有人可见；牌面只对苗条自己可见） */
          heldGroups: (this.held.get(p.id) ?? []).map((g) => ({ kind: g.kind, count: g.cards.length })),
          ...(p.believer ? { believer: { ...p.believer } } : {}),
        };
      }),
      /** 温柔（组长）：本回合被标为「宝贝」的玩家（不得响应组长的出牌；界面展示标记） */
      babyIds: [...this.babies],
      /** 标宝贝者（组长本人）；宝贝响应桌面牌时与 tableOwnerId 同值即被拒（客户端预览门控用） */
      babyOwnerId: this.babyOwnerId,
      /** 血压（硝烟）：受高血压保护的玩家（手牌 ≥8，其余人的技能不能对其生效；界面展示标记） */
      bpProtectedIds: this.players.filter((p) => this.bpProtected(p.id)).map((p) => p.id),
      petrifiedIds: this.players.filter((p) => this.isPetrified(p.id)).map((p) => p.id),
      asleepIds: this.players.filter((p) => this.isAsleep(p.id)).map((p) => p.id),
      sleepHouses: this.players
        .map((p) => ({ playerId: p.id, cards: [...(this.sleepHouse.get(p.id) ?? [])] }))
        .filter((h) => h.cards.length > 0),
      /** 星枢（嘟嘟可）：只公开张数——暗置私有区，连持有者自己也不知道是哪张牌（2026-12-09 用户定稿） */
      starPivots: this.players
        .filter((p) => this.starPivotCount(p.id) > 0)
        .map((p) => ({
          playerId: p.id,
          count: this.starPivotCount(p.id),
          cards: null,
        })),
      skillsLostIds: [...this.skillsLost],
      deckCount: this.deck.length,
      discardCount: this.discarded.length,
      /** 神秘（辛歼）：独立牌堆/弃牌堆张数只对自己可见 */
      privateDeckCount: viewerId === this.mysticPlayerId ? this.privateDeck.length : null,
      privateDiscardCount: viewerId === this.mysticPlayerId ? this.privateDiscard.length : null,
      /** 翻牌展示区：判定牌公开，所有人都能看（角色须在动作内清空） */
      revealed: [...this.revealedPool],
      table: this.tableCombo,
      /** 桌面一手牌的归属者（含亢奋/再问归属改写；起牌前为 null；客户端宝贝预览门控用） */
      tableOwnerId: this.tableOwnerId === '' ? null : this.tableOwnerId,
      /** 端庄（轴承）翻面：预览与正常出牌共用（情况一接上一手用） */
      prevTable: this.prevTableCombo,
      tableSide: [...this.tableSide],
      /** 端庄（轴承）翻面：桌旁牌背展示的翻面牌 id */
      tableSideHidden: [...this.tableSideHidden],
      /** 弃牌暂存区：本回合公开弃置的牌（轮末进弃牌堆） */
      stagedDiscards: this.stagedDiscards.map((e) => ({ playerId: e.playerId, cards: [...e.cards] })),
      tableRemovedCards:
        this.tableRemovedCards.size > 0 ? Object.fromEntries(this.tableRemovedCards.entries()) : undefined,
      /** 迷雾（德育·常侍）：本回合迷雾展示区公开的禁令牌（全场可见；轮末进弃牌堆） */
      fogCard: this.roundFogCard ? { ...this.roundFogCard } : null,
      /** 石巨（烟·雪灾）：各玩家身上的烟雾标记牌 */
      smokeMarks: this.players
        .map((p) => ({ playerId: p.id, cards: [...(this.smokeMarks.get(p.id) ?? [])] }))
        .filter((e) => e.cards.length > 0),
      /** 诱瑶（茕莜）：当前「淑瑶」玩家 id */
      shuYaoId: this.shuYao.targetId,
      orderReversed: this.orderReversed(),
      tableRankNote: this.tableRankNote,
      /** 红楼梦（地坛）：被诅咒（含下一轮生效中）的玩家，界面展示标记 */
      cursedPlayerIds: [...new Set([...this.activeBan, ...this.pendingBan.keys()])],
      /** 见习（陈正）：本回合罚站不得出牌的玩家，界面展示标记 */
      roundBannedIds: [...this.roundBanned],
      /** 锁喉（南丁格尔）/ 滚出去（古董）：本回合仅不得出牌的玩家，界面展示标记 */
      roundPlayOnlyBannedIds: [...this.roundPlayOnlyBan],
      /** 滚出去（古董）：本回合失去所有技能的玩家，界面展示标记 */
      roundSkillsDisabledIds: [...this.roundSkillsDisabled],
      /** 吐饼（R.F）：已取消「吃过饼不能过」限制，保留字段兼容 */
      pancakeNoPass: false,
      directorStudents: [...this.directorStudents.entries()].map(([playerId, s]) => ({
        playerId,
        directorId: s.directorId,
        honorary: s.honorary,
      })),
      directorMustPlay:
        viewerId === this.turnPlayerId && this.tableCombo !== null && this.isDirectorMustPlay(viewerId),
      mustPlay:
        viewerId === this.turnPlayerId && this.tableCombo !== null && this.isRoleMustPlay(viewerId),
      wildCardIds: this.wildCardIdsForSnapshot(viewerId),
      copiedRoles: this.copiedRoles.get(viewerId)?.map((r) => ({ ...r })),
      biShengRounds: this.yuxinBiShengRounds.get(viewerId),
      sealedSkillIds: [...this.sealedSkills.keys()],
      zhuoMarks: [...this.zhuoMarks.entries()]
        .filter(([, cards]) => cards.length > 0)
        .map(([playerId, cards]) => ({ playerId, cards: [...cards] })),
      boardCards: [...this.boardCards.entries()]
        .filter(([, cards]) => cards.length > 0)
        .map(([key, cards]) => {
          const sep = key.indexOf(':');
          return {
            zone: sep >= 0 ? key.slice(0, sep) : 'default',
            playerId: sep >= 0 ? key.slice(sep + 1) : key,
            cards: [...cards],
          };
        }),
      deYuMarks: (() => {
        this.pruneDeYuMarks();
        if (this.deYuMarks.size === 0) return undefined;
        return [...this.deYuMarks.entries()].map(([ownerId, m]) => ({
          ownerId,
          targetId: m.targetId,
          card: m.card,
        }));
      })(),
      gengZiDdzActive: this.gengZiDdzActiveFor(viewerId) || undefined,
      yinYangActive: this.isYinYangActive() || undefined,
      roundYinYang: this.isYinYangActive() ? this.roundYinYangState() : undefined,
      guiCaiArmedId: this.guiCaiArmedId,
      turnDirection: this.turnDirectionVal,
      tableUnoSuit: this.tableUnoSuit,
      unoDrawnThisTurn: this.unoDrawnThisTurn && viewerId === this.turnPlayerId,
      unoStarterAwaitingOthers: this.unoStarterAwaitingOthers,
      unoAwakenedIds: [...this.unoAwakenedIds],
      grantedSkills: [...(this.grantedSkills.get(viewerId) ?? [])],
      secretaryId: this.secretaryIdVal,
      pivotHidden: this.pivotHidden
        ? {
            ownerId: this.pivotHidden.ownerId,
            count: this.pivotHidden.combo.cards.length,
            cards:
              this.pivotHidden.revealed || viewerId === this.pivotHidden.ownerId
                ? [...this.pivotHidden.combo.cards]
                : null,
            revealed: this.pivotHidden.revealed,
          }
        : null,
      globalSkillsDisabledRounds: this.globalSkillsDisabledRounds,
      zouduStates:
        this.zouduState.size > 0
          ? [...this.zouduState.entries()]
              .filter(([pid]) => !this.eliminated.has(pid))
              .map(([playerId, z]) => ({
                playerId,
                active: z.active && !this.hasSkillsDisabled(playerId) && !this.isPetrified(playerId),
                roundsLeft: z.roundsLeft,
                permanent: z.permanent,
                pending: !z.active && (z.pendingPermanent || z.pendingRounds > 0),
              }))
          : undefined,
      minPlayCards: this.minPlayCardsFor(viewerId) > 1 ? this.minPlayCardsFor(viewerId) : undefined,
      petrifiedDetails: [...this.petrified.entries()].map(([playerId, roundsLeft]) => ({
        playerId,
        roundsLeft,
        sourceSkillName: this.petrifiedMeta.get(playerId)?.skillName ?? '石化',
      })),
      curseDetails: [
        ...[...this.activeBan].map((playerId) => {
          const meta = this.activeBanMeta.get(playerId);
          return {
            playerId,
            skillName: meta?.skillName ?? '红楼梦',
            badgeLabel: meta?.badgeLabel ?? meta?.skillName ?? '红楼梦',
            pending: false,
          };
        }),
        ...[...this.pendingBan.keys()]
          .filter((playerId) => !this.activeBan.has(playerId))
          .map((playerId) => {
            const meta = this.pendingBanMeta.get(playerId);
            return {
              playerId,
              skillName: meta?.skillName ?? '红楼梦',
              badgeLabel: meta?.badgeLabel ?? meta?.skillName ?? '红楼梦',
              pending: true,
            };
          }),
      ],
      playOnlyBanDetails: [...this.roundPlayOnlyBan].map((playerId) => {
        const meta = this.roundPlayOnlyBanMeta.get(playerId);
        return {
          playerId,
          skillName: meta?.skillName ?? '禁出',
          badgeLabel: meta?.badgeLabel ?? meta?.skillName ?? '禁出',
        };
      }),
      roundSkillsDisabledDetails: [...this.roundSkillsDisabled].map((playerId) => ({
        playerId,
        skillName: this.roundSkillsDisabledMeta.get(playerId)?.skillName ?? '失技',
      })),
      skillsLostDetails: [...this.skillsLost].map((playerId) => ({
        playerId,
        skillName: this.skillsLostMeta.get(playerId)?.skillName ?? '失技',
      })),
      tableResponderRestrict: this.tableCombo ? this.tableResponderRestrict : null,
      turnPlayerId: this.turnPlayerId,
      roundLeaderId: this.roundLeaderId,
      winnerId: this.winnerId,
      scoreDeltas: this.phase === 'finished' ? this.scoreDeltas : null,
      totals: { ...this.scores },
      pendingAsk:
        this.pendingAsk &&
        // 私密：devSwap（Elm 自定义摸牌）询问只对被询问者可见——别人看不到询问、也看不到「刚摸到 X」的 prompt
        (this.pendingAsk.ask.kind !== 'devSwap' || viewerId === this.pendingAsk.playerId)
          ? (() => {
              const pa = this.pendingAsk!;
              const isAskViewer =
                revealAll ||
                viewerId === pa.playerId ||
                this.controllerOf(pa.playerId) === viewerId ||
                !!pa.pendingVoters?.some((v) => v === viewerId || this.controllerOf(v) === viewerId);
              const isPrivatePrompt =
                pa.ask.hidden === true ||
                pa.ask.kind === 'order' ||
                /[♠♥♣♦]|大王|小王/.test(pa.ask.prompt);
              return {
                askId: pa.ask.askId!,
                playerId: pa.playerId,
                kind: pa.ask.kind,
                prompt: isAskViewer || !isPrivatePrompt ? pa.ask.prompt : '等待玩家响应技能…',
                timeoutMs: pa.ask.timeoutMs!,
                // 同步投票：把还没投票的人一起带出去，客户端据此让每个投票者都能看到询问/画「询问中」
                ...(pa.pendingVoters ? { voters: [...pa.pendingVoters] } : {}),
              };
            })()
          : null,
    };
  }

  /** 服务端掉线兜底用：返回引擎权威校验通过的可出牌 cardIds 列表（支持起牌/接牌/UNO/闪击/无问/射术等全部规则） */
  legalPlaysForFallback(playerId: string): number[][] {
    if (this.phase !== 'playing' || this.pendingAsk) return [];
    if (this.playGateBlocked(playerId)) return [];
    const combos = this.tableCombo === null ? this.legalLeadCombos(playerId) : this.legalResponses(playerId);
    return combos.map((c) => c.cards.map((card) => card.id));
  }

  /** 对非本人查看者过滤 roleState 中的私密牌面/暗选/暂存字段，保留公开 UI 计数与徽标字段 */
  private sanitizeRoleState(raw: unknown, allowPrivate: boolean): unknown {
    if (allowPrivate || raw === null || raw === undefined || typeof raw !== 'object') return raw;
    const PRIVATE_KEYS = new Set([
      'peeked',
      'peek',
      'dancePool',
      'jianxiDrewIds',
      'drafted',
      'pendingSwaps',
      'trade',
      'mouSuan',
      'chuanYinCardId',
      'chuanYinRank',
      'predicted',
      'xiYuPending',
      'pending',
      'kickPrepickedIds',
      'replaceHandPick',
      'fanWenFlow',
      'mingIds',
      'gate',
      'gateTargetId',
      'chiXingPending',
      'zhuiSiProxyActive',
      'blindCards',
      'secretCards',
    ]);
    const isCardLike = (v: unknown): boolean =>
      !!v &&
      typeof v === 'object' &&
      typeof (v as Card).id === 'number' &&
      typeof (v as Card).rank === 'number' &&
      typeof (v as Card).suit === 'number' &&
      typeof (v as Card).deck === 'number';
    const clean = (val: unknown): unknown => {
      if (val === null || val === undefined || typeof val !== 'object') return val;
      if (Array.isArray(val)) {
        if (val.some(isCardLike)) return undefined;
        return val.map(clean).filter((x) => x !== undefined);
      }
      if (isCardLike(val)) return undefined;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (PRIVATE_KEYS.has(k)) continue;
        const next = clean(v);
        if (next !== undefined) out[k] = next;
      }
      return out;
    };
    return clean(raw);
  }

  get playerIds(): string[] {
    return this.players.map((p) => p.id);
  }

  /** 获取玩家自身角色 + 当前未被封禁的复制角色定义列表（屿昕【仿制】） */
  private effectiveRolesOf(playerId: string): RoleDef[] {
    const out: RoleDef[] = [];
    const p = this.players.find((x) => x.id === playerId);
    const own = p ? this.roles.get(p.roleId) : undefined;
    if (own) out.push(own);
    if (!this.hasSkillsDisabled(playerId)) {
      for (const rec of this.copiedRoles.get(playerId) ?? []) {
        const cr = this.roles.get(rec.roleId);
        if (cr) out.push(cr);
      }
    }
    return out;
  }

  /** 玩家自身或已复制角色是否具有某引擎级标志 */
  private hasRoleFlag<K extends keyof RoleDef>(playerId: string, key: K): boolean {
    return this.effectiveRolesOf(playerId).some((r) => Boolean(r[key]));
  }

  /** 洄游（海棠）：该玩家出牌是否切换正/倒序（含复制海棠） */
  private flipsOrderFor(playerId: string): boolean {
    if (this.orderFlippers.has(playerId)) return true;
    if (this.hasSkillsDisabled(playerId)) return false;
    return (this.copiedRoles.get(playerId) ?? []).some((rec) => !!this.roles.get(rec.roleId)?.flipsOrderOnPlay);
  }

  /** 该玩家是否可单王单独打出（橐驼诅咒；服务端掉线兜底/测试用） */
  soloJokerAllowed(playerId: string): boolean {
    return this.hasRoleFlag(playerId, 'soloJoker');
  }

  /** 自信（星劫）：该玩家手牌是否对所有人公开（快照下发真实手牌） */
  private publicHandFor(playerId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    return !!p && !!this.roles.get(p.roleId)?.publicHand;
  }

  /** 视作王（党委【闪击】+ 兰登伯爵【进步】♦）：该玩家手牌里「可当王用」的牌 id 集合 */
  private wildIdsOf(playerId: string): ReadonlySet<number> {
    if (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId)) return EMPTY_WILD;
    const rankSet = new Set<Rank>();
    for (const r of this.effectiveRolesOf(playerId)) {
      for (const wr of r.wildRanks ?? []) rankSet.add(wr);
    }
    const dyn = this.playerWildCardIds.get(playerId);
    if (rankSet.size === 0 && (!dyn || dyn.size === 0)) return EMPTY_WILD;
    const hand = this.hands.get(playerId) ?? [];
    const out = new Set<number>();
    for (const c of hand) {
      if ((isRank(c.rank) && rankSet.has(c.rank)) || (dyn && dyn.has(c.id))) {
        out.add(c.id);
      }
    }
    return out;
  }

  private wildCardIdsForSnapshot(viewerId: string): number[] | undefined {
    if (this.hasSkillsDisabled(viewerId) || this.isPetrified(viewerId)) return undefined;
    const dyn = this.playerWildCardIds.get(viewerId);
    if (!dyn || dyn.size === 0) return undefined;
    const handIds = new Set((this.hands.get(viewerId) ?? []).map((c) => c.id));
    const list = [...dyn].filter((id) => handIds.has(id));
    return list.length > 0 ? list : undefined;
  }

  /** 无问（德育·常侍）：该玩家的顺子是否视作均数炸弹（被石化或失去技能时失效） */
  private straightAsBombFor(playerId: string): boolean {
    if (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId)) return false;
    return this.hasRoleFlag(playerId, 'straightAsBomb');
  }

  /** 巨能柱（界·柱神）：对方出牌张数 ≥2 时可分别响应每一张牌（被石化或失去技能时失效） */
  private elmySplitFor(playerId: string): boolean {
    if (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId)) return false;
    return this.hasRoleFlag(playerId, 'elmySplitResponse');
  }

  /** 迷雾（德育·常侍）：校验一手牌是否违反本回合迷雾禁令（同花色或同点数不得打出；支持老刘【阴阳】2 花色） */
  private fogBlockedReason(cards: Card[], resolved?: { cardId: number; rank: CardRank }[]): string | null {
    const fog = this.roundFogCard;
    if (!fog) return null;
    if (isJoker(fog)) return '【迷雾】本回合全场不得打出手牌';
    const yy = this.isYinYangActive();
    const fogSuit = yy ? yinYangSuit(fog) : fog.suit;
    const suitSym = suitDisplayName(fogSuit, yy);
    for (const c of cards) {
      if (yy ? yinYangSuit(c) === fogSuit : !isJoker(c) && c.suit === fog.suit) {
        return yy
          ? `【迷雾】本回合禁止打出「${suitSym}」花色的牌`
          : `【迷雾】本回合禁止打出花色 ${suitSym} 的牌`;
      }
      if (!isJoker(c) && c.rank === fog.rank) {
        return `【迷雾】本回合禁止打出点数 ${rankLabel(fog.rank)} 的牌`;
      }
    }
    if (resolved) {
      for (const r of resolved) {
        if (r.rank === fog.rank) {
          return `【迷雾】本回合禁止打出点数 ${rankLabel(fog.rank)} 的牌`;
        }
      }
    }
    return null;
  }

  /**
   * 出牌解析（含【闪击】双解释 + 【无问】顺子视作均数炸弹）：先按「这些牌就是它本来的点数」解析；
   * 解析不出、或解析出来压不过桌面时，再按「这些牌是王」解析一次。
   */
  private parseForPlayer(playerId: string, cards: Card[]): Combo | null {
    const rev = this.orderReversed();
    // 拙算（耿子）：本回合首次出牌且手牌为全场最多（含并列）→ 完整斗地主出牌规则（王不当百搭，4 张起炸）
    if (this.gengZiDdzActiveFor(playerId)) {
      return parseDdzCombo(cards, rev);
    }
    const solo = this.soloJokerAllowed(playerId) || this.unoActiveFor(playerId);
    const asBomb = this.straightAsBombFor(playerId);
    const wrap = (c: Combo | null): Combo | null => (c && asBomb && c.type === 'straight' ? straightAsBombCombo(c) : c);
    const plain = wrap(parseCombo(cards, this.cfg, rev, solo));
    const wild = this.wildIdsOf(playerId);
    let best = plain;
    if (wild.size > 0) {
      const alt = wrap(parseCombo(cards, this.cfg, rev, solo, wild));
      if (alt) {
        if (!best || (this.tableCombo && !canBeat(best, this.tableCombo, this.cfg, rev) && canBeat(alt, this.tableCombo, this.cfg, rev))) {
          best = alt;
        }
      }
    }
    if (
      !best &&
      this.elmySplitFor(playerId) &&
      this.tableCombo &&
      Math.max(this.tableCombo.length, this.tableCombo.cards.length) >= 2 &&
      cards.length === Math.max(this.tableCombo.length, this.tableCombo.cards.length)
    ) {
      best = elmySplitResponseCombo(cards, this.tableCombo, this.cfg, rev, solo);
    }
    if (!best && this.guiCaiArmedId === playerId && this.tableCombo && cards.length === this.tableCombo.length) {
      best = guiCaiResponseCombo(cards, this.tableCombo, this.cfg, rev, solo);
    }
    // 谋·小花【博识】：响应单牌时，若原解析不合法或压不过（如 3+3 凑单 6 压单 5），尝试 2~3 张 mod 13 代替单牌
    if (
      this.mouBoShiActiveFor(playerId) &&
      this.tableCombo?.type === 'single' &&
      cards.length >= 2 &&
      cards.length <= 3 &&
      (!best || !canBeat(best, this.tableCombo, this.cfg, rev))
    ) {
      const m13 = mouXiaoHuaMod13Combo(cards, this.tableCombo, rev);
      if (m13) best = m13;
    }
    return best;
  }

  /** 可出牌组合（含【闪击】双解释 + 【无问】顺子视作均数炸弹 + 【迷雾】封禁过滤） */
  private playableOf(playerId: string, table: Combo | null, liu2Exempt: boolean): Combo[] {
    const rev = this.orderReversed();
    const solo = this.soloJokerAllowed(playerId) || this.unoActiveFor(playerId);
    const asBomb = this.straightAsBombFor(playerId);
    const hand = this.hands.get(playerId)!;
    const wild = this.wildIdsOf(playerId);
    if (this.mouBoShiActiveFor(playerId) && table && table.type !== 'single') {
      return [];
    }
    const yy = this.isYinYangActive();
    if (this.gengZiDdzActiveFor(playerId)) {
      let ddzOut = listPlayableDdz(hand, table, this.cfg, rev);
      if (this.roundFogCard) {
        ddzOut = ddzOut.filter((c) => !this.fogBlockedReason(c.cards, c.resolved));
      }
      if (this.tableUnoSuit !== null) {
        const fs = this.tableUnoSuit;
        ddzOut = ddzOut.filter((c) => cardMatchesUnoForcedSuit(c.cards, fs, yy));
      }
      const minCards = this.minPlayCardsFor(playerId);
      if (minCards > 1) {
        ddzOut = ddzOut.filter((c) => c.length >= minCards);
      }
      return ddzOut;
    }
    if (this.unoActiveFor(playerId)) {
      const unoHand20 = hand.length === 20;
      const unoAwakened = this.unoAwakenedIds.has(playerId);
      const tableSuit = this.tableUnoSuit;
      const unoOwnMulti = this.unoOwnMultiTable(playerId, table);
      const seenUno = new Set<string>();
      let unoOut: Combo[] = [];
      for (const c of hand) {
        if (hand.length === 1 && isJoker(c)) continue;
        if (!liu2Exempt && hand.length === 1 && c.rank === (rev ? RANK_3 : RANK_2)) continue;
        if (!isUnoSingleBeat(c, table, tableSuit, unoOwnMulti, yy)) continue;
        const parsed = parseCombo([c], this.cfg, rev, true);
        if (!parsed) continue;
        const key = `${comboKey(parsed)}|${c.id}`;
        if (!seenUno.has(key)) {
          seenUno.add(key);
          unoOut.push(parsed);
        }
      }
      if (unoHand20 || unoAwakened) {
        const normal = listPlayable(hand, table, this.cfg, rev, true, liu2Exempt);
        for (const c of normal) {
          if (!unoHand20 && c.length < 3) continue;
          if (tableSuit !== null && !cardMatchesUnoForcedSuit(c.cards, tableSuit, yy)) continue;
          const key = `${comboKey(c)}|${c.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
          if (!seenUno.has(key)) {
            seenUno.add(key);
            unoOut.push(c);
          }
        }
      }
      if (this.roundFogCard) {
        unoOut = unoOut.filter((c) => !this.fogBlockedReason(c.cards, c.resolved));
      }
      const minCards = this.minPlayCardsFor(playerId);
      if (minCards > 1) {
        unoOut = unoOut.filter((c) => c.length >= minCards);
      }
      return unoOut;
    }
    if (table && this.exactMatchResponseFor(playerId)) {
      const leadBase = listPlayable(hand, null, this.cfg, rev, solo, liu2Exempt);
      const leadAlt = wild.size > 0 ? listPlayable(hand, null, this.cfg, rev, solo, liu2Exempt, wild) : [];
      const seenExact = new Set<string>();
      let exactOut: Combo[] = [];
      for (const c of [...leadBase, ...leadAlt]) {
        if (!isExactSameCombo(c, table)) continue;
        const key = `${comboKey(c)}|${c.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
        if (seenExact.has(key)) continue;
        seenExact.add(key);
        exactOut.push(c);
      }
      if (this.roundFogCard) {
        exactOut = exactOut.filter((c) => !this.fogBlockedReason(c.cards, c.resolved));
      }
      if (this.tableUnoSuit !== null) {
        const fs = this.tableUnoSuit;
        exactOut = exactOut.filter((c) => cardMatchesUnoForcedSuit(c.cards, fs, yy));
      }
      const minCards = this.minPlayCardsFor(playerId);
      if (minCards > 1) {
        exactOut = exactOut.filter((c) => c.length >= minCards);
      }
      return exactOut;
    }
    const base = listPlayable(hand, table, this.cfg, rev, solo, liu2Exempt);
    let out = [...base];
    const seen = new Set(out.map((c) => `${comboKey(c)}|${c.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`));
    if (wild.size > 0) {
      const alt = listPlayable(hand, table, this.cfg, rev, solo, liu2Exempt, wild);
      for (const c of alt) {
        const key = `${comboKey(c)}|${c.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(c);
      }
    }
    if (asBomb) {
      // 【无问】顺子一律视作均数炸弹：移除普通顺子条目，改为用均数炸弹口径重新判定能否领出/压牌
      out = out.filter((c) => c.type !== 'straight');
      const seenBomb = new Set(out.map((c) => `${comboKey(c)}|${c.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`));
      const leadStraights = listPlayable(hand, null, this.cfg, rev, solo, liu2Exempt).filter((c) => c.type === 'straight');
      if (wild.size > 0) {
        for (const c of listPlayable(hand, null, this.cfg, rev, solo, liu2Exempt, wild)) {
          if (c.type === 'straight') leadStraights.push(c);
        }
      }
      for (const s of leadStraights) {
        const b = straightAsBombCombo(s);
        if (!canBeat(b, table, this.cfg, rev)) continue;
        const key = `${comboKey(b)}|${b.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
        if (seenBomb.has(key)) continue;
        seenBomb.add(key);
        out.push(b);
      }
    }
    if (this.elmySplitFor(playerId) && table && Math.max(table.length, table.cards.length) >= 2) {
      const split = findOneElmySplitCombo(hand, table, this.cfg, rev, solo);
      if (split) {
        const key = `${comboKey(split)}|${split.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(split);
        }
      }
    }
    if (this.mouBoShiActiveFor(playerId) && table?.type === 'single') {
      const m13 = findOneMouXiaoHuaMod13Combo(hand, table, rev, liu2Exempt);
      if (m13) {
        const key = `${comboKey(m13)}|${m13.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(m13);
        }
      }
    }
    if (this.singleBeatsPairFor(playerId) && table?.type === 'pair') {
      const topRank = rev ? RANK_3 : RANK_2;
      for (const c of hand) {
        if (isJoker(c)) continue;
        if (!liu2Exempt && hand.length === 1 && c.rank === topRank) continue;
        const single = parseCombo([c], this.cfg, rev, solo);
        if (!single || !canSingleBeatPair(single, table, this.cfg, rev)) continue;
        const key = `${comboKey(single)}|${c.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(single);
        }
      }
    }
    if (this.guiCaiArmedId === playerId && table) {
      const gc = findOneGuiCaiCombo(hand, table, this.cfg, rev, solo);
      if (gc) {
        const key = `${comboKey(gc)}|${gc.cards.map((x) => x.id).sort((a, b) => a - b).join(',')}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(gc);
        }
      }
    }
    if (this.roundFogCard) {
      out = out.filter((c) => !this.fogBlockedReason(c.cards, c.resolved));
    }
    if (this.tableUnoSuit !== null) {
      const fs = this.tableUnoSuit;
      out = out.filter((c) => cardMatchesUnoForcedSuit(c.cards, fs, yy));
    }
    const minCards = this.minPlayCardsFor(playerId);
    if (minCards > 1) {
      out = out.filter((c) => c.length >= minCards);
    }
    return out;
  }

  /** 两倍（玊）：该玩家的发牌/摸牌/手牌上限均翻倍（对局期受失技/石化影响） */
  private doubleSupplyFor(playerId: string): boolean {
    if (this.phase === 'playing' && (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId))) return false;
    return this.hasRoleFlag(playerId, 'doubleSupply');
  }

  /** 敲墙（中哥）：没有手牌上限（受封技/失技影响） */
  private noHandLimitFor(playerId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    return !!p && !this.hasSkillsDisabled(playerId) && !!this.roles.get(p.roleId)?.noHandLimit;
  }

  /** 敲墙（中哥）：对局进行中从牌堆摸牌数量始终为当前存活人数（受封技/失技影响） */
  private fixedDrawToPlayerCountFor(playerId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    return !!p && !this.hasSkillsDisabled(playerId) && !!this.roles.get(p.roleId)?.fixedDrawToPlayerCount;
  }

  /** 射术（钢蛋）：响应时只能打出与桌面牌型、张数、点数完全一致的手牌（受封技/失技影响） */
  private exactMatchResponseFor(playerId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    return !!p && !this.hasSkillsDisabled(playerId) && !!this.roles.get(p.roleId)?.exactMatchResponse;
  }

  /** 神阿毛【AH！NO】：是否处于生效状态（受永久失技与各类封技影响） */
  private unoActiveFor(playerId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    return !!p && !this.hasSkillsDisabled(playerId) && !!this.roles.get(p.roleId)?.unoRules;
  }

  /** 神阿毛【AH！NO】：当前桌面是否为神阿毛自己打出的三张及以上手牌（可用同花色单牌衔接） */
  private unoOwnMultiTable(playerId: string, table: Combo | null = this.tableCombo): boolean {
    return !!table && table.length >= 3 && this.tableOwnerId === playerId && this.unoActiveFor(playerId);
  }

  /** 神阿毛起牌：从牌堆顶翻出 1 张牌作为桌面起始单牌让他接（162 牌守恒） */
  private flipUnoStarterCard(playerId: string): void {
    this.recycleDiscard();
    if (this.deck.length === 0) return;
    const card = this.deck.pop()!;
    const starter = parseCombo([card], this.cfg, this.orderReversed(), true);
    if (!starter) {
      this.discardCards([card]);
      return;
    }
    this.setTableSnapshot(starter);
    this.tableOwnerId = playerId;
    this.roundLastPlayerId = playerId;
    this.prevTableOwnerId = null;
    this.prevTableCombo = null;
    this.tableUnoSuit = null;
    this.unoStarterAwaitingOthers = true;
    this.unoDrawnThisTurn = false;
    this.emit({ type: 'cards:revealed', playerId, cards: [card], purpose: 'AH！NO 起始牌', source: 'deck' });
    this.emit({
      type: 'skill:triggered',
      playerId,
      roleId: 'shadow-envoy',
      skillId: 'ah-no',
      text: `起牌从牌堆顶翻出 ${starter.label} 作为起始牌`,
    });
  }

  /** 神阿毛【AH！NO】报单 3.5s 定时窗口超时：未及时点击常驻 AH！NO！按钮 → 罚摸 2 张 */
  expireUnoCall(playerId: string): ActionResult {
    if (this.phase !== 'playing' || !this.unoCallPending.has(playerId)) return this.ok();
    this.unoCallPending.delete(playerId);
    if (!this.unoActiveFor(playerId)) return this.ok();
    if (this.eliminated.has(playerId) || (this.hands.get(playerId)?.length ?? 0) !== 1) return this.ok();
    const drew = this.rawDraw(playerId, 2);
    if (drew > 0) this.emit({ type: 'cards:drawn', playerId, count: drew });
    const name = this.players.find((p) => p.id === playerId)?.name ?? playerId;
    this.emit({
      type: 'skill:triggered',
      playerId,
      roleId: 'shadow-envoy',
      skillId: 'ah-no',
      text: `${name} 未在限时内点击【AH！NO！】，罚摸 ${drew} 张牌！`,
      banner: true,
    });
    return this.ok();
  }

  /** 起新一手：过牌计数清零，同时复位「最后的接牌者」与走读响应暂存 */
  private resetPassCount(): void {
    this.passCount = 0;
    this.passedThisTable.clear();
    this.cutInDeclinedThisTable.clear();
    this.deferConsumed = false;
    this.deferRoundEnd = false;
    this.zouduEndRound = false;
    this.zouduResponsePending = null;
    this.tempSelfFollow = null;
  }

  /** 设置当前桌面一手牌并同步保存逻辑原始牌面快照（供后续判定读取） */
  private setTableSnapshot(combo: Combo | null): void {
    this.tableCombo = combo;
    this.tableLogicalCards = combo ? [...combo.cards] : [];
    this.tableLogicalResolved = combo ? [...combo.resolved] : [];
  }

  /** 当前桌面逻辑牌面（密贱/猜想/灼痕等抽走实体牌后仍保留供花色/点数判定） */
  private effectiveTableCards(): Card[] {
    return this.tableLogicalCards.length > 0 ? this.tableLogicalCards : (this.tableCombo?.cards ?? []);
  }

  private effectiveTableResolved(): Combo['resolved'] {
    return this.tableLogicalResolved.length > 0 ? this.tableLogicalResolved : (this.tableCombo?.resolved ?? []);
  }

  /** 将当前桌面牌型按逻辑牌面封存为 prevTableCombo（实体牌已收回/离桌留残影时仍保留逻辑牌面供回味/直播/翻面判定） */
  private effectivePrevTableCombo(): Combo | null {
    if (!this.tableCombo) return null;
    return {
      ...this.tableCombo,
      cards: this.effectiveTableCards(),
      resolved: this.effectiveTableResolved(),
    };
  }

  /** 统一过牌/跳过后的轮转与收轮判定（兼容 tableOwnerId 已淘汰/信徒消失） */
  private advanceAfterPass(passedPlayerId?: string): void {
    if (passedPlayerId && !this.eliminated.has(passedPlayerId) && this.players.some((p) => p.id === passedPlayerId)) {
      this.passedThisTable.add(passedPlayerId);
      this.passCount++;
    }
    const ownerAlive =
      !!this.tableOwnerId &&
      !this.eliminated.has(this.tableOwnerId) &&
      this.players.some((p) => p.id === this.tableOwnerId);
    const needed = ownerAlive ? Math.max(0, this.activeCount() - 1) : this.activeCount();
    const anchor = passedPlayerId ?? this.turnPlayerId ?? this.roundLeaderId;
    if (this.passCount >= needed || this.nextResponderForTable(anchor) === null) {
      this.finishPassCycle();
    } else {
      this.advanceTurn();
    }
  }

  /** 【走读】查询某玩家当前是否处于生效的走读状态 */
  private isZouduActive(playerId: string): boolean {
    if (this.eliminated.has(playerId) || this.isPetrified(playerId) || this.hasSkillsDisabled(playerId)) return false;
    return this.zouduState.get(playerId)?.active === true;
  }

  /** 【走读】查询某玩家走读详细状态 */
  private zouduInfoOf(playerId: string): {
    active: boolean;
    roundsLeft: number;
    permanent: boolean;
    pendingRounds: number;
    pendingPermanent: boolean;
  } | null {
    const z = this.zouduState.get(playerId);
    if (!z) return null;
    return {
      active: z.active && !this.hasSkillsDisabled(playerId) && !this.isPetrified(playerId),
      roundsLeft: z.roundsLeft,
      permanent: z.permanent,
      pendingRounds: z.pendingRounds,
      pendingPermanent: z.pendingPermanent,
    };
  }

  /** 【走读】令玩家进入走读状态（默认下回合起生效；immediate=true 立即生效；已在走读中重设 rounds 会刷新） */
  private enterZoudu(playerId: string, opts: { rounds?: number; permanent?: boolean; immediate?: boolean }): void {
    if (this.eliminated.has(playerId)) return;
    let z = this.zouduState.get(playerId);
    if (!z) {
      z = { active: false, roundsLeft: 0, permanent: false, pendingRounds: 0, pendingPermanent: false, exitAfterRound: false };
      this.zouduState.set(playerId, z);
    }
    if (opts.immediate) {
      z.active = true;
      z.exitAfterRound = false;
      if (opts.permanent) {
        z.permanent = true;
      } else if (opts.rounds && opts.rounds > 0) {
        z.roundsLeft = Math.max(z.roundsLeft, opts.rounds);
      }
      return;
    }
    if (opts.permanent) {
      z.pendingPermanent = true;
      z.exitAfterRound = false;
    } else if (opts.rounds && opts.rounds > 0) {
      z.pendingRounds = Math.max(z.pendingRounds, opts.rounds);
      z.exitAfterRound = false;
    }
  }

  /** 【走读】标记该玩家在本回合结束后退出走读状态（走读雪灾【追思】有人成功响应后） */
  private exitZouduAfterRound(playerId: string): void {
    const z = this.zouduState.get(playerId);
    if (!z) return;
    z.exitAfterRound = true;
    z.pendingPermanent = false;
    z.pendingRounds = 0;
  }

  /** 【走读】立即解除某玩家的永久走读（如场上茕莜已淘汰时） */
  private clearZouduPermanent(playerId: string): void {
    const z = this.zouduState.get(playerId);
    if (!z) return;
    z.permanent = false;
    z.pendingPermanent = false;
    if (z.roundsLeft <= 0) z.active = false;
    if (!z.active && !z.pendingPermanent && z.pendingRounds <= 0) {
      this.zouduState.delete(playerId);
    }
  }

  /** 【走读】轮末切换与轮数衰减（在 finishRoundEnd、runRoundStartHooks 之前执行） */
  private tickZoudu(): void {
    for (const [pid, z] of [...this.zouduState.entries()]) {
      if (this.eliminated.has(pid)) {
        this.zouduState.delete(pid);
        continue;
      }
      if (z.exitAfterRound) {
        z.active = false;
        z.roundsLeft = 0;
        z.permanent = false;
        z.exitAfterRound = false;
      } else if (z.active && !z.permanent) {
        z.roundsLeft = Math.max(0, z.roundsLeft - 1);
        if (z.roundsLeft <= 0) z.active = false;
      }
      if (z.pendingPermanent) {
        z.active = true;
        z.permanent = true;
        z.pendingPermanent = false;
      } else if (z.pendingRounds > 0) {
        z.active = true;
        z.roundsLeft = Math.max(z.roundsLeft, z.pendingRounds);
        z.pendingRounds = 0;
      }
      if (!z.active && !z.pendingPermanent && z.pendingRounds <= 0) {
        this.zouduState.delete(pid);
      }
    }
  }

  /** 三级响应顺位调度（仅桌面有牌时）：普通玩家 → 公主【楼兰】诅咒 → 【走读】末位队列 */
  private nextResponderForTable(fromId: string, skip = 0): string | null {
    const remaining = this.players.filter(
      (p) => !this.eliminated.has(p.id) && p.id !== this.tableOwnerId && !this.passedThisTable.has(p.id)
    );
    if (remaining.length === 0) return null;
    const isZoudu = (id: string) => this.isZouduActive(id);
    const isPrincess = (id: string) => id === this.deferredResponderId && !isZoudu(id);
    const normalSet = new Set(remaining.filter((p) => !isZoudu(p.id) && !isPrincess(p.id)).map((p) => p.id));
    if (normalSet.size > 0) {
      let cur = this.nextSeat(fromId, skip);
      for (let i = 0; i < this.players.length; i++) {
        if (normalSet.has(cur)) return cur;
        cur = this.nextSeat(cur);
      }
      return [...normalSet][0]!;
    }
    const princess = remaining.find((p) => isPrincess(p.id));
    if (princess) {
      this.deferConsumed = true;
      return princess.id;
    }
    const zouduList = remaining
      .filter((p) => isZoudu(p.id))
      .sort((a, b) => this.relativeSeatDistance(a.id, this.tableOwnerId) - this.relativeSeatDistance(b.id, this.tableOwnerId));
    return zouduList[0]?.id ?? null;
  }

  /** 楼兰（公主）：设置/清除「始终最后一个接牌」的玩家（诅咒中才有），门面调用。
   *  endRoundOnPlay 默认 false（2026-12-23 公主削弱：纯负面仅排末位，出完牌其余人仍可继续响应）。 */
  private setDeferredResponder(playerId: string | null, opts?: { endRoundOnPlay?: boolean }): void {
    if (playerId !== null && this.eliminated.has(playerId)) {
      this.deferredResponderId = null;
      this.deferEndsRound = false;
      return;
    }
    this.deferredResponderId = playerId;
    this.deferEndsRound = playerId !== null && opts?.endRoundOnPlay === true;
    if (playerId === null) {
      this.deferConsumed = false;
      this.deferRoundEnd = false;
    }
  }


  /** 神秘（辛歼）：留 2 豁免——可以以单 2/对 2（倒序单 3/对 3）打完手牌（含代打/翻面接等一切路径） */
  private liu2ExemptFor(playerId: string): boolean {
    if (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId)) return false;
    return this.hasRoleFlag(playerId, 'mystic');
  }

  /** 取走未消费的事件（服务端广播用；start() 产生的事件也走这里） */
  drainEvents(): GameEvent[] {
    const events = this.pendingEvents;
    this.pendingEvents = [];
    return events;
  }

  // ---------- 回合/轮循环 ----------

  private startRound(leaderId: string, visited: Set<string> = new Set([leaderId]), roundStartDone = false): void {
    this.startRoundDepth++;
    this.finishingThisPlay = false;
    if (this.startRoundDepth > this.players.length + 1) throw new Error('起牌死锁（异常牌局）');
    try {
      // 判定牌豁免只持续一轮（"本回合"）：仅在新一轮首次进入时移入 prev 并到期重查（递归死锁顺延不重复推移）
      if (visited.size <= 1) {
        this.roundSeq++;
        for (const p of this.players) {
          const cur = this.handLimitExempt.get(p.id) ?? 0;
          if (cur > 0) this.handLimitExemptPrev.set(p.id, cur);
          else this.handLimitExemptPrev.delete(p.id);
          this.handLimitExempt.delete(p.id);
        }
        for (const p of this.players) this.checkHandLimit(p.id);
        if (this.phase !== 'playing') return;
      }
      while (this.eliminated.has(leaderId) || !this.players.some((p) => p.id === leaderId)) {
        leaderId = this.nextSeat(leaderId);
      }
      if (this.tableCombo) {
        this.roundPrevCards.push(...this.tableCombo.cards.filter((c) => c.id >= 0), ...this.tableSide);
        this.discardCards([...this.tableCombo.cards, ...this.tableSide]);
      } else if (this.tableSide.length > 0) {
        this.discardCards([...this.tableSide]);
      }
      // 弃牌暂存区（2026-10-06 用户规则）：轮末与桌面牌一起进弃牌堆
      for (const e of this.stagedDiscards) this.discardCards(e.cards);
      this.stagedDiscards = [];
      this.tableRemovedCards.clear();
      // 迷雾（德育·常侍）：迷雾展示区的禁令牌轮末进弃牌堆
      if (this.roundFogCard) {
        this.discardCards([this.roundFogCard]);
        this.roundFogCard = null;
      }
      this.fogJustPlaced = false;
      this.roundPrevCards = [];
      this.roundPlayedOwnerByCard.clear();
      this.setTableSnapshot(null);
      this.tableSide = [];
      this.tableSideHidden = [];
      this.tableRankNote = null;
      this.tableOwnerId = '';
      this.lastPlayPhysicalId = null;
      this.tableResponderRestrict = null;
      this.prevTableOwnerId = null;
      this.prevTableSuits = new Set();
      this.prevTableCombo = null;
      this.resetPassCount();
      this.roundDrawCountOverride = null;
      this.roundLastPlayerId = null;
      this.provisionalLeadId = null;
      this.pancakeNoPassId = null;
      this.roundLeaderId = leaderId;
      this.forcedLeaderId = null; // 强权：轮末结算已消费，这里兜底清空（防御重复生效）
      this.forcedLeaderMeta = null;
      this.roundEndByDeferred = false; // 楼兰：兜底——上一轮若直接终局没来得及清
      this.aftermathMode = 'normal';
      this.cutInVictimId = null;
      this.roundBanned.clear(); // 见习（陈正）罚站：只持续本回合，新一轮开始解除
      this.roundBannedMeta.clear();
      if (!roundStartDone) {
        // finishRoundEnd 跑 onRoundStart 之前已清过；仅首轮/夺权/特殊重开在此清理，防止冲掉 onRoundStart 施加的锁喉
        if (visited.size <= 1) this.usage.resetRoundForAll();
        this.roundPlayOnlyBan.clear();
        this.roundPlayOnlyBanMeta.clear();
        this.roundSkillsDisabled.clear();
        this.roundSkillsDisabledMeta.clear();
        this.freeCutInUsedRound.clear();
        this.freeCutInSkippedRound.clear();
        this.resetRoundActivityForNewRound();
      }
      this.declareUsedRound.clear(); // 暂信（巨渊）：每轮限一次
      this.babies.clear(); // 温柔（组长）：宝贝只持续本回合，新一轮开始解除
      this.babyOwnerId = null;
      // 诱瑶（茕莜）：非永久淑瑶只持续本回合；永久淑瑶若已淘汰或茕莜已淘汰则清除
      if (!this.shuYao.permanent) {
        this.shuYao.targetId = null;
      } else if (
        (this.shuYao.targetId && this.eliminated.has(this.shuYao.targetId)) ||
        (this.shuYao.masterId && this.eliminated.has(this.shuYao.masterId))
      ) {
        this.shuYao = { targetId: null, masterId: null, permanent: false };
      }
      this.zhangMuPending.clear(); // 障目（辛歼）：门控状态只持续本回合
      this.zhangMuPassed.clear();
      this.zhangMuBlocked.clear();
      this.orderFlipCount = this.pendingRewindOrderFlip; // 洄游：每轮恢复正序；嘉宾回溯则按反转计数开局
      this.pendingRewindOrderFlip = 0;
      this.roundPlayCount = 0; // 如痴（呓述者）：每轮出牌次数归零
      // 先设 turnPlayerId：死锁守卫干跑 beforePlay 时技能能识别"自己起牌"
      this.turnPlayerId = leaderId;
      // 死锁守卫：起牌者无任何可出牌型（含被技能否决，如纯王手牌/末张 Q）→ 自动过，下家起牌
      // 神阿毛起牌会从牌堆顶翻 1 张作为起始牌，神女手握 2 可发动【金科】起牌，裸阳/苗条可随时收回扣置牌起牌，均不走起牌死锁
      if (
        !this.unoActiveFor(leaderId) &&
        !this.canJinKeLead(leaderId) &&
        !this.canReclaimHeldToLead(leaderId) &&
        this.legalLeadCombos(leaderId).length === 0
      ) {
        this.emit({ type: 'passed', playerId: leaderId });
        this.passCount = this.activeCount() - 1;
        const next = this.nextSeat(leaderId);
        if (visited.has(next)) {
          // 全员都无法起牌（纯王手牌且牌局无解）→ 流局
          this.finishDraw();
          return;
        }
        visited.add(next);
        this.startRound(next, visited, roundStartDone);
        return;
      }
      // 一轮开始钩子必须在「新一轮摸牌之前」跑（2026-12-09 用户：先发动技能、再进入摸牌阶段），
      // 大多数新轮由 finishRoundEnd 在摸牌前调用过（roundStartDone=true），这里只兜底首轮/特殊重开
      if (roundStartDone) this.beginTurn();
      else {
        this.runRoundStartHooks(0, () => {
          if (this.phase !== 'playing') return;
          // 首轮 onRoundStart 若锁喉了先手（或强制改了起牌者/睡眠/石化），顺延到下一位可出牌的玩家并复核死锁
          let nextLeader = this.forcedLeaderId ?? this.roundLeaderId;
          this.forcedLeaderId = null;
          this.forcedLeaderMeta = null;
          let guard = 0;
          while (
            (this.eliminated.has(nextLeader) ||
              this.isPetrified(nextLeader) ||
              this.isAsleep(nextLeader) ||
              this.playBanned(nextLeader)) &&
            guard++ < this.players.length
          ) {
            nextLeader = this.nextSeat(nextLeader);
          }
          if (nextLeader !== this.roundLeaderId) {
            const nextVisited = new Set(visited);
            nextVisited.add(nextLeader);
            this.startRound(nextLeader, nextVisited, true);
            return;
          }
          if (!this.inRewindStart) {
            this.captureRoundCheckpoint({
              hasRoundDraw: false,
              lastId: this.roundLeaderId,
              drawId: this.roundLeaderId,
              suppressDraw: true,
              roundDrawCountOverride: null,
            });
          }
          this.beginTurn();
        });
      }
    } finally {
      this.startRoundDepth--;
    }
  }

  /**
   * 一轮开始钩子（起牌者已定、还没人出牌）：支持询问挂起（嘟嘟可【织命】①控牌堆顶）。
   * 由 finishRoundEnd 在**摸牌之前**调用（先发动技能、再进入摸牌阶段），done = 接下来的摸牌/起轮动作。
   */
  private runRoundStartHooks(index: number, done: () => void, queue?: HookEntry[]): void {
    if (index === 0 && !queue) {
      this.tickYuxinEffects();
      if (this.phase !== 'playing') return;
    }
    const anchor = this.pendingRoundLeaderId ?? this.roundLeaderId;
    const hooks = queue ?? this.orderedHooks('onRoundStart', anchor);
    for (let i = index; i < hooks.length; i++) {
      const entry = hooks[i]!;
      if (!this.isEntryRunnable(entry, 'onRoundStart')) continue;
      const r = this.runHook(entry, []);
      if (!r.vetoed && r.result?.ask) {
        const resume = (outcome: HookOutcome): void => {
          if (!outcome.vetoed && outcome.result?.ask) {
            // 多阶段询问：重挂起（排序完接着问织命①等）
            this.suspend(entry.playerId, entry, 'onRoundStart', [], resume, outcome.result.ask);
            return;
          }
          if (outcome.vetoed) {
            this.emit({ type: 'game:error', playerId: entry.playerId, reason: outcome.reason });
          }
          this.applyOutcome(entry, outcome);
          if (this.phase !== 'playing') return;
          this.runRoundStartHooks(i + 1, done, hooks);
        };
        this.suspend(entry.playerId, entry, 'onRoundStart', [], resume, r.result.ask);
        return;
      }
      if (!r.vetoed && r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (this.phase !== 'playing') return;
      }
    }
    done();
  }

  /** 全员均已过牌后的收尾：若桌面是神阿毛的单牌或三张及以上手牌且未禁出/石化/睡眠，则不收轮交回神阿毛续摸；否则正常收轮 */
  private finishPassCycle(): void {
    if (
      this.tableOwnerId &&
      !this.eliminated.has(this.tableOwnerId) &&
      !this.isPetrified(this.tableOwnerId) &&
      !this.isAsleep(this.tableOwnerId) &&
      !this.playBanned(this.tableOwnerId) &&
      this.unoActiveFor(this.tableOwnerId) &&
      this.tableCombo &&
      (this.tableCombo.type === 'single' || this.tableCombo.type === 'singleJoker' || this.tableCombo.length >= 3)
    ) {
      this.passCount = 0;
      this.passedThisTable.clear();
      this.unoStarterAwaitingOthers = false;
      this.turnPlayerId = this.tableOwnerId;
      this.beginTurn();
      return;
    }
    this.endRound();
  }

  private beginTurn(): void {
    this.unoDrawnThisTurn = false;
    if (!this.turnPlayerId || this.eliminated.has(this.turnPlayerId) || !this.players.some((p) => p.id === this.turnPlayerId)) {
      this.advanceTurn();
      return;
    }
    let id = this.turnPlayerId;
    // 石化（幻·乐山）：被踢两轮 —— 轮到他直接跳过（响应位走 advanceAfterPass 遵循楼兰/走读顺位，起牌位顺延并更新 roundLeaderId）
    if (this.isPetrified(id)) {
      if (this.tableCombo) {
        this.emit({ type: 'passed', playerId: id });
        this.advanceAfterPass(id);
        return;
      }
      let guard = 0;
      const origId = id;
      while (this.isPetrified(id) && guard++ < this.players.length) {
        id = this.nextSeat(id);
      }
      if (this.isPetrified(id)) {
        this.endRound();
        return;
      }
      this.roundLeaderId = id;
      this.turnPlayerId = id;
      if (id !== origId && !this.unoActiveFor(id) && this.legalLeadCombos(id).length === 0) {
        const next = this.nextSeat(id);
        this.startRound(next, new Set([origId, id, next]), true);
        return;
      }
    }
    // 神阿毛单 Q / 单 K / 单王：跳过下一次响应机会（仅当桌面有牌且未受血压保护时生效，消费一次即清除）
    if (this.tableCombo && this.skipNextResponseIds.has(id)) {
      this.skipNextResponseIds.delete(id);
      if (!this.bpProtected(id)) {
        this.emit({ type: 'passed', playerId: id });
        this.advanceAfterPass(id);
        return;
      }
    }
    // 神阿毛起牌：桌面为空时自动从牌堆顶翻出 1 张牌作为起始单牌让他接
    if (this.tableCombo === null && this.unoActiveFor(id)) {
      this.flipUnoStarterCard(id);
    }
    this.usage.resetTurn(id);
    this.emit({ type: 'turn:started', playerId: id });
    this.runTurnStartHooks(id, 0);
  }

  /** 回合开始钩子：支持询问挂起（开局整备：首回合无摸牌仍有整备阶段，先手技能可发动） */
  private runTurnStartHooks(id: string, index: number, queue?: HookEntry[]): void {
    const hooks = queue ?? this.orderedHooks('onTurnStart', id);
    for (let i = index; i < hooks.length; i++) {
      const entry = hooks[i]!;
      if (!this.isEntryRunnable(entry, 'onTurnStart')) continue;
      const r = this.runHook(entry, []);
      if (!r.vetoed && r.result?.ask) {
        const resume = (outcome: HookOutcome): void => {
          if (!outcome.vetoed && outcome.result?.ask) {
            // 多阶段询问：重挂起
            this.suspend(entry.playerId, entry, 'onTurnStart', [], resume, outcome.result.ask);
            return;
          }
          if (outcome.vetoed) {
            this.emit({ type: 'game:error', playerId: entry.playerId, reason: outcome.reason });
          }
          this.applyOutcome(entry, outcome);
          if (this.phase !== 'playing') return;
          this.runTurnStartHooks(id, i + 1, hooks);
        };
        this.suspend(entry.playerId, entry, 'onTurnStart', [], resume, r.result.ask);
        return;
      }
      if (!r.vetoed && r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (this.phase !== 'playing') return;
      }
      if (this.phase !== 'playing') return;
    }
    // 吐饼（R.F）：回合开始钩子（反力矩被动等）结算后立即判定获胜（2026-10-06 用户定稿）
    if (this.checkPancakeWin()) return;
    // 空手获胜：手牌+扣置全空 → 立即判胜（同上口径，2026-10-06 用户定稿）
    if (this.checkEmptyHandWin()) return;
    // 若当前行动者在 onTurnStart 期间被淘汰（如耿子【自疑】摸第 31 张爆牌淘汰），顺延到下一位响应者
    if (this.eliminated.has(id)) {
      if (this.tableCombo !== null) this.advanceAfterPass();
      return;
    }
    // 吐饼（R.F）：吃过饼后轮到自己且没有 2/炸弹可打 → 自动过（有的话出牌，过牌会被拒）
    const pancakeForcedPass = this.pancakeNoPassId === id && this.restrictedFollows(id).length === 0;
    // 强制过（技能效果）；红楼梦（地坛）/ 锁喉 / 滚出去 / 睡眠（含失技期间引擎兜底）自动过（血压保护者豁免禁打）。
    // 罚站（见习）不自动过：轮到其出牌但被拒，可过牌、可用自己的技能（2026-10-06 回归修复）
    if (
      this.isAsleep(id) ||
      ((this.forcedPass.has(id) || this.activeBan.has(id) || this.roundPlayOnlyBan.has(id)) && !this.bpProtected(id)) ||
      pancakeForcedPass
    ) {
      this.forcedPass.delete(id);
      // 起牌者无法出牌（睡眠【眠龙】/禁打）：寻找下一位本轮可起牌玩家（保留本轮状态，不重跑 onRoundStart）；全员均不可起牌则本轮和平结束
      if (this.tableCombo === null) {
        let candidate = this.nextSeat(id);
        let guard = 0;
        const canLeadNow = (pid: string): boolean =>
          !this.eliminated.has(pid) &&
          !this.isPetrified(pid) &&
          !this.isAsleep(pid) &&
          !((this.forcedPass.has(pid) || this.activeBan.has(pid) || this.roundPlayOnlyBan.has(pid)) && !this.bpProtected(pid));
        while (!canLeadNow(candidate) && guard++ < this.players.length) {
          candidate = this.nextSeat(candidate);
        }
        if (canLeadNow(candidate) && candidate !== id) {
          this.startRound(candidate, new Set([id, candidate]), true);
        } else {
          this.roundLastPlayerId = id;
          this.endRound();
        }
        return;
      }
      this.emit({ type: 'passed', playerId: id });
      this.advanceAfterPass(id);
    }
  }

  private advanceTurn(): void {
    const mods = this.pendingMods.get(this.turnPlayerId!);
    let skip = 0;
    if (mods) {
      if (mods.skipNextPlayers && mods.skipNextPlayers > 0) {
        skip = mods.skipNextPlayers;
        mods.skipNextPlayers--;
        if (mods.skipNextPlayers === 0) delete mods.skipNextPlayers;
      }
      if (Object.keys(mods).length === 0) this.pendingMods.delete(this.turnPlayerId!);
    }
    if (this.tableCombo) {
      const next = this.nextResponderForTable(this.turnPlayerId!, skip);
      if (!next) {
        this.finishPassCycle();
        return;
      }
      this.turnPlayerId = next;
      this.beginTurn();
      return;
    }
    this.turnPlayerId = this.nextSeat(this.turnPlayerId!, skip);
    this.beginTurn();
  }

  /** 一轮结束：出牌者摸牌 → 继续起牌。吐饼（R.F）：吃饼者获得轮末起牌权（暂存），
   *  有人再接上时 commit 路径已清除暂存、按正常最后出牌者结算 */
  private endRound(): void {
    const lastId = this.provisionalLeadId ?? this.roundLastPlayerId ?? this.roundLeaderId;
    this.provisionalLeadId = null;
    if (this.pivotHidden) {
      const ph = this.pivotHidden;
      this.pivotHidden = null;
      // 若暗牌已翻开，仅归还当前仍留在桌面上的实体牌（避免克隆已被密贱/猜想/灼痕/阻滞抽走的牌），并顺手弃置桌旁牌
      let returnCards: Card[];
      if (ph.revealed) {
        returnCards = this.tableCombo ? [...this.tableCombo.cards] : [];
        if (this.tableSide.length > 0) this.discardCards([...this.tableSide]);
        this.tableSide = [];
        this.tableSideHidden = [];
        this.setTableSnapshot(null);
      } else {
        returnCards = [...ph.combo.cards];
      }
      const hand = this.hands.get(ph.ownerId);
      if (hand && !this.eliminated.has(ph.ownerId) && !this.isPetrified(ph.ownerId)) {
        if (returnCards.length > 0) {
          hand.push(...returnCards);
          this.trackHandCount(ph.ownerId);
          this.checkHandLimit(ph.ownerId);
          this.checkYaoWu();
        }
      } else if (returnCards.length > 0) {
        this.discardCards(returnCards);
      }
      this.emit({
        type: 'skill:triggered',
        playerId: ph.ownerId,
        roleId: this.players.find((p) => p.id === ph.ownerId)?.roleId ?? 'pivot',
        skillId: 'kan-po',
        text: '【看破】暗牌未被成功响应，支枢收回暗牌！',
      });
      if (this.phase !== 'playing') return;
    }
    this.runRoundEndHooks(lastId, 0);
  }

  // ---------- 出牌流水线（挂起可恢复） ----------

  private runBeforePlayHooks(
    playerId: string,
    combo: Combo,
    baseLegal: boolean,
    index: number,
    allowAnyway: boolean,
    finishSpecial: boolean,
    commit: (pid: string, combo: Combo) => ActionResult = (pid, c) => this.commitPlay(pid, c),
    queue?: HookEntry[]
  ): ActionResult {
    const hooks = queue ?? this.orderedHooks('beforePlay', playerId);
    for (let i = index; i < hooks.length; i++) {
      const entry = hooks[i]!;
      if (!this.isEntryRunnable(entry, 'beforePlay')) continue;
      const r = this.runHook(entry, [{ combo, table: this.tableCombo }]);
      if (r.vetoed) return fail(r.reason);
      if (r.result?.ask) {
        const resume = (outcome: HookOutcome): void => {
          if (outcome.vetoed) {
            // 恢复后否决：出牌中止（原动作已 ack，改为 game:error 告知）
            this.emit({ type: 'game:error', playerId, reason: outcome.reason });
            return;
          }
          if (outcome.result?.ask) {
            // 多阶段询问：重挂起
            this.suspend(entry.playerId, entry, 'beforePlay', [{ combo, table: this.tableCombo }], resume, outcome.result.ask);
            return;
          }
          this.applyOutcome(entry, outcome);
          if (this.phase !== 'playing') return;
          const nextAllow = outcome.result?.allowAnyway ? true : allowAnyway;
          this.finishResumed(
            this.runBeforePlayHooks(playerId, combo, baseLegal, i + 1, nextAllow, finishSpecial, commit, hooks),
            playerId
          );
        };
        this.suspend(entry.playerId, entry, 'beforePlay', [{ combo, table: this.tableCombo }], resume, r.result.ask);
        return this.suspendedOk();
      }
      if (r.result?.allowAnyway) allowAnyway = true;
      if (r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (this.phase !== 'playing') return this.ok();
      }
    }
    if (!baseLegal && !allowAnyway) return fail(this.beatFailReason(combo, finishSpecial));
    return commit(playerId, combo);
  }

  /** 出牌执行（上一手被压的牌进弃牌堆）→ afterPlay → 打断钩子 → 获胜判定 */
  private commitPlay(
    playerId: string,
    combo: Combo,
    attrOwner?: string,
    isNormalRuleResponse = false,
    isStandardRuleResponse = isNormalRuleResponse
  ): ActionResult {
    const revBefore = this.orderReversed();
    if (this.isSuitless(playerId) && !combo.suitless) {
      combo = { ...combo, suitless: true };
    }
    const prevCombo = this.effectivePrevTableCombo();
    if (prevCombo !== null) {
      this.roundTotalResponseCountVal++;
      if (isNormalRuleResponse) this.roundNormalResponseCountVal++;
      if (!isStandardRuleResponse) this.roundNonStandardResponseVal = true;
    }
    const beatenPivotOwner = this.consumeBeatenPivotDarkOwner();
    const dirPlay = this.consumeDirectorStudentPlay(playerId, combo, prevCombo, revBefore);
    // 讲题（硝烟）/ 传道（房导）：attrOwner = 代打归属改写「视作其打出」——亢奋判定按归属者（其牌 ≥20 仍可再归惰戈），
    // 洄游等物理出牌者技能不触发；无 attrOwner 时亢奋按物理出牌者判定
    const baseAttr = attrOwner ?? dirPlay?.directorId;
    const effOwner = baseAttr ? (this.exciteOwnerFor(baseAttr, combo) ?? baseAttr) : this.exciteOwnerFor(playerId, combo);
    const flips = this.flipsOrderFor(effOwner ?? playerId);
    this.lastPlayOrderReversed = revBefore; // 洄游先判后切：本手按切换前顺序判定（巨石触发镜像用）
    if (flips) this.orderFlipCount++; // 洄游：物理出牌即切换（先判后切，本手按切换前顺序判定）
    this.removeCards(playerId, combo.cards);
    if (this.tableCombo) {
      this.roundPrevCards.push(...this.tableCombo.cards.filter((c) => c.id >= 0), ...this.tableSide);
      this.discardCards([...this.tableCombo.cards, ...this.tableSide]);
    }
    this.tableSide = [];
    this.tableSideHidden = [];
    this.tableResponderRestrict = null;
    this.tableRankNote = null;
    const prevSuits: Set<number> =
      this.tableCombo && !this.tableCombo.suitless ? this.suitsOf(this.effectiveTableCards()) : new Set();
    this.setTableSnapshot(combo);
    if (flips) this.resyncTableOrder(); // 洄游：切换后桌面按新牌序重新解析（rank 约定反转）
    this.prevTableOwnerId = this.tableOwnerId === '' ? null : this.tableOwnerId;
    this.prevTableSuits = this.prevTableOwnerId == null ? new Set<number>() : prevSuits;
    this.prevTableCombo = this.prevTableOwnerId == null ? null : prevCombo;
    this.tableOwnerId = playerId;
    this.lastPlayPhysicalId = playerId; // 尖叫（苗条）：实际打出者（归属改写前）
    this.recordRoundPlay(playerId, combo);
    const physRole = this.roles.get(this.players.find((p) => p.id === playerId)?.roleId ?? '');
    if (!physRole?.playedCardsEnterDiscard) {
      for (const c of combo.cards) {
        if (c.id >= 0) this.roundPlayedOwnerByCard.set(c.id, playerId);
      }
    }
    this.roundLastPlayerId = playerId;
    this.roundPlayCount++;
    // 延迟接牌者接上最后一手：仅当开启 deferEndsRound 时立刻收轮（2026-12-23 公主削弱为纯负面，不再立刻收轮）
    // 注意：必须在 resetPassCount 之前读 deferConsumed（它会把标记清掉）
    const deferredDown = this.deferEndsRound && this.deferConsumed && this.deferredResponderId === playerId;
    const actorForZoudu = effOwner ?? playerId;
    const zouduResp = prevCombo !== null && this.isZouduActive(actorForZoudu);
    const zouduVictim = this.prevTableOwnerId;
    this.resetPassCount();
    this.deferRoundEnd = deferredDown;
    if (zouduResp) {
      this.zouduEndRound = true;
      this.zouduResponsePending = { responderId: actorForZoudu, victimId: zouduVictim };
    }
    this.provisionalLeadId = null; // 吐饼（R.F）：有人打出新牌，吃饼暂存的起牌权作废、牌权正常更迭
    this.pancakeNoPassId = null;
    this.lastPlayWasCutIn = false;
    this.emit({
      type: 'cards:played',
      playerId,
      combo: { ...combo, cards: [...combo.cards], resolved: [...combo.resolved] },
    });
    if (effOwner) this.attributeTable(effOwner); // 归属惰戈/房导：轮转从其下家、判定对其生效（发出 table:attributed）
    if (dirPlay) this.runDirectorStudentPlayHook(dirPlay.directorId, playerId, dirPlay.nonSequential, dirPlay.honorary);
    if (beatenPivotOwner) this.triggerPivotKanPoDraw(beatenPivotOwner);
    this.finishingThisPlay = !this.eliminated.has(playerId) && this.handHeldTotal(playerId) === 0;
    return this.runAfterPlayHooks(playerId, combo, 0);
  }

  /**
   * 端庄（轴承）翻面接牌执行：翻面牌留桌旁展示为牌背（tableSideHidden），被翻的手其余牌进弃牌堆。
   * 情况一（翻掉整手接上一手）：被压的人仍是上一手所有者（prevTable* 保持不变）；
   * 情况二（翻部分牌接剩余）：被压的人是本手所有者，花色/牌型取剩余牌。
   */
  private commitFlipPlay(
    playerId: string,
    combo: Combo,
    flippedCardId: number,
    pressedKind: 'top' | 'prev'
  ): ActionResult {
    const revBefore = this.orderReversed();
    if (this.isSuitless(playerId) && !combo.suitless) {
      combo = { ...combo, suitless: true };
    }
    const beatenPivotOwner = this.consumeBeatenPivotDarkOwner();
    const dirPlay = this.consumeDirectorStudentPlay(playerId, combo, this.tableCombo, revBefore);
    const baseAttr = dirPlay?.directorId;
    const effOwner = baseAttr ? (this.exciteOwnerFor(baseAttr, combo) ?? baseAttr) : this.exciteOwnerFor(playerId, combo); // 亢奋：翻面接同样适用
    const flips = this.flipsOrderFor(effOwner ?? playerId);
    this.lastPlayOrderReversed = revBefore; // 洄游先判后切：本手按切换前顺序判定
    if (flips) this.orderFlipCount++;
    this.removeCards(playerId, combo.cards);
    const flipped = this.tableCombo?.cards.find((c) => c.id === flippedCardId) ?? null;
    const remainder = (this.tableCombo?.cards ?? []).filter((c) => c.id !== flippedCardId);
    if (this.tableCombo) {
      this.roundPrevCards.push(...remainder.filter((c) => c.id >= 0), ...this.tableSide);
      this.discardCards([...remainder, ...this.tableSide]);
    }
    const prevComboBeforeFlip = this.tableCombo;
    this.tableSide = flipped ? [flipped] : [];
    this.tableSideHidden = flipped ? [flippedCardId] : [];
    this.tableResponderRestrict = null;
    this.tableRankNote = null;
    this.setTableSnapshot(combo);
    if (flips) this.resyncTableOrder(); // 洄游：切换后桌面按新牌序重新解析
    if (pressedKind === 'top') {
      this.prevTableOwnerId = this.tableOwnerId === '' ? null : this.tableOwnerId;
      this.prevTableSuits = this.suitsOf(remainder);
      this.prevTableCombo =
        this.prevTableOwnerId == null
          ? null
          : (parseCombo(remainder, this.cfg, this.orderReversed(), true) ?? null);
    }
    this.tableOwnerId = playerId;
    this.lastPlayPhysicalId = playerId; // 尖叫（苗条）：翻面接也是打出，实际打出者同样记录
    this.recordRoundPlay(playerId, combo);
    const physRoleFlip = this.roles.get(this.players.find((p) => p.id === playerId)?.roleId ?? '');
    if (!physRoleFlip?.playedCardsEnterDiscard) {
      for (const c of combo.cards) {
        if (c.id >= 0) this.roundPlayedOwnerByCard.set(c.id, playerId);
      }
    }
    this.roundLastPlayerId = playerId;
    this.roundPlayCount++;
    this.roundTotalResponseCountVal++;
    this.roundNonStandardResponseVal = true;
    const deferredDown = this.deferEndsRound && this.deferConsumed && this.deferredResponderId === playerId;
    const actorForZoudu = effOwner ?? playerId;
    const zouduResp = prevComboBeforeFlip !== null && this.isZouduActive(actorForZoudu);
    const zouduVictim = this.prevTableOwnerId;
    this.resetPassCount();
    this.deferRoundEnd = deferredDown;
    if (zouduResp) {
      this.zouduEndRound = true;
      this.zouduResponsePending = { responderId: actorForZoudu, victimId: zouduVictim };
    }
    this.provisionalLeadId = null; // 吐饼（R.F）：同上，翻面接也是打出新牌
    this.pancakeNoPassId = null;
    this.lastPlayWasCutIn = false;
    this.emit({
      type: 'cards:played',
      playerId,
      combo: { ...combo, cards: [...combo.cards], resolved: [...combo.resolved] },
    });
    if (effOwner) this.attributeTable(effOwner); // 亢奋/房导：翻面接归属
    if (dirPlay) this.runDirectorStudentPlayHook(dirPlay.directorId, playerId, dirPlay.nonSequential, dirPlay.honorary);
    if (beatenPivotOwner) this.triggerPivotKanPoDraw(beatenPivotOwner);
    this.finishingThisPlay = !this.eliminated.has(playerId) && this.handHeldTotal(playerId) === 0;
    return this.runAfterPlayHooks(playerId, combo, 0);
  }

  private runAfterPlayHooks(playerId: string, combo: Combo, index: number, queue?: HookEntry[]): ActionResult {
    if (this.phase !== 'playing') return this.ok();
    const hooks = queue ?? this.orderedHooks('afterPlay', playerId);
    for (let i = index; i < hooks.length; i++) {
      // 亡语门控每步动态重算：防止前序钩子救回或新触发获胜条件导致后续门控状态陈旧
      const finishing =
        (!this.eliminated.has(playerId) && this.handHeldTotal(playerId) === 0) ||
        this.pancakeWinCandidate() !== null ||
        this.emptyHandWinCandidate() !== null;
      const entry = hooks[i]!;
      if (!this.isEntryRunnable(entry, 'afterPlay')) continue;
      if (finishing && !(entry.role.deathrattleHooks?.includes('afterPlay') ?? false)) continue;
      const r = this.runHook(entry, [combo]);
      if (!r.vetoed && r.result?.ask) {
        const resume = (outcome: HookOutcome): void => {
          if (outcome.vetoed) {
            this.emit({ type: 'game:error', playerId: entry.playerId, reason: outcome.reason });
            if (this.phase !== 'playing') return;
            this.finishResumed(this.runAfterPlayHooks(playerId, combo, i + 1, hooks), playerId);
            return;
          }
          if (outcome.result?.ask) {
            // 多阶段询问：重挂起（阿色再问：确认 → 问压牌者）
            this.suspend(entry.playerId, entry, 'afterPlay', [combo], resume, outcome.result.ask);
            return;
          }
          this.applyOutcome(entry, outcome);
          if (this.phase !== 'playing') return;
          this.finishResumed(this.runAfterPlayHooks(playerId, combo, i + 1, hooks), playerId);
        };
        this.suspend(entry.playerId, entry, 'afterPlay', [combo], resume, r.result.ask);
        return this.suspendedOk();
      }
      if (!r.vetoed && r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (this.phase !== 'playing') return this.ok();
      }
    }
    return this.runInterruptHooks(playerId, combo, 0);
  }

  private runInterruptHooks(playerId: string, combo: Combo, index: number, queue?: HookEntry[]): ActionResult {
    if (this.phase !== 'playing') return this.ok();
    const hooks = queue ?? this.orderedHooks('onPlayInterrupt', playerId);
    for (let i = index; i < hooks.length; i++) {
      // 亡语门控每步动态重算
      const finishing =
        (!this.eliminated.has(playerId) && this.handHeldTotal(playerId) === 0) ||
        this.pancakeWinCandidate() !== null ||
        this.emptyHandWinCandidate() !== null;
      const entry = hooks[i]!;
      if (!this.isEntryRunnable(entry, 'onPlayInterrupt')) continue;
      if (finishing && !(entry.role.deathrattleHooks?.includes('onPlayInterrupt') ?? false)) continue;
      const r = this.runHook(entry, [combo]);
      if (!r.vetoed && r.result?.ask) {
        const resume = (outcome: HookOutcome): void => {
          if (outcome.vetoed) {
            this.emit({ type: 'game:error', playerId: entry.playerId, reason: outcome.reason });
            if (this.phase !== 'playing') return;
            this.finishResumed(this.runInterruptHooks(playerId, combo, i + 1, hooks), playerId);
            return;
          }
          if (outcome.result?.ask) {
            if (this.pendingZhiRiDraws.length > 0 && !this.pendingAsk) {
              const nextAsk = outcome.result.ask;
              this.flushZhiRiDraws(() => {
                if (this.phase !== 'playing') return;
                if (!this.eliminated.has(entry.playerId) && !this.isPetrified(entry.playerId)) {
                  this.suspend(entry.playerId, entry, 'onPlayInterrupt', [combo], resume, nextAsk);
                } else {
                  this.finishResumed(this.runInterruptHooks(playerId, combo, i + 1, hooks), playerId);
                }
              });
              return;
            }
            // 多阶段询问：重挂起
            this.suspend(entry.playerId, entry, 'onPlayInterrupt', [combo], resume, outcome.result.ask);
            return;
          }
          this.applyOutcome(entry, outcome);
          if (this.phase !== 'playing') return;
          if (this.pendingZhiRiDraws.length > 0 && !this.pendingAsk) {
            this.flushZhiRiDraws(() => {
              if (this.phase === 'playing') {
                this.finishResumed(this.runInterruptHooks(playerId, combo, i + 1, hooks), playerId);
              }
            });
            return;
          }
          this.finishResumed(this.runInterruptHooks(playerId, combo, i + 1, hooks), playerId);
        };
        this.suspend(entry.playerId, entry, 'onPlayInterrupt', [combo], resume, r.result.ask);
        return this.suspendedOk();
      }
      if (!r.vetoed && r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (this.phase !== 'playing') return this.ok();
      }
      if (this.pendingZhiRiDraws.length > 0 && !this.pendingAsk) {
        this.flushZhiRiDraws(() => {
          if (this.phase === 'playing') {
            this.finishResumed(this.runInterruptHooks(playerId, combo, i + 1, hooks), playerId);
          }
        });
        return this.pendingAsk ? this.suspendedOk() : this.ok();
      }
    }
    return this.afterPlayCommitted(playerId);
  }

  /** 一手牌的花色集合：常规王按颜色双花色展开（小王 ♠♣、大王 ♥♦）；老刘【阴阳】生效时坍缩为 0=阴 / 1=阳 */
  private suitsOf(cards: Card[]): Set<number> {
    const yy = this.isYinYangActive();
    return new Set(cards.flatMap((c) => suitChoices(c, yy)));
  }

  /** 牌是否属于某花色集合（支持老刘【阴阳】2 花色） */
  private suitsMatch(suits: Set<number>, c: Card): boolean {
    const yy = this.isYinYangActive();
    return suitChoices(c, yy).some((s) => suits.has(s));
  }

  /** 无名加牌 X：响应牌（当前桌面）中与被压牌同花色的牌点数总和（2 记 2、A 记 1，2026-10-06 用户确认；
   *  王按颜色双花色（小王 ♠♣、大王 ♥♦）计入所当点数——2026-10-07 用户修正）；0 = 无同花色 */
  private matchSuitDrawX(): number {
    if (!this.tableCombo || this.tableCombo.suitless || this.prevTableSuits.size === 0) return 0;
    const cards = this.effectiveTableCards();
    const resolved = this.effectiveTableResolved();
    return cards
      .filter((c) => this.suitsMatch(this.prevTableSuits, c))
      .reduce(
        (s, c) => s + pointValue(resolved.find((r) => r.cardId === c.id)?.rank ?? c.rank),
        0
      );
  }

  /** 出牌后的收尾：夺权 → 出完即胜/留2判负 → 吐饼问询（最先）→ 插队/无名加牌后续 → 插队问询/轮到下家 */
  /** 约等（煞蔱）：收回她刚打的一手牌（桌面保留虚拟残影、不回退上一手；轮末拥有牌权时清桌不摸牌重起）→ 与目标均分手牌 */
  private yueDengRevert(ownerId: string, targetId: string, fromRoundEnd = false): void {
    if (
      this.phase !== 'playing' ||
      this.eliminated.has(ownerId) ||
      this.isPetrified(ownerId) ||
      this.eliminated.has(targetId) ||
      this.isPetrified(targetId) ||
      !this.hands.has(ownerId) ||
      !this.hands.has(targetId)
    ) {
      return;
    }
    const nameOf = (id: string) => this.players.find((p) => p.id === id)?.name ?? id;
    const hand = this.hands.get(ownerId) ?? [];
    if (this.tableCombo) {
      const physical = this.tableCombo.cards.filter((c) => c.id >= 0);
      if (physical.length > 0) {
        const physicalIds = new Set(physical.map((c) => c.id));
        if (!fromRoundEnd) {
          this.tableCombo = {
            ...this.tableCombo,
            cards: this.tableCombo.cards.filter((c) => !physicalIds.has(c.id)),
            resolved: this.tableCombo.resolved.filter((r) => !physicalIds.has(r.cardId)),
          };
          for (const c of physical) {
            this.roundPlayedOwnerByCard.delete(c.id);
            this.tableRemovedCards.set(c.id, '约等收回');
          }
        }
        hand.push(...physical);
      }
    }
    if (fromRoundEnd) {
      if (this.tableSide.length > 0) this.discardCards([...this.tableSide]);
      this.tableSide = [];
      this.tableSideHidden = [];
      this.setTableSnapshot(null);
      this.tableOwnerId = '';
      this.prevTableCombo = null;
      this.prevTableOwnerId = null;
      this.prevTableSuits = new Set();
      this.tableRankNote = null;
      this.tableResponderRestrict = null;
      this.lastPlayPhysicalId = null;
    }
    this.roundLastPlayerId = ownerId;
    // 均分：合洗随机分，她拿 ⌊X/2⌋、对方拿其余（奇数时对方多 1）
    const other = this.hands.get(targetId) ?? [];
    const pool = shuffle([...hand, ...other], this.rng);
    const x = pool.length;
    const mine = Math.floor(x / 2);
    this.hands.set(ownerId, pool.slice(0, mine));
    this.hands.set(targetId, pool.slice(mine));
    this.trackHandCount(ownerId);
    this.trackHandCount(targetId);
    this.checkHandLimit(ownerId);
    if (this.phase !== 'playing') return;
    this.checkHandLimit(targetId);
    if (this.phase !== 'playing') return;
    this.emit({
      type: 'skill:triggered',
      playerId: ownerId,
      roleId: 'sha-sha',
      skillId: 'yue-deng',
      text: fromRoundEnd
        ? `【约等】${nameOf(ownerId)} 收回本回合打出的手牌（不摸牌），与 ${nameOf(targetId)} 均分手牌（共 ${x} 张，${nameOf(ownerId)} 得 ${mine} 张），重新起牌`
        : `【约等】${nameOf(ownerId)} 收回刚打的手牌（桌面保留残影），与 ${nameOf(targetId)} 均分手牌（共 ${x} 张，${nameOf(ownerId)} 得 ${mine} 张），从其下家继续接牌`,
    });
    if (this.checkYaoWu()) return;
    if (this.checkPancakeWin()) return;
    if (this.checkEmptyHandWin()) return;
    if (fromRoundEnd || !this.tableCombo) {
      this.startRound(ownerId);
      return;
    }
  }

  private afterPlayCommitted(playerId: string): ActionResult {
    if (this.phase !== 'playing') return this.ok();
    // 夺权（巨石驱逐成功）：桌面作废，由技能所有者起牌
    for (const p of this.players) {
      const mods = this.pendingMods.get(p.id);
      if (mods?.seizeLead) {
        delete mods.seizeLead;
        if (Object.keys(mods).length === 0) this.pendingMods.delete(p.id);
        if (this.phase === 'playing') {
          if (this.tableCombo) this.discardCards([...this.tableCombo.cards]);
          if (this.tableSide.length > 0) this.discardCards([...this.tableSide]);
          this.tableSide = [];
          this.tableSideHidden = [];
          this.tableResponderRestrict = null;
          if (this.pivotHidden) {
            if (!this.pivotHidden.revealed) this.discardCards(this.pivotHidden.combo.cards);
            this.pivotHidden = null;
          }
          this.setTableSnapshot(null);
          this.tableRankNote = null;
          this.aftermathMode = 'normal';
          this.cutInVictimId = null;
          // 夺权即「新回合正常起牌」：谁起牌谁摸牌（2026-12-08 用户反馈：巨石驱逐出牌者后没摸牌就起牌）
          // 与轮末摸牌同口径（roundEnd.lastPlayerDraws + drawCount），走 drawCards 以保留 drawBonus/双倍等钩子
          if (this.cfg.roundEnd.lastPlayerDraws && this.cfg.roundEnd.drawCount > 0) {
            this.inRoundEndDraw = true;
            try {
              this.drawCards(p.id, this.cfg.roundEnd.drawCount);
            } finally {
              this.inRoundEndDraw = false;
            }
          }
          if (this.phase === 'playing') this.startRound(p.id);
        }
        return this.ok();
      }
    }
    // 约等（煞蔱）：收回刚打的一手牌（桌面保留虚拟残影、不回退上一手）并均分，随后照常继续本手收尾与下家接牌
    for (const p of this.players) {
      const mods = this.pendingMods.get(p.id);
      if (mods?.yueDeng) {
        const targetId = mods.yueDeng.targetId;
        delete mods.yueDeng;
        if (Object.keys(mods).length === 0) this.pendingMods.delete(p.id);
        if (this.phase === 'playing') this.yueDengRevert(p.id, targetId, false);
        if (this.phase !== 'playing') return this.ok();
        break;
      }
    }
    // 原生信徒下限补牌 + 寄生信徒 0 手消失（均早于胜负判定，信徒永不获胜）
    // 必须先缓存 wasBeliever 与上家座位：寄生信徒打光最后一手消失后，advanceTurn 需从其上家起算以落到宿主而非跳过宿主
    const wasBeliever = this.isBeliever(playerId);
    const believerPrevSeat = wasBeliever ? this.prevAndNextSeats(playerId).prevId : null;
    this.ensureBelieverMinHands();
    this.cleanupZeroHandParasiticBelievers();
    if (wasBeliever && !this.players.some((p) => p.id === playerId) && believerPrevSeat && this.players.some((p) => p.id === believerPrevSeat)) {
      this.turnPlayerId = believerPrevSeat;
    }
    // 出完即胜（被淘汰者与信徒不算）：谁打完谁赢——归属改写（再问）不改胜利判定，按物理出牌者判；
    // 留 X 禁止收尾已在出牌校验层拦截（单 2/对 2 打完手牌不可出），走到这里即为正常出完。
    // 别人打光手牌先于吃饼询问（R费拦不住）
    // 空手口径 = 手牌 + 扣置全空（扣置牌也算手牌——尖叫苗条：实体打光但扣置仍在时不算打完，
    // 苗条技照常摸牌，2026-10-06 用户修正）
    if (
      !wasBeliever &&
      !this.eliminated.has(playerId) &&
      this.handHeldTotal(playerId) === 0 &&
      !this.pendingBianCaiDraws.some((d) => d.playerId === playerId) &&
      !this.pendingZhiRiDraws.some((d) => d.targetId === playerId)
    ) {
      this.finishGame(playerId);
      return this.ok();
    }
    // 吐饼（R.F）：饼数 ≥ 手牌数 → 立即获胜（2026-10-06 用户定稿：不看来因——自己出牌/法音弃牌等任何
    // 致手牌减少的路径都触发；打断钩子含亡语已全部结算完，亡语先于获胜判定。全局扫描：他人技能致
    // R.F 手牌减少同样在此获胜）。
    if (this.checkPancakeWin()) return this.ok();
    // 空手获胜：手牌+扣置全空 → 不看来因立即判胜（法音弃置/给别人牌等路径；2026-10-06 用户定稿）。
    // 亡语已先结算（尖叫收回扣置后手牌非空则不满足）。
    if (this.checkEmptyHandWin()) return this.ok();
    // 寄生信徒（莺酱）：直接被宿主接牌时寄生消失（余牌直进弃牌堆）
    if (this.prevTableOwnerId) {
      const prevOwner = this.players.find((x) => x.id === this.prevTableOwnerId);
      if (prevOwner?.believer?.kind === 'parasitic' && prevOwner.believer.hostId === playerId) {
        this.removeBeliever(prevOwner.id, '直接被宿主接牌，寄生消失');
      }
    }
    // 亡语把他救回来了（打光手牌 → 亡语给牌 → 没判胜）：这一手已经是「打完牌」的收尾，
    // 本轮直接结束、进下一轮摸牌，不再给别人压牌/过牌机会（2026-12-08 用户定稿）
    if (this.finishingThisPlay) {
      this.finishingThisPlay = false;
      this.endRound();
      return this.ok();
    }
    // 贪婪（阿摩）：每次普通主动出牌后摸 1 张（从牌堆）。归属改写（亢奋：桌面视作惰戈打出）不摸；
    // 再问补打走 playSideCard 不经此流程；出完即胜已在上面先判（获胜不摸）。
    // 摸牌可能触发耀武立即获胜或超上限淘汰 → 终局则跳过后续询问。
    if (
      !this.hasSkillsDisabled(playerId) &&
      !this.isPetrified(playerId) &&
      this.hasRoleFlag(playerId, 'greedy') &&
      this.tableOwnerId === playerId
    ) {
      const drawn = this.rawDraw(playerId, 1);
      if (drawn > 0 && this.phase === 'playing') this.emit({ type: 'cards:drawn', playerId, count: drawn });
      if (this.phase !== 'playing') return this.ok();
    }
    // 立刻收轮类效果（走读 / 楼兰收轮 / 如痴满次）：不允许其余人继续响应（含吃饼/插队/狂吠），直接进 afterPlayTail 结算
    const ruChiWillEnd =
      this.roundPlayCount >= this.activeCount() &&
      this.players.some(
        (p) =>
          !this.eliminated.has(p.id) &&
          !this.isPetrified(p.id) &&
          !this.hasSkillsDisabled(p.id) &&
          this.hasRoleFlag(p.id, 'ruChi')
      );
    if (this.zouduEndRound || this.deferRoundEnd || ruChiWillEnd) return this.afterPlayTail();
    // 吐饼（R.F）：每次打出后最先问（先于狂吠/插队）；物理出牌者 ≠ R费（归属改写不改物理出牌者）
    const offer = this.offerPancake(playerId);
    if (offer) return offer;
    return this.afterPlayTail();
  }

  /** 出牌后的收尾尾部（吐饼询问恢复后从这里继续）：走读二段弃摸与收轮 → 插队后续 → 无名加牌 → 狂吠问询 → 插队问询/轮到下家 */
  private afterPlayTail(): ActionResult {
    if (this.phase !== 'playing') return this.ok();
    // 【走读】完成响应后的可选效果：令被响应者摸 1 且自己弃 1（不可此法胜：剩 1 张整条效果不发动）
    if (this.zouduResponsePending) {
      const zp = this.zouduResponsePending;
      this.zouduResponsePending = null;
      const offerZ = this.offerZouduResponseEffect(zp.responderId, zp.victimId);
      if (offerZ) return offerZ;
    }
    // 【走读】完成响应后立刻结束本轮，不允许其余人继续响应
    if (this.zouduEndRound) {
      this.zouduEndRound = false;
      this.roundEndByDeferred = true;
      this.endRound();
      return this.ok();
    }
    // 楼兰（公主）诅咒：她接上最后一手 → 本轮立刻收轮（她摸牌起新轮），
    // 不再绕一圈让别人二次响应、也不要再播「无人能管」（2026-12-08 用户定稿）
    if (this.deferRoundEnd) {
      this.deferRoundEnd = false;
      this.roundEndByDeferred = true;
      this.endRound();
      return this.ok();
    }
    // 如痴（呓述者）：一轮内累计出牌次数达到当前存活人数 X 时，本轮立即结束且牌权属于最后出牌者
    const ruChiHolder = this.players.find(
      (p) =>
        !this.eliminated.has(p.id) &&
        !this.hasSkillsDisabled(p.id) &&
        this.roles.get(p.roleId)?.ruChi,
    );
    if (ruChiHolder && this.roundPlayCount >= this.activeCount()) {
      this.roundEndByRuChi = true;
      this.emit({
        type: 'skill:triggered',
        playerId: ruChiHolder.id,
        roleId: ruChiHolder.roleId,
        skillId: 'ru-chi',
        text: `【如痴】本轮已出满 ${this.activeCount()} 次牌，回合立即结束！`,
        banner: true,
      });
      this.endRound();
      return this.ok();
    }
    // 支枢【微面】：明牌被他人成功响应（未当场获胜）→ 立刻翻开暗牌作为当前桌面，从响应者本人开始继续接暗牌
    if (this.pivotHidden && !this.pivotHidden.revealed && this.lastPlayPhysicalId !== this.pivotHidden.ownerId) {
      const responderId = this.lastPlayPhysicalId!;
      const ph = this.pivotHidden;
      ph.revealed = true;
      if (this.tableCombo) {
        this.roundPrevCards.push(...this.tableCombo.cards.filter((c) => c.id >= 0), ...this.tableSide);
        this.discardCards([...this.tableCombo.cards, ...this.tableSide]);
      }
      this.tableSide = [];
      this.tableSideHidden = [];
      this.tableResponderRestrict = null;
      this.tableRankNote = null;
      this.aftermathMode = 'normal';
      this.cutInVictimId = null;
      this.setTableSnapshot(ph.combo);
      this.tableOwnerId = ph.ownerId;
      this.roundLastPlayerId = ph.ownerId;
      this.lastPlayPhysicalId = ph.ownerId;
      this.resetPassCount();
      this.emit({ type: 'cards:played', playerId: ph.ownerId, combo: ph.combo });
      this.emit({
        type: 'skill:triggered',
        playerId: ph.ownerId,
        roleId: this.players.find((p) => p.id === ph.ownerId)?.roleId ?? 'pivot',
        skillId: 'wei-mian',
        text: `【微面】明牌被响应！支枢翻开暗牌 ${ph.combo.label}，从响应者开始继续接此暗牌`,
        banner: true,
      });
      let nextTurn =
        !this.eliminated.has(responderId) && !this.isPetrified(responderId)
          ? responderId
          : this.nextSeat(responderId);
      if (nextTurn === ph.ownerId) nextTurn = this.nextSeat(ph.ownerId);
      this.turnPlayerId = nextTurn;
      this.beginTurn();
      return this.ok();
    }
    const ownerId = this.roundLastPlayerId!;
    // 插队后续（无名）：受害者摸 X 张，轮转从无名的下家继续（插队跳过了中间的人）；
    // 归属改写（亢奋）：桌面视作惰戈打出 → 无名技能不触发（与普通响应分支同口径，2026-10-06 用户实机 bug）
    if (this.aftermathMode === 'cutIn') {
      this.aftermathMode = 'normal';
      const victimId = this.cutInVictimId!;
      this.cutInVictimId = null;
      const x = this.matchSuitDrawX();
      const owner = this.players.find((p) => p.id === ownerId);
      const advanceAfterCutIn = (): ActionResult => {
        if (this.phase === 'playing') {
          this.turnPlayerId = ownerId;
          this.advanceTurn();
        }
        return this.ok();
      };
      if (
        owner &&
        !this.hasSkillsDisabled(ownerId) &&
        !this.isPetrified(ownerId) &&
        (this.hasRoleFlag(ownerId, 'canCutIn') || this.hasGrantedSkill(ownerId, 'wu-ming')) &&
        x > 0 &&
        this.phase === 'playing' &&
        this.canSkillAffectFor(ownerId, victimId)
      ) {
        // 障目（辛歼）：指向性技能以辛歼为目标（被响应者）须先猜手牌数；猜错跳过加牌但必须推进轮次
        this.zhangMuGateRun(
          ownerId,
          victimId,
          'wu-ming',
          () => {
            this.drawCards(victimId, x, ownerId);
            return advanceAfterCutIn();
          },
          ownerId,
          undefined,
          advanceAfterCutIn
        );
        return this.ok();
      }
      return advanceAfterCutIn();
    }
    // 无名普通响应加牌：响应牌中有与被压牌同花色的真牌（单张也可）→ 被响应者摸 X 张，轮转正常继续
    if (
      !this.lastPlayWasCutIn &&
      this.prevTableOwnerId != null &&
      this.canSkillAffectFor(ownerId, this.prevTableOwnerId) &&
      this.tableCombo
    ) {
      const owner = this.players.find((p) => p.id === ownerId);
      const x = this.matchSuitDrawX();
      if (
        owner &&
        !this.hasSkillsDisabled(ownerId) &&
        !this.isPetrified(ownerId) &&
        (this.hasRoleFlag(ownerId, 'canCutIn') || this.hasGrantedSkill(ownerId, 'wu-ming')) &&
        x > 0
      ) {
        // 障目（辛歼）：指向性技能以辛歼为目标（被响应者）须先猜手牌数；猜错跳过加牌但必须推进后续流程
        const continueTail = (): ActionResult => (this.phase === 'playing' ? this.afterPlayTailFollowups() : this.ok());
        this.zhangMuGateRun(
          ownerId,
          this.prevTableOwnerId,
          'wu-ming',
          () => {
            this.drawCards(this.prevTableOwnerId!, x, ownerId);
            return continueTail();
          },
          ownerId,
          undefined,
          continueTail
        );
        return this.ok();
      }
    }
    return this.afterPlayTailFollowups();
  }

  /** 出牌后的收尾尾部（无名普通响应加牌后）：先插队（无名插队 / 古董跪）→ 再修勾狂吠 / 轮到下家 */
  private afterPlayTailFollowups(): ActionResult {
    if (this.phase !== 'playing') return this.ok();
    return this.offerCutIn();
  }

  /** 当前最后出牌者是否满足【狂吠】/【乱战】（仅三张及以上）条件 */
  private canSelfFollowNow(): boolean {
    const selfId = this.roundLastPlayerId;
    if (!selfId || !this.tableCombo) return false;
    const hasBaseSelfFollow =
      !this.hasSkillsDisabled(selfId) &&
      (this.hasRoleFlag(selfId, 'canSelfFollow') ||
        this.hasGrantedSkill(selfId, 'kuang-fei') ||
        this.tempSelfFollow?.playerId === selfId);
    // 神阿毛【乱战】：仅在自己打出三张及以上手牌时才询问自接，避免每打单牌都弹窗打扰
    const hasUnoMultiSelfFollow =
      this.unoActiveFor(selfId) && this.unoAwakenedIds.has(selfId) && this.tableCombo.length >= 3;
    const hasSkill = hasBaseSelfFollow || hasUnoMultiSelfFollow;
    return (
      !this.eliminated.has(selfId) &&
      !this.playGateBlocked(selfId) &&
      hasSkill &&
      this.playableOf(selfId, this.tableCombo, this.liu2ExemptFor(selfId)).length > 0
    );
  }

  /** 询问修勾【狂吠】/ 神阿毛【乱战】（若不满足则正常轮到下家） */
  private offerSelfFollowOrAdvance(): ActionResult {
    if (this.phase !== 'playing') return this.ok();
    if (this.canSelfFollowNow()) {
      const selfId = this.roundLastPlayerId!;
      const prompt =
        this.tempSelfFollow?.playerId === selfId && this.tempSelfFollow.prompt
          ? this.tempSelfFollow.prompt
          : this.unoActiveFor(selfId)
            ? '【乱战】要响应自己打出的三张及以上手牌吗？（可接含相同花色的单牌、王或压过桌面的三张及以上牌型；放弃则轮到下家）'
            : '【狂吠】要压自己打出的牌吗？（按正常管牌规则，可连压；选牌提交，放弃则轮到下家）';
      this.suspend(selfId, null, null, [], () => {}, {
        kind: 'selfFollow',
        prompt,
        timeoutMs: ASK_TIMEOUT.FLASH,
      });
      return this.suspendedOk();
    }
    this.advanceTurn();
    return this.ok();
  }

  // ---------- 吐饼（兰登·费夫 R.F）：特殊响应、不算出牌（2026-10-05 用户定稿） ----------

  /**
   * 蛋神（首席）压一切类打出：Q 压非 J 的单牌桌面没有「恰好」可接（与 2 压非 A 同源——
   * 自然接 J 的 Q 之后 K 仍可恰好接上）。按物理出牌者 + 上一手被压牌判定。
   */
  private tableIsSkywalkerQSpecial(): boolean {
    const t = this.tableCombo;
    if (!t || t.type !== 'single' || t.rank !== 12) return false; // 12 = Q
    const last = this.players.find((p) => p.id === this.roundLastPlayerId);
    if (!last || last.roleId !== 'skywalker') return false;
    return !(this.prevTableCombo && this.prevTableCombo.type === 'single' && this.prevTableCombo.rank === 11);
  }

  /**
   * 吐饼（R.F）无牌权时可直接打出的响应组合：2（正序单2/对2、倒序镜像单3/对3）或炸弹。
   * 响应限制（抽你）同样适用：非指定响应者视为无牌可打。
   */
  private restrictedFollows(playerId: string): Combo[] {
    if (this.tableCombo && this.tableResponderRestrict && playerId !== this.tableResponderRestrict) return [];
    const rev = this.orderReversed();
    const rk = rev ? RANK_3 : RANK_2;
    return this.playableOf(playerId, this.tableCombo, this.liu2ExemptFor(playerId)).filter(
      (c) => c.type === 'bomb' || ((c.type === 'single' || c.type === 'pair') && c.rank === rk)
    );
  }

  /** 吐饼问询：每次打出后最先问（先于狂吠/插队）。无 R费/无恰好接牌/特殊桌面/限制中 → 不挂起 */
  private offerPancake(physicalPlayerId: string): ActionResult | null {
    if (this.phase !== 'playing' || !this.tableCombo || this.pancakeStage !== 0) return null;
    if (this.tableIsSkywalkerQSpecial()) return null; // 首席 Q 压一切：没有「恰好」可接
    const rf = this.players.find(
      (p) =>
        !this.hasSkillsDisabled(p.id) &&
        this.hasRoleFlag(p.id, 'pancake') &&
        !this.eliminated.has(p.id) &&
        !this.playGateBlocked(p.id) &&
        p.id !== physicalPlayerId &&
        // 房导【传道】/【表彰】：学员/荣誉学员强制打出手牌，不能走不出牌的吃饼分支
        !this.isActiveDirectorStudent(p.id)
    );
    if (!rf) return null;
    const combos = exactFollows(
      this.hands.get(rf.id)!,
      this.tableCombo,
      this.cfg,
      this.orderReversed(),
      this.soloJokerAllowed(rf.id)
    );
    if (combos.length === 0) return null;
    if (combos.length === 1) {
      this.suspend(
        rf.id,
        null,
        null,
        [],
        () => {},
        {
          kind: 'confirm',
          prompt: '【吐饼】恰好接得上，要前插吃饼吗？（确认后直接亮出唯一恰好接上的牌并摸 N 张倒置成饼；弃权则本手不再问）',
          timeoutMs: ASK_TIMEOUT.FLASH,
        },
        'pancake'
      );
      return this.suspendedOk();
    }
    this.reaskPancakeCombo(rf.id);
    return this.suspendedOk();
  }

  /** 吐饼：亮牌并摸 N 张进入阶段 2 倒置成饼 */
  private revealAndDrawPancake(rf: string, combo: Combo): ActionResult {
    const n = this.tableCombo!.length || this.effectiveTableCards().length;
    this.emit({ type: 'cards:revealed', playerId: rf, cards: combo.cards, purpose: '吐饼亮牌', source: 'hand' });
    const continueAfterDraw = (drawn: number): ActionResult => {
      if (this.phase !== 'playing' || this.eliminated.has(rf)) {
        this.pancakeStage = 0;
        this.requeue(this.afterPlayTail());
        return this.ok();
      }
      this.pancakeFlipCount = drawn;
      if (drawn === 0) return this.finishPancake(rf, []); // 没摸到牌（含被老虎【值日】代摸）：无饼可倒，直接结算
      this.pancakeStage = 2;
      this.suspend(
        rf,
        null,
        null,
        [],
        () => {},
        {
          kind: 'pickCards',
          cards: [...this.hands.get(rf)!],
          min: drawn,
          max: drawn,
          declineAllowed: false,
          prompt: `【吐饼】选择 ${drawn} 张牌倒置成饼（牌背朝上、公开张数、永久留桌，牌面对所有人不可见）`,
          timeoutMs: ASK_TIMEOUT.EXTENDED,
        },
        'pancake'
      );
      return this.ok();
    };
    // 若老虎【值日】可拦截此次吐饼摸牌，先挂起【值日】再按实际摸到的张数决定倒置成饼张数
    if (this.phase === 'playing' && n > 0 && this.findEligibleZhiRiTiger(rf)) {
      this.roundSkillDrawOccurredVal = true;
      this.pendingZhiRiDraws.push({
        targetId: rf,
        count: n,
        sourcePlayerId: null,
        onSettled: (actualDrawn) => {
          this.requeue(continueAfterDraw(actualDrawn));
        },
      });
      this.flushZhiRiDraws();
      return this.ok();
    }
    // 从牌堆摸 N 张（N = 桌面那手牌的张数；牌堆不足摸 min(N, 牌堆)；超手牌上限照常淘汰，淘汰即败）
    const drawn = this.rawDraw(rf, n);
    if (drawn > 0) this.emit({ type: 'cards:drawn', playerId: rf, count: drawn });
    return continueAfterDraw(drawn);
  }

  /** 吐饼答案（多阶段）：确认 → 自选亮一组恰好牌 → 摸 N 张 → 自选 N 张倒置成饼 → 立即检查获胜 */
  private resolvePancake(playerId: string, answer: AskAnswer): ActionResult {
    const rf = playerId;
    // 吃饼询问只在有桌面时挂起（挂起期间无任何动作，桌面不会消失）
    const table = this.tableCombo!;
    if (this.pancakeStage === 0) {
      // 确认询问：弃权/超时 → 放弃本手（之后有人再出牌照常再问）
      if (answer.choice !== 'yes') {
        this.pancakeStage = 0;
        this.requeue(this.afterPlayTail());
        return this.ok();
      }
      const combos = exactFollows(
        this.hands.get(rf)!,
        table,
        this.cfg,
        this.orderReversed(),
        this.soloJokerAllowed(rf)
      );
      if (combos.length === 1) return this.revealAndDrawPancake(rf, combos[0]!);
      if (combos.length === 0) {
        this.pancakeStage = 0;
        this.requeue(this.afterPlayTail());
        return this.ok();
      }
      this.pancakeStage = 1;
      return this.reaskPancakeCombo(rf);
    }
    if (this.pancakeStage === 1) {
      if (answer.choice === 'decline') {
        this.pancakeStage = 0;
        this.requeue(this.afterPlayTail());
        return this.ok();
      }
      // 自选一组恰好接上的牌公开亮出（牌留在手中，不进饼）；非法选牌重新询问
      const hand = this.hands.get(rf)!;
      const cards: Card[] = [];
      for (const id of answer.cardIds ?? []) {
        const c = hand.find((x) => x.id === id);
        if (!c) return this.reaskPancakeCombo(rf, '手牌中没有这张牌');
        if (cards.includes(c)) return this.reaskPancakeCombo(rf, '重复选择了同一张牌');
        cards.push(c);
      }
      if (cards.length === 0) {
        // 超时/弃选：吃饼作废（尚未亮牌摸牌，无副作用）
        this.pancakeStage = 0;
        this.requeue(this.afterPlayTail());
        return this.ok();
      }
      const rev = this.orderReversed();
      const combo = this.parseForPlayer(rf, cards);
      if (!combo || !canBeat(combo, table, this.cfg, rev) || !isExactFollow(combo, table, rev)) {
        return this.reaskPancakeCombo(rf, '必须选择恰好接上桌面的一组牌');
      }
      return this.revealAndDrawPancake(rf, combo);
    }
    // 阶段 2：自选 N 张倒置成饼；超时/弃选 → 自动倒置前 N 张（已摸的牌不可退回，确定化兜底）
    const hand = this.hands.get(rf)!;
    const want = Math.min(this.pancakeFlipCount, hand.length);
    let cards: Card[] = [];
    for (const id of answer.cardIds ?? []) {
      const c = hand.find((x) => x.id === id);
      if (!c) return this.reaskPancakeFlip(rf, '手牌中没有这张牌');
      if (cards.includes(c)) return this.reaskPancakeFlip(rf, '重复选择了同一张牌');
      cards.push(c);
    }
    if (cards.length === 0) {
      cards = hand.slice(0, want); // 超时自动兜底：倒置手牌前 N 张
    } else if (cards.length !== want) {
      return this.reaskPancakeFlip(rf, `必须选择 ${want} 张牌倒置`);
    }
    return this.finishPancake(rf, cards);
  }

  /** 倒置成饼 → 牌权暂存 → 饼数 ≥ 手牌数立即获胜 → 恢复收尾尾部 */
  private finishPancake(rf: string, cards: Card[]): ActionResult {
    this.pancakeStage = 0;
    if (cards.length > 0) {
      this.removeCards(rf, cards);
      this.pancakes.set(rf, [...(this.pancakes.get(rf) ?? []), ...cards]);
      this.emit({ type: 'pancake:flipped', playerId: rf, count: cards.length });
      this.emit({
        type: 'skill:triggered',
        playerId: rf,
        roleId: 'rf',
        skillId: 'tu-bing',
        text: `【吐饼】${this.players.find((p) => p.id === rf)?.name ?? rf} 倒置 ${cards.length} 张成饼（共 ${this.pancakes.get(rf)!.length} 张）`,
      });
    }
    // 轮末牌权暂存给吃饼者（桌面归属不变）；吃过饼后本手轮到他不能再过（不冲掉 tempSelfFollow/deferRoundEnd）
    this.roundTotalResponseCountVal++;
    this.roundNonStandardResponseVal = true;
    this.provisionalLeadId = rf;
    this.pancakeNoPassId = rf;
    this.passCount = 0;
    this.passedThisTable.clear();
    this.deferConsumed = false;
    // 吐饼（R.F）：饼数 ≥ 手牌数 → 立即获胜（统一判定，2026-10-06 用户定稿）
    if (this.checkPancakeWin()) return this.ok();
    // 空手获胜：手牌+扣置全空 → 立即判胜（同上口径，2026-10-06 用户定稿）
    if (this.checkEmptyHandWin()) return this.ok();
    this.requeue(this.afterPlayTail());
    return this.ok();
  }

  /** 非法亮牌：播报原因并重新询问（不消耗吃饼机会） */
  private reaskPancakeCombo(playerId: string, reason?: string): ActionResult {
    if (reason) this.emit({ type: 'game:error', playerId, reason });
    this.pancakeStage = 1;
    const cardMap = new Map<number, Card>();
    for (const c of exactFollows(
      this.hands.get(playerId)!,
      this.tableCombo!,
      this.cfg,
      this.orderReversed(),
      this.soloJokerAllowed(playerId)
    )) {
      for (const card of c.cards) cardMap.set(card.id, card);
    }
    const cards = [...cardMap.values()];
    this.suspend(
      playerId,
      null,
      null,
      [],
      () => {},
      {
        kind: 'pickCards',
        cards,
        min: this.tableCombo!.length,
        max: this.tableCombo!.length,
        declineAllowed: true,
        prompt: '【吐饼】自选一组恰好接上桌面的牌公开亮出（亮出的牌留在手中；弃权则放弃吃饼）',
      },
      'pancake'
    );
    return this.ok();
  }

  /** 非法倒置：播报原因并重新询问 */
  private reaskPancakeFlip(playerId: string, reason: string): ActionResult {
    this.emit({ type: 'game:error', playerId, reason });
    this.pancakeStage = 2;
    this.suspend(
      playerId,
      null,
      null,
      [],
      () => {},
      {
        kind: 'pickCards',
        cards: [...this.hands.get(playerId)!],
        min: this.pancakeFlipCount,
        max: this.pancakeFlipCount,
        declineAllowed: false,
        prompt: `【吐饼】选择 ${this.pancakeFlipCount} 张牌倒置成饼（牌背朝上、公开张数、永久留桌，牌面对所有人不可见）`,
        timeoutMs: ASK_TIMEOUT.EXTENDED,
      },
      'pancake'
    );
    return this.ok();
  }

  // ---------- 狂吠（修勾）：压自己打出的牌 ----------

  /** 狂吠答案：放弃 → 轮到下家；选牌 → 校验后压自己的牌（非法选牌重新询问，不消耗机会） */
  private resolveSelfFollow(playerId: string, answer: AskAnswer): ActionResult {
    if (answer.choice !== 'yes' || !answer.cardIds?.length) {
      if (this.tempSelfFollow?.playerId === playerId) this.tempSelfFollow = null;
      this.advanceTurn();
      return this.ok();
    }
    const hand = this.hands.get(playerId)!;
    const cards: Card[] = [];
    for (const id of answer.cardIds) {
      const c = hand.find((x) => x.id === id);
      if (!c) return this.reaskSelfFollow(playerId, '手牌中没有这张牌');
      if (cards.includes(c)) return this.reaskSelfFollow(playerId, '重复选择了同一张牌');
      cards.push(c);
    }
    const rev = this.orderReversed();
    // 谋·小花【博识】：只能响应单牌（起牌不限，响应非单牌连炸弹也不能接）
    if (this.mouBoShiActiveFor(playerId) && this.tableCombo && this.tableCombo.type !== 'single') {
      return this.reaskSelfFollow(playerId, '【博识】你只能响应单牌');
    }
    const combo = this.parseForPlayer(playerId, cards);
    if (!combo) return this.reaskSelfFollow(playerId, '这不是合法牌型');
    const fogReason = this.fogBlockedReason(cards, combo.resolved);
    if (fogReason) return this.reaskSelfFollow(playerId, fogReason);
    const minCards = this.minPlayCardsFor(playerId);
    if (minCards > 1 && combo.length < minCards) {
      return this.reaskSelfFollow(playerId, `【只身】拥有「独」标记时，每次至少打出 ${minCards} 张手牌`);
    }
    let baseLegal = false;
    const yySf = this.isYinYangActive();
    if (this.unoActiveFor(playerId)) {
      if (hand.length === 1 && cards.length === 1 && isJoker(cards[0]!)) {
        return this.reaskSelfFollow(playerId, '【AH！NO】最后一张不能留王，不能以单王收尾');
      }
      const unoHand20 = hand.length === 20;
      const tableSuit = this.tableUnoSuit;
      const unoOwnMulti = this.unoOwnMultiTable(playerId);
      const singleOk = cards.length === 1 && isUnoSingleBeat(cards[0]!, this.tableCombo, tableSuit, unoOwnMulti, yySf);
      const normalBeat = canBeat(combo, this.tableCombo, this.cfg, rev);
      const suitOk = tableSuit === null || cardMatchesUnoForcedSuit(cards, tableSuit, yySf);
      const luanZhanOk = this.unoAwakenedIds.has(playerId) && cards.length >= 3 && normalBeat && suitOk;
      if (!singleOk && !(unoHand20 && normalBeat && suitOk) && !luanZhanOk) {
        return this.reaskSelfFollow(playerId, '【乱战】仅可打出含相同花色的单牌、王或压过桌面的三张及以上牌型');
      }
      baseLegal = true;
    } else {
      if (this.tableUnoSuit !== null && !cardMatchesUnoForcedSuit(cards, this.tableUnoSuit, yySf)) {
        const sym = suitDisplayName(this.tableUnoSuit, yySf);
        return this.reaskSelfFollow(playerId, `【AH！NO】单王已指定花色 ${sym}，打出的牌须包含该花色`);
      }
      const exactMatch = this.exactMatchResponseFor(playerId);
      if (exactMatch && this.tableCombo && !isExactSameCombo(combo, this.tableCombo)) {
        return this.reaskSelfFollow(playerId, '【射术】响应时只能打出与桌面牌型、张数、点数完全一致的手牌');
      }
      baseLegal = exactMatch && this.tableCombo ? isExactSameCombo(combo, this.tableCombo) : canBeat(combo, this.tableCombo, this.cfg, rev);
    }
    const ouYaLegal =
      !this.hasSkillsDisabled(playerId) &&
      !this.isPetrified(playerId) &&
      this.hasRoleFlag(playerId, 'ouYa') &&
      ouYaCovers(combo, this.tableCombo);
    const xianChongLegal =
      this.singleBeatsPairFor(playerId) && canSingleBeatPair(combo, this.tableCombo, this.cfg, rev);
    // 留 X 禁止收尾：狂吠同样不能以单 2/对 2（倒序单 3/对 3）打完手牌（辛歼【神秘】豁免）
    const finishSpecial =
      !this.liu2ExemptFor(playerId) &&
      cards.length === hand.length &&
      (combo.type === 'single' || combo.type === 'pair') &&
      combo.rank === (rev ? RANK_3 : RANK_2);
    const r = this.runBeforePlayHooks(
      playerId,
      combo,
      (baseLegal || ouYaLegal || xianChongLegal) && !finishSpecial,
      0,
      false,
      finishSpecial,
      (pid, c) => this.commitSelfFollow(pid, c)
    );
    if (!r.ok) {
      return this.reaskSelfFollow(
        playerId,
        !baseLegal && !ouYaLegal && !xianChongLegal && !finishSpecial ? '压不过自己的牌' : r.reason
      );
    }
    this.requeue(r);
    return this.ok();
  }

  /** 非法选牌：播报原因并重新询问（服务端经 afterAction 把新询问发给玩家） */
  private reaskSelfFollow(playerId: string, reason: string): ActionResult {
    this.emit({ type: 'game:error', playerId, reason });
    const prompt =
      this.tempSelfFollow?.playerId === playerId && this.tempSelfFollow.prompt
        ? this.tempSelfFollow.prompt
        : this.unoActiveFor(playerId)
          ? '【乱战】要响应自己打出的三张及以上手牌吗？（可接含相同花色的单牌、王或压过桌面的三张及以上牌型；放弃则轮到下家）'
          : '【狂吠】要压自己打出的牌吗？（按正常管牌规则，可连压；选牌提交，放弃则轮到下家）';
    this.suspend(playerId, null, null, [], () => {}, {
      kind: 'selfFollow',
      prompt,
      timeoutMs: ASK_TIMEOUT.FLASH,
    });
    return this.ok();
  }

  /** 狂吠提交：压自己的牌（无插队后续），走完整流水线——获胜判定/打断钩子/狂吠连压照常 */
  private commitSelfFollow(playerId: string, combo: Combo): ActionResult {
    const revBefore = this.orderReversed();
    if (this.isSuitless(playerId) && !combo.suitless) {
      combo = { ...combo, suitless: true };
    }
    const beatenPivotOwner = this.consumeBeatenPivotDarkOwner();
    const dirPlay = this.consumeDirectorStudentPlay(playerId, combo, this.tableCombo, revBefore);
    const baseAttr = dirPlay?.directorId;
    const effOwner = baseAttr ? (this.exciteOwnerFor(baseAttr, combo) ?? baseAttr) : this.exciteOwnerFor(playerId, combo); // 亢奋：狂吠连压同样适用
    const flips = this.flipsOrderFor(effOwner ?? playerId);
    this.lastPlayOrderReversed = revBefore; // 同上：狂吠连压也按切换前顺序判定
    if (flips) this.orderFlipCount++;
    this.removeCards(playerId, combo.cards);
    if (this.tableCombo) {
      this.roundPrevCards.push(...this.tableCombo.cards.filter((c) => c.id >= 0), ...this.tableSide);
      this.discardCards([...this.tableCombo.cards, ...this.tableSide]);
    }
    this.tableSide = [];
    this.tableSideHidden = [];
    this.tableResponderRestrict = null;
    this.tableRankNote = null;
    const prevSuits: Set<number> =
      this.tableCombo && !this.tableCombo.suitless ? this.suitsOf(this.effectiveTableCards()) : new Set();
    const prevCombo = this.effectivePrevTableCombo();
    this.setTableSnapshot(combo);
    if (flips) this.resyncTableOrder();
    this.prevTableOwnerId = this.tableOwnerId === '' ? null : this.tableOwnerId;
    this.prevTableSuits = this.prevTableOwnerId == null ? new Set<number>() : prevSuits;
    this.prevTableCombo = this.prevTableOwnerId == null ? null : prevCombo;
    this.tableOwnerId = playerId;
    this.lastPlayPhysicalId = playerId; // 尖叫（苗条）：狂吠连压每一手都是打出，实际打出者同样记录
    this.recordRoundPlay(playerId, combo);
    const physRoleSf = this.roles.get(this.players.find((p) => p.id === playerId)?.roleId ?? '');
    if (!physRoleSf?.playedCardsEnterDiscard) {
      for (const c of combo.cards) {
        if (c.id >= 0) this.roundPlayedOwnerByCard.set(c.id, playerId);
      }
    }
    this.roundLastPlayerId = playerId;
    this.roundPlayCount++;
    this.roundTotalResponseCountVal++;
    this.roundNonStandardResponseVal = true;
    const deferredDown = this.deferEndsRound && this.deferConsumed && this.deferredResponderId === playerId;
    const actorForZoudu = effOwner ?? playerId;
    const zouduResp = prevCombo !== null && this.isZouduActive(actorForZoudu);
    const zouduVictim = this.prevTableOwnerId;
    this.resetPassCount();
    this.deferRoundEnd = deferredDown;
    if (zouduResp) {
      this.zouduEndRound = true;
      this.zouduResponsePending = { responderId: actorForZoudu, victimId: zouduVictim };
    }
    this.provisionalLeadId = null; // 吐饼（R.F）：狂吠连压同样打出新牌
    this.pancakeNoPassId = null;
    this.lastPlayWasCutIn = false;
    this.emit({
      type: 'cards:played',
      playerId,
      combo: { ...combo, cards: [...combo.cards], resolved: [...combo.resolved] },
      selfFollow: true,
    });
    if (effOwner) this.attributeTable(effOwner); // 亢奋/房导：狂吠连压归属
    if (dirPlay) this.runDirectorStudentPlayHook(dirPlay.directorId, playerId, dirPlay.nonSequential, dirPlay.honorary);
    if (beatenPivotOwner) this.triggerPivotKanPoDraw(beatenPivotOwner);
    this.finishingThisPlay = !this.eliminated.has(playerId) && this.handHeldTotal(playerId) === 0;
    return this.runAfterPlayHooks(playerId, combo, 0);
  }

  // ---------- 讲题（硝烟）代打 ----------

  /** 讲题（硝烟）代打提交：代打者选牌出牌（归属改写，视作硝烟打出）；弃权/超时 → 重跑硝烟钩子走惩罚分支 */
  private resolveProxyPlay(playerId: string, answer: AskAnswer, p: PendingAsk): ActionResult {
    const ownerId = p.entry!.playerId; // 讲题发起者（硝烟）——代打视作其打出
    const ownerGate = this.playGateBlocked(ownerId);
    // 弃权/超时或发起者自身已被门控阻断：直接走未打出/惩罚分支，绝不死循环重问
    if (ownerGate || answer.choice !== 'yes' || !answer.cardIds?.length) {
      if (ownerGate) this.emit({ type: 'game:error', playerId, reason: ownerGate });
      // 强制代打（如走读雪灾【追思】declineAllowed=false）：超时/弃权自动打出首手合法响应牌
      if (!ownerGate && p.ask.declineAllowed === false && this.tableCombo) {
        const playable = this.legalResponses(playerId);
        if (playable.length > 0) {
          const auto = playable[0]!;
          const r = this.runBeforePlayHooks(
            playerId,
            auto,
            true,
            0,
            false,
            false,
            (pid, c) => this.commitPlay(pid, c, ownerId)
          );
          if (r.ok) return r;
        }
      }
      // 未能打出：重跑钩子（带弃权答案），由其给出惩罚或结束代理
      const outcome = this.runHook(p.entry!, p.args, { answer: { ...answer, choice: 'decline' } });
      p.resume(outcome);
      return this.ok();
    }
    const proxyGate = this.playGateBlocked(playerId);
    if (proxyGate) return this.reaskProxyPlay(p, proxyGate);
    const hand = this.hands.get(playerId)!;
    const cards: Card[] = [];
    for (const id of answer.cardIds) {
      const c = hand.find((x) => x.id === id);
      if (!c) return this.reaskProxyPlay(p, '手牌中没有这张牌');
      if (cards.includes(c)) return this.reaskProxyPlay(p, '重复选择了同一张牌');
      cards.push(c);
    }
    const rev = this.orderReversed();
    // 谋·小花【博识】：只能响应单牌（起牌不限，响应非单牌连炸弹也不能接）
    if (this.mouBoShiActiveFor(playerId) && this.tableCombo && this.tableCombo.type !== 'single') {
      return this.reaskProxyPlay(p, '【博识】你只能响应单牌');
    }
    const combo = this.parseForPlayer(playerId, cards);
    if (!combo) return this.reaskProxyPlay(p, '这不是合法牌型');
    const fogReason = this.fogBlockedReason(cards, combo.resolved);
    if (fogReason) return this.reaskProxyPlay(p, fogReason);
    const yyProxy = this.isYinYangActive();
    if (this.tableUnoSuit !== null && !this.unoActiveFor(playerId) && !cardMatchesUnoForcedSuit(cards, this.tableUnoSuit, yyProxy)) {
      return this.reaskProxyPlay(p, `【AH！NO】单王已指定花色 ${suitDisplayName(this.tableUnoSuit, yyProxy)}，打出的牌须包含该花色`);
    }
    const exactMatch = this.exactMatchResponseFor(playerId);
    if (exactMatch && this.tableCombo && !isExactSameCombo(combo, this.tableCombo)) {
      return this.reaskProxyPlay(p, '【射术】响应时只能打出与桌面牌型、张数、点数完全一致的手牌');
    }
    const minCards = this.minPlayCardsFor(playerId);
    if (minCards > 1 && combo.length < minCards) {
      return this.reaskProxyPlay(p, `【只身】拥有「独」标记时，每次至少打出 ${minCards} 张手牌`);
    }
    const ddzActive = this.gengZiDdzActiveFor(playerId);
    const baseLegal = this.tableCombo
      ? ddzActive
        ? canDdzBeat(combo, this.tableCombo, this.cfg, rev)
        : exactMatch
          ? isExactSameCombo(combo, this.tableCombo)
          : canBeat(combo, this.tableCombo, this.cfg, rev)
      : true;
    // 呕哑（玊）：代打者本人的技能同样可用（技能优先，受封技/石化约束）
    const ouYaLegal =
      !this.hasSkillsDisabled(playerId) &&
      !this.isPetrified(playerId) &&
      this.hasRoleFlag(playerId, 'ouYa') &&
      !!this.tableCombo &&
      ouYaCovers(combo, this.tableCombo);
    const xianChongLegal =
      this.singleBeatsPairFor(playerId) && canSingleBeatPair(combo, this.tableCombo, this.cfg, rev);
    // 留 X 禁止收尾：代打者同样不能以单 2/对 2（倒序单 3/对 3）打完自己的手牌（辛歼【神秘】与耿子【拙算】斗地主手豁免）
    const finishSpecial =
      !this.liu2ExemptFor(playerId) &&
      !ddzActive &&
      cards.length === hand.length &&
      (combo.type === 'single' || combo.type === 'pair') &&
      combo.rank === (rev ? RANK_3 : RANK_2);
    const r = this.runBeforePlayHooks(
      playerId,
      combo,
      (baseLegal || ouYaLegal || xianChongLegal) && !finishSpecial,
      0,
      false,
      finishSpecial,
      (pid, c) => this.commitPlay(pid, c, ownerId) // 视作硝烟打出：轮转/判定/牌权基准归硝烟
    );
    if (!r.ok) return this.reaskProxyPlay(p, r.reason ?? '不能打出这手牌');
    return r;
  }

  /** 讲题（硝烟）非法选牌：播报原因并重新询问代打者（可弃权走惩罚分支） */
  private reaskProxyPlay(p: PendingAsk, reason: string): ActionResult {
    this.emit({ type: 'game:error', playerId: p.playerId, reason });
    this.suspend(p.playerId, p.entry, p.hookName, p.args, p.resume, { ...p.ask, askId: undefined }, 'proxyPlay');
    return this.ok();
  }

  // ---------- 插队（无名） ----------

  /** 插队非法选牌：播报原因并重新询问（不消耗机会、不推进轮次，防止「点错就卡死/白过一轮」） */
  private reaskCutIn(playerId: string, reason: string): ActionResult {
    this.emit({ type: 'game:error', playerId, reason });
    const isBiSheng = (this.yuxinBiShengRounds.get(playerId) ?? 0) > 0;
    const prompt = isBiSheng
      ? '【必胜】无视顺位抢先接牌？（3.5 秒自动跳过）'
      : this.hasRoleFlag(playerId, 'canFreeCutIn')
        ? '【跪】抢先接牌？（3.5 秒自动跳过）'
        : '是否抢先接牌？（须含与被压牌同花色的牌，王按颜色算；也可弃权）';
    this.suspend(playerId, null, null, [], () => {}, {
      kind: 'cutIn',
      prompt,
      timeoutMs: ASK_TIMEOUT.INSTANT,
    });
    return this.ok();
  }

  private offerCutIn(): ActionResult {
    if (this.lastPlayWasCutIn || !this.tableCombo) {
      return this.offerSelfFollowOrAdvance();
    }
    const playedSuits = this.tableCombo.suitless ? new Set<number>() : this.suitsOf(this.effectiveTableCards());
    const nextAfterLast = this.roundLastPlayerId ? this.nextSeat(this.roundLastPlayerId) : null;
    const orderedCandidates = [...this.players].sort(
      (a, b) => this.relativeSeatDistance(a.id, this.roundLastPlayerId) - this.relativeSeatDistance(b.id, this.roundLastPlayerId)
    );
    const cutter = orderedCandidates.find((p) => {
      if (this.cutInDeclinedThisTable.has(p.id)) return false;
      const isSuitCut = this.hasRoleFlag(p.id, 'canCutIn') || this.hasGrantedSkill(p.id, 'wu-ming');
      // 跪（古董）：上家出牌本来就轮到自己，不需要抢先接牌（但若上家是修勾且能【狂吠】，仍可抢先打断）
      const isFreeCut =
        this.hasRoleFlag(p.id, 'canFreeCutIn') &&
        !this.freeCutInUsedRound.has(p.id) &&
        !this.freeCutInSkippedRound.has(p.id) &&
        (p.id !== nextAfterLast || this.canSelfFollowNow());
      const isBiShengCut =
        (this.yuxinBiShengRounds.get(p.id) ?? 0) > 0 &&
        (p.id !== nextAfterLast || this.canSelfFollowNow());
      if (!isSuitCut && !isFreeCut && !isBiShengCut) return false;
      if (this.hasSkillsDisabled(p.id)) return false;
      if (this.eliminated.has(p.id) || this.playGateBlocked(p.id)) return false;
      if (p.id === this.roundLastPlayerId || p.id === this.lastPlayPhysicalId) return false;
      const playable = this.playableOf(p.id, this.tableCombo, this.liu2ExemptFor(p.id));
      if (isFreeCut || isBiShengCut) return playable.length > 0;
      if (this.isSuitless(p.id) || playedSuits.size === 0) return false;
      return playable.some((c) => c.cards.some((card) => this.suitsMatch(playedSuits, card)));
    });
    if (!cutter) {
      return this.offerSelfFollowOrAdvance();
    }
    const isBiSheng = (this.yuxinBiShengRounds.get(cutter.id) ?? 0) > 0;
    const ask: SkillAsk = isBiSheng
      ? { kind: 'cutIn', prompt: '【必胜】无视顺位抢先接牌？（3.5 秒自动跳过）', timeoutMs: ASK_TIMEOUT.INSTANT }
      : this.hasRoleFlag(cutter.id, 'canFreeCutIn')
        ? { kind: 'cutIn', prompt: '【跪】抢先接牌？（3.5 秒自动跳过）', timeoutMs: ASK_TIMEOUT.INSTANT }
        : { kind: 'cutIn', prompt: '是否抢先接牌？', timeoutMs: ASK_TIMEOUT.INSTANT };
    this.suspend(cutter.id, null, null, [], () => {}, ask);
    return this.suspendedOk();
  }

  private commitCutIn(playerId: string, combo: Combo): ActionResult {
    const revBefore = this.orderReversed();
    if (this.isSuitless(playerId) && !combo.suitless) {
      combo = { ...combo, suitless: true };
    }
    const beatenPivotOwner = this.consumeBeatenPivotDarkOwner();
    const dirPlay = this.consumeDirectorStudentPlay(playerId, combo, this.tableCombo, revBefore);
    const baseAttr = dirPlay?.directorId;
    const effOwner = baseAttr ? (this.exciteOwnerFor(baseAttr, combo) ?? baseAttr) : this.exciteOwnerFor(playerId, combo); // 亢奋：插队打出同样适用
    const flips = this.flipsOrderFor(effOwner ?? playerId);
    this.lastPlayOrderReversed = revBefore; // 洄游先判后切：插队同样按切换前顺序判定
    if (flips) this.orderFlipCount++; // 插队也是物理出牌：洄游照常切换
    this.aftermathMode = 'cutIn';
    this.cutInVictimId = this.tableOwnerId;
    this.removeCards(playerId, combo.cards);
    const prevSuits: Set<number> =
      this.tableCombo && !this.tableCombo.suitless ? this.suitsOf(this.effectiveTableCards()) : new Set();
    if (this.tableCombo) {
      this.roundPrevCards.push(...this.tableCombo.cards.filter((c) => c.id >= 0), ...this.tableSide);
      this.discardCards([...this.tableCombo.cards, ...this.tableSide]);
    } else if (this.tableSide.length > 0) {
      this.discardCards([...this.tableSide]);
    }
    this.tableSide = [];
    this.tableSideHidden = [];
    this.tableResponderRestrict = null;
    const prevCombo = this.effectivePrevTableCombo();
    this.setTableSnapshot(combo);
    this.tableRankNote = null;
    if (flips) this.resyncTableOrder(); // 洄游：切换后桌面按新牌序重新解析（rank 约定反转）
    this.prevTableOwnerId = this.tableOwnerId === '' ? null : this.tableOwnerId;
    this.prevTableSuits = this.prevTableOwnerId == null ? new Set<number>() : prevSuits;
    this.prevTableCombo = this.prevTableOwnerId == null ? null : prevCombo;
    this.tableOwnerId = playerId;
    this.lastPlayPhysicalId = playerId; // 尖叫（苗条）：插队也是打出，实际打出者同样记录
    this.recordRoundPlay(playerId, combo);
    const physRoleCut = this.roles.get(this.players.find((p) => p.id === playerId)?.roleId ?? '');
    if (!physRoleCut?.playedCardsEnterDiscard) {
      for (const c of combo.cards) {
        if (c.id >= 0) this.roundPlayedOwnerByCard.set(c.id, playerId);
      }
    }
    this.roundLastPlayerId = playerId;
    this.roundPlayCount++;
    this.roundTotalResponseCountVal++;
    this.roundNonStandardResponseVal = true;
    const deferredDown = this.deferEndsRound && this.deferConsumed && this.deferredResponderId === playerId;
    const actorForZoudu = effOwner ?? playerId;
    const zouduResp = prevCombo !== null && this.isZouduActive(actorForZoudu);
    const zouduVictim = this.prevTableOwnerId;
    this.resetPassCount();
    this.deferRoundEnd = deferredDown;
    if (zouduResp) {
      this.zouduEndRound = true;
      this.zouduResponsePending = { responderId: actorForZoudu, victimId: zouduVictim };
    }
    this.provisionalLeadId = null; // 吐饼（R.F）：插队打出新牌
    this.pancakeNoPassId = null;
    this.lastPlayWasCutIn = true;
    this.emit({
      type: 'cards:played',
      playerId,
      combo: { ...combo, cards: [...combo.cards], resolved: [...combo.resolved] },
    });
    if (effOwner) this.attributeTable(effOwner); // 亢奋/房导：插队归属（受害者仍是旧桌面所有者，已在上面捕获）
    if (dirPlay) this.runDirectorStudentPlayHook(dirPlay.directorId, playerId, dirPlay.nonSequential, dirPlay.honorary);
    if (beatenPivotOwner) this.triggerPivotKanPoDraw(beatenPivotOwner);
    this.finishingThisPlay = !this.eliminated.has(playerId) && this.handHeldTotal(playerId) === 0;
    return this.runAfterPlayHooks(playerId, combo, 0);
  }

  // ---------- 轮末 ----------

  private runRoundEndHooks(lastId: string, index: number, queue?: HookEntry[]): void {
    const hooks = queue ?? this.orderedHooks('onRoundEnd', lastId);
    for (let i = index; i < hooks.length; i++) {
      const entry = hooks[i]!;
      if (!this.isEntryRunnable(entry, 'onRoundEnd')) continue;
      const r = this.runHook(entry, [lastId]);
      if (!r.vetoed && r.result?.ask) {
        const resume = (outcome: HookOutcome): void => {
          if (!outcome.vetoed && outcome.result?.ask) {
            // 多阶段询问：重挂起
            this.suspend(entry.playerId, entry, 'onRoundEnd', [lastId], resume, outcome.result.ask);
            return;
          }
          if (outcome.vetoed) {
            this.emit({ type: 'game:error', playerId: entry.playerId, reason: outcome.reason });
          }
          this.applyOutcome(entry, outcome);
          if (this.phase !== 'playing') return;
          if (this.pendingZhiRiDraws.length > 0 && !this.pendingAsk) {
            this.flushZhiRiDraws(() => {
              if (this.phase === 'playing') this.runRoundEndHooks(lastId, i + 1, hooks);
            });
            return;
          }
          this.runRoundEndHooks(lastId, i + 1, hooks);
        };
        this.suspend(entry.playerId, entry, 'onRoundEnd', [lastId], resume, r.result.ask);
        return;
      }
      if (!r.vetoed && r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (this.phase !== 'playing') return;
      }
      if (this.pendingZhiRiDraws.length > 0 && !this.pendingAsk) {
        this.flushZhiRiDraws(() => {
          if (this.phase === 'playing') this.runRoundEndHooks(lastId, i + 1, hooks);
        });
        return;
      }
    }
    // 吐饼（R.F）：轮末钩子（隐匿等）结算后立即判定获胜（2026-10-06 用户定稿）
    if (this.checkPancakeWin()) return;
    // 空手获胜：手牌+扣置全空 → 立即判胜（同上口径，2026-10-06 用户定稿）
    if (this.checkEmptyHandWin()) return;
    this.finishRoundEnd(lastId);
  }

  private finishRoundEnd(lastId: string): void {
    // 嘉宾（狄唙）：轮末选择回溯时间至本回合开始（优先级最高，所有本轮结算一并倒流）
    for (const p of this.players) {
      const rMods = this.pendingMods.get(p.id);
      if (rMods?.rewindRound) {
        const casterId = rMods.rewindRound.casterId;
        delete rMods.rewindRound;
        if (Object.keys(rMods).length === 0) this.pendingMods.delete(p.id);
        if (this.phase === 'playing') this.executeRoundRewind(casterId);
        return;
      }
    }
    const mods = this.pendingMods.get(lastId);
    // 约等（煞蔱）拥有牌权：收回本回合最后打出的手牌并均分——她出 0 张不用摸牌，直接重新起牌（不回退上一手）
    if (mods?.yueDeng) {
      const targetId = mods.yueDeng.targetId;
      delete mods.yueDeng;
      if (Object.keys(mods).length === 0) this.pendingMods.delete(lastId);
      if (this.phase === 'playing') this.yueDengRevert(lastId, targetId, true);
      return;
    }
    // 石化（幻·乐山）：一轮结束 → 石化剩余整轮数 −1（到期解除）
    this.tickPetrify();
    // 走读：一轮结束 → 轮数衰减 / 激活待生效走读 / 退出已完成的走读（先于 onRoundStart 生效）
    this.tickZoudu();
    // 地坛/休学取而代之：被诅咒者本回合轮末获得牌权 → 诅咒者代替摸牌并起新回合
    const seizedBy = this.pendingBan.get(lastId)!;
    const seizedMeta = this.pendingBanMeta.get(lastId);
    const takenOver = !!seizedBy && !this.eliminated.has(seizedBy);
    const natural = takenOver ? seizedBy : lastId;
    // 轮更诅咒与清除上轮罚站（提前到 onRoundStart/drawAndStart 之前，避免上轮罚站误拒新轮起牌或新诅咒漏检）
    this.activeBan = new Set(this.pendingBan.keys());
    this.activeBanMeta = new Map(this.pendingBanMeta);
    this.pendingBan.clear();
    this.pendingBanMeta.clear();
    this.roundBanned.clear();
    this.roundBannedMeta.clear();
    // 强权（祥瑞）：轮末指定了新的起牌者 → 牌权与「轮末摸牌」一起转给他（谁起牌谁摸牌，2026-12-07 用户定稿）
    let takeoverKind: 'curse' | 'forceLeader' | 'eliminated' | undefined = takenOver ? 'curse' : undefined;
    let takeoverSkillName: string | undefined = takenOver ? (seizedMeta?.skillName ?? '地坛') : undefined;
    let drawId = natural;
    if (this.forcedLeaderId) {
      drawId = this.forcedLeaderId;
      takeoverKind = 'forceLeader';
      takeoverSkillName = this.forcedLeaderMeta?.skillName;
      this.forcedLeaderId = null;
      this.forcedLeaderMeta = null;
    }
    if (!this.players.some((p) => p.id === drawId) || this.eliminated.has(drawId)) {
      drawId = this.nextSeat(drawId);
      if (!takeoverKind) takeoverKind = 'eliminated';
    }
    // 石化者不能起新轮 → 顺延下家（2026-12-08 口径：石化者若获得牌权，牌权顺延至下家）
    if (this.isPetrified(drawId)) {
      const pMeta = this.petrifiedMeta.get(drawId);
      let petrifyGuard = 0;
      while (this.isPetrified(drawId) && petrifyGuard++ < this.players.length) drawId = this.nextSeat(drawId);
      if (!takeoverKind) {
        takeoverKind = 'eliminated';
        takeoverSkillName = pMeta?.skillName ?? '石化';
      }
    }
    // 新一轮开始前先清上一轮的「本轮禁出 / 本轮失技能 / 自由插队次数」，避免冲掉接下来 onRoundStart 新施加的锁喉
    this.roundPlayOnlyBan.clear();
    this.roundPlayOnlyBanMeta.clear();
    this.roundSkillsDisabled.clear();
    this.roundSkillsDisabledMeta.clear();
    if (this.globalSkillsDisabledRounds > 0) this.globalSkillsDisabledRounds--;
    this.freeCutInUsedRound.clear();
    this.freeCutInSkippedRound.clear();
    this.resetRoundActivityForNewRound();
    // 引擎级无条件重置：绝不因石化/封技跳过 onRoundEnd 而导致每轮次数误锁
    this.usage.resetRoundForAll();
    this.pendingRoundLeaderId = drawId;
    // 先跑「一轮开始」技能（可控牌堆顶 / 排序 / 锁喉），再进入新轮摸牌阶段（2026-12-09 用户定稿）
    const drawAndStart = (): void => {
      this.pendingRoundLeaderId = null;
      if (this.phase !== 'playing') return;
      // 若 onRoundStart 里锁喉了原起牌者（或通过 forceNextLeader 改了起牌者），牌权与摸牌一起顺延到下一位可出牌的人
      if (this.forcedLeaderId) {
        drawId = this.forcedLeaderId;
        takeoverKind = 'forceLeader';
        takeoverSkillName = this.forcedLeaderMeta?.skillName;
        this.forcedLeaderId = null;
        this.forcedLeaderMeta = null;
      }
      let banGuard = 0;
      const origDrawId = drawId;
      while (
        (!this.players.some((p) => p.id === drawId) ||
          this.eliminated.has(drawId) ||
          this.isPetrified(drawId) ||
          this.isAsleep(drawId) ||
          this.playBanned(drawId)) &&
        banGuard++ < this.players.length
      ) {
        drawId = this.nextSeat(drawId);
      }
      if (drawId !== origDrawId && !takeoverKind) {
        const banMeta =
          this.roundPlayOnlyBanMeta.get(origDrawId) ??
          this.roundBannedMeta.get(origDrawId) ??
          this.activeBanMeta.get(origDrawId) ??
          this.petrifiedMeta.get(origDrawId);
        takeoverKind = 'eliminated';
        takeoverSkillName = banMeta?.skillName;
      }
      // 按最终摸牌者消费 suppressDraw，同时清理原 lastId 残留的 suppressDraw，防止黑脸/隐匿误伤被强权换出的新起牌者
      let suppress = false;
      const drawMods = this.pendingMods.get(drawId);
      if (drawMods?.suppressDraw) {
        delete drawMods.suppressDraw;
        if (Object.keys(drawMods).length === 0) this.pendingMods.delete(drawId);
        suppress = true;
      }
      if (lastId !== drawId) {
        const lastMods = this.pendingMods.get(lastId);
        if (lastMods?.suppressDraw) {
          delete lastMods.suppressDraw;
          if (Object.keys(lastMods).length === 0) this.pendingMods.delete(lastId);
        }
      }
      // 嘉宾（狄唙）：在轮初摸牌之前捕获本回合开始前的全量状态快照（连同摸牌与牌堆顺序一并回溯）
      if (!this.inRewindStart) {
        this.captureRoundCheckpoint({
          hasRoundDraw: true,
          lastId,
          drawId,
          takeoverKind,
          takeoverSkillName,
          suppressDraw: suppress,
          roundDrawCountOverride: this.roundDrawCountOverride,
        });
      }
      if (!suppress && this.cfg.roundEnd.lastPlayerDraws && this.cfg.roundEnd.drawCount > 0) {
        // 神秘（辛歼）：摸牌阶段自选 1 或 2 张（超时默认 1）
        if (drawId === this.mysticPlayerId) {
          this.suspendEngine(
            drawId,
            {
              kind: 'choice',
              prompt: '【神秘】摸牌阶段：选择摸 1 张或 2 张',
              options: ['摸 1 张', '摸 2 张'],
              declineAllowed: false,
              timeoutMs: ASK_TIMEOUT.QUICK,
            },
            (answer) => {
              const n = answer.choice === '摸 2 张' ? 2 : 1;
              this.inRoundEndDraw = true;
              let drew = 0;
              try {
                drew = this.drawCards(drawId, n);
              } finally {
                this.inRoundEndDraw = false;
              }
              if (this.phase !== 'playing') return;
              this.afterRoundEndDraw(lastId, drew, drawId, takeoverKind, takeoverSkillName);
            }
          );
          return;
        }
        const drawN = this.roundDrawCountOverride ?? this.roundStartDrawCountFor(drawId);
        this.roundDrawCountOverride = null;
        this.inRoundEndDraw = true;
        let drew = 0;
        try {
          drew = this.drawCards(drawId, drawN);
        } finally {
          this.inRoundEndDraw = false;
        }
        if (this.phase !== 'playing') return;
        this.afterRoundEndDraw(lastId, drew, drawId, takeoverKind, takeoverSkillName);
        return;
      }
      this.roundDrawCountOverride = null;
      this.afterRoundEndDraw(lastId, 0, drawId, takeoverKind, takeoverSkillName);
    };
    this.runRoundStartHooks(0, drawAndStart);
  }

  /** 轮末摸牌后的收尾：起新回合（起牌者与诅咒轮更已在上一步定好，摸牌的也是他） */
  private afterRoundEndDraw(
    lastId: string,
    drew: number,
    leaderId: string,
    takeoverKind?: 'curse' | 'forceLeader' | 'eliminated',
    takeoverSkillName?: string
  ): void {
    let leader = leaderId;
    let guard = 0;
    while (
      (!this.players.some((p) => p.id === leader) ||
        this.eliminated.has(leader) ||
        this.isPetrified(leader) ||
        this.isAsleep(leader) ||
        this.playBanned(leader)) &&
      guard++ < this.players.length
    ) {
      leader = this.nextSeat(leader);
    }
    const byDeferred = this.roundEndByDeferred;
    this.roundEndByDeferred = false;
    const byRuChi = this.roundEndByRuChi;
    this.roundEndByRuChi = false;
    this.emit({
      type: 'round:ended',
      lastPlayerId: lastId,
      drew,
      ledBy: leader !== lastId ? leader : undefined,
      byDeferred: byDeferred || undefined,
      byRuChi: byRuChi || undefined,
      takeoverKind: leader !== lastId ? takeoverKind : undefined,
      takeoverSkillName: leader !== lastId ? takeoverSkillName : undefined,
    });
    // startRound 的 roundStartDone=true：一轮开始钩子已在摸牌前跑过（finishRoundEnd 里）
    this.startRound(leader, new Set([leader]), true);
  }

  private finishGame(winnerId: string): void {
    if (this.phase === 'finished') return; // 守卫：耀武/淘汰可能在技能解析中先于获胜判定终局，避免重复计分
    this.pendingAsk = null;
    if (this.bianCaiPool.length > 0) {
      this.discardCards(this.bianCaiPool);
      this.bianCaiPool = [];
    }
    if (this.bianCaiRemoved.length > 0) {
      this.discardCards(this.bianCaiRemoved);
      this.bianCaiRemoved = [];
    }
    this.pendingBianCaiDraws = [];
    for (const d of this.pendingZhiRiDraws) {
      if (d.revealedCards?.length) this.discardCards(d.revealedCards);
    }
    this.pendingZhiRiDraws = [];
    if (this.zhiRiActiveCards.length > 0) {
      this.discardCards(this.zhiRiActiveCards);
      this.zhiRiActiveCards = [];
    }
    this.phase = 'finished';
    this.winnerId = winnerId;
    this.turnPlayerId = null;
    this.aftermathMode = 'normal';
    this.cutInVictimId = null;
    for (const entry of this.orderedHooks('onGameEnd', winnerId)) {
      const r = this.runHook(entry, [winnerId]);
      if (!r.vetoed && r.result?.modify) this.applyMods(entry.playerId, r.result.modify);
    }
    const deltas: Record<string, number> = {};
    for (const p of this.players) {
      if (p.believer) continue; // 信徒不参与记分
      const base = p.id === winnerId ? this.realPlayerCount - 1 : this.cfg.scoring.loser;
      const mod = this.pendingMods.get(p.id)?.scoreDelta ?? 0;
      deltas[p.id] = base + mod;
      this.scores[p.id] = (this.scores[p.id] ?? 0) + base + mod;
    }
    this.scoreDeltas = deltas;
    this.emit({ type: 'game:ended', winnerId, scoreDeltas: deltas, totals: { ...this.scores } });
  }

  /** 流局：全员都无法起牌（纯王手牌且无解），无胜负、不记分、不触发 onGameEnd 钩子 */
  private finishDraw(): void {
    if (this.phase === 'finished') return;
    this.pendingAsk = null;
    if (this.bianCaiPool.length > 0) {
      this.discardCards(this.bianCaiPool);
      this.bianCaiPool = [];
    }
    if (this.bianCaiRemoved.length > 0) {
      this.discardCards(this.bianCaiRemoved);
      this.bianCaiRemoved = [];
    }
    this.pendingBianCaiDraws = [];
    for (const d of this.pendingZhiRiDraws) {
      if (d.revealedCards?.length) this.discardCards(d.revealedCards);
    }
    this.pendingZhiRiDraws = [];
    if (this.zhiRiActiveCards.length > 0) {
      this.discardCards(this.zhiRiActiveCards);
      this.zhiRiActiveCards = [];
    }
    this.phase = 'finished';
    this.turnPlayerId = null;
    const deltas: Record<string, number> = {};
    for (const p of this.players) {
      if (p.believer) continue;
      deltas[p.id] = 0;
    }
    this.scoreDeltas = deltas;
    this.emit({ type: 'game:ended', winnerId: null, scoreDeltas: deltas, totals: { ...this.scores } });
  }

  // ---------- 摸牌/移牌/淘汰 ----------

  /** 测试用：跳过发牌直接指定手牌，剩余牌进牌堆 */
  private applyHandsOverride(): void {
    for (const p of this.players) this.hands.set(p.id, [...(this.handsOverride![p.id] ?? [])]);
    const used = new Set<number>();
    for (const h of this.hands.values()) for (const c of h) used.add(c.id);
    this.deck = buildDeck(this.cfg.deck.count).filter((c) => !used.has(c.id));
    // 神秘（辛歼）：override 的私有牌（id 162..215）从独立牌堆扣除（测试白盒塞私有牌时守恒 216）
    this.privateDeck = this.privateDeck.filter((c) => !used.has(c.id));
  }

  /** 正常摸牌：onDraw 钩子 → drawBonus → 原始摸牌 */
  private drawCards(playerId: string, n: number, sourcePlayerId: string | null = null): number {
    for (const entry of this.orderedHooks('onDraw', playerId)) {
      const r = this.runHook(entry, [n]);
      if (r.vetoed) return 0;
      if (r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (this.phase !== 'playing') return 0;
      }
    }
    const bonus = this.takeDrawBonus(playerId);
    const actual = this.rawDraw(playerId, n + bonus, sourcePlayerId); // 两倍（玊）翻倍在 rawDraw 内统一处理
    if (actual > 0) this.emit({ type: 'cards:drawn', playerId, count: actual });
    return actual;
  }

  /** 原始摸牌（不走钩子、不吃 drawBonus）；两倍（玊）：一切从牌堆摸的牌 ×2（发牌/轮末/技能摸牌；
   *  拿回特定牌与别人给牌走 takeRevealed/giveRevealed，不翻倍——2026-10-04 用户确认） */
  private rawDraw(
    playerId: string,
    n: number,
    sourcePlayerId: string | null = null,
    opts?: {
      recast?: boolean;
      recastCount?: number;
      isDrawPhase?: boolean;
      isInitialDeal?: boolean;
      isZhiRiSub?: boolean;
      onOriginalDrawn?: (cards: Card[]) => void;
    }
  ): number {
    if (n <= 0) return 0;
    if (this.eliminated.has(playerId) || this.isPetrified(playerId)) return 0; // 淘汰/石化不能摸牌
    if (!this.hands.has(playerId)) return 0;
    const isSkillDraw =
      this.phase === 'playing' &&
      !this.inRoundEndDraw &&
      !opts?.isDrawPhase &&
      !opts?.isInitialDeal &&
      !opts?.recast;
    const recastPart = opts?.recast ? n : Math.min(n, Math.max(0, opts?.recastCount ?? 0));
    const extraPart = n - recastPart;
    // 老虎【值日】：其他角色即将因技能额外摸牌时，拦截转入队列询问是否由老虎代替摸等量牌并可选交牌
    if (
      isSkillDraw &&
      extraPart > 0 &&
      !opts?.isZhiRiSub &&
      !this.inZhiRiBypass &&
      !this.inBianCaiBypass &&
      this.findEligibleZhiRiTiger(playerId)
    ) {
      let recastDrew = 0;
      if (recastPart > 0) {
        recastDrew = this.rawDraw(playerId, recastPart, sourcePlayerId, { recast: true });
      }
      this.roundSkillDrawOccurredVal = true;
      this.pendingZhiRiDraws.push({
        targetId: playerId,
        count: extraPart,
        sourcePlayerId,
        onOriginalDrawn: opts?.onOriginalDrawn,
      });
      return recastDrew;
    }
    if (isSkillDraw && extraPart > 0) {
      this.roundSkillDrawOccurredVal = true;
    }
    // 谋·小花【辩才】：除摸牌阶段与开局发牌外需要摸牌时，拦截转入延迟队列由玩家决定是否改摸 5 张凑 24 点
    if (
      this.phase === 'playing' &&
      !this.inRoundEndDraw &&
      !opts?.isDrawPhase &&
      !opts?.isInitialDeal &&
      !this.inBianCaiBypass &&
      !this.eliminated.has(playerId) &&
      this.mouBianCaiActiveFor(playerId)
    ) {
      this.pendingBianCaiDraws.push({
        playerId,
        count: n,
        sourcePlayerId: sourcePlayerId && sourcePlayerId !== playerId ? sourcePlayerId : null,
      });
      return 0;
    }
    // 星枢（嘟嘟可）：她的一切摸牌都从星枢顶取，星枢空了才回公共牌堆
    const pivot = this.starPivot.get(playerId);
    if (pivot && pivot.length > 0) {
      const take = Math.min(n, pivot.length);
      const fromPivot = pivot.splice(0, take);
      const hand = this.hands.get(playerId);
      if (hand) {
        hand.push(...fromPivot);
        if (this.phase === 'playing') this.trackHandCount(playerId);
        this.checkHandLimit(playerId);
      }
      this.afterStarPivotChange(playerId);
      if (this.phase === 'playing') this.checkYaoWu();
      const rest = n - take;
      return (
        take +
        (rest > 0 && this.phase === 'playing' && !this.eliminated.has(playerId)
          ? this.rawDraw(playerId, rest, sourcePlayerId, {
              ...opts,
              recastCount: Math.max(0, recastPart - take),
              isZhiRiSub: true, // 已在入口判定过【值日】，剩余段不再重复拦截
            })
          : 0)
      );
    }
    // 神秘（辛歼）：一切从牌堆摸的牌都从独立牌堆摸（摸空时独立弃牌堆洗回；两堆都空则摸不到）
    if (playerId === this.mysticPlayerId) return this.privateDraw(playerId, n);
    const baseTotal =
      this.phase === 'playing' && this.fixedDrawToPlayerCountFor(playerId)
        ? this.activeCount()
        : n;
    const total = baseTotal * (this.doubleSupplyFor(playerId) ? 2 : 1);
    const drawn = this.drawFromPublicDeck(total);
    const actual = drawn.length;
    const hand = this.hands.get(playerId);
    if (hand) {
      hand.push(...drawn);
      this.checkHandLimit(playerId);
    }
    // 自定义摸牌（Elm）：刚摸到的牌记入待换牌记录（动作收尾逐张询问换牌）
    if (this.devDrawOn.has(playerId) && drawn.length > 0) this.recordDevDraw(playerId, 'deck', drawn);
    if (this.phase === 'playing') {
      this.trackHandCount(playerId);
      if (actual > 0 && !this.inAnyDraw) this.runAnyDrawHooks(playerId, actual);
      this.checkYaoWu(); // 耀武（阿摩）：摸牌后立即判定（发牌阶段的检查统一在 start 末尾做）
    }
    return actual;
  }

  /** 从公共牌堆连续抽取 n 张（中途摸空时自动洗回弃牌堆继续摸，绝不因 0 < deck.length < n 少摸） */
  private drawFromPublicDeck(n: number): Card[] {
    if (n <= 0) return [];
    const out: Card[] = [];
    while (out.length < n) {
      if (this.deck.length === 0) {
        this.recycleDiscard();
        if (this.deck.length === 0) break;
      }
      const need = n - out.length;
      const take = Math.min(need, this.deck.length);
      out.push(...this.deck.splice(this.deck.length - take, take));
    }
    return out;
  }

  /** 从辛歼独立牌堆连续抽取 n 张（中途摸空时洗回独立弃牌堆继续摸） */
  private drawFromPrivateDeck(n: number): Card[] {
    if (n <= 0) return [];
    const out: Card[] = [];
    while (out.length < n) {
      if (this.privateDeck.length === 0) {
        if (this.privateDiscard.length === 0) break;
        this.privateDeck = shuffle(this.privateDiscard, this.rng);
        this.privateDiscard = [];
        this.emit({ type: 'deck:recycled', count: this.privateDeck.length });
      }
      const need = n - out.length;
      const take = Math.min(need, this.privateDeck.length);
      out.push(...this.privateDeck.splice(this.privateDeck.length - take, take));
    }
    return out;
  }

  /** 神秘（辛歼）：从独立牌堆摸牌（独立弃牌堆洗回继续自己用；不翻倍、不参与公共洗回） */
  private privateDraw(playerId: string, n: number): number {
    const drawn = this.drawFromPrivateDeck(n);
    const actual = drawn.length;
    const hand = this.hands.get(this.mysticPlayerId!);
    if (hand) {
      hand.push(...drawn);
      this.checkHandLimit(this.mysticPlayerId!);
    }
    // 自定义摸牌（Elm）：独立牌堆摸的牌同样可换
    if (this.devDrawOn.has(playerId) && drawn.length > 0) this.recordDevDraw(playerId, 'private', drawn);
    if (this.phase === 'playing') {
      this.trackHandCount(playerId);
      if (actual > 0 && !this.inAnyDraw) this.runAnyDrawHooks(playerId, actual);
      this.checkYaoWu(); // 耀武（阿摩）：摸牌后立即判定
    }
    return actual;
  }

  /** 弃置路由：虚拟牌（id < 0）离桌消散保 162 牌守恒；辛歼（神秘）的牌进独立弃牌堆，其余进公共弃牌堆 */
  private discardCards(cards: Card[]): void {
    for (const c of cards) {
      if (c.id < 0) continue;
      if (this.privateCardIds.has(c.id)) this.privateDiscard.push(c);
      else this.discarded.push(c);
    }
  }

  /**
   * 牌堆耗尽洗回（2026-10-05 用户确认，全局规则）：牌堆空时弃牌堆洗回当新牌堆继续摸；
   * 判定类技能「牌堆已空视为未判定」相应变为「牌堆+弃牌堆都空才视为未判定」（revealTop 同走此路）。
   * 牌守恒不变：162 = 手牌+桌面+牌堆+弃牌+饼+翻牌池+边牌+弃牌暂存区，洗回只是牌堆/弃牌两堆之间流转。
   */
  private recycleDiscard(): void {
    if (this.deck.length > 0 || this.discarded.length === 0) return;
    this.deck = shuffle(this.discarded, this.rng);
    this.discarded = [];
    this.emit({ type: 'deck:recycled', count: this.deck.length });
  }

  private removeCards(playerId: string, cards: Card[]): void {
    const hand = this.hands.get(playerId)!;
    const ids = new Set(cards.map((c) => c.id));
    this.hands.set(playerId, hand.filter((c) => !ids.has(c.id)));
    this.trackHandCount(playerId);
  }

  private takeDrawBonus(playerId: string): number {
    const mods = this.pendingMods.get(playerId);
    const bonus = mods?.drawBonus ?? 0;
    if (mods && bonus > 0) {
      delete mods.drawBonus;
      if (Object.keys(mods).length === 0) this.pendingMods.delete(playerId);
    }
    return bonus;
  }

  private applyMods(playerId: string, mods: ActionMods): void {
    if (mods.forcePass?.length) for (const id of mods.forcePass) this.forcedPass.add(id);
    if (mods.eliminate?.length) for (const id of mods.eliminate) this.eliminate(id, '被技能淘汰');
    const cur = this.pendingMods.get(playerId) ?? {};
    if (mods.drawBonus) cur.drawBonus = (cur.drawBonus ?? 0) + mods.drawBonus;
    if (mods.scoreDelta) cur.scoreDelta = (cur.scoreDelta ?? 0) + mods.scoreDelta;
    if (mods.skipNextPlayers) cur.skipNextPlayers = (cur.skipNextPlayers ?? 0) + mods.skipNextPlayers;
    if (mods.suppressDraw) cur.suppressDraw = true;
    if (mods.endTurn) cur.endTurn = true;
    if (mods.endRoundNow) cur.endRoundNow = true;
    if (mods.seizeLead) cur.seizeLead = true;
    if (mods.yueDeng) cur.yueDeng = mods.yueDeng; // 约等（煞蔱）：afterPlayCommitted 消费
    if (mods.rewindRound) cur.rewindRound = mods.rewindRound; // 嘉宾（狄唙）：finishRoundEnd 消费
    if (Object.keys(cur).length === 0) this.pendingMods.delete(playerId);
    else this.pendingMods.set(playerId, cur);
  }

  /** 淘汰：手牌进弃牌堆、记 −1、座位保留但跳过；仅剩一名真实玩家时其直接获胜 */
  private eliminate(playerId: string, reason: string): void {
    if (this.phase === 'finished') return;
    // 信徒淘汰：直接消失并回收手牌，不计入真实玩家淘汰与胜负
    if (this.isBeliever(playerId)) {
      this.removeBeliever(playerId, reason);
      return;
    }
    if (this.eliminated.has(playerId)) return;
    // 不合时宜（修普诺斯）：淘汰前给本人一次自救机会——{ok:false} = 阻止本次淘汰（2026-12-08 口径：
    // 任何形式的淘汰都能救，每局一次）。只跑被淘汰者自己的钩子。
    for (const entry of this.orderedHooks('onEliminate')) {
      if (entry.playerId !== playerId) continue;
      const r = this.runHook(entry, [{ playerId, reason }]);
      if (r.vetoed) return;
    }
    this.eliminated.add(playerId);
    this.pruneDeYuMarks();
    // 桌面一手牌的主人被淘汰：其响应限制随之解除（手牌仍留在桌上等别人压）
    if (this.tableOwnerId === playerId) this.tableResponderRestrict = null;
    const hand = this.hands.get(playerId) ?? [];
    this.hands.set(playerId, []);
    // 尖叫（苗条）：扣置牌一并进弃牌堆（牌守恒）
    const heldCards = (this.held.get(playerId) ?? []).flatMap((g) => g.cards);
    this.held.delete(playerId);
    // 石巨（烟·雪灾）：烟雾标记牌一并进弃牌堆（牌守恒）
    const smokeCards = this.smokeMarks.get(playerId) ?? [];
    this.smokeMarks.delete(playerId);
    // 灼痕（裸阳）：灼标记实体牌一并进弃牌堆（牌守恒）
    const zhuoCards = this.zhuoMarks.get(playerId) ?? [];
    this.zhuoMarks.delete(playerId);
    // 角色牌上的牌（大祖/小祖等所有分区）：淘汰时一并进弃牌堆（牌守恒）
    const placedCards: Card[] = [];
    for (const [key, cards] of [...this.boardCards.entries()]) {
      if (key.endsWith(`:${playerId}`)) {
        placedCards.push(...cards);
        this.boardCards.delete(key);
      }
    }
    // 睡眠之家 / 星枢 / 私有私看区：淘汰时一并进弃牌堆（严守 162/216 牌守恒）
    const sleepCards = this.sleepHouse.get(playerId) ?? [];
    this.sleepHouse.delete(playerId);
    const starCards = this.starPivot.get(playerId) ?? [];
    this.starPivot.delete(playerId);
    const peekCards = this.peekPools.get(playerId) ?? [];
    this.peekPools.delete(playerId);
    const allElimCards = [...hand, ...heldCards, ...smokeCards, ...zhuoCards, ...placedCards, ...sleepCards, ...starCards, ...peekCards];
    if (allElimCards.length > 0) {
      this.discardCards(allElimCards);
    }
    // 诱瑶（茕莜）：淑瑶或茕莜淘汰时解除淑瑶身份
    if (this.shuYao.targetId === playerId || this.shuYao.masterId === playerId) {
      this.shuYao = { targetId: null, masterId: null, permanent: false };
    }
    // 房导【传道】/【表彰】：淘汰者是学员则移除；是房导则清空其名下学员
    this.directorStudents.delete(playerId);
    this.clearDirectorStudents(playerId);
    // 脚滑男【务国】：国务卿或脚滑男本人淘汰时清除标记
    if (this.secretaryIdVal === playerId || this.secretaryOwnerId === playerId) {
      this.secretaryIdVal = null;
      this.secretaryOwnerId = null;
    }
    // 支枢【微面】：支枢被淘汰时若仍有未翻开暗牌则一并进弃牌堆
    if (this.pivotHidden && this.pivotHidden.ownerId === playerId) {
      if (!this.pivotHidden.revealed) this.discardCards(this.pivotHidden.combo.cards);
      this.pivotHidden = null;
    }
    if (this.deferredResponderId === playerId) this.setDeferredResponder(null);
    if (this.guiCaiArmedId === playerId) this.guiCaiArmedId = null;
    if (this.forcedLeaderId === playerId) {
      this.forcedLeaderId = null;
      this.forcedLeaderMeta = null;
    }
    if (this.provisionalLeadId === playerId) this.provisionalLeadId = null;
    this.lastHandCounts.set(playerId, 0);
    this.pendingMods.delete(playerId);
    this.forcedPass.delete(playerId);
    this.activeBan.delete(playerId);
    this.activeBanMeta.delete(playerId);
    this.pendingBan.delete(playerId);
    this.pendingBanMeta.delete(playerId);
    this.roundBanned.delete(playerId);
    this.roundBannedMeta.delete(playerId);
    this.roundPlayOnlyBan.delete(playerId);
    this.roundPlayOnlyBanMeta.delete(playerId);
    this.roundSkillsDisabled.delete(playerId);
    this.roundSkillsDisabledMeta.delete(playerId);
    this.petrified.delete(playerId);
    this.petrifiedMeta.delete(playerId);
    this.asleep.delete(playerId);
    this.yuxinBiShengRounds.delete(playerId);
    this.devPending.delete(playerId);
    this.skipNextResponseIds.delete(playerId);
    this.minPlayCardCount.delete(playerId);
    this.playerWildCardIds.delete(playerId);
    this.zouduState.delete(playerId);
    this.passedThisTable.delete(playerId);
    this.emit({ type: 'player:eliminated', playerId, reason });
    // 信徒（莺酱）：莺酱淘汰时名下所有信徒一起消失；宿主淘汰时寄生在其上的信徒也消失
    for (const b of [...this.players]) {
      if (!b.believer) continue;
      if (b.believer.ownerId === playerId) {
        this.removeBeliever(b.id, '莺酱已淘汰，信徒随之消失');
      } else if (b.believer.kind === 'parasitic' && b.believer.hostId === playerId) {
        this.removeBeliever(b.id, '宿主已淘汰，寄生消失');
      }
    }
    this.passCount = Math.min(this.passCount, Math.max(0, this.activeCount() - 1));
    if (this.realActiveCount() === 1) {
      const only = this.players.find((p) => !p.believer && !this.eliminated.has(p.id))!;
      this.finishGame(only.id);
    }
  }

  /** 手牌上限检查（发牌阶段豁免；黑脸判定牌按豁免计） */
  private checkHandLimit(playerId: string): void {
    if (this.phase === 'dealing' || !this.cfg.hand.overLimitEliminate) return;
    if (this.eliminated.has(playerId)) return;
    const hand = this.hands.get(playerId);
    if (!hand) return;
    if (this.noHandLimitFor(playerId)) return; // 敲墙（中哥）：无手牌上限
    const exempt = (this.handLimitExempt.get(playerId) ?? 0) + (this.handLimitExemptPrev.get(playerId) ?? 0);
    // 尖叫（苗条）：扣置牌也算手牌（手牌 + 扣置 > 上限即淘汰；收回只是挪回手里，总数不变）
    const heldCount = (this.held.get(playerId) ?? []).reduce((s, g) => s + g.cards.length, 0);
    // 自定义上限（耿子 30）/ 贪婪（阿摩 30）/ 两倍（玊 40）；超出均照常淘汰
    const pRole = this.roles.get(this.players.find((p) => p.id === playerId)?.roleId ?? '');
    const limit =
      pRole?.handLimit !== undefined
        ? pRole.handLimit
        : pRole?.greedy
          ? 30
          : this.cfg.hand.limit * (this.doubleSupplyFor(playerId) ? 2 : 1);
    if (hand.length + heldCount - exempt > limit) this.eliminate(playerId, '手牌超过上限');
  }

  private activeCount(): number {
    return this.players.filter((p) => !this.eliminated.has(p.id)).length;
  }

  // ---------- 耀武（阿摩）：手牌覆盖 A~K 全部 13 点立即获胜（2026-10-05 用户确认） ----------

  /** 手牌变化后立即判定（发牌/摸牌/收牌/别人给牌后调用）；满足即终局 */
  private checkYaoWu(): boolean {
    for (const p of this.players) {
      if (this.eliminated.has(p.id) || this.isPetrified(p.id) || this.hasSkillsDisabled(p.id)) continue;
      if (!this.hasRoleFlag(p.id, 'yaoWu')) continue;
      if (yaoWuCovers(this.hands.get(p.id) ?? [])) {
        this.emit({
          type: 'skill:triggered',
          playerId: p.id,
          roleId: p.roleId,
          skillId: 'yao-wu',
          text: `${p.name} 集齐 A~K 全部点数，直接宣布胜利！`,
        });
        this.finishGame(p.id);
        return true;
      }
    }
    return false;
  }

  // ---------- 吐饼（R.F）：饼数 ≥ 手牌数 → 无条件立即获胜（2026-10-06 用户定稿） ----------

  /**
   * 手牌变化后统一判定吐饼获胜：饼数 ≥ 手牌数即宣布获胜，不看来因（自己出牌/别人弃牌/换牌/拼点……
   * 一切致手牌减少的路径都触发）。出牌路径在 afterPlayCommitted 收尾处调用——打断钩子（含亡语）已
   * 全部结算完，亡语先于获胜判定（除非有亡语，否则直接获胜）。其余结算点：吃饼倒置（finishPancake）、
   * 主动技（finishSkillAction）、回合开始钩子（runTurnStartHooks）、轮末钩子（runRoundEndHooks）、过牌
   * （pass）。满足即终局。
   */
  private checkPancakeWin(): boolean {
    if (this.phase !== 'playing') return false;
    const p = this.pancakeWinCandidate();
    if (!p) return false;
    this.emit({
      type: 'skill:triggered',
      playerId: p.id,
      roleId: p.roleId,
      skillId: 'tu-bing',
      text: `【吐饼】${p.name} 饼数已达手牌数，直接宣布胜利！`,
    });
    this.finishGame(p.id);
    return true;
  }

  /** 吐饼获胜候选（无副作用）：饼数 ≥ 手牌数的未淘汰 pancake 角色。
   *  2026-10-06 用户定稿：条件一旦满足即宣判——亡语门控（runAfterPlayHooks/runInterruptHooks）
   *  也用它：出牌后已满足获胜条件的，非亡语技能不再触发，亡语钩子照常先结算。 */
  private pancakeWinCandidate(): EnginePlayer | null {
    for (const p of this.players) {
      if (this.eliminated.has(p.id) || this.isPetrified(p.id) || this.hasSkillsDisabled(p.id)) continue;
      if (!this.hasRoleFlag(p.id, 'pancake')) continue;
      if (this.pendingBianCaiDraws.some((d) => d.playerId === p.id)) continue;
      if (this.pendingZhiRiDraws.some((d) => d.targetId === p.id)) continue;
      if ((this.pancakes.get(p.id)?.length ?? 0) >= (this.hands.get(p.id)?.length ?? 0)) return p;
    }
    return null;
  }

  // ---------- 空手获胜（2026-10-06 用户定稿） ----------

  /** 空手获胜候选（无副作用）：手牌 + 扣置全空的未淘汰玩家。
   *  2026-10-06 用户定稿：不看来因（同吐饼口径）——自己打光/法音弃置/给别人牌，一切致手牌与
   *  扣置归零的路径都触发。挂在结算点判定（亡语先结算：尖叫打光自动收回扣置牌在打断钩子里已
   *  先执行，手牌非空则不满足）；扣置牌也算手牌（苗条 0 手但有扣置 → 不判胜，可主动收回）。 */
  /** 手牌 + 扣置牌总张数（扣置牌也算手牌——尖叫苗条；上限/空手判胜/出完即胜/亡语门控同口径） */
  private handHeldTotal(playerId: string): number {
    return (
      (this.hands.get(playerId)?.length ?? 0) +
      (this.held.get(playerId) ?? []).reduce((s, g) => s + g.cards.length, 0)
    );
  }

  private emptyHandWinCandidate(): EnginePlayer | null {
    for (const p of this.players) {
      if (this.eliminated.has(p.id)) continue;
      if (p.believer) continue; // 信徒永不获胜
      if (this.pendingBianCaiDraws.some((d) => d.playerId === p.id)) continue; // 谋·小花【辩才】待补摸时不得抢跑判空手胜
      if (this.pendingZhiRiDraws.some((d) => d.targetId === p.id)) continue; // 老虎【值日】待结算摸牌时不得抢跑判空手胜
      if (this.handHeldTotal(p.id) === 0) return p;
    }
    return null;
  }

  /** 空手获胜统一判定：全局扫描，命中即宣布获胜。结算点同 checkPancakeWin（afterPlayCommitted
   *  收尾 / finishPancake / finishSkillAction / runTurnStartHooks / runRoundEndHooks / pass）。 */
  private checkEmptyHandWin(): boolean {
    if (this.phase !== 'playing') return false;
    this.ensureBelieverMinHands();
    this.cleanupZeroHandParasiticBelievers();
    const p = this.emptyHandWinCandidate();
    if (!p) return false;
    this.finishGame(p.id);
    return true;
  }

  // ---------- 翻牌展示区 ----------

  /** 翻牌堆顶 n 张到展示区（角色须 takeRevealed/giveRevealed/discardRevealed 收尾） */
  private revealTop(n: number): Card[] {
    const cards = this.drawFromPublicDeck(Math.max(0, n));
    this.revealedPool.push(...cards);
    return [...cards];
  }

  /** 展示区指定牌 → 手牌（exempt = 判定牌，本回合不计上限；allowZhiRi = 允许老虎【值日】代替摸回） */
  private moveRevealedToHand(
    playerId: string,
    cardIds: number[],
    exempt: boolean,
    opts?: { allowZhiRi?: boolean },
  ): void {
    const ids = new Set(cardIds);
    const taken = this.revealedPool.filter((c) => ids.has(c.id));
    if (taken.length === 0) return;
    this.revealedPool = this.revealedPool.filter((c) => !ids.has(c.id));
    const hand = this.hands.get(playerId);
    // 石化（幻·乐山）：被石化的人不能获得任何牌 → 直接进弃牌堆
    if (!hand || this.isPetrified(playerId)) {
      this.discardCards(taken);
      return;
    }
    // 老虎【值日】：允许拦截的判定牌摸回（如雪灾【巨石】判定失败摸回），挂起交由老虎决定是否代替摸回
    if (
      !this.inZhiRiBypass &&
      this.phase === 'playing' &&
      opts?.allowZhiRi &&
      this.findEligibleZhiRiTiger(playerId) !== null
    ) {
      this.pendingZhiRiDraws.push({
        targetId: playerId,
        count: taken.length,
        sourcePlayerId: null,
        revealedCards: taken,
        exemptHandLimit: exempt,
      });
      return;
    }
    hand.push(...taken);
    if (exempt) this.handLimitExempt.set(playerId, (this.handLimitExempt.get(playerId) ?? 0) + taken.length);
    this.trackHandCount(playerId);
    this.checkHandLimit(playerId);
    if (this.phase === 'playing') this.checkYaoWu(); // 耀武（阿摩）：拿回/收下牌后立即判定
  }

  /** 展示区指定牌（缺省全部）→ 弃牌堆 */
  private discardRevealed(cardIds?: number[]): void {
    if (!cardIds) {
      this.discardCards([...this.revealedPool]);
      this.revealedPool = [];
      return;
    }
    const ids = new Set(cardIds);
    this.discardCards([...this.revealedPool.filter((c) => ids.has(c.id))]);
    this.revealedPool = this.revealedPool.filter((c) => !ids.has(c.id));
  }

  // ---------- 角色钩子 ----------

  /** 计算相对座次距离（以 anchorId 为起点 0，按当前出牌方向 turnDirectionVal 递增） */
  private relativeSeatDistance(playerId: string, anchorId?: string | null): number {
    const n = this.players.length;
    const playerIdx = this.players.findIndex((p) => p.id === playerId);
    if (playerIdx < 0) return n;
    if (!anchorId) return playerIdx;
    const anchorIdx = this.players.findIndex((p) => p.id === anchorId);
    if (anchorIdx < 0) return playerIdx;
    return this.turnDirectionVal === 1
      ? (playerIdx - anchorIdx + n) % n
      : (anchorIdx - playerIdx + n) % n;
  }

  /** 快照队列续跑前的动态资格复核（防止中途淘汰/石化/失技后仍被执行） */
  private isEntryRunnable(entry: HookEntry, name: keyof RoleHooks): boolean {
    if (this.phase !== 'playing') return false;
    if (this.eliminated.has(entry.playerId)) return false;
    if (this.isPetrified(entry.playerId)) return false;
    const bypass = name === 'onRoundStart' && entry.role.bypassSkillDisableOnRoundStart === true;
    const isPersistent = !!entry.role.persistentHooks?.includes(name) && this.globalSkillsDisabledRounds === 0;
    if (!bypass && !isPersistent && this.hasSkillsDisabled(entry.playerId)) return false;
    return true;
  }

  private orderedHooks(name: keyof RoleHooks, anchorId?: string | null): HookEntry[] {
    const entries: HookEntry[] = [];
    for (const p of this.players) {
      if (this.eliminated.has(p.id)) continue;
      if (this.isPetrified(p.id)) continue; // 石化（幻·乐山）：被踢两轮，不跑任何被动钩子
      const role = this.roles.get(p.roleId);
      const bypass = name === 'onRoundStart' && role?.bypassSkillDisableOnRoundStart === true;
      // 持恒技（裸阳【灼痕】）：免疫个人失技/封技，但不免疫纳什零世【记念】全局封技
      const isPersistent = !!role?.persistentHooks?.includes(name) && this.globalSkillsDisabledRounds === 0;
      if (!bypass && !isPersistent && this.hasSkillsDisabled(p.id)) continue; // 星枢/滚出去/两面封技/记念
      const hook = role?.hooks?.[name];
      if (hook) entries.push({ playerId: p.id, role, priority: role.priority ?? 0, hook: hook as never });
      if (!this.hasSkillsDisabled(p.id)) {
        for (const rec of this.copiedRoles.get(p.id) ?? []) {
          const cr = this.roles.get(rec.roleId);
          const ch = cr?.hooks?.[name];
          if (cr && ch) {
            entries.push({
              playerId: p.id,
              role: cr,
              priority: cr.priority ?? 0,
              hook: ch as never,
              stateOwnerId: rec.sourcePlayerId,
            });
          }
        }
        for (const gk of this.grantedSkills.get(p.id) ?? []) {
          const map: Partial<Record<GrantedSkillKey, { roleId: string; hookName: keyof RoleHooks }>> = {
            'zhong-zhu': { roleId: 'elm-yao', hookName: 'beforePlay' },
            'guan-gu': { roleId: 'zecheng', hookName: 'onRoundEnd' },
            'yin-ni': { roleId: 'fishy', hookName: 'onRoundEnd' },
            'jiang-ti': { roleId: 'xiao-yan', hookName: 'onTurnStart' },
          };
          const spec = map[gk];
          if (!spec || spec.hookName !== name) continue;
          const gr = this.roles.get(spec.roleId);
          const gh = gr?.hooks?.[name];
          if (!gr || !gh) continue;
          const stateKey = `${p.id}:${gk}`;
          if (!this.grantedSkillStates.has(stateKey)) {
            const init = gr.setup ? gr.setup({ game: this.facadeFor(p.id), self: this.viewOf(p.id), rng: this.rng }) : {};
            this.grantedSkillStates.set(stateKey, init);
          }
          entries.push({
            playerId: p.id,
            role: gr,
            priority: gr.priority ?? 0,
            hook: gh as never,
            grantedStateKey: stateKey,
          });
        }
      }
    }
    return entries.sort((a, b) => {
      const zA = this.isZouduActive(a.playerId) ? 1 : 0;
      const zB = this.isZouduActive(b.playerId) ? 1 : 0;
      return (
        zA - zB ||
        b.priority - a.priority ||
        this.relativeSeatDistance(a.playerId, anchorId) - this.relativeSeatDistance(b.playerId, anchorId)
      );
    });
  }

  private runHook(
    entry: HookEntry,
    args: unknown[],
    opts?: { answer?: AskAnswer; votes?: Record<string, string>; dryRun?: boolean }
  ): HookOutcome {
    // 记录当前钩子条目（障目 zhangMuCheck 续跑 applyOutcome 用；钩子内不会重入 runHook 之外）
    const prevEntry = this.runningEntry;
    this.runningEntry = entry;
    try {
      const result = (entry.hook as (...a: unknown[]) => HookResult | void)(
        this.makeCtx(entry.playerId, { ...opts, stateOwnerId: entry.stateOwnerId, grantedStateKey: entry.grantedStateKey }),
        ...args
      );
      if (result && result.ok === false) return { vetoed: true, reason: result.reason };
      if (result && result.ok) {
        // 干跑（死锁守卫）：ask 不挂起、modify 不生效
        if (opts?.dryRun) return result.ask ? { vetoed: false } : { vetoed: false, result };
        return { vetoed: false, result };
      }
      return { vetoed: false };
    } catch {
      return { vetoed: true, reason: '技能执行出错' };
    } finally {
      this.runningEntry = prevEntry;
    }
  }

  private applyOutcome(entry: HookEntry, outcome: HookOutcome): void {
    if (!outcome.vetoed && outcome.result?.modify) this.applyMods(entry.playerId, outcome.result.modify);
  }

  /** 挂起恢复后的流水线结果：失败转 game:error 事件（原始动作已 ack 成功） */
  private finishResumed(r: ActionResult, playerId: string): void {
    if (!r.ok) {
      this.emit({ type: 'game:error', playerId, reason: r.reason });
      return;
    }
    this.requeue(r);
  }

  /** 嵌套动作（恢复/插队/强制出牌）内部排空的事件重新排回待广播队列，由最外层动作统一广播 */
  private requeue(r: ActionResult): void {
    if (r.ok) for (const e of r.events) this.pendingEvents.push(e);
  }

  private makeCtx(
    playerId: string,
    opts?: { answer?: AskAnswer; votes?: Record<string, string>; dryRun?: boolean; stateOwnerId?: string; grantedStateKey?: string }
  ): HookContext {
    return {
      game: this.facadeFor(playerId, opts),
      self: this.viewOf(playerId),
      state: opts?.grantedStateKey
        ? this.grantedSkillStates.get(opts.grantedStateKey)
        : this.roleStates.get(opts?.stateOwnerId ?? playerId),
      rng: this.rng,
      answer: opts?.answer,
      votes: opts?.votes,
      dryRun: opts?.dryRun,
    };
  }

  private viewOf(playerId: string): PlayerView {
    const p = this.players.find((x) => x.id === playerId)!;
    return {
      id: p.id,
      name: p.name,
      roleId: p.roleId,
      handCount: this.hands.get(p.id)?.length ?? 0,
      hand: [...(this.hands.get(p.id) ?? [])],
    };
  }

  private facadeFor(playerId: string, opts?: { answer?: AskAnswer; dryRun?: boolean; stateOwnerId?: string }): EngineFacade {
    const engine = this;
    const usageOwner = opts?.stateOwnerId ?? playerId;
    return {
      cfg: this.cfg,
      players: () => engine.players.map((p) => engine.viewOf(p.id)),
      handOf: (id) => engine.hands.get(id) ?? [],
      deckCount: () => engine.deck.length,
      table: () => engine.tableCombo,
      prevTable: () => engine.prevTableCombo,
      prevTableOwnerId: () => engine.prevTableOwnerId,
      turnPlayerId: () => engine.turnPlayerId ?? '',
      roundLeaderId: () => engine.pendingRoundLeaderId ?? engine.roundLeaderId,
      phase: () => engine.phase,
      passCount: () => engine.passCount,
      roundLastPlayerId: () => engine.roundLastPlayerId,
      nextSeatOf: (id, skip = 0) => engine.nextSeat(id, skip),
      draw: (id, n, drawOpts) => {
        engine.rawDraw(id, n, playerId === id ? null : playerId, drawOpts);
      },
      giveFrom: (id, cardIds) => {
        const hand = engine.hands.get(id) ?? [];
        const ids = new Set(cardIds);
        engine.hands.set(id, hand.filter((c) => !ids.has(c.id)));
        engine.trackHandCount(id);
        engine.ensureBelieverMinHands();
      },
      giveTo: (id, cards) => {
        const hand = engine.hands.get(id);
        // 石化（幻·乐山）：被石化的人不能获得手牌 → 收到的牌直接进弃牌堆
        if (engine.isPetrified(id)) {
          engine.discardCards([...cards]);
          return;
        }
        if (!hand || cards.length === 0) return;
        hand.push(...cards);
        engine.trackHandCount(id);
        engine.checkHandLimit(id);
        if (engine.phase === 'playing') engine.checkYaoWu(); // 耀武（阿摩）：别人给牌（骚骚换牌等）后立即判定
      },
      announce: (roleId, skillId, text, aopts) => {
        if (!opts?.dryRun)
          engine.emit({
            type: 'skill:triggered',
            playerId,
            roleId,
            skillId,
            text,
            ...(aopts?.banner ? { banner: true } : {}),
          });
      },
      revealTop: (n, purpose, cardOwners, revealerId) => {
        const cards = engine.revealTop(n);
        // 每张判定牌公开：逐次翻牌各发一次事件（儒艮一张一张亮），干跑不发声
        if (!opts?.dryRun && cards.length > 0)
          engine.emit({
            type: 'cards:revealed',
            playerId: revealerId ?? playerId,
            cards,
            purpose: purpose ?? '翻牌',
            source: 'deck',
            ...(cardOwners?.length ? { cardOwners } : {}),
          });
        return cards;
      },
      takeRevealed: (id, cardIds, takeOpts) => engine.moveRevealedToHand(id, cardIds, true, takeOpts),
      giveRevealed: (id, cardIds) => engine.moveRevealedToHand(id, cardIds, false),
      discardRevealed: (cardIds) => engine.discardRevealed(cardIds),
      revealCards: (cards, purpose) => {
        engine.emit({ type: 'cards:revealed', playerId, cards, purpose, source: 'hand' });
      },
      playForcedCombo: (combo) => {
        // 统一走 playGateBlocked（覆盖石化/睡眠/禁打/抽你/宝贝/误认禁响应）
        if (engine.playGateBlocked(playerId)) return;
        if (engine.fogBlockedReason(combo.cards, combo.resolved)) return;
        // 校验后走正常出牌提交流程（含 afterPlay/打断/获胜判定/插队问询）
        // 张数下限放宽为 1（茄汤一元炸/二元炸），上限不变
        const hand = engine.hands.get(playerId) ?? [];
        if (combo.cards.length < 1 || combo.cards.length > engine.cfg.bomb.maxSize)
          throw new Error('炸弹张数不合法');
        if (new Set(combo.cards.map((c) => c.id)).size !== combo.cards.length)
          throw new Error('重复选择了同一张牌');
        if (!combo.cards.every((c) => hand.some((h) => h.id === c.id))) throw new Error('手牌中没有这些牌');
        if (!combo.cards.some((c) => isRank(c.rank))) throw new Error('炸弹至少需要一张真牌');
        engine.requeue(engine.commitPlay(playerId, combo));
      },
      eliminated: (id) => engine.eliminated.has(id),
      activeCount: () => engine.activeCount(),
      realPlayerCount: () => engine.realPlayerCount,
      lastPlayWasCutIn: () => engine.lastPlayWasCutIn,
      respondedTo: () => engine.prevTableOwnerId,
      respondedToSuits: () => [...engine.prevTableSuits],
      attributeTable: (ownerId) => engine.attributeTable(ownerId),
      setTableResponderRestrict: (designatedId) => {
        engine.tableResponderRestrict = designatedId;
      },
      playSideCard: (pid, cardId) => engine.playSideCard(pid, cardId),
      orderReversed: () => engine.orderReversed(),
      lastPlayOrderReversed: () => engine.lastPlayOrderReversed,
      flipCountThisRound: () => engine.orderFlipCount,
      discardFromHand: (id, cardIds) => engine.discardFromHand(id, cardIds),
      retagTable: (rank) => engine.retagTable(rank),
      curseNextRound: (targetId, origin) => engine.curseNextRound(playerId, targetId, origin),
      forceNextLeader: (targetId, origin) => engine.forceNextLeader(targetId, origin),
      playedThisRound: (id) => engine.roundPlayedIds.has(id),
      usedSkillThisRound: (id) => engine.roundSkillUsedIds.has(id),
      markNoResponseAfterPlayNextRound: (targetId, origin) => {
        if (!engine.eliminated.has(targetId)) {
          engine.pendingNoResponseAfterPlay.add(targetId);
          if (origin) engine.pendingNoResponseMeta.set(targetId, origin);
        }
      },
      rotateHandsToPrev: (playerIds) => engine.rotateHandsToPrev(playerIds),
      boardCardsOf: (id, zone) => engine.boardCards.get(`${zone}:${id}`) ?? [],
      placePlayedCardOnBoard: (cardId, targetId, zone) => engine.placePlayedCardOnBoard(cardId, targetId, zone),
      takeAllBoardCards: (id, zone) => engine.takeAllBoardCards(id, zone),
      drawToBoard: (targetId, zone) => engine.drawToBoard(targetId, zone),
      removeBoardCards: (id, cardIds, zone) => engine.removeBoardCards(id, cardIds, zone),
      swapHandWithBoard: (id, handCardId, boardCardId, zone) =>
        engine.swapHandWithBoard(id, handCardId, boardCardId, zone),
      discardDetachedCards: (cards) => engine.discardCards(cards),
      roundVisiblePoints: () => engine.roundVisiblePoints,
      setGuiCaiArmed: (id, armed) => {
        engine.guiCaiArmedId = armed ? id : engine.guiCaiArmedId === id ? null : engine.guiCaiArmedId;
      },
      isGuiCaiArmed: (id) => engine.guiCaiArmedId === id,
      reverseTurnDirection: () => {
        engine.turnDirectionVal = engine.turnDirectionVal === 1 ? -1 : 1;
        return engine.turnDirectionVal;
      },
      turnDirection: () => engine.turnDirectionVal,
      skipNextResponse: (targetId, origin, opts) => {
        if (engine.canSkillAffectFor(playerId, targetId)) {
          engine.skipNextResponseIds.set(targetId, {
            ...(origin ?? { skillName: 'AH！NO' }),
            ...(opts?.disableSkills !== undefined ? { disableSkills: opts.disableSkills } : {}),
          });
        }
      },
      setTableUnoSuit: (suit) => {
        engine.tableUnoSuit = suit;
      },
      isUnoAwakened: (id) => engine.unoAwakenedIds.has(id),
      isUnoCallPending: (id) => engine.unoCallPending.has(id),
      ackUnoCall: (id) => {
        if (!engine.unoCallPending.has(id)) return false;
        engine.unoCallPending.delete(id);
        return true;
      },
      setDeferredResponder: (id, opts) => engine.setDeferredResponder(id, opts),
      peekHand: (targetId, origin) => engine.peekHand(playerId, targetId, origin),
      banPlayThisRound: (targetId, origin) => {
        // 见习（陈正）：目标本回合罚站（不得出牌、不被技能选为目标；自己的技能仍可用）
        if (!engine.eliminated.has(targetId)) {
          engine.roundBanned.add(targetId);
          if (origin) engine.roundBannedMeta.set(targetId, origin);
        }
      },
      isBannedThisRound: (id) => engine.roundBanned.has(id),
      banPlayOnlyThisRound: (targetId, origin) => {
        if (!engine.eliminated.has(targetId)) {
          engine.roundPlayOnlyBan.add(targetId);
          if (origin) engine.roundPlayOnlyBanMeta.set(targetId, origin);
        }
      },
      unbanPlayOnlyThisRound: (targetId) => {
        engine.roundPlayOnlyBan.delete(targetId);
        engine.roundPlayOnlyBanMeta.delete(targetId);
      },
      isPlayOnlyBanned: (id) => engine.roundPlayOnlyBan.has(id),
      disableSkillsThisRound: (targetId, origin) => {
        if (!engine.eliminated.has(targetId)) {
          engine.roundSkillsDisabled.add(targetId);
          if (origin) engine.roundSkillsDisabledMeta.set(targetId, origin);
        }
      },
      hasSkillsDisabled: (id) => engine.hasSkillsDisabled(id),
      discardCount: () => engine.discarded.length,
      playBanned: (id) => engine.playBanned(id),
      playGateBlocked: (id) => engine.playGateBlocked(id),
      isPetrified: (id) => engine.isPetrified(id),
      petrify: (id, rounds, origin) => engine.petrify(id, rounds, origin),
      isAsleep: (id) => engine.isAsleep(id),
      setAsleep: (id, asleep) => engine.setAsleep(id, asleep),
      sleepHouseOf: (id) => engine.sleepHouseOf(id),
      sleepAdd: (id, n) => engine.sleepAdd(id, n),
      sleepTake: (id, cardIds) => engine.sleepTake(id, cardIds),
      sleepClear: (id) => engine.sleepClear(id),
      forceWin: (id) => {
        if (engine.phase !== 'playing') return;
        engine.finishGame(id);
      },
      starPivotInit: (id, n) => engine.starPivotInit(id, n),
      starPivotCount: (id) => engine.starPivotCount(id),
      starPivotOf: (id) => engine.starPivotOf(id),
      starPivotAdd: (id, cards) => engine.starPivotAdd(id, cards),
      starPivotTake: (id, n) => engine.starPivotTake(id, n),
      starPivotDiscardTop: (id, n) => engine.starPivotDiscardTop(id, n),
      starPivotReorder: (id, ids) => engine.starPivotReorder(id, ids),
      skillsLost: (id) => engine.hasLostSkills(id),
      peekDeckTop: (id, n) => engine.peekDeckTop(id, n),
      peekDeckFinish: (id, ids) => engine.peekDeckFinish(id, ids),
      peekDeckReturn: (id, cards) => engine.peekDeckReturn(id, cards),
      peekDeckFinishOrdered: (id, topToBottomIds, discardIds) =>
        engine.peekDeckFinishOrdered(id, topToBottomIds, discardIds),
      revealPeekedToDiscard: (id, purpose) => engine.revealPeekedToDiscard(id, purpose),
      eliminatePlayer: (targetId, reason) => engine.eliminate(targetId, reason),
      bpProtected: (id) => engine.bpProtected(id),
      markBaby: (id) => {
        engine.babies.add(id);
        engine.babyOwnerId = playerId; // 温柔（组长）：宝贝禁响应的基准是标记者本人
      },
      isBaby: (id) => engine.babies.has(id),
      tableOwnerId: () => (engine.tableOwnerId === '' ? null : engine.tableOwnerId),
      lastPlayPhysicalId: () => engine.lastPlayPhysicalId,
      summonBeliever: (sopts) => engine.summonBeliever(playerId, sopts),
      isBeliever: (id) => engine.isBeliever(id),
      believerOwnerOf: (id) => engine.players.find((x) => x.id === id)?.believer?.ownerId ?? null,
      believersOf: (ownerId) =>
        engine.players.filter((x) => x.believer?.ownerId === ownerId && !engine.eliminated.has(x.id)).map((x) => x.id),
      hasParasiticBeliever: (hostId) => engine.hasParasiticBeliever(hostId),
      holdCards: (kind, cardIds) => engine.holdCards(playerId, kind, cardIds),
      takeHeldBack: (cardIds) => engine.takeHeldBack(playerId, cardIds),
      heldGroups: () => engine.held.get(playerId) ?? [],
      heldGroupsOf: (id) => engine.held.get(id) ?? [],
      takeHeldBackOf: (id) => engine.takeHeldBackCollect(id),
      giveHeldTo: (toId, cardIds) => engine.giveHeldTo(playerId, toId, cardIds),
      zhangMuCheck: (casterId, targetId, skillId, cont) =>
        engine.zhangMuCheck(casterId, targetId, skillId, cont, opts?.answer),
      privateDeckCount: () => engine.privateDeck.length,
      privateDiscardCount: () => engine.privateDiscard.length,
      setFogCard: (id, cardId) => engine.setFogCard(id, cardId),
      swapTableCards: (id, handCardIds) => engine.swapTableCards(id, handCardIds),
      roundFieldCards: () => engine.roundFieldCards(),
      lamReplaceCard: (id, handCardId) => engine.lamReplaceCard(id, handCardId),
      givePrevTableTo: (targetId) => engine.givePrevTableTo(targetId),
      listPlayableOf: (id) => engine.playableOf(id, engine.tableCombo, engine.mysticPlayerId === id),
      playImperialCombo: (combo) => engine.playImperialCombo(playerId, combo),
      lastPlayWasImperial: () => Boolean(engine.tableCombo?.imperial),
      addSmokeMark: (targetId) => engine.addSmokeMark(playerId, targetId),
      smokeMarksOf: (id) => engine.smokeMarks.get(id) ?? [],
      setShuYao: (masterId, targetId, permanent = false) => {
        engine.shuYao = { masterId, targetId, permanent };
      },
      shuYaoInfo: () => ({ ...engine.shuYao }),
      isTargetBlockedByShuYao: (casterId, targetId) => engine.isTargetBlockedByShuYao(casterId, targetId),
      setDirectorStudent: (targetId, opts) => engine.setDirectorStudent(playerId, targetId, opts),
      clearDirectorStudents: (directorId, opts) => engine.clearDirectorStudents(directorId, opts),
      directorStudentsOf: (directorId) => engine.directorStudentsOf(directorId),
      loseAllSkills: (id, reason, origin) => engine.loseAllSkills(id, reason, origin),
      exchangeCards: (a, idsA, b, idsB) => engine.exchangeCards(a, idsA, b, idsB),
      exchangeRandomCards: (a, b, count) => engine.exchangeRandomCards(a, b, count),
      swapHands: (a, b) => engine.swapHands(a, b),
      giveCardsTo: (fromId, toId, ids) => engine.giveCardsTo(fromId, toId, ids),
      setSecretary: (targetId) => engine.setSecretary(playerId, targetId),
      secretaryId: () => engine.secretaryIdVal,
      distributeRedCardsRandomly: (id, extraIds) => engine.distributeRedCardsRandomly(id, extraIds),
      suppressRoundDraw: (id) => engine.applyMods(id, { suppressDraw: true }),
      setRoundDrawCount: (count) => {
        engine.roundDrawCountOverride = count;
      },
      parseComboForSelf: (cards) => engine.parseForPlayer(playerId, cards),
      playPivotWeiMian: (mingCombo, anCombo) => engine.playPivotWeiMian(playerId, mingCombo, anCombo),
      setGlobalSkillsDisabled: (rounds) => {
        engine.globalSkillsDisabledRounds = Math.max(engine.globalSkillsDisabledRounds, rounds);
      },
      replaceAllHandWithDraw: (id, drawCount, replaceOpts) =>
        engine.replaceAllHandWithDraw(id, drawCount, playerId === id ? null : playerId, replaceOpts),
      discardRandomCard: (id) => engine.discardRandomCard(id),
      prevAndNextSeats: (id) => engine.prevAndNextSeats(id),
      roundOthersPlayedCards: (excludeId) => engine.roundOthersPlayedCards(excludeId),
      replacePlayedCardWithHand: (id, targetCardId, handCardId) =>
        engine.replacePlayedCardWithHand(id, targetCardId, handCardId),
      moveSeatAfter: (id, afterId) => engine.moveSeatAfter(id, afterId),
      addWildCard: (id, cardId) => engine.addWildCard(id, cardId),
      removeWildCard: (id, cardId) => engine.removeWildCard(id, cardId),
      clearWildCards: (id) => engine.clearWildCards(id),
      isZouduActive: (id) => engine.isZouduActive(id),
      zouduInfoOf: (id) => engine.zouduInfoOf(id),
      enterZoudu: (id, zopts) => engine.enterZoudu(id, zopts),
      exitZouduAfterRound: (id) => engine.exitZouduAfterRound(id),
      clearZouduPermanent: (id) => engine.clearZouduPermanent(id),
      enableTempSelfFollow: (id, prompt) => {
        engine.tempSelfFollow = { playerId: id, prompt };
      },
      roundNormalResponseCount: () => engine.roundNormalResponseCountVal,
      roundTotalResponseCount: () => engine.roundTotalResponseCountVal,
      roundHadNonStandardResponse: () => engine.roundNonStandardResponseVal,
      roundHadSkillDraw: () => engine.roundSkillDrawOccurredVal,
      setMinPlayCards: (id, min) => {
        if (min > 1) engine.minPlayCardCount.set(id, min);
        else engine.minPlayCardCount.delete(id);
      },
      playWithVirtualWilds: (realCardIds, virtualWildCount, onBeforeCommit) =>
        engine.playWithVirtualWilds(playerId, realCardIds, virtualWildCount, onBeforeCommit),
      drawAndReturn: (id, n, drawOpts) => engine.drawAndReturn(id, n, drawOpts),
      randomSwapOneCard: (p1, p2) => engine.randomSwapOneCard(p1, p2),
      copyTeacherSkills: (sourceId, rounds) => engine.copyTeacherSkills(playerId, sourceId, rounds),
      sealStudentSkills: (targetId, rounds) => engine.sealStudentSkills(playerId, targetId, rounds),
      activateBiSheng: (rounds) => engine.activateBiSheng(playerId, rounds),
      biShengRoundsOf: (id) => engine.yuxinBiShengRounds.get(id) ?? 0,
      copiedRolesOf: (id) => (engine.copiedRoles.get(id) ?? []).map((r) => ({ ...r })),
      holdZhuoHenCard: (cardId) => engine.holdZhuoHenCard(playerId, cardId),
      takeTableCardAsZhuoMark: (cardId) => engine.takeTableCardAsZhuoMark(playerId, cardId),
      discardZhuoMarks: (count) => engine.discardZhuoMarks(playerId, count),
      zhuoMarksOf: (id) => engine.zhuoMarks.get(id) ?? [],
      grantSkill: (skillKey) => engine.grantSkill(playerId, skillKey),
      grantedSkillsOf: (id) => [...(engine.grantedSkills.get(id) ?? [])],
      eligibleTargets: (casterId, qOpts) => engine.eligibleTargetsFor(casterId, qOpts),
      canTarget: (casterId, targetId, qOpts) => engine.canTargetFor(casterId, targetId, qOpts),
      canSkillAffect: (casterId, targetId, qOpts) => engine.canSkillAffectFor(casterId, targetId, qOpts),
      isSuitless: (id) => engine.isSuitless(id),
      playJinKeSingle: (cardId, declaredRank) => engine.playJinKeSingle(playerId, cardId, declaredRank),
      reclaimPlayedCards: (id, label) => engine.reclaimPlayedCards(id, label),
      handHeldTotal: (id) => engine.handHeldTotal(id),
      setDeYuMark: (ownerId, targetId, cardId) => engine.setDeYuMark(ownerId, targetId, cardId),
      getDeYuMark: (ownerId) => engine.getDeYuMark(ownerId),
      clearDeYuMark: (ownerId) => engine.clearDeYuMark(ownerId),
      canRewindRound: () => engine.roundCheckpoint !== null,
      isMaxHand: (id) => engine.isMaxHand(id),
      isGengZiDdzActive: (id) => engine.gengZiDdzActiveFor(id),
      hasLegalResponse: (id) => engine.legalResponses(id).length > 0,
      isYinYangActive: () => engine.isYinYangActive(),
      roundYinYangState: () => engine.roundYinYangState(),
      isPendingBanNextRound: (id) => engine.pendingBan.has(id) && !engine.bpProtected(id),
      usage: {
        canUse: (skillId, limit?: SkillUsageLimit) => engine.usage.canUse(usageOwner, skillId, limit),
        remaining: (skillId, limit?: SkillUsageLimit) => engine.usage.remaining(usageOwner, skillId, limit),
        consume: (skillId, limit?: SkillUsageLimit) => engine.usage.consume(usageOwner, skillId, limit),
        refund: (skillId, limit?: SkillUsageLimit) => engine.usage.refund(usageOwner, skillId, limit),
        grantCharge: (skillId, delta, limit?: SkillUsageLimit) =>
          engine.usage.grantCharge(usageOwner, skillId, delta, limit),
      },
    };
  }

  /**
   * Layer 1（不可被他人技能指定/影响，2026-12-25 定稿：全场 AOE 亦跳过）：
   * 眠龙睡眠 / 见习罚站 / 淑瑶受茕莜庇护（茕莜本人与淑瑶自己除外）。
   */
  private isUntargetableByOther(casterId: string, targetId: string): boolean {
    if (casterId === targetId) return false;
    if (this.isAsleep(targetId)) return true;
    if (this.roundBanned.has(targetId)) return true;
    const { targetId: syId, masterId } = this.shuYao;
    if (syId && masterId && targetId === syId && casterId !== masterId) return true;
    return false;
  }

  /**
   * Layer 2（定向禁止 A 对 B 发动/使用任何技能，含被动触发与全场 AOE）：
   * 淑瑶不得对茕莜用技能 / 房导未结业普通学员不得对房导发动技能（血压保护者豁免）。
   */
  private isCastBlockedAgainst(casterId: string, targetId: string): boolean {
    if (casterId === targetId) return false;
    const { targetId: syId, masterId } = this.shuYao;
    if (syId && masterId && casterId === syId && targetId === masterId) return true;
    const stu = this.directorStudents.get(casterId);
    if (
      stu &&
      stu.shouYe &&
      !stu.honorary &&
      stu.directorId === targetId &&
      !this.eliminated.has(stu.directorId) &&
      !this.hasSkillsDisabled(stu.directorId) &&
      !this.bpProtected(casterId)
    ) {
      return true;
    }
    return false;
  }

  /**
   * 统一判定施法者的技能效果能否作用于目标（覆盖被动触发、锁定技与全场 AOE）：
   * - Layer 0 离场（淘汰/石化）：永远不可作用；
   * - targetId === casterId：仅校验 includeSelf，不受「其余人/他方技能」保护限制；
   * - targetId !== casterId（未传 ignoreProtection）：依次校验 Layer 3 血压免疫 → Layer 2 定向禁技 → Layer 1 不可被他人技能影响。
   */
  private canSkillAffectFor(
    casterId: string,
    targetId: string,
    opts?: { includeSelf?: boolean; ignoreProtection?: boolean }
  ): boolean {
    if (!opts?.includeSelf && targetId === casterId) return false;
    const p = this.players.find((pl) => pl.id === targetId);
    if (!p || this.eliminated.has(targetId) || this.isPetrified(targetId)) return false;
    if (targetId !== casterId && !opts?.ignoreProtection) {
      if (this.bpProtected(targetId)) return false;
      if (this.isCastBlockedAgainst(casterId, targetId)) return false;
      if (this.isUntargetableByOther(casterId, targetId)) return false;
    }
    return true;
  }

  private canTargetFor(casterId: string, targetId: string, opts?: TargetQueryOpts): boolean {
    if (opts?.excludeIds?.includes(targetId)) return false;
    if (!this.canSkillAffectFor(casterId, targetId, opts)) return false;
    const minHand = opts?.minHand ?? (opts?.requireHand ? 1 : 0);
    if (minHand > 0 && (this.hands.get(targetId)?.length ?? 0) < minHand) return false;
    return true;
  }

  private eligibleTargetsFor(casterId: string, opts?: TargetQueryOpts): string[] {
    return this.players.filter((p) => this.canTargetFor(casterId, p.id, opts)).map((p) => p.id);
  }

  /** 皇权（烟·杰杰）：打出已校验的皇权单/对/炸（不可收尾获胜） */
  private playImperialCombo(playerId: string, combo: Combo): void {
    if (this.playGateBlocked(playerId)) return;
    if (this.fogBlockedReason(combo.cards, combo.resolved)) return;
    const hand = this.hands.get(playerId) ?? [];
    if (combo.cards.length >= hand.length) return; // 皇权不可收尾获胜
    if (new Set(combo.cards.map((c) => c.id)).size !== combo.cards.length) return;
    if (!combo.cards.every((c) => hand.some((h) => h.id === c.id))) return;
    if (!canBeat(combo, this.tableCombo, this.cfg, this.orderReversed())) return;
    this.requeue(this.commitPlay(playerId, combo));
  }

  /** 玉律（神女）：是否处于无花色状态（受失技/石化制约） */
  private isSuitless(playerId: string): boolean {
    if (this.eliminated.has(playerId) || this.isPetrified(playerId) || this.hasSkillsDisabled(playerId)) return false;
    return this.hasRoleFlag(playerId, 'suitless');
  }

  /** 阴阳（老刘）：全局【阴阳】是否生效（存活且未石化/失技的老刘令全局花色坍缩为 阳=红 / 阴=黑） */
  private isYinYangActive(): boolean {
    return this.players.some(
      (p) =>
        !this.eliminated.has(p.id) &&
        !this.isPetrified(p.id) &&
        !this.hasSkillsDisabled(p.id) &&
        this.hasRoleFlag(p.id, 'yinYang')
    );
  }

  /** 怪气（老刘）：本回合截至目前已打出含阴阳属性牌的状态 */
  private roundYinYangState(): 'none' | 'pureYang' | 'pureYin' | 'mixed' {
    if (this.roundPlayedHasYang && this.roundPlayedHasYin) return 'mixed';
    if (this.roundPlayedHasYang) return 'pureYang';
    if (this.roundPlayedHasYin) return 'pureYin';
    return 'none';
  }

  /** 查询某玩家是否拥有指定主动技入口（含屿昕【两面】复制） */
  private hasSkillAction(playerId: string, skillId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    const role = p ? this.roles.get(p.roleId) : undefined;
    if (role?.skillActions?.some((a) => a.skillId === skillId)) return true;
    return (this.copiedRoles.get(playerId) ?? []).some((cr) =>
      this.roles.get(cr.roleId)?.skillActions?.some((a) => a.skillId === skillId),
    );
  }

  /** 金科（神女）：是否能通过主动技【金科】以手中的 2 起牌（豁免仅剩单 2 的起牌死锁守卫） */
  private canJinKeLead(playerId: string): boolean {
    if (this.eliminated.has(playerId) || this.isPetrified(playerId) || this.hasSkillsDisabled(playerId)) return false;
    if (this.playGateBlocked(playerId)) return false;
    if (!this.hasSkillAction(playerId, 'jin-ke')) return false;
    return (this.hands.get(playerId) ?? []).some((c) => c.rank === RANK_2);
  }

  /** 起牌死锁守卫豁免：裸阳【灼痕】/苗条【尖叫】若当前明手牌无法起牌（例如扣置唯一普通牌后摸到单王），
   *  但可以随时收回扣置牌并在合并手牌后合法起牌，则不判定卡死，交由玩家自主收回后起牌 */
  private canReclaimHeldToLead(playerId: string): boolean {
    if (this.eliminated.has(playerId) || this.isPetrified(playerId) || this.hasSkillsDisabled(playerId)) return false;
    if (this.playGateBlocked(playerId)) return false;
    const groups = this.held.get(playerId) ?? [];
    const reclaimable: Card[] = [];
    for (const g of groups) {
      if (g.cards.length === 0) continue;
      if (g.kind === 'zhuohen' && this.hasSkillAction(playerId, 'zhuo-hen')) {
        reclaimable.push(...g.cards);
      } else if ((g.kind === 'fanwen' || g.kind === 'jianjiaoji') && this.hasSkillAction(playerId, 'jian-jiao')) {
        reclaimable.push(...g.cards);
      }
    }
    if (reclaimable.length === 0) return false;
    const hand = this.hands.get(playerId);
    if (!hand) return false;
    const backup = [...hand];
    hand.push(...reclaimable);
    try {
      return this.legalLeadCombos(playerId).length > 0;
    } finally {
      this.hands.set(playerId, backup);
    }
  }

  /** 金科（神女）：将手中 1 张 2 当作除王之外的任意单牌（3~2）打出（豁免留 2，不触发雪灾判定） */
  private playJinKeSingle(
    playerId: string,
    cardId: number,
    declaredRank: Rank,
  ): { ok: true } | { ok: false; reason: string } {
    if (this.phase !== 'playing') return { ok: false, reason: '游戏未在进行中' };
    if (this.turnPlayerId !== playerId) return { ok: false, reason: '当前未轮到你' };
    const gate = this.playGateBlocked(playerId);
    if (gate) return { ok: false, reason: gate };
    if (!isRank(declaredRank)) return { ok: false, reason: '只能声明 3~2 之间的非王单牌点数' };
    const hand = this.hands.get(playerId) ?? [];
    const card = hand.find((c) => c.id === cardId);
    if (!card || card.rank !== RANK_2) return { ok: false, reason: '只能选择手中的 2 发动【金科】' };
    if (this.tableUnoSuit !== null && !this.unoActiveFor(playerId) && this.isSuitless(playerId)) {
      return { ok: false, reason: `【AH！NO】单王已指定花色 ${suitDisplayName(this.tableUnoSuit, this.isYinYangActive())}，无花色牌无法响应` };
    }
    const minCards = this.minPlayCardsFor(playerId);
    if (minCards > 1) return { ok: false, reason: `当前每次至少打出 ${minCards} 张手牌` };
    const combo: Combo = {
      type: 'single',
      cards: [card],
      rank: declaredRank,
      length: 1,
      resolved: [{ cardId: card.id, rank: declaredRank }],
      label: `${rankLabel(declaredRank)}（金科）`,
      jinKe: true,
      ...(this.isSuitless(playerId) ? { suitless: true } : {}),
    };
    const fogReason = this.fogBlockedReason(combo.cards, combo.resolved);
    if (fogReason) return { ok: false, reason: fogReason };
    const rev = this.orderReversed();
    if (this.tableCombo) {
      const exactMatch = this.exactMatchResponseFor(playerId);
      const legal = exactMatch
        ? isExactSameCombo(combo, this.tableCombo)
        : canBeat(combo, this.tableCombo, this.cfg, rev);
      if (!legal) return { ok: false, reason: `【金科】声明的 ${rankLabel(declaredRank)} 无法压过当前桌面牌` };
    }
    this.requeue(this.commitPlay(playerId, combo, undefined, false, false));
    return { ok: true };
  }

  /** 金玉良言（神女）：将当前桌面刚打出的实体牌收回至手牌，桌面保留虚拟残影供后续继续接牌（严守 162/216 牌守恒） */
  private reclaimPlayedCards(playerId: string, label = '已收回'): Card[] {
    if (!this.tableCombo || this.eliminated.has(playerId) || this.isPetrified(playerId)) return [];
    const hand = this.hands.get(playerId);
    if (!hand) return [];
    const physical = this.tableCombo.cards.filter((c) => c.id >= 0);
    if (physical.length === 0) return [];
    const physicalIds = new Set(physical.map((c) => c.id));
    this.tableCombo = {
      ...this.tableCombo,
      cards: this.tableCombo.cards.filter((c) => !physicalIds.has(c.id)),
      resolved: this.tableCombo.resolved.filter((r) => !physicalIds.has(r.cardId)),
    };
    for (const c of physical) {
      this.roundPlayedOwnerByCard.delete(c.id);
      this.tableRemovedCards.set(c.id, label);
    }
    hand.push(...physical);
    this.trackHandCount(playerId);
    this.checkHandLimit(playerId);
    if (this.phase === 'playing') this.checkYaoWu();
    return physical;
  }

  /** 现充（狄唙）：当前是否允许用单牌接对子（受封技/石化约束） */
  private singleBeatsPairFor(playerId: string): boolean {
    if (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId)) return false;
    return this.hasRoleFlag(playerId, 'singleBeatsPair');
  }

  /** 拙算 / 自疑（耿子）：手牌数是否为全场最多（并列最多也算，按服务端真实手牌+扣置口径） */
  private isMaxHand(playerId: string): boolean {
    if (this.eliminated.has(playerId) || this.isPetrified(playerId) || this.hasSkillsDisabled(playerId)) return false;
    const mine = this.handHeldTotal(playerId);
    for (const p of this.players) {
      if (p.id === playerId || this.eliminated.has(p.id)) continue;
      if (this.handHeldTotal(p.id) > mine) return false;
    }
    return true;
  }

  /** 拙算（耿子）：本回合首次出牌且手牌为全场最多（含并列）→ 启用完整斗地主出牌规则 */
  private gengZiDdzActiveFor(playerId: string): boolean {
    if (this.phase !== 'playing') return false;
    if (!this.hasRoleFlag(playerId, 'gengZiDdz')) return false;
    if (this.roundPlayedIds.has(playerId)) return false;
    return this.isMaxHand(playerId);
  }

  /** 轮末获得牌权时的默认摸牌数：耿子【拙算】全场最多时摸 2 张，非全场最多降回常规 1 张 */
  private roundStartDrawCountFor(drawId: string): number {
    if (this.hasRoleFlag(drawId, 'gengZiDdz') && this.isMaxHand(drawId)) {
      return Math.max(2, this.cfg.roundEnd.drawCount);
    }
    return this.cfg.roundEnd.drawCount;
  }

  /** 德育（狄唙）：同步清理已失效的虚拟贴牌标记（实体牌已离手、或施法者/目标已淘汰） */
  private pruneDeYuMarks(): void {
    for (const [ownerId, mark] of [...this.deYuMarks.entries()]) {
      const hand = this.hands.get(ownerId);
      const valid =
        !this.eliminated.has(ownerId) &&
        !this.eliminated.has(mark.targetId) &&
        this.players.some((p) => p.id === mark.targetId) &&
        !!hand &&
        hand.some((c) => c.id === mark.cardId);
      if (!valid) {
        this.deYuMarks.delete(ownerId);
        const rst = this.roleStates.get(ownerId);
        if (rst && typeof rst === 'object' && 'hasActiveDeYu' in rst) {
          (rst as { hasActiveDeYu?: boolean }).hasActiveDeYu = false;
        }
      }
    }
  }

  /** 德育（狄唙）：在目标面前挂一张虚拟贴牌标记（实体牌留在 ownerId 手牌内） */
  private setDeYuMark(ownerId: string, targetId: string, cardId: number): boolean {
    this.pruneDeYuMarks();
    if (this.eliminated.has(ownerId) || this.eliminated.has(targetId)) return false;
    if (!this.canTargetFor(ownerId, targetId)) return false;
    const card = this.hands.get(ownerId)?.find((c) => c.id === cardId);
    if (!card) return false;
    this.deYuMarks.set(ownerId, { targetId, cardId: card.id, card: { ...card } });
    const rst = this.roleStates.get(ownerId);
    if (rst && typeof rst === 'object' && 'hasActiveDeYu' in rst) {
      (rst as { hasActiveDeYu?: boolean }).hasActiveDeYu = true;
    }
    return true;
  }

  /** 德育（狄唙）：读取当前有效虚拟贴牌标记 */
  private getDeYuMark(ownerId: string): { targetId: string; cardId: number; card: Card } | null {
    this.pruneDeYuMarks();
    const m = this.deYuMarks.get(ownerId);
    return m ? { targetId: m.targetId, cardId: m.cardId, card: { ...m.card } } : null;
  }

  /** 德育（狄唙）：主动清除虚拟贴牌标记（实体牌留在手牌内不动） */
  private clearDeYuMark(ownerId: string): boolean {
    this.pruneDeYuMarks();
    const existed = this.deYuMarks.delete(ownerId);
    const rst = this.roleStates.get(ownerId);
    if (rst && typeof rst === 'object' && 'hasActiveDeYu' in rst) {
      (rst as { hasActiveDeYu?: boolean }).hasActiveDeYu = false;
    }
    return existed;
  }

  /** 嘉宾（狄唙）：捕获本回合开始前的全量引擎状态快照，用于真时间倒流 */
  private captureRoundCheckpoint(meta: {
    hasRoundDraw: boolean;
    lastId: string;
    drawId: string;
    takeoverKind?: 'curse' | 'forceLeader' | 'eliminated';
    takeoverSkillName?: string;
    suppressDraw: boolean;
    roundDrawCountOverride: number | null;
  }): void {
    const snapState: Record<string, unknown> = {
      players: structuredClone(this.players),
      believerSeq: this.believerSeq,
      hands: structuredClone(this.hands),
      deck: structuredClone(this.deck),
      discarded: structuredClone(this.discarded),
      tableCombo: structuredClone(this.tableCombo),
      tableLogicalCards: structuredClone(this.tableLogicalCards),
      tableLogicalResolved: structuredClone(this.tableLogicalResolved),
      tableOwnerId: this.tableOwnerId,
      tableSide: structuredClone(this.tableSide),
      tableSideHidden: structuredClone(this.tableSideHidden),
      stagedDiscards: structuredClone(this.stagedDiscards),
      roundFogCard: structuredClone(this.roundFogCard),
      fogJustPlaced: this.fogJustPlaced,
      privateDeck: structuredClone(this.privateDeck),
      privateDiscard: structuredClone(this.privateDiscard),
      privateCardIds: structuredClone(this.privateCardIds),
      eliminated: structuredClone(this.eliminated),
      scores: structuredClone(this.scores),
      scoreDeltas: structuredClone(this.scoreDeltas),
      roleStates: structuredClone(this.roleStates),
      activeBan: structuredClone(this.activeBan),
      activeBanMeta: structuredClone(this.activeBanMeta),
      pendingBan: structuredClone(this.pendingBan),
      pendingBanMeta: structuredClone(this.pendingBanMeta),
      roundBanned: structuredClone(this.roundBanned),
      roundBannedMeta: structuredClone(this.roundBannedMeta),
      roundPlayOnlyBan: structuredClone(this.roundPlayOnlyBan),
      roundPlayOnlyBanMeta: structuredClone(this.roundPlayOnlyBanMeta),
      roundSkillsDisabled: structuredClone(this.roundSkillsDisabled),
      roundSkillsDisabledMeta: structuredClone(this.roundSkillsDisabledMeta),
      petrified: structuredClone(this.petrified),
      petrifiedMeta: structuredClone(this.petrifiedMeta),
      skillsLost: structuredClone(this.skillsLost),
      skillsLostMeta: structuredClone(this.skillsLostMeta),
      handLimitExempt: structuredClone(this.handLimitExempt),
      handLimitExemptPrev: structuredClone(this.handLimitExemptPrev),
      orderFlippers: structuredClone(this.orderFlippers),
      exciteOwners: structuredClone(this.exciteOwners),
      pancakes: structuredClone(this.pancakes),
      held: structuredClone(this.held),
      asleep: structuredClone(this.asleep),
      sleepHouse: structuredClone(this.sleepHouse),
      starPivot: structuredClone(this.starPivot),
      directorStudents: structuredClone(this.directorStudents),
      secretaryIdVal: this.secretaryIdVal,
      secretaryOwnerId: this.secretaryOwnerId,
      lastHandCounts: structuredClone(this.lastHandCounts),
      roundDrawCountOverride: this.roundDrawCountOverride,
      pivotHidden: structuredClone(this.pivotHidden),
      globalSkillsDisabledRounds: this.globalSkillsDisabledRounds,
      turnDirectionVal: this.turnDirectionVal,
      skipNextResponseIds: structuredClone(this.skipNextResponseIds),
      unoAwakenedIds: structuredClone(this.unoAwakenedIds),
      unoCallPending: structuredClone(this.unoCallPending),
      zouduState: structuredClone(this.zouduState),
      minPlayCardCount: structuredClone(this.minPlayCardCount),
      virtualCardSeq: this.virtualCardSeq,
      deferredResponderId: this.deferredResponderId,
      deferEndsRound: this.deferEndsRound,
      pendingNoResponseAfterPlay: structuredClone(this.pendingNoResponseAfterPlay),
      pendingNoResponseMeta: structuredClone(this.pendingNoResponseMeta),
      roundNoResponsePendingPlay: structuredClone(this.roundNoResponsePendingPlay),
      roundNoResponseMeta: structuredClone(this.roundNoResponseMeta),
      roundNoResponseActive: structuredClone(this.roundNoResponseActive),
      playerWildCardIds: structuredClone(this.playerWildCardIds),
      copiedRoles: structuredClone(this.copiedRoles),
      sealedSkills: structuredClone(this.sealedSkills),
      yuxinBiShengRounds: structuredClone(this.yuxinBiShengRounds),
      zhuoMarks: structuredClone(this.zhuoMarks),
      boardCards: structuredClone(this.boardCards),
      grantedSkills: structuredClone(this.grantedSkills),
      grantedSkillStates: structuredClone(this.grantedSkillStates),
      smokeMarks: structuredClone(this.smokeMarks),
      shuYao: structuredClone(this.shuYao),
      deYuMarks: structuredClone(this.deYuMarks),
      roundLeaderId: this.roundLeaderId,
    };
    this.roundCheckpoint = {
      ...meta,
      rewindFlipCount: 0,
      state: snapState,
      usageState: this.usage.exportState(),
    };
  }

  /** 嘉宾（狄唙）：执行真时间倒流——恢复本回合初全量状态并反转本回合出牌点数顺序（保留嘉宾已消耗次数） */
  private executeRoundRewind(casterId: string): void {
    const cp = this.roundCheckpoint;
    if (!cp || this.phase !== 'playing') return;
    const nextFlip = (cp.rewindFlipCount + 1) % 2;
    const curState = this.roleStates.get(casterId) as { jiaBinUsed?: number } | undefined;
    const newJiaBinUsed = (curState?.jiaBinUsed ?? 0) + 1;
    // 在恢复 usage 前先对当前引擎消费嘉宾次数，随后 importState 保留该 key 不被回滚
    this.usage.consume(casterId, 'jia-bin', { scope: USAGE_SCOPE.PER_GAME, max: (n) => n });

    const s = structuredClone(cp.state) as Record<string, unknown>;
    this.players.splice(0, this.players.length, ...(s.players as EnginePlayer[]));
    this.believerSeq = s.believerSeq as number;
    this.hands = s.hands as Map<string, Card[]>;
    this.deck = s.deck as Card[];
    this.discarded = s.discarded as Card[];
    this.tableCombo = s.tableCombo as Combo | null;
    this.tableLogicalCards = s.tableLogicalCards as Card[];
    this.tableLogicalResolved = s.tableLogicalResolved as Combo['resolved'];
    this.tableOwnerId = s.tableOwnerId as string;
    this.tableSide = s.tableSide as Card[];
    this.tableSideHidden = s.tableSideHidden as number[];
    this.stagedDiscards = s.stagedDiscards as { playerId: string; cards: Card[] }[];
    this.roundFogCard = s.roundFogCard as Card | null;
    this.fogJustPlaced = s.fogJustPlaced as boolean;
    this.privateDeck = s.privateDeck as Card[];
    this.privateDiscard = s.privateDiscard as Card[];
    this.privateCardIds = s.privateCardIds as Set<number>;
    this.eliminated = s.eliminated as Set<string>;
    this.scores = s.scores as Record<string, number>;
    this.scoreDeltas = s.scoreDeltas as Record<string, number>;
    this.roleStates = s.roleStates as Map<string, unknown>;
    this.activeBan = s.activeBan as Set<string>;
    this.activeBanMeta = s.activeBanMeta as Map<string, SkillOriginMeta>;
    this.pendingBan = s.pendingBan as Map<string, string>;
    this.pendingBanMeta = s.pendingBanMeta as Map<string, SkillOriginMeta>;
    this.roundBanned = s.roundBanned as Set<string>;
    this.roundBannedMeta = s.roundBannedMeta as Map<string, SkillOriginMeta>;
    this.roundPlayOnlyBan = s.roundPlayOnlyBan as Set<string>;
    this.roundPlayOnlyBanMeta = s.roundPlayOnlyBanMeta as Map<string, SkillOriginMeta>;
    this.roundSkillsDisabled = s.roundSkillsDisabled as Set<string>;
    this.roundSkillsDisabledMeta = s.roundSkillsDisabledMeta as Map<string, SkillOriginMeta>;
    this.petrified = s.petrified as Map<string, number>;
    this.petrifiedMeta = s.petrifiedMeta as Map<string, SkillOriginMeta>;
    this.skillsLost = s.skillsLost as Set<string>;
    this.skillsLostMeta = s.skillsLostMeta as Map<string, SkillOriginMeta>;
    this.handLimitExempt = s.handLimitExempt as Map<string, number>;
    this.handLimitExemptPrev = s.handLimitExemptPrev as Map<string, number>;
    this.orderFlippers = s.orderFlippers as Set<string>;
    this.exciteOwners = s.exciteOwners as Set<string>;
    this.pancakes = s.pancakes as Map<string, Card[]>;
    this.held = s.held as Map<string, HeldGroup[]>;
    this.asleep = s.asleep as Set<string>;
    this.sleepHouse = s.sleepHouse as Map<string, Card[]>;
    this.starPivot = s.starPivot as Map<string, Card[]>;
    this.directorStudents = s.directorStudents as Map<string, { directorId: string; shouYe: boolean; honorary: boolean }>;
    this.secretaryIdVal = s.secretaryIdVal as string | null;
    this.secretaryOwnerId = s.secretaryOwnerId as string | null;
    this.lastHandCounts = s.lastHandCounts as Map<string, number>;
    this.roundDrawCountOverride = s.roundDrawCountOverride as number | null;
    this.pivotHidden = s.pivotHidden as { ownerId: string; combo: Combo; revealed: boolean } | null;
    this.globalSkillsDisabledRounds = s.globalSkillsDisabledRounds as number;
    this.turnDirectionVal = s.turnDirectionVal as 1 | -1;
    this.skipNextResponseIds = s.skipNextResponseIds as Map<string, SkillOriginMeta & { disableSkills?: boolean }>;
    this.unoAwakenedIds = s.unoAwakenedIds as Set<string>;
    this.unoCallPending = s.unoCallPending as Set<string>;
    this.zouduState = s.zouduState as typeof this.zouduState;
    this.minPlayCardCount = s.minPlayCardCount as Map<string, number>;
    this.virtualCardSeq = s.virtualCardSeq as number;
    this.deferredResponderId = s.deferredResponderId as string | null;
    this.deferEndsRound = s.deferEndsRound as boolean;
    this.pendingNoResponseAfterPlay = s.pendingNoResponseAfterPlay as Set<string>;
    this.pendingNoResponseMeta = s.pendingNoResponseMeta as Map<string, SkillOriginMeta>;
    this.roundNoResponsePendingPlay = s.roundNoResponsePendingPlay as Set<string>;
    this.roundNoResponseMeta = s.roundNoResponseMeta as Map<string, SkillOriginMeta>;
    this.roundNoResponseActive = s.roundNoResponseActive as Set<string>;
    this.playerWildCardIds = s.playerWildCardIds as Map<string, Set<number>>;
    this.copiedRoles = s.copiedRoles as Map<string, { sourcePlayerId: string; roleId: string; roundsLeft: number }[]>;
    this.sealedSkills = s.sealedSkills as Map<string, { byPlayerId: string; roundsLeft: number }>;
    this.yuxinBiShengRounds = s.yuxinBiShengRounds as Map<string, number>;
    this.zhuoMarks = s.zhuoMarks as Map<string, Card[]>;
    this.boardCards = s.boardCards as Map<string, Card[]>;
    this.grantedSkills = s.grantedSkills as Map<string, Set<GrantedSkillKey>>;
    this.grantedSkillStates = s.grantedSkillStates as Map<string, unknown>;
    this.smokeMarks = s.smokeMarks as Map<string, Card[]>;
    this.shuYao = s.shuYao as { targetId: string | null; masterId: string | null; permanent: boolean };
    this.deYuMarks = s.deYuMarks as Map<string, { targetId: string; cardId: number; card: Card }>;
    this.roundLeaderId = s.roundLeaderId as string;

    // 恢复次数追踪器，但永久保留嘉宾自身的消耗计数
    this.usage.importState(cp.usageState, [`${casterId}:jia-bin`]);
    const restoredCasterState = this.roleStates.get(casterId);
    if (restoredCasterState && typeof restoredCasterState === 'object') {
      (restoredCasterState as { jiaBinUsed?: number }).jiaBinUsed = newJiaBinUsed;
    }

    // 清理本轮运行态临时缓冲（不回退 roundSeq，让客户端干净重刷桌面）
    this.tableRemovedCards.clear();
    this.tableResponderRestrict = null;
    this.prevTableOwnerId = null;
    this.prevTableSuits = new Set();
    this.prevTableCombo = null;
    this.tableRankNote = null;
    this.lastPlayPhysicalId = null;
    this.lastPlayWasCutIn = false;
    this.aftermathMode = 'normal';
    this.cutInVictimId = null;
    this.pendingAsk = null;
    this.pendingMods.clear();
    this.forcedPass.clear();
    this.revealedPool = [];
    this.peekPools.clear();
    this.pendingZhiRiDraws = [];
    this.zhiRiActiveCards = [];
    this.pendingBianCaiDraws = [];
    this.bianCaiPool = [];
    this.bianCaiRemoved = [];
    this.pendingHandCrossTen = [];
    this.pendingHandOverSeven.clear();
    this.pendingHandCountChanged = [];
    this.zhangMuPending.clear();
    this.zhangMuPassed.clear();
    this.zhangMuBlocked.clear();
    this.zhangMuDrawQueue = [];
    this.devPending.clear();
    this.runningEntry = null;
    this.finishingThisPlay = false;
    this.roundEndByDeferred = false;
    this.roundEndByRuChi = false;
    this.zouduResponsePending = null;
    this.zouduEndRound = false;
    this.tempSelfFollow = null;
    this.cutInDeclinedThisTable.clear();
    this.forcedLeaderId = null;
    this.forcedLeaderMeta = null;
    this.provisionalLeadId = null;
    this.pancakeNoPassId = null;
    this.pancakeStage = 0;
    this.pancakeFlipCount = 0;
    this.babies.clear();
    this.babyOwnerId = null;
    this.guiCaiArmedId = null;
    this.tableUnoSuit = null;
    this.unoDrawnThisTurn = false;
    this.unoStarterAwaitingOthers = false;
    this.roundPrevCards = [];
    this.roundPlayedOwnerByCard.clear();
    this.roundPlayedIds.clear();
    this.roundSkillUsedIds.clear();
    this.roundVisiblePoints = [];
    this.roundNormalResponseCountVal = 0;
    this.roundTotalResponseCountVal = 0;
    this.roundNonStandardResponseVal = false;
    this.roundSkillDrawOccurredVal = false;
    this.roundPlayedHasYang = false;
    this.roundPlayedHasYin = false;
    this.zhiRiUsedRound.clear();
    this.freeCutInUsedRound.clear();
    this.freeCutInSkippedRound.clear();
    this.declareUsedRound.clear();
    this.roundPlayCount = 0;
    this.resetPassCount();
    this.pruneDeYuMarks();

    // 保留同一份回合初快照（允许同轮再次回溯），并翻转下一次的初始牌序
    cp.rewindFlipCount = nextFlip;
    this.pendingRewindOrderFlip = nextFlip;

    const casterName = this.players.find((p) => p.id === casterId)?.name ?? casterId;
    this.emit({
      type: 'skill:triggered',
      playerId: casterId,
      roleId: 'di-di',
      skillId: 'jia-bin',
      text: `【嘉宾】${casterName} 回溯时间至本回合开始，本回合出牌点数顺序切换为${nextFlip === 1 ? '倒序' : '正序'}！`,
      banner: true,
    });

    this.inRewindStart = true;
    try {
      if (cp.hasRoundDraw && !cp.suppressDraw && this.cfg.roundEnd.lastPlayerDraws && this.cfg.roundEnd.drawCount > 0) {
        const drawId = cp.drawId;
        if (drawId === this.mysticPlayerId) {
          this.suspendEngine(
            drawId,
            {
              kind: 'choice',
              prompt: '【神秘】摸牌阶段（时间回溯）：选择摸 1 张或 2 张',
              options: ['摸 1 张', '摸 2 张'],
              declineAllowed: false,
              timeoutMs: ASK_TIMEOUT.QUICK,
            },
            (answer) => {
              const n = answer.choice === '摸 2 张' ? 2 : 1;
              this.inRoundEndDraw = true;
              let drew = 0;
              try {
                drew = this.drawCards(drawId, n);
              } finally {
                this.inRoundEndDraw = false;
              }
              if (this.phase !== 'playing') return;
              this.inRewindStart = true;
              try {
                this.afterRoundEndDraw(cp.lastId, drew, drawId, cp.takeoverKind, cp.takeoverSkillName);
              } finally {
                this.inRewindStart = false;
              }
            },
          );
          return;
        }
        const drawN = cp.roundDrawCountOverride ?? this.roundStartDrawCountFor(drawId);
        this.roundDrawCountOverride = null;
        this.inRoundEndDraw = true;
        let drew = 0;
        try {
          drew = this.drawCards(drawId, drawN);
        } finally {
          this.inRoundEndDraw = false;
        }
        if (this.phase !== 'playing') return;
        this.afterRoundEndDraw(cp.lastId, drew, drawId, cp.takeoverKind, cp.takeoverSkillName);
        return;
      }
      this.startRound(cp.drawId, new Set([cp.drawId]), true);
    } finally {
      this.inRewindStart = false;
    }
  }

  /** 石巨（烟·雪灾）：翻牌堆顶 1 张牌作为目标的烟雾标记（红+黑双色齐全立即淘汰） */
  private addSmokeMark(
    casterId: string,
    targetId: string,
  ): { card: Card; color: 'red' | 'black' | 'none'; eliminated: boolean } | null {
    if (this.eliminated.has(targetId) || this.phase !== 'playing') return null;
    const top = this.revealTop(1);
    const card = top[0];
    if (!card) return null;
    // 从展示区移至目标的烟雾标记区（不进弃牌堆、不计手牌，保持牌守恒）
    const idx = this.revealedPool.findIndex((c) => c.id === card.id);
    if (idx >= 0) this.revealedPool.splice(idx, 1);
    this.emit({ type: 'cards:revealed', playerId: casterId, cards: [card], purpose: '烟雾标记', source: 'deck' });
    // 玉律（神女）：对神女发动的判定牌无花色与颜色，不附加烟雾标记（直接进弃牌堆保 162 守恒）
    if (this.isSuitless(targetId)) {
      this.discardCards([card]);
      return { card, color: 'none', eliminated: false };
    }
    const list = this.smokeMarks.get(targetId) ?? [];
    list.push(card);
    this.smokeMarks.set(targetId, list);
    const color = cardColor(card);
    const hasRed = list.some((c) => cardColor(c) === 'red');
    const hasBlack = list.some((c) => cardColor(c) === 'black');
    let eliminated = false;
    if (hasRed && hasBlack) {
      this.eliminate(targetId, '石巨双色烟雾标记');
      eliminated = this.eliminated.has(targetId);
    }
    return { card, color, eliminated };
  }

  /** 诱瑶（茕莜）+ 受业（房导）：检查目标是否因淑瑶庇护或定向禁技（淑瑶→茕莜 / 未结业学员→房导）被阻断 */
  private isTargetBlockedByShuYao(casterId: string, targetId: string): boolean {
    if (casterId === targetId) return false;
    if (this.isCastBlockedAgainst(casterId, targetId)) return true;
    const { targetId: syId, masterId } = this.shuYao;
    return !!(syId && masterId && targetId === syId && casterId !== masterId);
  }

  /** 房导【传道】/【表彰】：设置学员或荣誉学员 */
  private setDirectorStudent(
    directorId: string,
    targetId: string,
    opts: { shouYe: boolean; honorary: boolean }
  ): void {
    if (this.eliminated.has(targetId) || this.eliminated.has(directorId)) return;
    if (targetId === directorId) return;
    this.directorStudents.set(targetId, { directorId, shouYe: opts.shouYe, honorary: opts.honorary });
  }

  /** 房导：清除房导名下学员（keepHonorary=true 时保留荣誉学员） */
  private clearDirectorStudents(directorId: string, opts?: { keepHonorary?: boolean }): void {
    for (const [pid, stu] of this.directorStudents.entries()) {
      if (stu.directorId === directorId && !(opts?.keepHonorary && stu.honorary)) {
        this.directorStudents.delete(pid);
      }
    }
  }

  /** 房导：查询名下学员列表 */
  private directorStudentsOf(directorId: string): { targetId: string; honorary: boolean; shouYe: boolean }[] {
    const out: { targetId: string; honorary: boolean; shouYe: boolean }[] = [];
    for (const [targetId, stu] of this.directorStudents.entries()) {
      if (stu.directorId === directorId) out.push({ targetId, honorary: stu.honorary, shouYe: stu.shouYe });
    }
    return out;
  }

  /** 房导【传道】/【表彰】：该玩家当前是否处于有效的房导学员/荣誉学员状态 */
  private isActiveDirectorStudent(playerId: string): boolean {
    const stu = this.directorStudents.get(playerId);
    if (!stu) return false;
    if (this.eliminated.has(stu.directorId) || this.hasSkillsDisabled(stu.directorId)) return false;
    if (this.bpProtected(playerId)) return false;
    return true;
  }

  /** 房导【传道】/【表彰】：当前桌面有牌且该玩家是学员并有合法接牌时，必须出牌（禁止过牌） */
  private isDirectorMustPlay(playerId: string): boolean {
    if (this.tableCombo === null) return false;
    if (!this.isActiveDirectorStudent(playerId)) return false;
    if (this.playGateBlocked(playerId)) return false;
    return this.legalResponses(playerId).length > 0;
  }

  /** 角色锁定技（苗条）：有能接的牌时必须打出，不能跳过 */
  private isRoleMustPlay(playerId: string): boolean {
    if (this.tableCombo === null) return false;
    if (this.eliminated.has(playerId) || this.hasSkillsDisabled(playerId)) return false;
    if (!this.hasRoleFlag(playerId, 'mustFollowIfAble')) return false;
    if (this.playGateBlocked(playerId)) return false;
    return this.legalResponses(playerId).length > 0;
  }

  /** 房导：学员响应出牌时归属房导、普通学员立即结业（解除学员状态）并返回猿啼判定信息 */
  private consumeDirectorStudentPlay(
    playerId: string,
    combo: Combo,
    prevCombo: Combo | null,
    rev: boolean
  ): { directorId: string; nonSequential: boolean; honorary: boolean } | null {
    if (!prevCombo) return null;
    const stu = this.directorStudents.get(playerId);
    if (!stu) return null;
    if (this.eliminated.has(stu.directorId) || this.hasSkillsDisabled(stu.directorId)) return null;
    if (this.bpProtected(playerId)) return null;
    const nonSequential = !isInOrderResponse(combo, prevCombo, this.cfg, rev);
    if (!stu.honorary) {
      this.directorStudents.delete(playerId); // 结业：解除学员状态（含附带的受业）
    }
    return { directorId: stu.directorId, nonSequential, honorary: stu.honorary };
  }

  /** 房导【猿啼】：通知房导其学员替打并结业（含非次序标记） */
  private runDirectorStudentPlayHook(
    directorId: string,
    studentId: string,
    nonSequential: boolean,
    honorary: boolean
  ): void {
    const entry = this.orderedHooks('onDirectorStudentPlay').find((e) => e.playerId === directorId);
    if (!entry) return;
    const r = this.runHook(entry, [{ studentId, nonSequential, honorary }]);
    if (!r.vetoed && r.result?.modify) {
      this.applyMods(entry.playerId, r.result.modify);
    }
  }

  /** 房导【猿啼】/ 萧望【数略】等：令指定玩家永久失去所有技能并清空其名下学员 */
  private loseAllSkills(playerId: string, reason?: string, origin?: SkillOriginMeta): void {
    if (this.skillsLost.has(playerId)) return;
    this.skillsLost.add(playerId);
    if (origin) this.skillsLostMeta.set(playerId, origin);
    this.unoCallPending.delete(playerId);
    this.clearDirectorStudents(playerId);
    const name = this.players.find((p) => p.id === playerId)?.name ?? playerId;
    this.emit({ type: 'player:skillsLost', playerId, name, sourceSkillName: origin?.skillName });
    if (reason) {
      const p = this.players.find((x) => x.id === playerId);
      if (p) {
        this.emit({
          type: 'skill:triggered',
          playerId,
          roleId: origin?.roleId ?? p.roleId,
          skillId: origin?.skillId ?? 'skills-lost',
          text: reason,
          banner: true,
        });
      }
    }
  }

  /** 房导【解惑】：两名玩家按指定牌 id 等量原子互换手牌（保持总牌数守恒） */
  private exchangeCards(playerA: string, cardIdsA: number[], playerB: string, cardIdsB: number[]): void {
    if (this.eliminated.has(playerA) || this.eliminated.has(playerB)) return;
    if (this.isPetrified(playerA) || this.isPetrified(playerB)) return;
    const handA = this.hands.get(playerA);
    const handB = this.hands.get(playerB);
    if (!handA || !handB) return;
    const setA = new Set(cardIdsA);
    const setB = new Set(cardIdsB);
    const giveA = handA.filter((c) => setA.has(c.id));
    const giveB = handB.filter((c) => setB.has(c.id));
    if (giveA.length === 0 || giveA.length !== giveB.length) return;
    this.hands.set(playerA, [...handA.filter((c) => !setA.has(c.id)), ...giveB]);
    this.hands.set(playerB, [...handB.filter((c) => !setB.has(c.id)), ...giveA]);
    this.trackHandCount(playerA);
    this.trackHandCount(playerB);
    this.checkHandLimit(playerA);
    this.checkHandLimit(playerB);
    if (this.phase === 'playing') this.checkYaoWu();
  }

  /** 房导【解惑】：两名玩家按引擎 seeded rng 各随机抽取 count 张互换 */
  private exchangeRandomCards(playerA: string, playerB: string, count: number): void {
    if (count <= 0) return;
    const handA = this.hands.get(playerA);
    const handB = this.hands.get(playerB);
    if (!handA || !handB) return;
    const k = Math.min(count, handA.length, handB.length);
    if (k <= 0) return;
    const pickA = shuffle([...handA], this.rng).slice(0, k).map((c) => c.id);
    const pickB = shuffle([...handB], this.rng).slice(0, k).map((c) => c.id);
    this.exchangeCards(playerA, pickA, playerB, pickB);
  }

  /** 脚滑男【脚滑】：两名玩家互换全部手牌（检查各自上限与耀武/空手） */
  private swapHands(playerA: string, playerB: string): void {
    if (this.eliminated.has(playerA) || this.eliminated.has(playerB)) return;
    if (this.isPetrified(playerA) || this.isPetrified(playerB)) return;
    const handA = this.hands.get(playerA);
    const handB = this.hands.get(playerB);
    if (!handA || !handB) return;
    this.hands.set(playerA, [...handB]);
    this.hands.set(playerB, [...handA]);
    this.trackHandCount(playerA);
    this.trackHandCount(playerB);
    this.checkHandLimit(playerA);
    this.checkHandLimit(playerB);
    if (this.phase === 'playing') {
      this.checkYaoWu();
      this.checkEmptyHandWin();
    }
  }

  /** 谋·企鹅【骚骚】：将指定牌从 fromId 手牌转移到 toId 手牌 */
  private giveCardsTo(fromId: string, toId: string, cardIds: number[]): Card[] {
    if (this.eliminated.has(fromId) || this.eliminated.has(toId) || cardIds.length === 0) return [];
    const fromHand = this.hands.get(fromId);
    const toHand = this.hands.get(toId);
    if (!fromHand || !toHand) return [];
    const ids = new Set(cardIds);
    const moved = fromHand.filter((c) => ids.has(c.id));
    if (moved.length === 0) return [];
    this.hands.set(fromId, fromHand.filter((c) => !ids.has(c.id)));
    this.trackHandCount(fromId);
    if (this.isPetrified(toId)) {
      this.discardCards(moved);
    } else {
      toHand.push(...moved);
      this.trackHandCount(toId);
      this.checkHandLimit(toId);
    }
    if (this.phase === 'playing') {
      this.checkYaoWu();
      this.checkEmptyHandWin();
    }
    return moved;
  }

  /** 指挥（晓）：将 playerIds 中每人的手牌原子交给上家（前一位），保持牌守恒并统一检查上限与耀武 */
  private rotateHandsToPrev(playerIds: string[]): void {
    const valid = playerIds.filter((id) => !this.eliminated.has(id) && !this.isPetrified(id) && this.hands.has(id));
    const n = valid.length;
    if (n < 2) return;
    const snapshots = valid.map((id) => [...(this.hands.get(id) ?? [])]);
    for (let i = 0; i < n; i++) {
      // 按当前出牌方向把每人手牌交给上家：顺时针 valid[i] 收 valid[i+1]，逆时针 valid[i] 收 valid[i-1]
      const fromIdx = (i + this.turnDirectionVal + n) % n;
      this.hands.set(valid[i]!, snapshots[fromIdx]!);
    }
    for (const id of valid) {
      this.trackHandCount(id);
      this.checkHandLimit(id);
    }
    if (this.phase === 'playing') {
      this.checkYaoWu();
    }
  }

  /** 脚滑男【务国】：设置/清除国务卿 */
  private setSecretary(ownerId: string, targetId: string | null): void {
    if (!targetId) {
      this.secretaryIdVal = null;
      this.secretaryOwnerId = null;
      return;
    }
    if (this.eliminated.has(targetId) || this.eliminated.has(ownerId)) return;
    this.secretaryOwnerId = ownerId;
    this.secretaryIdVal = targetId;
  }

  /** 谋·儒艮【黑脸】：把指定红色判定牌与手中所有红牌随机均分给其他玩家 */
  private distributeRedCardsRandomly(
    playerId: string,
    extraRevealedIds: number[],
  ): { distributedCount: number; won: boolean } {
    const idSet = new Set(extraRevealedIds);
    const extraReds = this.revealedPool.filter((c) => idSet.has(c.id));
    if (extraReds.length > 0) {
      this.revealedPool = this.revealedPool.filter((c) => !idSet.has(c.id));
    }
    const hand = this.hands.get(playerId) ?? [];
    const handReds = hand.filter((c) => cardColor(c) === 'red');
    if (handReds.length > 0) {
      this.hands.set(playerId, hand.filter((c) => cardColor(c) !== 'red'));
      this.trackHandCount(playerId);
    }
    const redPool = shuffle([...handReds, ...extraReds], this.rng);
    if (redPool.length === 0) return { distributedCount: 0, won: false };

    const recipients = shuffle(
      this.players.filter((p) => this.canSkillAffectFor(playerId, p.id)),
      this.rng,
    );
    if (recipients.length === 0) {
      this.discardCards(redPool);
    } else {
      for (let i = 0; i < redPool.length; i++) {
        const target = recipients[i % recipients.length]!;
        const tHand = this.hands.get(target.id);
        if (tHand) {
          tHand.push(redPool[i]!);
          this.trackHandCount(target.id);
        }
      }
      for (const r of recipients) this.checkHandLimit(r.id);
      if (this.phase === 'playing') this.checkYaoWu();
    }
    const won = this.phase === 'playing' && this.checkEmptyHandWin();
    return { distributedCount: redPool.length, won };
  }

  /** 脚滑男【务国】：摸牌广播钩子（防递归） */
  private runAnyDrawHooks(playerId: string, count: number): void {
    if (this.inAnyDraw) return;
    this.inAnyDraw = true;
    try {
      for (const entry of this.orderedHooks('onAnyDraw')) {
        const r = this.runHook(entry, [{ playerId, count }]);
        if (!r.vetoed && r.result?.modify) {
          this.applyMods(entry.playerId, r.result.modify);
          if (this.phase !== 'playing') return;
        }
      }
    } finally {
      this.inAnyDraw = false;
    }
  }

  /** 谋·儒艮【黑脸】/ 纳什零世【朽绩】/ 小花【辩才】/ 神阿毛【勇者/AH！NO】：记录手牌数变化 */
  private trackHandCount(playerId: string): void {
    this.pruneDeYuMarks();
    const cur = this.hands.get(playerId)?.length ?? 0;
    const prev = this.lastHandCounts.get(playerId) ?? cur;
    this.lastHandCounts.set(playerId, cur);
    if (this.phase !== 'playing' || this.eliminated.has(playerId)) return;
    if (this.hasSkillsDisabled(playerId)) {
      this.unoCallPending.delete(playerId);
      return;
    }
    // 神阿毛【AH！NO】报单 3.5s 喊牌窗口
    const pUno = this.players.find((x) => x.id === playerId);
    if (pUno && this.roles.get(pUno.roleId)?.unoRules) {
      if (cur === 1 && prev !== 1 && this.unoActiveFor(playerId)) {
        this.unoCallPending.add(playerId);
        this.emit({ type: 'uno:window-started', playerId, timeoutMs: 3500 });
      } else if (cur !== 1) {
        this.unoCallPending.delete(playerId);
      }
      if (cur > 15 && !this.unoAwakenedIds.has(playerId)) {
        this.unoAwakenedIds.add(playerId);
        this.emit({
          type: 'skill:triggered',
          playerId,
          roleId: pUno.roleId,
          skillId: 'yong-zhe',
          text: `${pUno.name} 手牌超过 15 张，觉醒技能【乱战】！`,
          banner: true,
        });
      }
    }
    const effRoles = this.effectiveRolesOf(playerId);
    if (prev <= 10 && cur > 10) {
      if (effRoles.some((r) => !!r.hooks?.onHandCrossTen) && !this.pendingHandCrossTen.some((x) => x.playerId === playerId)) {
        this.pendingHandCrossTen.push({ playerId, prevCount: prev, curCount: cur });
      }
    }
    if (!this.inXiuJi && cur > 7) {
      if (effRoles.some((r) => !!r.hooks?.onHandOverSeven)) {
        this.pendingHandOverSeven.add(playerId);
      }
    }
    if (cur !== prev && cur > 0) {
      if (effRoles.some((r) => !!r.hooks?.onHandCountChanged)) {
        const existing = this.pendingHandCountChanged.find((x) => x.playerId === playerId);
        if (existing) existing.curCount = cur;
        else this.pendingHandCountChanged.push({ playerId, prevCount: prev, curCount: cur });
      }
    }
  }

  /** 纳什零世【朽绩】：动作收尾检查手牌 > 7 的玩家并自动弃光重摸 7 张 */
  private flushHandOverSeven(): void {
    if (this.inXiuJi || this.phase !== 'playing' || this.pendingHandOverSeven.size === 0) return;
    const ids = [...this.pendingHandOverSeven];
    this.pendingHandOverSeven.clear();
    this.inXiuJi = true;
    try {
      for (const pid of ids) {
        if (this.phase !== 'playing' || this.eliminated.has(pid) || this.hasSkillsDisabled(pid)) continue;
        if ((this.hands.get(pid)?.length ?? 0) <= 7) continue;
        const entry = this.orderedHooks('onHandOverSeven').find((e) => e.playerId === pid);
        if (!entry) continue;
        const r = this.runHook(entry, []);
        if (!r.vetoed && r.result?.modify) {
          this.applyMods(entry.playerId, r.result.modify);
        }
      }
    } finally {
      this.inXiuJi = false;
    }
  }

  /** 纳什零世【朽绩】/ 萧望【数略】/ 吉吉【了解】：弃置全部手牌并重摸 drawCount 张 */
  private replaceAllHandWithDraw(
    playerId: string,
    drawCount: number,
    sourcePlayerId: string | null = null,
    opts?: { recast?: boolean }
  ): number {
    if (this.eliminated.has(playerId) || this.isPetrified(playerId)) return 0;
    const hand = this.hands.get(playerId);
    if (!hand) return 0;
    const prevInXiuJi = this.inXiuJi;
    this.inXiuJi = true;
    try {
      if (hand.length > 0) {
        this.stagedDiscards.push({ playerId, cards: [...hand] });
        this.hands.set(playerId, []);
        this.trackHandCount(playerId);
      }
      const drew = drawCount > 0 ? this.rawDraw(playerId, drawCount, sourcePlayerId, opts) : 0;
      if (drew > 0 && this.phase === 'playing') {
        this.emit({ type: 'cards:drawn', playerId, count: drew });
      }
      return drew;
    } finally {
      this.inXiuJi = prevInXiuJi;
    }
  }

  /** 纳什零世【朽绩】：令指定玩家随机弃置 1 张手牌 */
  private discardRandomCard(playerId: string): Card | null {
    if (this.eliminated.has(playerId) || this.isPetrified(playerId)) return null;
    const hand = this.hands.get(playerId);
    if (!hand || hand.length === 0) return null;
    const idx = Math.floor(this.rng() * hand.length);
    const [card] = hand.splice(idx, 1);
    if (!card) return null;
    this.trackHandCount(playerId);
    this.stagedDiscards.push({ playerId, cards: [card] });
    return card;
  }

  /** 萧望【谋算】：查询某玩家的活跃上家与下家 id（遵循当前出牌方向 turnDirectionVal） */
  private prevAndNextSeats(playerId: string): { prevId: string; nextId: string } {
    const alive = this.players.filter((p) => !this.eliminated.has(p.id));
    const idx = alive.findIndex((p) => p.id === playerId);
    if (idx < 0 || alive.length <= 1) return { prevId: playerId, nextId: playerId };
    const step = this.turnDirectionVal;
    const prevId = alive[(idx - step + alive.length) % alive.length]!.id;
    const nextId = alive[(idx + step + alive.length) % alive.length]!.id;
    return { prevId, nextId };
  }

  /** 动作收尾弹出谋·儒艮【黑脸】跨 10 阈值询问 */
  private flushHandCrossTen(): void {
    while (this.phase === 'playing' && !this.pendingAsk && this.pendingHandCrossTen.length > 0) {
      const item = this.pendingHandCrossTen.shift()!;
      if (this.eliminated.has(item.playerId) || this.hasSkillsDisabled(item.playerId)) continue;
      if ((this.hands.get(item.playerId)?.length ?? 0) <= 10) continue;
      const entry = this.orderedHooks('onHandCrossTen').find((e) => e.playerId === item.playerId);
      if (!entry) continue;
      const info = { prevCount: item.prevCount, curCount: item.curCount };
      const r = this.runHook(entry, [info]);
      if (!r.vetoed && r.result?.ask) {
        const resume = (outcome: HookOutcome): void => {
          if (outcome.vetoed) return;
          if (outcome.result?.ask) {
            this.suspend(entry.playerId, entry, 'onHandCrossTen', [info], resume, outcome.result.ask);
            return;
          }
          this.applyOutcome(entry, outcome);
          this.finishResumed(this.ok(), entry.playerId);
        };
        this.suspend(entry.playerId, entry, 'onHandCrossTen', [info], resume, r.result.ask);
        return;
      }
      if (!r.vetoed && r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
      }
    }
  }

  /** 小花【辩才】：动作收尾通知手牌数变化（支持挂起询问） */
  private flushHandCountChanged(): void {
    while (this.phase === 'playing' && !this.pendingAsk && this.pendingHandCountChanged.length > 0) {
      const item = this.pendingHandCountChanged.shift()!;
      if (this.eliminated.has(item.playerId) || this.hasSkillsDisabled(item.playerId)) continue;
      const curNow = this.hands.get(item.playerId)?.length ?? 0;
      if (curNow <= 0) continue;
      const entry = this.orderedHooks('onHandCountChanged').find((e) => e.playerId === item.playerId);
      if (!entry) continue;
      const info = { prevCount: item.prevCount, curCount: curNow };
      const r = this.runHook(entry, [info]);
      if (!r.vetoed && r.result?.ask) {
        const resume = (outcome: HookOutcome): void => {
          if (outcome.vetoed) return;
          if (outcome.result?.ask) {
            this.suspend(entry.playerId, entry, 'onHandCountChanged', [info], resume, outcome.result.ask);
            return;
          }
          this.applyOutcome(entry, outcome);
          this.finishResumed(this.ok(), entry.playerId);
        };
        this.suspend(entry.playerId, entry, 'onHandCountChanged', [info], resume, r.result.ask);
        return;
      }
      if (!r.vetoed && r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
      }
    }
  }

  /** 支枢【微面】：打出明牌并扣置暗牌 */
  private playPivotWeiMian(playerId: string, mingCombo: Combo, anCombo: Combo): void {
    if (this.pivotHidden) return;
    if (this.playGateBlocked(playerId)) return;
    const hand = this.hands.get(playerId);
    if (!hand || mingCombo.cards.length + anCombo.cards.length >= hand.length) return;
    const mingIds = new Set(mingCombo.cards.map((c) => c.id));
    if (anCombo.cards.some((c) => mingIds.has(c.id))) return;
    if (!canBeat(mingCombo, this.tableCombo, this.cfg, this.orderReversed())) return;
    this.removeCards(playerId, anCombo.cards);
    this.pivotHidden = { ownerId: playerId, combo: anCombo, revealed: false };
    this.requeue(this.commitPlay(playerId, mingCombo));
  }

  /** 若当前桌面正是已翻开的支枢暗牌，消费并返回支枢 id 供【看破】摸 1 张 */
  private consumeBeatenPivotDarkOwner(): string | null {
    if (!this.pivotHidden || !this.pivotHidden.revealed) return null;
    const owner = this.pivotHidden.ownerId;
    this.pivotHidden = null;
    return owner;
  }

  /** 支枢【看破】：明牌与暗牌均被响应，摸 1 张牌 */
  private triggerPivotKanPoDraw(ownerId: string): void {
    if (this.phase !== 'playing' || this.eliminated.has(ownerId) || this.isPetrified(ownerId)) return;
    const drawn = this.rawDraw(ownerId, 1);
    if (drawn > 0 && this.phase === 'playing') {
      this.emit({ type: 'cards:drawn', playerId: ownerId, count: drawn });
      this.emit({
        type: 'skill:triggered',
        playerId: ownerId,
        roleId: this.players.find((p) => p.id === ownerId)?.roleId ?? 'pivot',
        skillId: 'kan-po',
        text: '【看破】明牌与暗牌均被响应，支枢摸 1 张牌！',
        banner: true,
      });
    }
  }

  /** 迷雾（德育·常侍）：将指定手牌公开置入本回合迷雾展示区（全场可见，轮末进弃牌堆） */
  private setFogCard(playerId: string, cardId: number): Card | null {
    if (this.isPetrified(playerId)) return null;
    const hand = this.hands.get(playerId);
    if (!hand) return null;
    const idx = hand.findIndex((c) => c.id === cardId);
    if (idx < 0) return null;
    const [card] = hand.splice(idx, 1);
    if (!card) return null;
    this.trackHandCount(playerId);
    if (this.roundFogCard) this.discardCards([this.roundFogCard]);
    this.roundFogCard = card;
    this.fogJustPlaced = !isJoker(card);
    return card;
  }

  /** 猜想（澜）：本回合场上所有可替换的牌（迷雾禁令牌 + 当前桌面牌 + 桌旁牌 + 本回合之前打出的暂存牌） */
  private roundFieldCards(): { card: Card; isFog: boolean }[] {
    const out: { card: Card; isFog: boolean }[] = [];
    if (this.roundFogCard) out.push({ card: this.roundFogCard, isFog: true });
    if (this.tableCombo) {
      for (const c of this.tableCombo.cards) out.push({ card: c, isFog: false });
    }
    for (const c of this.tableSide) out.push({ card: c, isFog: false });
    const discIds = new Set([...this.discarded.map((c) => c.id), ...this.privateDiscard.map((c) => c.id)]);
    for (const c of this.roundPrevCards) {
      if (discIds.has(c.id)) out.push({ card: c, isFog: false });
    }
    return out;
  }

  /**
   * 猜想（澜）：打出一张手牌替换场上点数完全一致的牌，两张牌一起公开置入牌桌弃牌暂存区
   * （stagedDiscards，全场可见进入弃牌堆，轮末自动归入弃牌堆，162/216 牌严格守恒）。
   * 优先替换迷雾禁令牌（直接撤回本回合迷雾禁令），其次当前桌面牌、桌旁牌、本回合暂存牌。
   * 不改变当前桌面的判定牌型与归属（不影响后续接牌）。
   */
  private lamReplaceCard(playerId: string, handCardId: number): { replaced: Card; clearedFog: boolean } | null {
    if (this.isPetrified(playerId)) return null;
    const hand = this.hands.get(playerId);
    if (!hand || hand.length < 2) return null;
    const hIdx = hand.findIndex((c) => c.id === handCardId);
    if (hIdx < 0) return null;
    const handCard = hand[hIdx]!;
    if (isJoker(handCard)) return null;

    // 1. 优先替换迷雾禁令牌（直接撤回本回合迷雾禁令）
    if (this.roundFogCard && !isJoker(this.roundFogCard) && this.roundFogCard.rank === handCard.rank) {
      const replaced = this.roundFogCard;
      this.roundFogCard = null;
      hand.splice(hIdx, 1);
      this.trackHandCount(playerId);
      this.stagedDiscards.push({ playerId, cards: [handCard, replaced] });
      return { replaced, clearedFog: true };
    }
    // 2. 当前桌面这一手里的同点数牌
    if (this.tableCombo) {
      const tIdx = this.tableCombo.cards.findIndex((c) => !isJoker(c) && c.rank === handCard.rank);
      const replaced = this.tableCombo.cards[tIdx]!;
      if (tIdx >= 0) {
        this.tableCombo = {
          ...this.tableCombo,
          cards: this.tableCombo.cards.filter((_, i) => i !== tIdx),
          resolved: this.tableCombo.resolved.filter((r) => r.cardId !== replaced.id),
        };
        hand.splice(hIdx, 1);
        this.trackHandCount(playerId);
        this.tableRemovedCards.set(replaced.id, '已替换弃置');
        this.stagedDiscards.push({ playerId, cards: [handCard, replaced] });
        return { replaced, clearedFog: false };
      }
    }
    // 3. 桌旁牌（圆规/再问）
    const sIdx = this.tableSide.findIndex((c) => !isJoker(c) && c.rank === handCard.rank);
    if (sIdx >= 0) {
      const [replaced] = this.tableSide.splice(sIdx, 1);
      hand.splice(hIdx, 1);
      this.trackHandCount(playerId);
      this.tableRemovedCards.set(replaced!.id, '已替换弃置');
      this.stagedDiscards.push({ playerId, cards: [handCard, replaced!] });
      return { replaced: replaced!, clearedFog: false };
    }
    // 4. 本回合之前打出（已进弃牌堆）的暂存牌：从弃牌堆挪到桌面公开弃牌暂存区与 handCard 并列展示，轮末一并归入弃牌堆
    const discIds = new Set([...this.discarded.map((c) => c.id), ...this.privateDiscard.map((c) => c.id)]);
    const pIdx = this.roundPrevCards.findIndex((c) => !isJoker(c) && c.rank === handCard.rank && discIds.has(c.id));
    if (pIdx >= 0) {
      const [replaced] = this.roundPrevCards.splice(pIdx, 1);
      this.discarded = this.discarded.filter((c) => c.id !== replaced!.id);
      this.privateDiscard = this.privateDiscard.filter((c) => c.id !== replaced!.id);
      hand.splice(hIdx, 1);
      this.trackHandCount(playerId);
      this.tableRemovedCards.set(replaced!.id, '已替换弃置');
      this.stagedDiscards.push({ playerId, cards: [handCard, replaced!] });
      return { replaced: replaced!, clearedFog: false };
    }
    return null;
  }

  /**
   * 景仰（澜）：将刚被压进弃牌堆的上一手牌（prevTableCombo.cards）交给场上任意一名其他角色。
   * 从弃牌堆取出进目标手牌（保 162/216 守恒），并立即检查手牌上限（超上限当场淘汰）。
   */
  private givePrevTableTo(targetId: string): Card[] {
    if (!this.prevTableCombo || this.prevTableCombo.cards.length === 0) return [];
    const targetHand = this.hands.get(targetId);
    if (!targetHand || this.eliminated.has(targetId) || this.isPetrified(targetId)) return [];
    const wantIds = new Set(this.prevTableCombo.cards.map((c) => c.id));
    const taken: Card[] = [];
    const keepDisc: Card[] = [];
    for (const c of this.discarded) {
      if (wantIds.has(c.id)) taken.push(c);
      else keepDisc.push(c);
    }
    this.discarded = keepDisc;
    const keepPriv: Card[] = [];
    for (const c of this.privateDiscard) {
      if (wantIds.has(c.id)) taken.push(c);
      else keepPriv.push(c);
    }
    this.privateDiscard = keepPriv;
    if (taken.length === 0) return [];
    const takenIds = new Set(taken.map((c) => c.id));
    this.roundPrevCards = this.roundPrevCards.filter((c) => !takenIds.has(c.id));
    for (const c of taken) this.tableRemovedCards.set(c.id, '已交出');
    targetHand.push(...taken);
    this.trackHandCount(targetId);
    this.checkHandLimit(targetId);
    if (this.phase === 'playing') this.checkYaoWu();
    return taken;
  }

  /** 密贱（凌星静夜）：用手中相同张数的牌交换当前桌面打出的牌——
   *  桌上牌进他手牌，他交出的牌公开置于牌桌弃牌暂存区（stagedDiscards，桌面可见、轮末进弃牌堆，牌守恒不变），
   *  桌面当前判定牌型（type/rank/length/label）与归属保持原样不变（不影响后续接牌）。 */
  private swapTableCards(playerId: string, handCardIds: number[]): Card[] {
    if (!this.tableCombo || this.isPetrified(playerId)) return [];
    const hand = this.hands.get(playerId);
    if (!hand || handCardIds.length !== this.tableCombo.cards.length) return [];
    const given: Card[] = [];
    for (const id of handCardIds) {
      const c = hand.find((x) => x.id === id);
      if (!c || given.includes(c)) return [];
      given.push(c);
    }
    const taken = this.tableCombo.cards.filter((c) => c.id >= 0);
    const givenIds = new Set(handCardIds);
    this.hands.set(playerId, [...hand.filter((c) => !givenIds.has(c.id)), ...taken]);
    for (const c of this.tableCombo.cards) this.tableRemovedCards.set(c.id, '已换走');
    // 交出的牌放到牌桌弃牌暂存区（全场桌面立即可见，轮末随弃牌暂存区进入弃牌堆，严格守恒）
    this.stagedDiscards.push({ playerId, cards: given });
    // 保留桌面原有判定牌型（type/rank/length/label 与 tableLogicalCards 不变），实体牌已转入凌星静夜手牌故清空避免重复弃置
    this.tableCombo = { ...this.tableCombo, cards: [], resolved: [] };
    this.trackHandCount(playerId);
    this.checkHandLimit(playerId);
    if (this.phase === 'playing') this.checkYaoWu();
    return taken;
  }

  /** 当前是否倒序（海棠洄游：本轮出牌切换计数为奇数） */
  private orderReversed(): boolean {
    return this.orderFlipCount % 2 === 1;
  }

  /**
   * 洄游切换后把桌面牌型按新牌序重新解析：倒序的 rank = 最高点数，正倒切换必须
   * 同步重算，否则跨序比较（如顺子窗口公式）会用错约定。仅在切换者出牌后调用，
   * 普通出牌不重解析（避免覆盖技能改写过的 combo）。
   */
  private resyncTableOrder(): void {
    if (!this.tableCombo) return;
    const reparsed = parseCombo(this.tableCombo.cards, this.cfg, this.orderReversed());
    if (reparsed) this.setTableSnapshot(reparsed);
  }

  /**
   * 答疑（修勾）：把当前桌面一手牌的判定点数改为指定值——牌型不变（顺子/连对 = 起点，
   * 按当前牌序约定：正序 = 最低点、倒序 = 最高点），后续管牌判定一律按新点数。
   * 改点只影响判定，不改实体牌（巨石/无名加牌等按实体牌判定）。
   */
  private retagTable(rank: number): void {
    if (!this.tableCombo) return;
    if (!Number.isInteger(rank) || rank < RANK_3 || rank > RANK_A) return;
    // label 同步重写为改点后的牌型（快照里桌面主显新点数；实体牌不变）
    const combo = relabelCombo(this.tableCombo, rank as Rank, this.orderReversed());
    this.tableCombo = combo;
    this.tableRankNote = { rank };
    // 修勾×惰戈联动（2026-10-06 用户确认）：改判后的判定点数和 ≥20 → 这手牌归属惰戈（亢奋）。
    // 间隔语义：改判发生在打出之后——「打出那一刻」生效的技能（洄游切换等）已照常触发、不撤销；
    // 原出牌者仍算本回合出过牌。已归属（惰戈自己打出或打出时点数和已 ≥20）不重复改写。
    const retaggable =
      combo.type === 'pair' || combo.type === 'bomb' || combo.type === 'straight' || combo.type === 'consecutivePairs';
    if (retaggable && this.retaggedPointSum(combo) >= 20 && !this.bpProtected(this.tableOwnerId)) {
      const owner = this.exciteOwnerExcept(this.tableOwnerId);
      if (owner) this.attributeTable(owner);
    }
  }

  /** 答疑改判后的判定点数和（口径同亢奋：2 记 2、A 记 1；对/炸 = 张数×点数；
   *  顺子/连对 = 按改判起点展开的窗口逐张求和，倒序起点 = 最高点） */
  private retaggedPointSum(combo: Combo): number {
    if (combo.type === 'pair') return 2 * pointValue(combo.rank);
    if (combo.type === 'bomb') return combo.length * pointValue(combo.rank);
    const span = combo.type === 'straight' ? combo.length : combo.length / 2;
    const start = this.orderReversed() ? combo.rank - span + 1 : combo.rank;
    let sum = 0;
    for (let i = 0; i < span; i++) sum += pointValue((start + i) as Rank);
    return combo.type === 'consecutivePairs' ? 2 * sum : sum;
  }

  /** 地坛（橐驼）/ 休学（组长）：诅咒目标玩家下一轮不得出牌（自动过、不能起牌/插队/狂吠）；
   *  若其本回合轮末获得牌权，由诅咒者取而代之（摸牌 + 起新回合）。轮末生效、下轮结束清除。 */
  private curseNextRound(bannerId: string, targetId: string, origin?: SkillOriginMeta): void {
    if (targetId === bannerId) return;
    const target = this.players.find((p) => p.id === targetId);
    if (!target || this.eliminated.has(targetId)) return;
    this.pendingBan.set(targetId, bannerId);
    this.pendingBanMeta.set(targetId, origin ?? { skillName: '红楼梦', badgeLabel: '红楼梦' });
  }

  /** 强权（祥瑞）等：把下一轮的起牌权强制改到指定玩家（可以指定自己）。
   *  生效点是本轮轮末结算（finishRoundEnd），消费一次后清空；**摸牌也跟着走**——谁起牌谁摸牌。
   *  目标已淘汰则顺延下家。 */
  private forceNextLeader(targetId: string, origin?: SkillOriginMeta): void {
    const target = this.players.find((p) => p.id === targetId);
    if (!target) return;
    this.forcedLeaderId = this.eliminated.has(targetId) ? this.nextSeat(targetId) : targetId;
    this.forcedLeaderMeta = origin ?? null;
  }

  /** 手牌指定牌 → 弃牌暂存区（2026-10-06 用户规则：本回合公开可见——谁弃了什么全场都看得到，轮末进弃牌堆） */
  private discardFromHand(playerId: string, cardIds: number[]): void {
    // 石化（幻·乐山）：被石化的人不能弃置手牌
    if (this.isPetrified(playerId)) return;
    const hand = this.hands.get(playerId);
    if (!hand) return;
    const ids = new Set(cardIds);
    const taken = hand.filter((c) => ids.has(c.id));
    if (taken.length === 0) return;
    this.hands.set(playerId, hand.filter((c) => !ids.has(c.id)));
    this.trackHandCount(playerId);
    this.stagedDiscards.push({ playerId, cards: taken });
    this.ensureBelieverMinHands();
  }

  /** 窃笑（轴承）/ 保密（房导）：私密查看一名玩家的手牌——查看者与目标各收一条私有事件（服务端按人路由，不广播） */
  private peekHand(viewerId: string, targetId: string, origin?: SkillOriginMeta): void {
    const hand = this.hands.get(targetId);
    if (!hand) return;
    const sourceSkillName = origin?.skillName ?? '窃笑';
    this.emit({ type: 'skill:peek', viewerId, targetId, cards: [...hand], sourceSkillName });
    this.emit({ type: 'skill:peeked', viewerId, targetId, sourceSkillName });
  }

  // ---------- 尖叫（苗条）扣置区 ----------

  /** 扣置手牌为范文/尖叫鸡（引擎校验牌在手、扣后手牌 ≥1）；牌离开手牌进扣置区，牌背对其他人不可见 */
  private holdCards(playerId: string, kind: 'fanwen' | 'jianjiaoji' | 'zhuohen' | 'chuanyin', cardIds: number[]): void {
    const hand = this.hands.get(playerId);
    if (!hand || cardIds.length === 0) return;
    const cards: Card[] = [];
    for (const id of cardIds) {
      const c = hand.find((x) => x.id === id);
      if (!c) throw new Error('扣置牌不在手牌中');
      if (cards.includes(c)) throw new Error('重复选择了同一张牌');
      cards.push(c);
    }
    if (kind !== 'zhuohen' && cards.length >= hand.length) throw new Error('扣置后手牌不能为空');
    for (const c of cards) {
      const idx = hand.indexOf(c);
      if (idx >= 0) hand.splice(idx, 1);
    }
    this.trackHandCount(playerId);
    const groups = this.held.get(playerId) ?? [];
    groups.push({ kind, cards });
    this.held.set(playerId, groups);
    this.emit({ type: 'cards:held', playerId, kind, count: cards.length });
  }

  /** 收回扣置牌到手中（缺省全部；不消耗次数）。扣置牌也算手牌（上限 = 手牌 + 扣置），
   *  收回只是挪回手里，总数不变、不会导致超限淘汰（2026-10-06 用户确认） */
  private takeHeldBack(playerId: string, cardIds?: number[]): void {
    const groups = this.held.get(playerId) ?? [];
    if (groups.length === 0) return;
    const hand = this.hands.get(playerId);
    if (!hand) return;
    const ids = cardIds?.length ? new Set(cardIds) : null;
    let back = 0;
    const next: HeldGroup[] = [];
    for (const g of groups) {
      if (ids) {
        const keep = g.cards.filter((c) => !ids.has(c.id));
        const taken = g.cards.filter((c) => ids.has(c.id));
        hand.push(...taken);
        back += taken.length;
        if (keep.length > 0) next.push({ kind: g.kind, cards: keep });
      } else {
        hand.push(...g.cards);
        back += g.cards.length;
      }
    }
    this.held.set(playerId, next);
    if (back === 0) return;
    this.trackHandCount(playerId);
    this.emit({ type: 'cards:heldBack', playerId, count: back });
  }

  /** 共舞（秋小姐）：把某玩家的扣置牌全部收回手牌并返回这些牌（均分池用；牌总数不变） */
  private takeHeldBackCollect(playerId: string): Card[] {
    const groups = this.held.get(playerId) ?? [];
    if (groups.length === 0) return [];
    const cards = groups.flatMap((g) => g.cards);
    this.held.set(playerId, []);
    const hand = this.hands.get(playerId);
    if (hand) {
      hand.push(...cards);
      this.trackHandCount(playerId);
    }
    this.emit({ type: 'cards:heldBack', playerId, count: cards.length });
    return cards;
  }

  /** 把指定扣置牌发给打出者（范文按花色逐张、尖叫鸡一次发完）；接收者照常受手牌上限约束 */
  private giveHeldTo(fromId: string, toId: string, cardIds: number[]): void {
    const groups = this.held.get(fromId) ?? [];
    const ids = new Set(cardIds);
    const given: Card[] = [];
    const next: HeldGroup[] = [];
    for (const g of groups) {
      const keep = g.cards.filter((c) => !ids.has(c.id));
      given.push(...g.cards.filter((c) => ids.has(c.id)));
      if (keep.length > 0) next.push({ kind: g.kind, cards: keep });
    }
    if (given.length === 0) return;
    this.held.set(fromId, next);
    const hand = this.hands.get(toId);
    if (!hand || this.isPetrified(toId)) {
      this.discardCards(given);
      return;
    }
    hand.push(...given);
    this.trackHandCount(toId);
    this.checkHandLimit(toId);
    if (this.phase === 'playing') this.checkYaoWu(); // 耀武（阿摩）：收到牌后立即判定
    this.emit({ type: 'cards:heldGiven', playerId: fromId, toPlayerId: toId, count: given.length });
  }

  // ---------- 询问挂起 ----------

  private suspend(
    playerId: string,
    entry: HookEntry | null,
    hookName: keyof RoleHooks | null,
    args: unknown[],
    resume: (outcome: HookOutcome) => void,
    ask: SkillAsk,
    internalKind?: 'hook' | 'cutIn' | 'pancake' | 'proxyPlay' | 'engine'
  ): void {
    ask.askId = ask.askId ?? this.newAskId();
    ask.timeoutMs = ask.timeoutMs ?? this.cfg.timeout.skillAskMs;
    // 目标候选统一兜底过滤（淘汰/石化/血压/定向禁技/眠龙/见习/淑瑶庇护；允许选自己时不受他方限制）
    if (ask.targetCandidates) {
      ask.targetCandidates = ask.targetCandidates.filter((id) =>
        this.canSkillAffectFor(playerId, id, { includeSelf: true }),
      );
    }
    let hiddenTokenMap: Map<number, number> | undefined;
    if (ask.hidden && ask.cards && ask.cards.length > 0) {
      // 盲抽统一洗牌：杜绝通过手牌位置推测新摸/刚交出的牌；同时建立虚拟负数 token 映射防抓包反推
      ask.cards = shuffle([...ask.cards], this.rng);
      hiddenTokenMap = new Map<number, number>();
      ask.cards.forEach((c, idx) => hiddenTokenMap!.set(-(idx + 1), c.id));
    }
    // 被询问者缺省为技能所有者（playerId）；「依次自选」/讲题代打类技能经 ask.askPlayerId 指向其他人
    // 讲题（硝烟）proxyPlay 询问可从任意提问钩子（回合开始）挂起：按 ask.kind 自动识别调度标签，
    // 否则 resolveAsk 会走通用重跑路径、把代打答案误判为「未能打出」（2026-10-06 修复）
    const isBallot = (ask.kind === 'ballot' || ask.kind === 'pickCards') && !!ask.voters?.length;
    this.pendingAsk = {
      ask,
      playerId: isBallot ? ask.voters![0]! : (ask.askPlayerId ?? playerId),
      kind: internalKind ?? (ask.kind === 'proxyPlay' ? 'proxyPlay' : entry ? 'hook' : 'cutIn'),
      entry,
      hookName,
      args,
      resume,
      ...(hiddenTokenMap ? { hiddenTokenMap } : {}),
      ...(isBallot ? { pendingVoters: [...ask.voters!], votes: new Map<string, string>() } : {}),
    };
  }

  private newAskId(): string {
    return `ask-${++this.askSeq}`;
  }

  /** 引擎级询问挂起（神秘初始手牌/摸牌 1-2 等）：不走钩子重跑，答复直接交给 onResolve */
  private suspendEngine(playerId: string, ask: SkillAsk, onResolve: (answer: AskAnswer) => void): void {
    this.suspend(playerId, null, null, [], () => {}, ask, 'engine');
    this.pendingAsk!.onResolve = onResolve;
  }

  // ---------- 自定义摸牌（Elm 开发者账号，2026-10-07） ----------
  // 平衡「自选 vs 方便」的定稿方案（用户确认：默认随机 + 手动开关、逐张点选）：
  // 开关开启后，摸牌照常立即随机完成（引擎结算流零破坏），本动作收尾统一挂起「换牌询问」——
  // 逐张问「刚摸到的 X 换成什么」：点网格指定一张（旧牌回堆、指定牌取出，守恒不变）/ 保持这张 / 剩余全部保持。
  // 开关关闭 = 完全随机零打扰。判定摸回（takeRevealed/尖叫给回扣置牌）不走 rawDraw，天然豁免。

  /** 玩家改名时同步更新局内名称（纯展示，不影响 playerId 与任何规则） */
  renamePlayer(playerId: string, name: string): void {
    const p = this.players.find((x) => x.id === playerId);
    if (p) p.name = name;
  }

  /** 自定义摸牌开关（服务端在 Elm 切换时调用；关闭时若有换牌询问挂起则按全部保持结束并回调 onDone） */
  setDevDraw(playerId: string, on: boolean): void {
    if (on) {
      this.devDrawOn.add(playerId);
      return;
    }
    this.devDrawOn.delete(playerId);
    this.devPending.delete(playerId);
    if (this.pendingAsk?.playerId === playerId && this.pendingAsk.ask.kind === 'devSwap') {
      const pa = this.pendingAsk;
      this.pendingAsk = null;
      pa.onResolve?.({ askId: pa.ask.askId!, choice: 'restKeep' });
    }
  }

  /** 摸牌记录：追加进该玩家的待换牌队列 */
  private recordDevDraw(playerId: string, source: 'deck' | 'private', drawn: Card[]): void {
    const rec = this.devPending.get(playerId);
    if (rec) {
      for (const c of drawn) rec.cards.push({ card: c, source });
    } else {
      this.devPending.set(playerId, { cards: drawn.map((c) => ({ card: c, source })), swapIndex: 0 });
    }
  }

  /** 牌面文本（换牌播报用） */
  private cardFaceLabel(c: Card): string {
    return isJoker(c) ? (c.rank === JOKER_BIG ? '大王' : '小王') : SUITS[c.suit] + rankLabel(c.rank);
  }

  /** 挂起第一张换牌询问（无待换牌/已有询问挂起则返回 false）；onDone = 逐张全部答完的收尾
   *  （构造期 = finishStart；动作期 = 空——resolveAsk 末尾的 ok() 自会排空广播） */
  private startDevSwapAsk(onDone: () => void): boolean {
    if (this.pendingAsk) return false;
    for (const [pid, rec] of this.devPending) {
      if (!this.devDrawOn.has(pid) || this.eliminated.has(pid)) {
        this.devPending.delete(pid);
        continue;
      }
      this.suspendEngine(pid, this.devSwapAsk(pid, rec), (ans) => this.devSwapStep(pid, ans, onDone));
      return true;
    }
    return false;
  }

  /** 逐张换牌：换这张 → 问下一张；找不到指定牌 → 重问当前张；超时/保持 → 下一张 */
  private devSwapStep(pid: string, ans: AskAnswer, onDone: () => void): void {
    const rec = this.devPending.get(pid);
    if (!rec) {
      onDone();
      return;
    }
    // 剩余全部保持 / 开关已关 / 玩家已淘汰：整条换牌链结束
    if (ans.choice === 'restKeep' || !this.devDrawOn.has(pid) || this.eliminated.has(pid)) {
      this.devPending.delete(pid);
      onDone();
      return;
    }
    const cur = rec.cards[rec.swapIndex]!;
    if (ans.swapSpec) {
      const found = this.takeSpecifiedCard(cur.source, ans.swapSpec);
      if (!found) {
        // 源堆里没有这张牌了：重问当前张
        this.suspendEngine(pid, this.devSwapAsk(pid, rec, '牌堆里已经没有这张牌了，'), (a) =>
          this.devSwapStep(pid, a, onDone),
        );
        return;
      }
      this.applyDevSwap(pid, cur.card, cur.source, found);
      if (this.phase === 'finished') {
        // 换牌触发耀武等立即获胜：结束换牌链（终局）
        this.devPending.delete(pid);
        onDone();
        return;
      }
    }
    // 无 swapSpec = 保持这张（含超时自动作答）
    rec.swapIndex++;
    if (rec.swapIndex >= rec.cards.length) {
      this.devPending.delete(pid);
      onDone();
      return;
    }
    this.suspendEngine(pid, this.devSwapAsk(pid, rec), (a) => this.devSwapStep(pid, a, onDone));
  }

  /** 换牌询问载荷（hint = 找不到牌重问的提示前缀） */
  private devSwapAsk(
    pid: string,
    rec: { cards: { card: Card; source: 'deck' | 'private' }[]; swapIndex: number },
    hint?: string,
  ): SkillAsk {
    const label = this.cardFaceLabel(rec.cards[rec.swapIndex]!.card);
    const progress = `${rec.swapIndex + 1}/${rec.cards.length}`;
    const base = `【自定义摸牌】刚摸到 ${label}（第 ${progress} 张），换成什么？`;
    return {
      kind: 'devSwap',
      prompt: hint ? hint + base : base,
      cards: [rec.cards[rec.swapIndex]!.card],
      swapIndex: rec.swapIndex,
      swapTotal: rec.cards.length,
      declineAllowed: false,
      timeoutMs: 60_000, // 开发者思考/操作时间，超时保持这张
    };
  }

  /** 从源堆找一张指定牌取出（找不到返回 null；不触发洗回） */
  private takeSpecifiedCard(source: 'deck' | 'private', spec: DevCardSpec): Card | null {
    const pool = source === 'private' ? this.privateDeck : this.deck;
    const idx = pool.findIndex((c) =>
      'joker' in spec
        ? isJoker(c) && c.rank === spec.joker
        : !isJoker(c) && c.suit === spec.suit && c.rank === spec.rank,
    );
    if (idx < 0) return null;
    return pool.splice(idx, 1)[0]!;
  }

  /** 执行换牌：手牌里的旧牌替换为指定牌，旧牌洗回源堆随机位置（守恒不变：牌堆/手牌各一进一出） */
  private applyDevSwap(playerId: string, oldCard: Card, source: 'deck' | 'private', newCard: Card): void {
    const pool = source === 'private' ? this.privateDeck : this.deck;
    const hand = this.hands.get(playerId);
    const hi = hand ? hand.findIndex((c) => c.id === oldCard.id) : -1;
    if (!hand || hi < 0) {
      // 旧牌已不在手中：将 newCard 原样退回源堆，严守 162/216 牌守恒
      pool.push(newCard);
      return;
    }
    hand.splice(hi, 1, newCard);
    const at = Math.floor(this.rng() * (pool.length + 1));
    pool.splice(at, 0, oldCard);
    this.emit({
      type: 'skill:triggered',
      playerId,
      roleId: 'dev',
      skillId: 'dev-draw',
      text: `【自定义摸牌】${this.cardFaceLabel(oldCard)} → ${this.cardFaceLabel(newCard)}`,
      // 私密：换牌只给本人看（2026-10-07 用户反馈：不需要让别人看到换了什么）
      privateTo: playerId,
    });
    if (this.phase === 'playing') this.checkYaoWu(); // 耀武（阿摩）：换牌后立即判定（可能集齐 13 点数获胜）
  }

  /**
   * 障目（辛歼）门控（2026-10-06 用户定稿）：非锁定指向性技能锁定辛歼时（目标确定后、生效前），
   * 施放者猜他的手牌数：猜错 → 技能失效、不扣次数、本回合不能再对其他人发动（对辛歼重试可再猜）；
   * 猜中 → 技能照常 + 辛歼自选摸 1-3 张（超时默认 1）。血压守卫：施放者受高血压保护不触发。
   * 门控以询问挂起展开（猜牌 → 摸牌 → 续跑效果）：每次钩子重跑先路由到这里（角色用 st.gate 标记再入）。
   * 返回 null = 无需门控/已通过（调用方照常执行效果）；返回 HookResult = 挂起（{ok:true}）或封锁（{ok:false}）。
   */
  /** 障目门控续跑（引擎内部路径，如无名加牌）：挂起猜牌 → （猜中）挂起摸牌 → 执行 finish；猜错/拦截则跳过 */
  private zhangMuGateRun(
    casterId: string,
    targetId: string,
    skillId: string,
    finish: () => ActionResult,
    messageTarget: string,
    answer?: AskAnswer,
    onSkip?: () => ActionResult
  ): void {
    let ran = false;
    const run = (): void => {
      if (ran) return;
      ran = true;
      this.requeue(finish()); // 续跑结果的事件重排回待广播队列（内层 ok() 已排空，防止事件被吞）
    };
    const gate = this.zhangMuCheck(
      casterId,
      targetId,
      skillId,
      () => {
        run();
        return { ok: true };
      },
      answer
    );
    if (!gate) {
      run(); // 无需门控（无辛歼/已通过/非指向辛歼）
      return;
    }
    if (!gate.ok) {
      this.emit({ type: 'game:error', playerId: messageTarget, reason: gate.reason });
      if (onSkip) this.requeue(onSkip());
      return;
    }
    if (!gate.ask) {
      if (!ran && onSkip) this.requeue(onSkip());
      return; // 猜错跳过效果 / draw 阶段续跑已完成（run 已执行）
    }
    if (ran) return; // 续跑内部已挂起新询问（狂吠等）：交给该询问自身处理
    this.suspendEngine(gate.ask.askPlayerId ?? casterId, gate.ask, (ans) => {
      this.zhangMuGateRun(casterId, targetId, skillId, finish, messageTarget, ans, onSkip);
    });
  }

  /** 【走读】响应成功后的二段可选效果：选 1 张手牌弃置并令被响应者摸 1 张（剩 1 张整条效果不发动，不可此法胜） */
  private offerZouduResponseEffect(responderId: string, victimId: string | null): ActionResult | null {
    if (this.phase !== 'playing') return null;
    if (!victimId || victimId === responderId) return null;
    if (this.eliminated.has(responderId) || this.isPetrified(responderId) || !this.isZouduActive(responderId)) return null;
    if (!this.canSkillAffectFor(responderId, victimId)) return null;
    const hand = this.hands.get(responderId);
    // 2026-12-23 用户确认：响应后只剩 1 张手牌（弃了就会空手）时整条效果不发动
    if (!hand || hand.length < 1 || this.handHeldTotal(responderId) < 2) return null;
    const responder = this.players.find((p) => p.id === responderId);
    const victim = this.players.find((p) => p.id === victimId);
    const victimName = victim?.name ?? victimId;
    const responderName = responder?.name ?? responderId;
    const responderRoleId = responder?.roleId ?? 'zoudu';
    this.suspendEngine(
      responderId,
      {
        kind: 'pickCards',
        cards: [...hand],
        min: 1,
        max: 1,
        declineAllowed: true,
        prompt: `【走读】响应成功！选择 1 张手牌弃置并令 ${victimName} 摸 1 张牌（不可此法胜；放弃则不发动）`,
        timeoutMs: ASK_TIMEOUT.QUICK,
      },
      (answer) => {
        const resumeTail = (): ActionResult => (this.phase === 'playing' ? this.afterPlayTail() : this.ok());
        if (answer.choice === 'decline' || !answer.cardIds || answer.cardIds.length !== 1) {
          this.requeue(resumeTail());
          return;
        }
        const curHand = this.hands.get(responderId);
        const cardId = answer.cardIds[0]!;
        if (!curHand || !curHand.some((c) => c.id === cardId) || this.handHeldTotal(responderId) < 2) {
          this.requeue(resumeTail());
          return;
        }
        this.zhangMuGateRun(
          responderId,
          victimId,
          'zou-du',
          () => {
            if (this.phase !== 'playing') return this.ok();
            if (this.handHeldTotal(responderId) >= 2 && (this.hands.get(responderId)?.some((c) => c.id === cardId) ?? false)) {
              this.discardFromHand(responderId, [cardId]);
              if (!this.eliminated.has(victimId) && !this.isPetrified(victimId) && !this.bpProtected(victimId)) {
                this.drawCards(victimId, 1, responderId);
              }
              this.emit({
                type: 'skill:triggered',
                playerId: responderId,
                roleId: responderRoleId,
                skillId: 'zou-du',
                text: `【走读】${responderName} 弃置 1 张手牌，令 ${victimName} 摸 1 张牌！`,
              });
            }
            return resumeTail();
          },
          responderId,
          undefined,
          resumeTail
        );
      }
    );
    return this.suspendedOk();
  }

  private zhangMuCheck(
    casterId: string,
    targetId: string | null,
    skillId: string,
    cont: () => HookResult | void,
    answer?: AskAnswer
  ): HookResult | null {
    const mystic = this.mysticPlayerId;
    if (!mystic || casterId === mystic) return null;
    if (this.eliminated.has(mystic) || this.isPetrified(mystic) || this.hasSkillsDisabled(mystic)) return null;
    if (this.bpProtected(casterId)) return null; // 血压（硝烟）：受保护者的技能不被障目拦截
    const key = `${casterId}:${skillId}`;
    const stage = this.zhangMuPending.get(key);
    const mysticName = this.players.find((p) => p.id === mystic)?.name ?? '辛歼';
    if (stage === 'guess') {
      const actual = this.hands.get(mystic)?.length ?? 0;
      if (answer?.guess !== actual) {
        // 猜错（含超时）：技能失效、不消耗次数、本回合不能再对其他人发动
        this.zhangMuPending.delete(key);
        this.zhangMuBlocked.add(key);
        this.emit({
          type: 'skill:triggered',
          playerId: mystic,
          roleId: 'xin-jian',
          skillId: 'zhang-mu',
          text: `【障目】猜错了：此次技能失效，本回合不能再发动该技能`,
        });
        return { ok: true }; // 效果跳过
      }
      // 猜中：技能照常，辛歼自选摸 1-3 张
      this.zhangMuPending.set(key, 'draw');
      this.emit({
        type: 'skill:triggered',
        playerId: mystic,
        roleId: 'xin-jian',
        skillId: 'zhang-mu',
        text: `【障目】猜中了：技能照常生效`,
      });
      return {
        ok: true,
        ask: {
          kind: 'choice',
          prompt: '【障目】你被猜中了：选择摸几张牌',
          options: ['摸 1 张', '摸 2 张', '摸 3 张'],
          askPlayerId: mystic,
          declineAllowed: false,
        },
      };
    }
    if (stage === 'draw') {
      // 摸牌答案（超时默认 1 张）：技能效果先跑完、摸牌挂账到本次动作收尾统一兑现（2026-10-07 用户反馈：
      // 摸 1-3 是为了让手牌数重新未知——窃笑偷看等效果必须先看到旧手牌，约等均分也不能把新摸的牌算进去）
      const n = Math.min(3, Math.max(1, ['摸 1 张', '摸 2 张', '摸 3 张'].indexOf(answer?.choice ?? '') + 1 || 1));
      this.zhangMuPending.delete(key);
      this.zhangMuPassed.add(key);
      if (this.phase === 'playing') {
        this.zhangMuDrawQueue.push(n);
        const r = cont();
        if (r && !r.ok) return r;
        // 续跑结果带询问（如直播摸牌后进入「选择一项」）：转交挂起；带 modify：立即落盘
        if (r && r.ok && r.ask) return { ok: true, ask: r.ask };
        if (r && r.ok && this.runningEntry) this.applyOutcome(this.runningEntry, { vetoed: false, result: r });
        if (r && r.ok && r.allowAnyway) return { ok: true, allowAnyway: true };
      }
      return { ok: true };
    }
    if (this.zhangMuPassed.has(key)) return null; // 本回合已猜中通过：照常执行
    if (this.zhangMuBlocked.has(key)) {
      this.emit({
        type: 'skill:triggered',
        playerId: mystic,
        roleId: 'xin-jian',
        skillId: 'zhang-mu',
        text: '【障目】猜错后本回合不能再发动该技能',
      });
      return { ok: true }; // 技能跳过、不出牌否决（2026-10-06 修复：{ok:false} 会连带否决触发技能的那次出牌）
    }
    if (targetId === mystic) {
      this.zhangMuPending.set(key, 'guess');
      return {
        ok: true,
        ask: {
          kind: 'guess',
          prompt: `【障目】猜测 ${mysticName} 的手牌数（1-20，超时算猜错）`,
          min: 1,
          max: 20,
          askPlayerId: casterId,
          declineAllowed: false,
        },
      };
    }
    return null;
  }

  /** 障目延迟摸牌兑现：本次动作的技能效果全部跑完（无挂起询问）后统一摸牌（2026-10-07 用户反馈）。
   *  猜中即摸（技能后续被放弃也摸）；辛歼被淘汰或游戏结束则作废。 */
  private flushZhangMuDraws(): void {
    if (this.phase !== 'playing' || this.pendingAsk || this.zhangMuDrawQueue.length === 0) return;
    const mystic = this.mysticPlayerId;
    if (!mystic || this.eliminated.has(mystic)) {
      this.zhangMuDrawQueue.length = 0;
      return;
    }
    const mysticName = this.players.find((p) => p.id === mystic)?.name ?? '辛歼';
    for (const n of this.zhangMuDrawQueue.splice(0)) {
      const drawn = this.rawDraw(mystic, n);
      if (drawn > 0) {
        this.emit({
          type: 'skill:triggered',
          playerId: mystic,
          roleId: 'xin-jian',
          skillId: 'zhang-mu',
          text: `${mysticName} 摸了若干张牌`,
        });
      }
    }
  }

  private finishSkillAction(playerId: string): void {
    if (this.phase !== 'playing' || this.pendingAsk) return;
    // 吐饼（R.F）：主动技（换牌/拼点等）结算后立即判定获胜（2026-10-06 用户定稿）
    if (this.checkPancakeWin()) return;
    // 空手获胜：手牌+扣置全空 → 立即判胜（同上口径，2026-10-06 用户定稿）
    if (this.checkEmptyHandWin()) return;
    const mods = this.pendingMods.get(playerId);
    if (mods?.endRoundNow) {
      delete mods.endRoundNow;
      if (Object.keys(mods).length === 0) this.pendingMods.delete(playerId);
      if (this.phase === 'playing') {
        this.roundLastPlayerId = playerId;
        this.endRound();
      }
      return;
    }
    if (mods?.endTurn) {
      delete mods.endTurn;
      if (Object.keys(mods).length === 0) this.pendingMods.delete(playerId);
      if (this.phase === 'playing') {
        if (this.tableCombo) {
          // 换牌类技能取代出牌阶段，按过牌推进（走 finishPassCycle 兼容神阿毛单牌回归）
          this.advanceAfterPass(playerId);
        } else {
          // 无桌面牌（起牌者的 myTurn 技能）：起牌者本人放弃牌权 → 牌权顺延下家（保留本轮已生效状态，不重跑 onRoundStart）。
          // 例外：本人已被技能淘汰（见习私摸超上限）时只换轮，保持本轮的罚站等状态不被新轮清掉。
          if (this.roundLeaderId === playerId && !this.eliminated.has(playerId) && this.handHeldTotal(playerId) > 0) {
            const next = this.nextSeat(playerId);
            this.startRound(next, new Set([playerId, next]), true);
          } else {
            this.advanceTurn();
          }
        }
      }
      return;
    }
    // 迷雾禁令牌刚置入（非王）：立即触发 onFogPlaced，让澜【猜想】能当场替换撤回迷雾禁令
    if (this.phase === 'playing' && !this.pendingAsk && this.fogJustPlaced && this.roundFogCard) {
      this.fogJustPlaced = false;
      this.runFogPlacedHooks(this.roundFogCard, 0);
    }
  }

  /** 迷雾禁令牌置入后的响应钩子（支持 ask 挂起，供澜【猜想】当场替换撤回迷雾禁令） */
  private runFogPlacedHooks(fogCard: Card, index: number, queue?: HookEntry[]): void {
    const hooks = queue ?? this.orderedHooks('onFogPlaced', this.turnPlayerId);
    for (let i = index; i < hooks.length; i++) {
      const entry = hooks[i]!;
      if (!this.isEntryRunnable(entry, 'onFogPlaced')) continue;
      const r = this.runHook(entry, [fogCard]);
      if (!r.vetoed && r.result?.ask) {
        const resume = (outcome: HookOutcome): void => {
          if (outcome.vetoed) {
            this.emit({ type: 'game:error', playerId: entry.playerId, reason: outcome.reason });
            if (this.phase === 'playing') this.runFogPlacedHooks(fogCard, i + 1, hooks);
            return;
          }
          if (outcome.result?.ask) {
            this.suspend(entry.playerId, entry, 'onFogPlaced', [fogCard], resume, outcome.result.ask);
            return;
          }
          this.applyOutcome(entry, outcome);
          if (this.phase === 'playing') this.runFogPlacedHooks(fogCard, i + 1, hooks);
        };
        this.suspend(entry.playerId, entry, 'onFogPlaced', [fogCard], resume, r.result.ask);
        return;
      }
      if (!r.vetoed && r.result?.modify) {
        this.applyMods(entry.playerId, r.result.modify);
        if (this.phase !== 'playing') return;
      }
    }
  }

  // ---------- 工具 ----------

  /** 桌面一手牌归属改写（阿色再问/惰戈亢奋：视作由新 owner 打出）。
   *  轮转从新 owner 的下家继续（原打出者不跳过）；轮末无人再接则新 owner 获得牌权；
   *  这手牌触发的后续技能判定一律对新 owner 生效。 */
  private attributeTable(ownerId: string): void {
    if (!this.tableCombo || this.tableOwnerId === ownerId) return;
    const from = this.tableOwnerId;
    this.tableOwnerId = ownerId;
    this.roundLastPlayerId = ownerId;
    this.turnPlayerId = ownerId; // 之后 advanceTurn 从其下家开始轮转
    this.emit({ type: 'table:attributed', playerId: ownerId, fromPlayerId: from, combo: this.tableCombo });
  }

  /**
   * 亢奋（惰戈）：点数和 ≥20 的手牌打出那一刻归属改写的惰戈（无则 null）。
   * 点数和 = 牌面点数（2 记 2、A 记 1、J=11、Q=12、K=13，2026-10-04 用户确认），
   * 王按所当点数（combo.resolved）、单王/对王视为无穷（必触发）；惰戈被淘汰后失效；
   * 惰戈自己打出的牌不重复改写。提交路径在翻转/判定钩子之前调用，保证「打出那一刻即算惰戈出的」。
   */
  private exciteOwnerFor(playerId: string, combo: Combo): string | null {
    // 血压（硝烟）：亢奋归属改写是技能对其生效（改变其出牌的归属/判定基准）→ 手牌 ≥8 时不归属
    if (this.bpProtected(playerId)) return null;
    const infinite = combo.type === 'singleJoker' || combo.type === 'jokerPair';
    let sum = 0;
    if (!infinite) {
      for (const c of combo.cards) {
        const r = combo.resolved.find((x) => x.cardId === c.id)?.rank ?? c.rank;
        sum += pointValue(r);
      }
    }
    if (!infinite && sum < 20) return null;
    return this.exciteOwnerExcept(playerId);
  }

  /** 亢奋归属候选：惰戈中第一个未淘汰且技能可作用于 excludeId 的玩家（无则 null）。
   *  答疑改判归属（retagTable）复用同一候选逻辑。 */
  private exciteOwnerExcept(excludeId: string): string | null {
    for (const p of this.players) {
      if (p.id === excludeId || this.eliminated.has(p.id) || this.isPetrified(p.id) || this.hasSkillsDisabled(p.id)) continue;
      if (!(this.exciteOwners.has(p.id) || this.hasRoleFlag(p.id, 'exciteOnPlay'))) continue;
      if (!this.canSkillAffectFor(p.id, excludeId)) continue;
      return p.id;
    }
    return null;
  }

  /** 明置一张手牌到桌旁（再问补打：随当前一手牌一起进弃牌堆） */
  private playSideCard(playerId: string, cardId: number): void {
    const hand = this.hands.get(playerId);
    if (!hand) return;
    const idx = hand.findIndex((c) => c.id === cardId);
    if (idx < 0) return;
    const [card] = hand.splice(idx, 1);
    this.trackHandCount(playerId);
    this.tableSide.push(card!);
    const physRole = this.roles.get(this.players.find((p) => p.id === playerId)?.roleId ?? '');
    if (!physRole?.playedCardsEnterDiscard) {
      this.roundPlayedOwnerByCard.set(card!.id, playerId);
    }
    this.emit({ type: 'table:side', playerId, card: card! });
    this.ensureBelieverMinHands();
  }

  private roundOthersPlayedCards(excludePlayerId: string): Card[] {
    const out: Card[] = [];
    const seen = new Set<number>();
    const pushIf = (c: Card) => {
      if (seen.has(c.id)) return;
      const owner = this.roundPlayedOwnerByCard.get(c.id);
      if (!owner || owner === excludePlayerId) return;
      seen.add(c.id);
      out.push(c);
    };
    if (this.tableCombo) {
      for (const c of this.tableCombo.cards) pushIf(c);
    }
    for (const c of this.tableSide) pushIf(c);
    const discIds = new Set([...this.discarded.map((c) => c.id), ...this.privateDiscard.map((c) => c.id)]);
    for (const c of this.roundPrevCards) {
      if (discIds.has(c.id)) pushIf(c);
    }
    return out;
  }

  private replacePlayedCardWithHand(playerId: string, targetCardId: number, handCardId: number): Card | null {
    const hand = this.hands.get(playerId);
    if (!hand) return null;
    const hIdx = hand.findIndex((c) => c.id === handCardId);
    if (hIdx < 0) return null;
    const owner = this.roundPlayedOwnerByCard.get(targetCardId);
    if (!owner || owner === playerId) return null;

    let taken: Card | null = null;
    if (this.tableCombo) {
      const tIdx = this.tableCombo.cards.findIndex((c) => c.id === targetCardId);
      if (tIdx >= 0) {
        taken = this.tableCombo.cards[tIdx]!;
        this.tableCombo = {
          ...this.tableCombo,
          cards: this.tableCombo.cards.filter((_, i) => i !== tIdx),
          resolved: this.tableCombo.resolved.filter((r) => r.cardId !== targetCardId),
        };
      }
    }
    if (!taken) {
      const sIdx = this.tableSide.findIndex((c) => c.id === targetCardId);
      if (sIdx >= 0) taken = this.tableSide.splice(sIdx, 1)[0]!;
    }
    if (!taken) {
      const pIdx = this.roundPrevCards.findIndex((c) => c.id === targetCardId);
      if (pIdx >= 0) {
        const dIdx = this.discarded.findIndex((c) => c.id === targetCardId);
        if (dIdx >= 0) {
          taken = this.discarded.splice(dIdx, 1)[0]!;
          this.roundPrevCards.splice(pIdx, 1);
        } else {
          const pvIdx = this.privateDiscard.findIndex((c) => c.id === targetCardId);
          if (pvIdx >= 0) {
            taken = this.privateDiscard.splice(pvIdx, 1)[0]!;
            this.roundPrevCards.splice(pIdx, 1);
          }
        }
      }
    }
    if (!taken) return null;

    const [handCard] = hand.splice(hIdx, 1);
    hand.push(taken);
    this.tableRemovedCards.set(taken.id, '已换走');
    this.stagedDiscards.push({ playerId, cards: [handCard!] });
    this.roundPlayedOwnerByCard.delete(targetCardId);
    this.trackHandCount(playerId);
    this.checkHandLimit(playerId);
    if (this.phase === 'playing') this.checkYaoWu();
    return taken;
  }

  private moveSeatAfter(playerId: string, afterPlayerId: string): boolean {
    if (playerId === afterPlayerId) return false;
    if (this.eliminated.has(afterPlayerId) || this.isPetrified(afterPlayerId)) return false;
    const curIdx = this.players.findIndex((p) => p.id === playerId);
    const targetIdx = this.players.findIndex((p) => p.id === afterPlayerId);
    if (curIdx < 0 || targetIdx < 0) return false;
    if (this.nextSeat(afterPlayerId) === playerId) return false;
    const [moving] = this.players.splice(curIdx, 1);
    const newTargetIdx = this.players.findIndex((p) => p.id === afterPlayerId);
    const insertIdx = this.turnDirectionVal === 1 ? newTargetIdx + 1 : newTargetIdx;
    this.players.splice(insertIdx, 0, moving!);
    return true;
  }

  private addWildCard(playerId: string, cardId: number): void {
    let set = this.playerWildCardIds.get(playerId);
    if (!set) {
      set = new Set<number>();
      this.playerWildCardIds.set(playerId, set);
    }
    set.add(cardId);
  }

  private removeWildCard(playerId: string, cardId: number): void {
    const set = this.playerWildCardIds.get(playerId);
    if (!set) return;
    set.delete(cardId);
    if (set.size === 0) this.playerWildCardIds.delete(playerId);
  }

  /** 谋·小花【博识】：是否启用单牌限制与 mod 13 响应 */
  private mouBoShiActiveFor(playerId: string): boolean {
    if (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId)) return false;
    return this.hasRoleFlag(playerId, 'mouXiaoHuaBoShi');
  }

  /** 老虎【值日】：查找当前可拦截 targetId 技能额外摸牌的老虎玩家（每回合限一次，遵守四层保护） */
  private findEligibleZhiRiTiger(targetId: string): string | null {
    if (this.phase !== 'playing') return null;
    if (this.eliminated.has(targetId) || this.isPetrified(targetId)) return null;
    const leaderIdx = this.roundLeaderId ? this.players.findIndex((p) => p.id === this.roundLeaderId) : 0;
    const base = leaderIdx >= 0 ? leaderIdx : 0;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[(base + i) % this.players.length]!;
      if (p.id === targetId) continue;
      if (this.eliminated.has(p.id) || this.isPetrified(p.id) || this.hasSkillsDisabled(p.id)) continue;
      if (!this.hasRoleFlag(p.id, 'tigerZhiRi')) continue;
      if (this.zhiRiUsedRound.has(p.id)) continue;
      if (!this.canTargetFor(p.id, targetId)) continue;
      return p.id;
    }
    return null;
  }

  /** 老虎【值日】延迟队列结算：先问是否代摸 → 过辛歼【障目】→ 代摸等量牌 → 可选交出非数量最多花色所有手牌 */
  private flushZhiRiDraws(onDone?: () => void): void {
    if (this.phase !== 'playing' || this.pendingAsk) return;
    if (this.pendingZhiRiDraws.length === 0) {
      onDone?.();
      return;
    }
    const item = this.pendingZhiRiDraws.shift()!;
    const { targetId, count, sourcePlayerId, revealedCards, exemptHandLimit } = item;
    if (revealedCards?.length) this.zhiRiActiveCards = [...revealedCards];
    const consumeActiveRevealed = (): Card[] => {
      const cards = this.zhiRiActiveCards;
      this.zhiRiActiveCards = [];
      return cards;
    };
    const deliverRevealed = (recipientId: string, cards: Card[], exempt: boolean): number => {
      if (cards.length === 0) return 0;
      const hand = this.hands.get(recipientId);
      if (this.phase !== 'playing' || !hand || this.eliminated.has(recipientId) || this.isPetrified(recipientId)) {
        this.discardCards(cards);
        return 0;
      }
      hand.push(...cards);
      if (exempt) this.handLimitExempt.set(recipientId, (this.handLimitExempt.get(recipientId) ?? 0) + cards.length);
      this.trackHandCount(recipientId);
      this.checkHandLimit(recipientId);
      if (this.phase === 'playing') this.checkYaoWu();
      return cards.length;
    };
    const finishItem = (originalDrew: number): void => {
      if (this.phase === 'playing' && !this.pendingAsk) {
        if (this.checkPancakeWin()) return;
        if (this.checkEmptyHandWin()) return;
      }
      if (item.onSettled) {
        item.onSettled(originalDrew);
        return;
      }
      if (this.phase === 'playing' && !this.pendingAsk) this.flushZhiRiDraws(onDone);
    };
    const doOriginalDraw = (): void => {
      let drew = 0;
      if (revealedCards?.length) {
        const cards = consumeActiveRevealed();
        drew = deliverRevealed(targetId, cards, !!exemptHandLimit);
        finishItem(drew);
        return;
      }
      if (this.phase === 'playing' && !this.eliminated.has(targetId) && !this.isPetrified(targetId)) {
        const prevIds = item.onOriginalDrawn ? new Set((this.hands.get(targetId) ?? []).map((c) => c.id)) : null;
        this.inZhiRiBypass = true;
        try {
          drew = this.rawDraw(targetId, count, sourcePlayerId);
          if (drew > 0) this.emit({ type: 'cards:drawn', playerId: targetId, count: drew });
        } finally {
          this.inZhiRiBypass = false;
        }
        if (prevIds && item.onOriginalDrawn && drew > 0) {
          const newly = (this.hands.get(targetId) ?? []).filter((c) => !prevIds.has(c.id));
          item.onOriginalDrawn(newly);
        }
      }
      finishItem(drew);
    };

    if (this.eliminated.has(targetId) || this.isPetrified(targetId)) {
      if (revealedCards?.length) this.discardCards(consumeActiveRevealed());
      finishItem(0);
      return;
    }
    const tigerId = this.findEligibleZhiRiTiger(targetId);
    if (!tigerId) {
      doOriginalDraw();
      return;
    }

    const tigerName = this.players.find((p) => p.id === tigerId)?.name ?? tigerId;
    const targetName = this.players.find((p) => p.id === targetId)?.name ?? targetId;
    const revealedLabels = revealedCards?.length ? revealedCards.map(cardLabel).join('、') : '';

    this.suspendEngine(
      tigerId,
      {
        kind: 'confirm',
        prompt: revealedCards?.length
          ? `【值日】${targetName} 即将摸回判定牌 ${revealedLabels}，是否代替其摸回？（每回合限一次，放弃不消耗）`
          : `【值日】${targetName} 即将因技能额外摸 ${count} 张牌，是否代替其摸等量的牌？（每回合限一次，放弃不消耗）`,
        timeoutMs: ASK_TIMEOUT.QUICK,
      },
      (ans) => {
        if (this.phase !== 'playing') {
          if (this.zhiRiActiveCards.length > 0) this.discardCards(consumeActiveRevealed());
          return;
        }
        if (ans.choice !== 'yes') {
          doOriginalDraw();
          return;
        }
        const onZhiRiPassed = (): ActionResult => {
          if (this.phase !== 'playing') {
            if (this.zhiRiActiveCards.length > 0) this.discardCards(consumeActiveRevealed());
            return this.ok();
          }
          if (
            this.eliminated.has(tigerId) ||
            this.isPetrified(tigerId) ||
            this.hasSkillsDisabled(tigerId) ||
            this.zhiRiUsedRound.has(tigerId) ||
            !this.canTargetFor(tigerId, targetId)
          ) {
            doOriginalDraw();
            return this.ok();
          }
          this.zhiRiUsedRound.add(tigerId);
          const rst = this.roleStates.get(tigerId);
          if (rst && typeof rst === 'object') (rst as { zhiRiUsed?: boolean }).zhiRiUsed = true;
          this.roundSkillDrawOccurredVal = true;
          let subDrew = 0;
          if (revealedCards?.length) {
            const cards = consumeActiveRevealed();
            subDrew = deliverRevealed(tigerId, cards, !!exemptHandLimit);
            if (subDrew > 0) this.emit({ type: 'cards:drawn', playerId: tigerId, count: subDrew });
            this.emit({
              type: 'skill:triggered',
              playerId: tigerId,
              roleId: 'tiger',
              skillId: 'zhi-ri',
              text: `【值日】${tigerName} 代替 ${targetName} 摸回了判定牌 ${revealedLabels}！`,
            });
          } else {
            subDrew = this.rawDraw(tigerId, count, null, { isZhiRiSub: true });
            if (subDrew > 0) this.emit({ type: 'cards:drawn', playerId: tigerId, count: subDrew });
            this.emit({
              type: 'skill:triggered',
              playerId: tigerId,
              roleId: 'tiger',
              skillId: 'zhi-ri',
              text: `【值日】${tigerName} 代替 ${targetName} 摸了 ${subDrew} 张牌！`,
            });
          }
          if (
            this.phase !== 'playing' ||
            this.eliminated.has(tigerId) ||
            this.eliminated.has(targetId) ||
            this.isPetrified(targetId)
          ) {
            finishItem(0);
            return this.ok();
          }
          const tigerHand = this.hands.get(tigerId) ?? [];
          const yy = this.isYinYangActive();
          const giveOpts = tigerZhiRiGiveOptions(tigerHand, yy);
          if (giveOpts.length === 0) {
            finishItem(0);
            return this.ok();
          }
          const suitLabel = (s: number) => suitDisplayName(s, yy);
          const suitOpts = giveOpts.map((o) => suitLabel(o.suit));
          const optionCardIds: Record<string, number[]> = {};
          for (const o of giveOpts) {
            optionCardIds[suitLabel(o.suit)] = o.cards.map((c) => c.id);
          }
          this.suspendEngine(
            tigerId,
            {
              kind: 'suit',
              prompt: `【值日】点选一种非数量最多的花色预览手牌，再点确定交给 ${targetName}`,
              options: suitOpts,
              optionCardIds,
              declineAllowed: true,
              timeoutMs: ASK_TIMEOUT.NORMAL,
            },
            (giveAns) => {
              if (this.phase !== 'playing') return;
              const chosen = giveAns.choice ? giveOpts.find((o) => suitLabel(o.suit) === giveAns.choice) : undefined;
              if (chosen && !this.eliminated.has(tigerId) && !this.eliminated.has(targetId) && !this.isPetrified(targetId)) {
                const curHand = this.hands.get(tigerId) ?? [];
                const giveIds = new Set(chosen.cards.map((c) => c.id));
                const actualGive = curHand.filter((c) => giveIds.has(c.id));
                if (actualGive.length > 0 && actualGive.length < curHand.length) {
                  this.hands.set(
                    tigerId,
                    curHand.filter((c) => !giveIds.has(c.id))
                  );
                  this.trackHandCount(tigerId);
                  this.ensureBelieverMinHands();
                  const targetHand = this.hands.get(targetId);
                  if (targetHand) {
                    targetHand.push(...actualGive);
                    this.trackHandCount(targetId);
                    this.checkHandLimit(targetId);
                    if (this.phase === 'playing') this.checkYaoWu();
                  } else {
                    this.discardCards(actualGive);
                  }
                  this.emit({
                    type: 'skill:triggered',
                    playerId: tigerId,
                    roleId: 'tiger',
                    skillId: 'zhi-ri',
                    text: `【值日】${tigerName} 将全部 ${suitLabel(chosen.suit)} 花色手牌（${actualGive.length} 张）交给了 ${targetName}！`,
                  });
                }
              }
              finishItem(0);
            }
          );
          return this.ok();
        };
        const onZhiRiBlocked = (): ActionResult => {
          doOriginalDraw();
          return this.ok();
        };
        this.zhangMuGateRun(tigerId, targetId, 'zhi-ri', onZhiRiPassed, tigerId, undefined, onZhiRiBlocked);
      }
    );
  }

  /** 谋·小花【辩才】：是否启用非摸牌阶段改摸 5 张凑 24 点 */
  private mouBianCaiActiveFor(playerId: string): boolean {
    if (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId)) return false;
    return this.hasRoleFlag(playerId, 'mouXiaoHuaBianCai');
  }

  /** 谋·小花【辩才】延迟队列结算：先问是否改摸 5 张 → 私看连续剔除 24 点子集 → 可选交还来源玩家 → 剩余入手牌判上限 */
  private flushBianCaiDraws(): void {
    if (this.phase !== 'playing' || this.pendingAsk || this.pendingBianCaiDraws.length === 0) return;
    const item = this.pendingBianCaiDraws.shift()!;
    const { playerId, count, sourcePlayerId } = item;
    if (this.eliminated.has(playerId) || this.isPetrified(playerId)) {
      this.flushBianCaiDraws();
      return;
    }
    const doNormalDraw = (): void => {
      this.inBianCaiBypass = true;
      try {
        const drew = this.rawDraw(playerId, count);
        if (drew > 0) this.emit({ type: 'cards:drawn', playerId, count: drew });
      } finally {
        this.inBianCaiBypass = false;
      }
      if (this.phase === 'playing' && !this.pendingAsk) this.flushBianCaiDraws();
    };
    if (!this.mouBianCaiActiveFor(playerId)) {
      doNormalDraw();
      return;
    }
    const pName = this.players.find((p) => p.id === playerId)?.name ?? playerId;
    const sName = sourcePlayerId ? (this.players.find((p) => p.id === sourcePlayerId)?.name ?? sourcePlayerId) : null;
    this.suspendEngine(
      playerId,
      {
        kind: 'confirm',
        prompt: `【辩才】${sName ? `${sName} 令你` : '你需要'}摸 ${count} 张牌（非摸牌阶段）：是否改为私看摸 5 张并剔除可组成 24 点的牌？`,
        timeoutMs: ASK_TIMEOUT.QUICK,
      },
      (ans) => {
        if (this.phase !== 'playing') return;
        if (ans.choice !== 'yes') {
          doNormalDraw();
          return;
        }
        // 私看摸 5 张（不提前判手牌上限，走弃牌堆洗回，严格保 162 守恒）
        const drawn5: Card[] = [];
        const usePrivate = playerId === this.mysticPlayerId;
        for (let i = 0; i < 5; i++) {
          if (usePrivate) {
            if (this.privateDeck.length === 0 && this.privateDiscard.length > 0) {
              this.privateDeck = shuffle(this.privateDiscard, this.rng);
              this.privateDiscard = [];
            }
            const c = this.privateDeck.pop();
            if (!c) break;
            drawn5.push(c);
          } else {
            if (this.deck.length === 0) this.recycleDiscard();
            const c = this.deck.pop();
            if (!c) break;
            drawn5.push(c);
          }
        }
        this.bianCaiPool = drawn5;
        this.bianCaiRemoved = [];

        const finishBianCai = (): void => {
          const keep = [...this.bianCaiPool];
          this.bianCaiPool = [];
          if (keep.length > 0 && !this.eliminated.has(playerId) && !this.isPetrified(playerId)) {
            const hand = this.hands.get(playerId);
            if (hand) {
              hand.push(...keep);
              this.trackHandCount(playerId);
              this.emit({ type: 'cards:drawn', playerId, count: keep.length });
              this.checkHandLimit(playerId);
              if (this.phase === 'playing') this.checkYaoWu();
            } else {
              this.discardCards(keep);
            }
          } else if (keep.length > 0) {
            this.discardCards(keep);
          }
          if (this.phase === 'playing') {
            if (this.checkPancakeWin()) return;
            if (this.checkEmptyHandWin()) return;
          }
          if (this.phase === 'playing' && !this.pendingAsk) this.flushBianCaiDraws();
        };

        const settleRemoved = (): void => {
          if (this.bianCaiRemoved.length === 0) {
            finishBianCai();
            return;
          }
          const validSource =
            !!sourcePlayerId && this.canSkillAffectFor(playerId, sourcePlayerId);
          if (!validSource) {
            const toDisc = this.bianCaiRemoved.splice(0);
            this.discardCards(toDisc);
            this.emit({
              type: 'skill:triggered',
              playerId,
              roleId: 'mou-xiao-hua',
              skillId: 'bian-cai',
              text: `【辩才】${pName} 弃置了组成 24 点的 ${toDisc.length} 张牌（${toDisc.map(cardLabel).join(' ')}）`,
            });
            finishBianCai();
            return;
          }
          const srcName = this.players.find((p) => p.id === sourcePlayerId)?.name ?? sourcePlayerId;
          this.suspendEngine(
            playerId,
            {
              kind: 'confirm',
              prompt: `【辩才】是否将已剔除的 ${this.bianCaiRemoved.length} 张牌（${this.bianCaiRemoved.map(cardLabel).join(' ')}）交还给 ${srcName}？（放弃则直接弃置）`,
              timeoutMs: ASK_TIMEOUT.QUICK,
            },
            (giveAns) => {
              if (this.phase !== 'playing') {
                if (this.bianCaiRemoved.length > 0) this.discardCards(this.bianCaiRemoved.splice(0));
                return;
              }
              if (giveAns.choice !== 'yes') {
                const toDisc = this.bianCaiRemoved.splice(0);
                this.discardCards(toDisc);
                this.emit({
                  type: 'skill:triggered',
                  playerId,
                  roleId: 'mou-xiao-hua',
                  skillId: 'bian-cai',
                  text: `【辩才】${pName} 选择弃置 ${toDisc.length} 张 24 点剔除牌`,
                });
                finishBianCai();
                return;
              }
              const giveToSource = (): ActionResult => {
                const toGive = this.bianCaiRemoved.splice(0);
                if (
                  this.phase === 'playing' &&
                  this.canSkillAffectFor(playerId, sourcePlayerId)
                ) {
                  const sHand = this.hands.get(sourcePlayerId);
                  if (sHand) {
                    sHand.push(...toGive);
                    this.trackHandCount(sourcePlayerId);
                    this.emit({
                      type: 'skill:triggered',
                      playerId,
                      roleId: 'mou-xiao-hua',
                      skillId: 'bian-cai',
                      text: `【辩才】${pName} 将 ${toGive.length} 张 24 点剔除牌（${toGive.map(cardLabel).join(' ')}）交还给了 ${srcName}！`,
                      banner: true,
                    });
                    this.checkHandLimit(sourcePlayerId);
                    if (this.phase === 'playing') this.checkYaoWu();
                  } else {
                    this.discardCards(toGive);
                  }
                } else {
                  this.discardCards(toGive);
                }
                finishBianCai();
                return this.ok();
              };
              const onBlocked = (): ActionResult => {
                if (this.bianCaiRemoved.length > 0) this.discardCards(this.bianCaiRemoved.splice(0));
                finishBianCai();
                return this.ok();
              };
              this.zhangMuGateRun(playerId, sourcePlayerId, 'bian-cai', giveToSource, playerId, undefined, onBlocked);
            }
          );
        };

        const askPick24 = (retryHint?: string): void => {
          if (this.bianCaiPool.length < 2) {
            settleRemoved();
            return;
          }
          this.suspendEngine(
            playerId,
            {
              kind: 'pickCards',
              cards: [...this.bianCaiPool],
              min: 2,
              max: this.bianCaiPool.length,
              declineAllowed: true,
              prompt:
                retryHint ??
                `【辩才】私看摸到 ${this.bianCaiPool.length} 张牌：自选 2~${this.bianCaiPool.length} 张能组成 24 点的牌剔除（A=1..K=13，王=14；放弃则结束并将剩余牌收入手牌）`,
              timeoutMs: ASK_TIMEOUT.EXTENDED,
            },
            (pickAns) => {
              if (this.phase !== 'playing') return;
              if (pickAns.choice === 'decline' || !pickAns.cardIds || pickAns.cardIds.length < 2) {
                settleRemoved();
                return;
              }
              const picked: Card[] = [];
              const seenIds = new Set<number>();
              for (const cid of pickAns.cardIds) {
                if (seenIds.has(cid)) continue;
                seenIds.add(cid);
                const c = this.bianCaiPool.find((x) => x.id === cid);
                if (c) picked.push(c);
              }
              if (picked.length < 2 || !canMake24(picked.map(mouXiaoHuaPoint))) {
                askPick24(
                  `【辩才】所选牌（${picked.map(cardLabel).join(' ')}）无法用 + − × ÷ 组成 24 点，请重选或点放弃结束`
                );
                return;
              }
              const pickedIds = new Set(picked.map((c) => c.id));
              this.bianCaiPool = this.bianCaiPool.filter((c) => !pickedIds.has(c.id));
              this.bianCaiRemoved.push(...picked);
              this.emit({
                type: 'skill:triggered',
                playerId,
                roleId: 'mou-xiao-hua',
                skillId: 'bian-cai',
                text: `【辩才】${pName} 成功组成 24 点并剔除：${picked.map(cardLabel).join(' ')}！`,
              });
              askPick24();
            }
          );
        };

        askPick24();
      }
    );
  }

  /** 走读无名【只身】：查询某玩家当前最少出牌张数限制（封技/石化时失效） */
  private minPlayCardsFor(playerId: string): number {
    if (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId)) return 0;
    return this.minPlayCardCount.get(playerId) ?? 0;
  }

  /** 走读无名【无名】：用实体手牌 + count 个虚拟王牌组合打出（虚拟牌 id < 0，离桌消散保 162 牌守恒） */
  private playWithVirtualWilds(
    playerId: string,
    realCardIds: number[],
    virtualWildCount: number,
    onBeforeCommit?: () => void
  ): { ok: true } | { ok: false; reason: string } {
    if (this.phase !== 'playing') return { ok: false, reason: '游戏已结束' };
    if (this.turnPlayerId !== playerId) return { ok: false, reason: '还没轮到你出牌' };
    const gate = this.playGateBlocked(playerId);
    if (gate) return { ok: false, reason: gate };
    if (realCardIds.length < 1 || virtualWildCount < 1) {
      return { ok: false, reason: '至少需要选择 1 张实体手牌搭配「独」标记' };
    }
    const hand = this.hands.get(playerId) ?? [];
    const seenIds = new Set<number>();
    const realCards: Card[] = [];
    for (const id of realCardIds) {
      if (seenIds.has(id)) return { ok: false, reason: '不能重复选择同一张手牌' };
      seenIds.add(id);
      const c = hand.find((x) => x.id === id);
      if (!c) return { ok: false, reason: '手牌中没有这张牌' };
      realCards.push(c);
    }
    const virtualJokers: Card[] = [];
    for (let i = 0; i < virtualWildCount; i++) {
      virtualJokers.push({ id: -(++this.virtualCardSeq), suit: 0, rank: JOKER_BIG, deck: -1 });
    }
    const allCards = [...realCards, ...virtualJokers];
    const rev = this.orderReversed();
    const combo = this.parseForPlayer(playerId, allCards);
    if (!combo) return { ok: false, reason: '这些牌加上「独」作王凑不出合法牌型' };
    const fogReason = this.fogBlockedReason(realCards, combo.resolved);
    if (fogReason) return { ok: false, reason: fogReason };
    const yyVw = this.isYinYangActive();
    if (this.tableUnoSuit !== null && !cardMatchesUnoForcedSuit(realCards, this.tableUnoSuit, yyVw)) {
      const sym = suitDisplayName(this.tableUnoSuit, yyVw);
      return { ok: false, reason: `【AH！NO】单王已指定花色 ${sym}，打出的牌须包含该花色` };
    }
    if (this.tableCombo && !canBeat(combo, this.tableCombo, this.cfg, rev)) {
      return { ok: false, reason: '压不过桌面的牌' };
    }
    const finishSpecial =
      !this.liu2ExemptFor(playerId) &&
      realCards.length === hand.length &&
      (combo.type === 'single' || combo.type === 'pair') &&
      combo.rank === (rev ? RANK_3 : RANK_2);
    if (finishSpecial) {
      return { ok: false, reason: rev ? '不能以单 3/对 3 打完手牌（倒序禁止收尾）' : '不能以单 2/对 2 打完手牌' };
    }
    if (onBeforeCommit) onBeforeCommit();
    this.requeue(this.commitPlay(playerId, combo, undefined, false));
    return { ok: true };
  }

  private clearWildCards(playerId: string): void {
    this.playerWildCardIds.delete(playerId);
  }

  private drawAndReturn(playerId: string, n: number, opts?: { onDrawn?: (cards: Card[]) => void }): Card[] {
    const hand = this.hands.get(playerId);
    if (!hand || n <= 0) return [];
    const prevIds = new Set(hand.map((c) => c.id));
    const count = this.rawDraw(playerId, n, null, { onOriginalDrawn: opts?.onDrawn });
    if (count <= 0) return [];
    this.emit({ type: 'cards:drawn', playerId, count });
    const after = this.hands.get(playerId) ?? [];
    const drawn = after.filter((c) => !prevIds.has(c.id));
    if (drawn.length > 0) opts?.onDrawn?.(drawn);
    return drawn;
  }

  private randomSwapOneCard(p1: string, p2: string): { fromP1: Card; fromP2: Card } | null {
    if (this.eliminated.has(p1) || this.eliminated.has(p2)) return null;
    if (this.isPetrified(p1) || this.isPetrified(p2)) return null;
    const h1 = this.hands.get(p1);
    const h2 = this.hands.get(p2);
    if (!h1 || !h2 || h1.length === 0 || h2.length === 0) return null;
    const i1 = Math.floor(this.rng() * h1.length);
    const i2 = Math.floor(this.rng() * h2.length);
    const [fromP1] = h1.splice(i1, 1);
    const [fromP2] = h2.splice(i2, 1);
    h1.push(fromP2!);
    h2.push(fromP1!);
    this.trackHandCount(p1);
    this.trackHandCount(p2);
    if (this.phase === 'playing') this.checkYaoWu();
    return { fromP1: fromP1!, fromP2: fromP2! };
  }

  private nextSeat(id: string, skip = 0): string {
    const n = this.players.length;
    if (n === 0) return id;
    const idx = this.players.findIndex((p) => p.id === id);
    if (idx < 0) {
      const firstAlive = this.players.find((p) => !this.eliminated.has(p.id));
      return firstAlive?.id ?? this.players[0]!.id;
    }
    let cur = idx;
    const step = this.turnDirectionVal;
    for (let s = 0; s <= skip; s++) {
      let guard = 0;
      do {
        cur = (cur + step + n) % n;
      } while (this.eliminated.has(this.players[cur]!.id) && ++guard < n);
    }
    return this.players[cur]!.id;
  }

  /** 起牌死锁守卫：可起牌的合法组合（beforePlay 干跑否决计为不可起） */
  private legalLeadCombos(playerId: string): Combo[] {
    return this.playableNotVetoed(playerId, this.playableOf(playerId, null, this.liu2ExemptFor(playerId)));
  }

  // ---------- 血压（硝烟）与温柔（组长）守卫 ----------

  /** 血压（硝烟，2026-10-06 用户确认）：手牌 ≥8 的未淘汰硝烟——其余人的技能一律不能对其生效（含增益）。
   *  禁打（诅咒/罚站/单Q跳过）对其无效（动态：摸到 ≥8 立即解除）。 */
  private bpProtected(playerId: string): boolean {
    const p = this.players.find((x) => x.id === playerId);
    if (!p || this.eliminated.has(playerId)) return false;
    if (this.hasBaseSkillsDisabled(playerId)) return false;
    const ownBP = !!this.roles.get(p.roleId)?.bloodPressure;
    const copiedBP = (this.copiedRoles.get(playerId) ?? []).some((rec) => !!this.roles.get(rec.roleId)?.bloodPressure);
    if (!ownBP && !copiedBP) return false;
    return (this.hands.get(playerId)?.length ?? 0) >= 8;
  }

  /** 该玩家当前是否被禁打（诅咒/罚站/锁喉/滚出去；血压保护者豁免） */
  private playBanned(playerId: string): boolean {
    if (this.bpProtected(playerId)) return false;
    return this.activeBan.has(playerId) || this.roundBanned.has(playerId) || this.roundPlayOnlyBan.has(playerId);
  }

  /** 基础封技/失技（不含神阿毛单 Q，供 bpProtected 避免循环依赖） */
  private hasBaseSkillsDisabled(playerId: string): boolean {
    return (
      this.skillsLost.has(playerId) ||
      this.roundSkillsDisabled.has(playerId) ||
      this.globalSkillsDisabledRounds > 0 ||
      (this.sealedSkills.get(playerId)?.roundsLeft ?? 0) > 0
    );
  }

  /** 该玩家当前是否失去/被封禁全部技能（永久失技、本回合封技、全局记念、两面封锁、神阿毛单 Q 跳过期间禁技） */
  private hasSkillsDisabled(playerId: string): boolean {
    if (this.hasBaseSkillsDisabled(playerId)) return true;
    // 神阿毛【AH！NO】单 Q：跳过下一次响应机会期间禁止全部技能（含锁定技），血压保护者豁免；单 K/单王仅跳出牌不禁技
    const skipMeta = this.skipNextResponseIds.get(playerId);
    if (skipMeta && skipMeta.disableSkills !== false && !this.bpProtected(playerId)) return true;
    return false;
  }

  private tickYuxinEffects(): void {
    for (const [pid, rounds] of [...this.yuxinBiShengRounds.entries()]) {
      const next = rounds - 1;
      if (next <= 0) {
        this.yuxinBiShengRounds.delete(pid);
        if (!this.eliminated.has(pid) && this.phase === 'playing') {
          this.eliminate(pid, '【必胜】6 回合已结束，自动踢出游戏');
        }
      } else {
        this.yuxinBiShengRounds.set(pid, next);
      }
    }
    for (const [pid, list] of [...this.copiedRoles.entries()]) {
      if ((this.yuxinBiShengRounds.get(pid) ?? 0) > 0) continue; // 【必胜】期间无限延续
      const next = list
        .map((r) => ({ ...r, roundsLeft: r.roundsLeft - 1 }))
        .filter((r) => r.roundsLeft > 0);
      if (next.length > 0) this.copiedRoles.set(pid, next);
      else this.copiedRoles.delete(pid);
    }
    for (const [tid, rec] of [...this.sealedSkills.entries()]) {
      if ((this.yuxinBiShengRounds.get(rec.byPlayerId) ?? 0) > 0) continue; // 【必胜】期间无限延续
      rec.roundsLeft--;
      if (rec.roundsLeft <= 0) this.sealedSkills.delete(tid);
    }
  }

  private copyTeacherSkills(playerId: string, sourcePlayerId: string, rounds: number): boolean {
    const src = this.players.find((p) => p.id === sourcePlayerId);
    if (!src || !this.canSkillAffectFor(playerId, sourcePlayerId)) return false;
    const list = this.copiedRoles.get(playerId) ?? [];
    const existing = list.find((r) => r.sourcePlayerId === sourcePlayerId);
    if (existing) {
      existing.roundsLeft = Math.max(existing.roundsLeft, rounds);
    } else {
      list.push({ sourcePlayerId, roleId: src.roleId, roundsLeft: rounds });
    }
    this.copiedRoles.set(playerId, list);
    return true;
  }

  private sealStudentSkills(byPlayerId: string, targetPlayerId: string, rounds: number): boolean {
    if (!this.canSkillAffectFor(byPlayerId, targetPlayerId)) return false;
    const cur = this.sealedSkills.get(targetPlayerId);
    if (cur) {
      cur.byPlayerId = byPlayerId;
      cur.roundsLeft = Math.max(cur.roundsLeft, rounds);
    } else {
      this.sealedSkills.set(targetPlayerId, { byPlayerId, roundsLeft: rounds });
    }
    return true;
  }

  private hasGrantedSkill(playerId: string, key: GrantedSkillKey): boolean {
    if (this.hasSkillsDisabled(playerId) || this.isPetrified(playerId)) return false;
    return this.grantedSkills.get(playerId)?.has(key) ?? false;
  }

  private declarationFor(playerId: string): { minRank: number; maxRank: number } | undefined {
    for (const def of this.effectiveRolesOf(playerId)) {
      if (def.declaration) return def.declaration;
    }
    if (this.hasGrantedSkill(playerId, 'zan-xin')) return { minRank: 3, maxRank: 15 };
    return undefined;
  }

  private canFlipFor(playerId: string): boolean {
    return this.hasRoleFlag(playerId, 'canFlipResponse') || this.hasGrantedSkill(playerId, 'duan-zhuang');
  }

  private holdZhuoHenCard(playerId: string, cardId: number): Card | null {
    const hand = this.hands.get(playerId);
    if (!hand) return null;
    const card = hand.find((c) => c.id === cardId);
    if (!card) return null;
    this.holdCards(playerId, 'zhuohen', [cardId]);
    return card;
  }

  private takeTableCardAsZhuoMark(playerId: string, cardId: number): Card | null {
    if (!this.tableCombo || cardId < 0) return null;
    const idx = this.tableCombo.cards.findIndex((c) => c.id === cardId);
    if (idx < 0) return null;
    const card = this.tableCombo.cards[idx]!;
    this.tableCombo = {
      ...this.tableCombo,
      cards: this.tableCombo.cards.filter((_, i) => i !== idx),
      resolved: this.tableCombo.resolved.filter((r) => r.cardId !== cardId),
    };
    this.roundPlayedOwnerByCard.delete(cardId);
    this.tableRemovedCards.set(card.id, '已入灼区');
    const list = this.zhuoMarks.get(playerId) ?? [];
    list.push(card);
    this.zhuoMarks.set(playerId, list);
    return card;
  }

  /** 角色牌上的牌（大祖/小祖等按 zone 独立隔离）：把刚打出在桌面上的指定牌实体移到目标角色牌上（保留桌面牌型判定，确保 162 牌守恒） */
  private placePlayedCardOnBoard(cardId: number, targetId: string, zone: string): Card | null {
    if (!this.tableCombo || cardId < 0 || this.eliminated.has(targetId)) return null;
    const idx = this.tableCombo.cards.findIndex((c) => c.id === cardId);
    if (idx < 0) return null;
    const card = this.tableCombo.cards[idx]!;
    this.tableCombo = {
      ...this.tableCombo,
      cards: this.tableCombo.cards.filter((_, i) => i !== idx),
      resolved: this.tableCombo.resolved.filter((r) => r.cardId !== cardId),
    };
    this.roundPlayedOwnerByCard.delete(cardId);
    this.tableRemovedCards.set(card.id, zone === 'da-zu' ? '已置阻滞' : '已置阻止');
    const key = `${zone}:${targetId}`;
    const list = this.boardCards.get(key) ?? [];
    list.push(card);
    this.boardCards.set(key, list);
    return card;
  }

  /** 角色牌上的牌：取出并清空某玩家指定分区的所有牌 */
  private takeAllBoardCards(playerId: string, zone: string): Card[] {
    const key = `${zone}:${playerId}`;
    const list = this.boardCards.get(key) ?? [];
    this.boardCards.delete(key);
    return list;
  }

  /** 角色牌上的牌（小祖【阻止】）：从牌堆顶摸 1 张放到目标角色牌指定分区（含弃牌堆洗回，162 牌守恒） */
  private drawToBoard(targetId: string, zone: string): Card | null {
    if (this.eliminated.has(targetId)) return null;
    this.recycleDiscard();
    if (this.deck.length === 0) return null;
    const card = this.deck.pop()!;
    const key = `${zone}:${targetId}`;
    const list = this.boardCards.get(key) ?? [];
    list.push(card);
    this.boardCards.set(key, list);
    return card;
  }

  /** 角色牌上的牌（小祖【阻止】）：从目标角色牌指定分区移除指定牌并返回 */
  private removeBoardCards(playerId: string, cardIds: number[], zone: string): Card[] {
    const key = `${zone}:${playerId}`;
    const list = this.boardCards.get(key);
    if (!list || cardIds.length === 0) return [];
    const set = new Set(cardIds);
    const removed = list.filter((c) => set.has(c.id));
    const rest = list.filter((c) => !set.has(c.id));
    if (rest.length === 0) this.boardCards.delete(key);
    else this.boardCards.set(key, rest);
    return removed;
  }

  /** 角色牌上的牌（小祖【阻止】）：将自己手牌 1 张与自己角色牌指定分区的 1 张原子互换 */
  private swapHandWithBoard(playerId: string, handCardId: number, boardCardId: number, zone: string): boolean {
    if (this.isPetrified(playerId)) return false;
    const hand = this.hands.get(playerId);
    const board = this.boardCards.get(`${zone}:${playerId}`);
    if (!hand || !board) return false;
    const hIdx = hand.findIndex((c) => c.id === handCardId);
    const bIdx = board.findIndex((c) => c.id === boardCardId);
    if (hIdx < 0 || bIdx < 0) return false;
    const hCard = hand[hIdx]!;
    const bCard = board[bIdx]!;
    hand[hIdx] = bCard;
    board[bIdx] = hCard;
    this.trackHandCount(playerId);
    if (this.phase === 'playing') this.checkYaoWu();
    return true;
  }

  private discardZhuoMarks(playerId: string, count: number): Card[] {
    const list = this.zhuoMarks.get(playerId);
    if (!list || count <= 0 || list.length < count) return [];
    const removed = list.splice(0, count);
    this.discardCards(removed);
    return removed;
  }

  private grantSkill(playerId: string, skillKey: GrantedSkillKey): boolean {
    let set = this.grantedSkills.get(playerId);
    if (!set) {
      set = new Set<GrantedSkillKey>();
      this.grantedSkills.set(playerId, set);
    }
    if (set.has(skillKey)) return false;
    set.add(skillKey);
    return true;
  }

  private activateBiSheng(playerId: string, rounds: number): void {
    if (rounds <= 0 || this.eliminated.has(playerId)) return;
    this.yuxinBiShengRounds.set(playerId, rounds);
  }

  // ── 星枢（嘟嘟可）：私有暗置区（只有本人开局见过牌面与顺序），她的一切摸牌都从这里取 ──

  private starPivotInit(playerId: string, n: number): Card[] {
    if (n <= 0) return [];
    const pool = this.drawFromPublicDeck(n);
    if (pool.length <= 0) return [];
    this.starPivot.set(playerId, [...pool]);
    this.emit({ type: 'cards:starPivot', playerId, count: pool.length });
    return [...pool];
  }

  private starPivotCount(playerId: string): number {
    return this.starPivot.get(playerId)?.length ?? 0;
  }

  private starPivotOf(playerId: string): readonly Card[] {
    return this.starPivot.get(playerId) ?? [];
  }

  /** 放牌进星枢（至多 12 张），返回实际放进去的牌 */
  private starPivotAdd(playerId: string, cards: Card[]): Card[] {
    if (cards.length === 0) return [];
    const pivot = this.starPivot.get(playerId) ?? [];
    this.starPivot.set(playerId, pivot);
    const room = Math.max(0, 12 - pivot.length);
    const accepted = cards.slice(0, room);
    if (accepted.length === 0) return [];
    pivot.push(...accepted);
    this.emit({ type: 'cards:starPivot', playerId, count: pivot.length });
    return [...accepted];
  }

  /** 从星枢顶摸 n 张进手牌（不够就全拿走） */
  private starPivotTake(playerId: string, n: number): Card[] {
    if (this.isPetrified(playerId)) return [];
    const pivot = this.starPivot.get(playerId) ?? [];
    if (n <= 0 || pivot.length === 0) return [];
    const taken = pivot.splice(0, Math.min(n, pivot.length));
    const hand = this.hands.get(playerId);
    if (hand) {
      hand.push(...taken);
      this.trackHandCount(playerId);
      this.checkHandLimit(playerId);
    }
    this.afterStarPivotChange(playerId);
    if (this.phase === 'playing') this.checkYaoWu();
    return [...taken];
  }

  /** 从星枢顶翻 n 张进弃牌堆（不够就全拿走），返回翻出的牌 */
  private starPivotDiscardTop(playerId: string, n: number): Card[] {
    const pivot = this.starPivot.get(playerId) ?? [];
    if (n <= 0 || pivot.length === 0) return [];
    const flipped = pivot.splice(0, Math.min(n, pivot.length));
    this.discardCards([...flipped]);
    this.afterStarPivotChange(playerId);
    return [...flipped];
  }

  private starPivotReorder(playerId: string, cardIds: number[]): void {
    const pivot = this.starPivot.get(playerId);
    if (!pivot || pivot.length === 0) return;
    const byId = new Map(pivot.map((c) => [c.id, c] as const));
    const next: Card[] = [];
    for (const id of cardIds) {
      const c = byId.get(id);
      if (c) {
        next.push(c);
        byId.delete(id);
      }
    }
    // 答案里漏掉的牌按原顺序补到尾部（防御：不丢牌）
    for (const c of pivot) if (byId.has(c.id)) next.push(c);
    this.starPivot.set(playerId, next);
  }

  /** 星枢张数变化后的统一收尾：广播张数；摸空 → 失去所有技能 */
  private afterStarPivotChange(playerId: string): void {
    const count = this.starPivotCount(playerId);
    this.emit({ type: 'cards:starPivot', playerId, count });
    if (count === 0 && !this.skillsLost.has(playerId)) {
      this.skillsLost.add(playerId);
      this.skillsLostMeta.set(playerId, { roleId: 'dukko', skillId: 'xing-shu', skillName: '星枢' });
      const name = this.players.find((p) => p.id === playerId)?.name ?? playerId;
      this.emit({ type: 'player:skillsLost', playerId, name, sourceSkillName: '星枢' });
    }
  }

  private hasLostSkills(playerId: string): boolean {
    return this.skillsLost.has(playerId);
  }

  // ── 私看牌堆顶（嘟嘟可【织命】(1)）：拿出来只给本人看，挑完把剩下的原样放回牌堆顶 ──

  /** 私看：从牌堆顶取下 n 张（不广播、不进任何人手牌），暂存在私有区 */
  private peekDeckTop(playerId: string, n: number): Card[] {
    if (n <= 0) return [];
    const cards = this.drawFromPublicDeck(n);
    if (cards.length <= 0) return [];
    this.peekPools.set(playerId, cards);
    return [...cards];
  }

  /** 结算私看：takenIds 的牌留给调用方（从私有区移除并返回），其余按原顺序放回牌堆顶 */
  private peekDeckFinish(playerId: string, takenIds: number[]): Card[] {
    const pool = this.peekPools.get(playerId) ?? [];
    this.peekPools.delete(playerId);
    if (pool.length === 0) return [];
    const takeSet = new Set(takenIds);
    const taken = pool.filter((c) => takeSet.has(c.id));
    const back = pool.filter((c) => !takeSet.has(c.id));
    for (const c of back) this.deck.push(c);
    return taken;
  }

  /** 把指定牌放回牌堆顶（私看后又不想要了） */
  private peekDeckReturn(playerId: string, cards: Card[]): void {
    void playerId;
    for (const c of cards) this.deck.push(c);
  }

  /** 谋·圣帕特里克【无名】：按序放回牌堆顶（index 0 最先摸到）并把其余指定牌进弃牌堆 */
  private peekDeckFinishOrdered(playerId: string, topToBottomIds: number[], discardIds: number[] = []): void {
    const pool = this.peekPools.get(playerId) ?? [];
    this.peekPools.delete(playerId);
    if (pool.length === 0) return;
    const byId = new Map(pool.map((c) => [c.id, c]));
    const handled = new Set<number>();
    const toTop: Card[] = [];
    for (const id of topToBottomIds) {
      const c = byId.get(id);
      if (c && !handled.has(id)) {
        handled.add(id);
        toTop.push(c);
      }
    }
    for (let i = toTop.length - 1; i >= 0; i--) this.deck.push(toTop[i]!);

    const toDiscard: Card[] = [];
    for (const id of discardIds) {
      const c = byId.get(id);
      if (c && !handled.has(id)) {
        handled.add(id);
        toDiscard.push(c);
      }
    }
    for (const c of pool) {
      if (!handled.has(c.id)) this.deck.push(c);
    }
    if (toDiscard.length > 0) this.discardCards(toDiscard);
  }

  /** 谋·雪灾天使【巨石】：把扣置在私有暂存区的牌公开翻出并直接进弃牌堆 */
  private revealPeekedToDiscard(playerId: string, purpose: string): Card[] {
    const pool = this.peekPools.get(playerId) ?? [];
    this.peekPools.delete(playerId);
    if (pool.length === 0) return [];
    this.emit({ type: 'cards:revealed', playerId, cards: [...pool], purpose, source: 'deck' });
    this.discardCards(pool);
    return [...pool];
  }

  // ── 眠龙（修普诺斯）：睡眠态 + 明置的「睡眠之家」 ──

  private isAsleep(playerId: string): boolean {
    return this.asleep.has(playerId);
  }

  private setAsleep(playerId: string, asleep: boolean): void {
    if (this.eliminated.has(playerId)) return;
    if (asleep) this.asleep.add(playerId);
    else this.asleep.delete(playerId);
  }

  private sleepHouseOf(playerId: string): readonly Card[] {
    return this.sleepHouse.get(playerId) ?? [];
  }

  /** 从牌堆摸 n 张明置进睡眠之家（至多 6 张，满了不再加），返回实际放进去的牌 */
  private sleepAdd(playerId: string, n = 1): Card[] {
    const house = this.sleepHouse.get(playerId) ?? [];
    this.sleepHouse.set(playerId, house);
    const room = Math.max(0, 6 - house.length);
    if (room === 0 || n <= 0) return [];
    const cards = this.drawFromPublicDeck(Math.min(n, room));
    if (cards.length === 0) return [];
    house.push(...cards);
    this.emit({ type: 'cards:sleepHouse', playerId, cards: [...cards] });
    return [...cards];
  }

  /** 睡眠之家的指定牌收回手牌 */
  private sleepTake(playerId: string, cardIds: number[]): void {
    if (this.isPetrified(playerId)) return;
    const house = this.sleepHouse.get(playerId);
    const hand = this.hands.get(playerId);
    if (!house || !hand) return;
    const ids = new Set(cardIds);
    const picked = house.filter((c) => ids.has(c.id));
    if (picked.length === 0) return;
    this.sleepHouse.set(
      playerId,
      house.filter((c) => !ids.has(c.id))
    );
    hand.push(...picked);
    this.trackHandCount(playerId);
    this.checkHandLimit(playerId);
    if (this.phase === 'playing') this.checkYaoWu();
  }

  /** 清空睡眠之家（全部进弃牌堆，牌守恒） */
  private sleepClear(playerId: string): void {
    const house = this.sleepHouse.get(playerId) ?? [];
    if (house.length === 0) return;
    this.sleepHouse.set(playerId, []);
    this.discardCards([...house]);
  }

  // ── 石化（幻·乐山）：被踢掉两个整轮，轮到他直接跳过；不能出/弃/摸/获得手牌、不能用技能、不被询问 ──

  private isPetrified(playerId: string): boolean {
    return (this.petrified.get(playerId) ?? 0) > 0;
  }

  /** 石化一个玩家（默认两个整轮）：轮到他直接跳过，两轮后自动回来（手牌保留） */
  private petrify(playerId: string, rounds = 2, origin?: SkillOriginMeta): void {
    if (this.eliminated.has(playerId) || this.petrified.get(playerId) === rounds) return;
    this.petrified.set(playerId, rounds);
    const sourceSkillName = origin?.skillName ?? '石化';
    this.petrifiedMeta.set(playerId, origin ?? { skillName: sourceSkillName });
    this.emit({ type: 'player:petrified', playerId, rounds, sourceSkillName });
  }

  /** 每轮结束：石化剩余整轮 −1，到期解除 */
  private tickPetrify(): void {
    for (const [id, rounds] of [...this.petrified]) {
      const next = rounds - 1;
      if (next <= 0) {
        const sourceSkillName = this.petrifiedMeta.get(id)?.skillName ?? '石化';
        this.petrified.delete(id);
        this.petrifiedMeta.delete(id);
        this.emit({ type: 'player:petrified', playerId: id, rounds: 0, sourceSkillName });
      } else {
        this.petrified.set(id, next);
      }
    }
  }

  /**
   * 出牌门控：该玩家此刻能否正常出牌（领出或响应桌面牌）。null = 可正常出牌。
   * 禁打（罚站/诅咒，血压豁免）→ 抽你响应限制 → 宝贝守卫（温柔）。
   * playCards 入口与讲题（硝烟）发动门控共用（2026-10-06 用户确认：讲题本质是硝烟出牌，
   * 硝烟本人被技能影响不允许出牌则讲题不能发动）。
   */
  private playGateBlocked(playerId: string): string | null {
    if (this.isPetrified(playerId)) {
      const sName = this.petrifiedMeta.get(playerId)?.skillName ?? '石化';
      return `【${sName}】被石化，本轮无法行动`;
    }
    if (this.isAsleep(playerId)) return '【眠龙】睡眠中无法出牌';
    if (this.playBanned(playerId)) return this.banReason(playerId);
    // 神阿毛单 Q / 单 K / 单王：被标记跳过下一次响应时，消费前不得通过吃饼/插队/出牌绕过本次跳过（血压保护豁免）
    if (this.tableCombo && this.skipNextResponseIds.has(playerId) && !this.bpProtected(playerId)) {
      const meta = this.skipNextResponseIds.get(playerId);
      return meta?.blockReason ?? `【${meta?.skillName ?? 'AH！NO'}】跳过本次出牌`;
    }
    if (this.tableCombo && this.tableResponderRestrict && playerId !== this.tableResponderRestrict) {
      const d = this.players.find((p) => p.id === this.tableResponderRestrict);
      return `【抽你】本回合只能由 ${d?.name ?? '指定玩家'} 响应`;
    }
    if (this.tableCombo && this.babies.has(playerId) && this.tableOwnerId === this.babyOwnerId) {
      return '【温柔】宝贝本回合不得响应组长的出牌';
    }
    if (
      this.tableCombo &&
      this.tableOwnerId !== playerId &&
      this.roundNoResponseActive.has(playerId) &&
      !this.bpProtected(playerId)
    ) {
      const meta = this.roundNoResponseMeta.get(playerId);
      return meta?.blockReason ?? `【${meta?.skillName ?? '误认'}】本回合出牌后不得继续响应他人的牌`;
    }
    return null;
  }

  /** 禁打拒绝原因文案（按生效的禁打类型与来源元数据） */
  private banReason(playerId: string): string {
    if (this.roundBanned.has(playerId)) {
      const meta = this.roundBannedMeta.get(playerId);
      return meta?.blockReason ?? `【${meta?.skillName ?? '见习'}】本回合罚站，不得出牌`;
    }
    if (this.roundPlayOnlyBan.has(playerId)) {
      const meta = this.roundPlayOnlyBanMeta.get(playerId);
      return meta?.blockReason ?? `【${meta?.skillName ?? '禁出'}】本回合不得出牌`;
    }
    const meta = this.activeBanMeta.get(playerId);
    return meta?.blockReason ?? `【${meta?.skillName ?? '红楼梦'}】本回合不得出牌`;
  }

  /** 可合法响应的组合：基础可管且未被 beforePlay 干跑否决（技能否决后允许过） */
  private legalResponses(playerId: string): Combo[] {
    // 石化（幻·乐山）：被踢两轮，不能响应
    if (this.isPetrified(playerId)) return [];
    // 眠龙（修普诺斯）：睡眠中不得做出任何响应
    if (this.isAsleep(playerId)) return [];
    // 见习（陈正）罚站：不得出牌 → 视为无牌可管（允许过）
    if (this.playBanned(playerId)) return [];
    // 温柔（组长）：宝贝对组长的桌面视为无牌可管（允许过）
    if (this.babies.has(playerId) && this.tableOwnerId === this.babyOwnerId) return [];
    // 误认（吉吉）：以此法获得牌权者，出牌后不得继续响应他人的牌（血压保护豁免）
    if (
      this.tableCombo &&
      this.tableOwnerId !== playerId &&
      this.roundNoResponseActive.has(playerId) &&
      !this.bpProtected(playerId)
    ) {
      return [];
    }
    // 响应限制（抽你）：非指定玩家视为无牌可管（允许过）
    if (this.tableResponderRestrict && playerId !== this.tableResponderRestrict) return [];
    let combos = this.playableOf(playerId, this.tableCombo, this.liu2ExemptFor(playerId));
    // 吐饼（R.F）无牌权限制：响应他人时只有 2/炸弹可直接打出（有牌能管必须出牌判断同口径）；作为房导学员必出时不受限
    if (
      !this.hasSkillsDisabled(playerId) &&
      this.hasRoleFlag(playerId, 'pancake') &&
      this.tableCombo &&
      this.tableOwnerId !== playerId &&
      !this.isActiveDirectorStudent(playerId)
    ) {
      const rev = this.orderReversed();
      const rk = rev ? RANK_3 : RANK_2;
      combos = combos.filter(
        (c) => c.type === 'bomb' || ((c.type === 'single' || c.type === 'pair') && c.rank === rk)
      );
    }
    return this.playableNotVetoed(playerId, combos);
  }

  /** 过滤被 beforePlay 干跑否决的组合（干跑：ask 不挂起、modify 不生效、播报不落） */
  private playableNotVetoed(playerId: string, combos: Combo[]): Combo[] {
    return combos.filter((combo) => {
      for (const entry of this.orderedHooks('beforePlay', playerId)) {
        const r = this.runHook(entry, [{ combo, table: this.tableCombo }], { dryRun: true });
        if (r.vetoed) return false;
      }
      return true;
    });
  }

  /** 误认（吉吉）+ 博识（小花）+ 神阿毛 UNO：记录本轮物理出牌、激活禁响应、清除桌面单王花色与起牌/摸牌临时标记 */
  private recordRoundPlay(playerId: string, combo?: Combo): void {
    this.tableUnoSuit = null;
    this.unoStarterAwaitingOthers = false;
    this.unoDrawnThisTurn = false;
    this.roundPlayedIds.add(playerId);
    if (this.roundNoResponsePendingPlay.has(playerId)) {
      this.roundNoResponseActive.add(playerId);
    }
    if (combo) {
      if (!combo.suitless) {
        for (const c of combo.cards) {
          if (c.id < 0) continue;
          if (yinYangSuit(c) === 1) this.roundPlayedHasYang = true;
          else this.roundPlayedHasYin = true;
        }
      }
      const physRole = this.roles.get(this.players.find((p) => p.id === playerId)?.roleId ?? '');
      // 澜（playedCardsEnterDiscard）打出的牌直接进弃牌堆：实体牌不留桌面，也不计入场上出现过的牌（克制小花【博识】）
      if (physRole?.playedCardsEnterDiscard) {
        for (const c of combo.cards) this.tableRemovedCards.set(c.id, '直入弃牌堆');
      } else if (combo.type !== 'singleJoker' && combo.type !== 'jokerPair') {
        for (const r of combo.resolved) {
          this.roundVisiblePoints.push(pointValue(r.rank));
        }
      }
    }
  }

  /** 新一轮开始前（onRoundStart 之前）重置本轮行为追踪，并将【误认】挂起状态激活到本轮 */
  private resetRoundActivityForNewRound(): void {
    this.roundNormalResponseCountVal = 0;
    this.roundTotalResponseCountVal = 0;
    this.roundNonStandardResponseVal = false;
    this.roundSkillDrawOccurredVal = false;
    this.roundPlayedHasYang = false;
    this.roundPlayedHasYin = false;
    this.zhiRiUsedRound.clear();
    for (const p of this.players) {
      if (!this.hasRoleFlag(p.id, 'tigerZhiRi')) continue;
      const rst = this.roleStates.get(p.id);
      if (rst && typeof rst === 'object') (rst as { zhiRiUsed?: boolean }).zhiRiUsed = false;
    }
    this.roundPlayedIds.clear();
    this.roundSkillUsedIds.clear();
    this.roundVisiblePoints = [];
    this.tableRemovedCards.clear();
    this.guiCaiArmedId = null;
    this.tableUnoSuit = null;
    this.unoStarterAwaitingOthers = false;
    this.unoDrawnThisTurn = false;
    this.skipNextResponseIds.clear();
    this.roundNoResponsePendingPlay = new Set(this.pendingNoResponseAfterPlay);
    this.roundNoResponseMeta = new Map(this.pendingNoResponseMeta);
    this.roundNoResponseActive.clear();
    this.pendingNoResponseAfterPlay.clear();
    this.pendingNoResponseMeta.clear();
  }

  private emit(e: GameEventData): void {
    if (e.type === 'skill:triggered' && 'playerId' in e && typeof e.playerId === 'string') {
      this.roundSkillUsedIds.add(e.playerId);
    }
    this.pendingEvents.push({ seq: this.seq++, ...e });
  }

  private ok(): ActionResult {
    if (this.revealedPool.length > 0 && !this.pendingAsk) throw new Error('翻牌池未清空（角色技能泄漏）');
    // 障目延迟摸牌：动作链收尾时兑现（技能先生效、再摸 1-3；若期间又挂起新询问则留到该询问结算完）
    this.flushZhangMuDraws();
    // 纳什零世【朽绩】：手牌 > 7 张自动弃光重摸 7 张（有询问挂起时延后，防止在选牌询问下清空手牌）
    if (this.phase === 'playing' && !this.pendingAsk) this.flushHandOverSeven();
    // 谋·儒艮【黑脸】：手牌跨过 10 阈值触发红牌判定询问
    if (this.phase === 'playing' && !this.pendingAsk) this.flushHandCrossTen();
    // 老虎【值日】：其他角色技能额外摸牌拦截队列收尾结算（先于【辩才】，代摸成功后不触发目标辩才）
    if (this.phase === 'playing' && !this.pendingAsk) this.flushZhiRiDraws();
    // 谋·小花【辩才】：非摸牌阶段摸牌拦截队列收尾结算
    if (this.phase === 'playing' && !this.pendingAsk) this.flushBianCaiDraws();
    // 小花【辩才】：手牌数变为 3/7 的倍数触发询问
    if (this.phase === 'playing' && !this.pendingAsk) this.flushHandCountChanged();
    // 自定义摸牌（Elm）：动作收尾挂起换牌询问（挂起时事件照常排空广播，逐张答完自动收尾）
    this.startDevSwapAsk(() => {});
    const events = this.pendingEvents;
    this.pendingEvents = [];
    return { ok: true, events, suspended: !!this.pendingAsk, pendingAsk: this.pendingAsk?.ask };
  }

  /** 挂起：不排空事件（全部留到最终恢复后一起广播，保证顺序） */
  private suspendedOk(): ActionResult {
    return { ok: true, events: [], suspended: true, pendingAsk: this.pendingAsk?.ask };
  }

  private beatFailReason(combo: Combo, finishSpecial = false): string {
    if (finishSpecial) return this.orderReversed() ? '不能以单 3/对 3 打完手牌（倒序禁止收尾）' : '不能以单 2/对 2 打完手牌';
    const rev = this.orderReversed();
    const t = this.tableCombo!;
    if (t.type === 'gap') return '只有炸弹能压（翻面接出的牌型）';
    if (t.type === 'singleJoker') return '只有炸弹能压住王（橐驼诅咒：单王点数无穷）';
    if (t.type === 'jokerPair') return '只有炸弹能压住对王（橐驼诅咒：对王压一切对子）';
    if (t.type === 'bomb') {
      if (combo.type !== 'bomb') return '只有炸弹能压住炸弹';
      return rev ? '炸弹张数或点数不够大（倒序同张数比点相反）' : '炸弹张数或点数不够大';
    }
    if (combo.type === 'single' || combo.type === 'pair') {
      if (t.rank === (rev ? RANK_3 : RANK_2)) return rev ? '只有炸弹能压住 3' : '只有炸弹能压住 2';
      return rev ? '必须恰好小一级（只有 3 可以无视）' : '必须恰好大一级（只有 2 可以无视）';
    }
    if (combo.length !== t.length) return '牌型长度必须相同';
    if (combo.rank <= t.rank) return rev ? '接牌最高点必须比上家更高（倒序）' : '起点必须比上家更大';
    return '接牌的起点必须落在上家牌型的点数范围内';
  }
}

const fail = (reason: string): ActionResult => ({ ok: false, reason });
