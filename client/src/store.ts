// 全局状态（zustand）：屏幕路由 + 房间状态 + 快照 + 本地手牌选择 + 播报。
// 服务端全权：所有动作都只是发 socket 事件，界面渲染服务端广播的状态。
import { create } from 'zustand';
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  cardColor,
  classifyYinLinDuBigPlay,
  defaultRules,
  getRole,
  isBigPlayCombo,
  isJoker,
  shouldPlayYinLinDuHuiYouVfx,
  type AdminDeletePlayerAck,
  type AdminGrantAllPointsAck,
  type AdminListPlayersAck,
  type AdminPlayerOpAck,
  type AdminPlayerRow,
  type AuthKickedEvent,
  type AuthLoginAck,
  type AuthLoginPayload,
  type AuthRenameAck,
  type BpMatchSaveAck,
  type BpMatchSavePayload,
  type BpOnlineRoomState,
  type BpRoomActionPayload,
  type BpRoomCreateAck,
  type BpRoomNextGamePayload,
  type BpRoomSetProxyPayload,
  type BpRoomSetResultPayload,
  type BpRoomUpdateSeatsPayload,
  type Card,
  type Combo,
  type GachaBroadcastEvent,
  type GachaChestAck,
  type GachaPullAck,
  type GameRecord,
  type GameSnapshot,
  type PlayerProfile,
  type RoomMode,
  type RoomState,
  type ScoreDeleteAck,
  type ScoreListAck,
  type SessionRecord,
  type ShopActionAck,
  type SkillAsk,
  type SkillUsePayload,
  type StatsDeleteAck,
  type StatsDeletePayload,
  type StatsModeFilter,
  type StatsSummaryAck,
} from '@gdys/shared';
import { loadAllRolesClient } from '@gdys/shared/roles/loader.client';
import { emitAck, getSocket } from './socket';
import { LS_AUTH, LS_IDENTITY, LS_NAME, STR } from './strings';
import { flyDrawCards, sweepTableCards } from './utils/flyCard';
import { loadSkins, pruneUnownedSkins, resolvePlayerSkinId } from './skins';
import {
  FENG_YE_CI_CONFIG,
  FENG_YE_CI_SKIN_ID,
  isFengYeCiSkin,
  loadWushuangSerial,
  type FengYeCiForm,
} from './skinConfigs/doggieFengYeCi';
import { MU_YUN_YAO_CONFIG, isMuYunYaoSkin } from './skinConfigs/juyuanMuYunYao';
import type { MuYunYaoVfxPayload } from './components/MuYunYaoCanvas';
import { YIN_LIN_DU_CONFIG, YIN_LIN_DU_SKIN_ID, isYinLinDuSkin } from './skinConfigs/fishyYinLinDu';
import type { YinLinDuVfxPayload } from './components/YinLinDuCanvas';
import { getSeasonSkinById } from './skinConfigs/seasonSkins';
import {
  resolveDunhuangSkillFx,
  type DunhuangFxTriggerPayload,
} from './components/DunhuangFxPrimitives';

export type Screen = 'lobby' | 'room' | 'game' | 'scoreboard' | 'bp';

export type HandSortMode = 'rank' | 'suit' | 'color';

/** 默认排序：点数升序、王最后、同点数按花色 */
function sortByRank(cards: readonly Card[]): Card[] {
  return [...cards].sort((a, b) => {
    if (isJoker(a) !== isJoker(b)) return isJoker(a) ? 1 : -1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.suit - b.suit;
  });
}

function sortBySuit(cards: readonly Card[]): Card[] {
  return [...cards].sort((a, b) => {
    if (isJoker(a) !== isJoker(b)) return isJoker(a) ? 1 : -1;
    if (a.suit !== b.suit) return a.suit - b.suit;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return 0;
  });
}

function sortByColor(cards: readonly Card[]): Card[] {
  return [...cards].sort((a, b) => {
    const ca = cardColor(a) === 'red' ? 0 : 1;
    const cb = cardColor(b) === 'red' ? 0 : 1;
    if (ca !== cb) return ca - cb;
    if (isJoker(a) !== isJoker(b)) return isJoker(a) ? 1 : -1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.suit - b.suit;
  });
}

const SORT_FNS: Record<HandSortMode, (cards: readonly Card[]) => Card[]> = {
  rank: sortByRank,
  suit: sortBySuit,
  color: sortByColor,
};

function orderKey(playerId: string): string {
  return `gdys-handorder-${playerId}`;
}

function loadOrder(playerId: string): number[] | null {
  if (!playerId) return null;
  try {
    const raw = localStorage.getItem(orderKey(playerId));
    if (!raw) return null;
    const v = JSON.parse(raw) as unknown;
    if (Array.isArray(v) && v.every((x) => typeof x === 'number')) return v as number[];
  } catch {
    /* 忽略损坏数据 */
  }
  return null;
}

export interface RejoinIdentity {
  roomId: string;
  playerId: string;
  secret: string;
}

export interface BpRoomIdentity {
  bpRoomId: string;
  memberId: string;
  secret: string;
}

export interface ToastItem {
  id: number;
  kind: 'info' | 'skill' | 'error';
  text: string;
}

/** 从【暂信】/【晋升】文案「X」中解析声明点数（3..15） */
function parseDeclaredRankFromText(text?: string): number | undefined {
  if (!text) return undefined;
  const m = text.match(/「([^」]+)」/);
  if (!m?.[1]) return undefined;
  const map: Record<string, number> = {
    '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
    J: 11, Q: 12, K: 13, A: 14, '2': 15,
  };
  return map[m[1]];
}

/** 标准化战局技能播报条目：[玩家名] 发动 [技能名]（对 [目标]）：简短效果结果 */
export interface SkillFeedItem {
  id: number;
  actor: string;
  skill: string;
  target?: string;
  effect: string;
  formatted: string;
}

export interface SavedAuth {
  playerId: string;
  passcode?: string;
}

export type AuthPendingAction =
  | { kind: 'register'; playerId: string }
  | { kind: 'passcode'; playerId: string; nickname: string }
  | { kind: 'takeover'; playerId: string; nickname: string; passcode?: string };

interface AppStore {
  screen: Screen;
  connected: boolean;
  authProfile: PlayerProfile | null;
  authChecking: boolean;
  authKickedMessage: string | null;
  authPendingAction: AuthPendingAction | null;
  gachaBroadcast: GachaBroadcastEvent | null;
  playerName: string;
  identity: RejoinIdentity | null;
  room: RoomState | null;
  snap: GameSnapshot | null;
  myId: string;
  selectedCardIds: number[];
  toasts: ToastItem[];
  records: GameRecord[] | null;
  sessions: SessionRecord[] | null;
  /** 桌面上当前这手牌是谁出的（出牌气泡用） */
  tablePlayerId: string | null;
  /** 最近谁过了（气泡用，值为过牌时间戳） */
  passedAt: Record<string, number>;
  /** 本轮全部出牌按时间序（中央暂存区 + 出牌记录条共用；轮末统一弃置时清空） */
  roundPlayLog: { playerId: string; combo: Combo }[];
  /** 最近一次有牌落桌的时间戳（技能询问延迟出现用：先看牌，再决定发不发动） */
  lastPlayAt: number;
  /** 本轮判定翻出的牌（中央暂存区保留到回合结束，回合结束统一弃置） */
  judgedCards: Card[];
  /** 明置桌旁的边牌（再问补打等，随当前一手牌一起弃置） */
  tableSideCards: Card[];
  /** 弃牌暂存区（本回合公开弃置的牌，谁弃的、弃了什么全场可见；轮末进弃牌堆） */
  stagedDiscards: { playerId: string; cards: Card[] }[];
  /** 服务端发给我的技能询问（完整载荷，弹窗用） */
  skillAsk: SkillAsk | null;
  /** 场上公开亮出的判定/展示牌（来自 cards:revealed 事件流；source='deck' 走零剧透实体翻牌演出） */
  revealed: {
    cards: Card[];
    purpose: string;
    source: 'deck' | 'hand';
    actorId?: string;
    actorName?: string;
    cardOwners?: { playerId: string; playerName: string; badge?: string }[];
  } | null;
  /** 判定/亮牌翻开方式：'manual' = 点中央牌堆顶逐张翻牌；'auto' = 自动逐张翻开（持久化 localStorage） */
  revealMode: 'manual' | 'auto';
  /** 当前公开展示区已翻开亮面的张数（严格只增不泄总数） */
  revealFlippedCount: number;
  /** 是否正处于牌堆翻牌演出冻结期（未翻完前冻结快照/牌堆数/结算后果，零剧透） */
  revealStaging: boolean;
  /** 是否正处于摸牌飞牌期间（为 true 时暂停技能倒计时） */
  drawBusy: boolean;
  /** 队列化展示的当前单条技能播报（不重叠遮挡，每条约 0.65–0.85s 利落切换） */
  activeSkillToast: SkillFeedItem | null;
  /** 标准化战局技能日志（最近 30 条） */
  skillLog: SkillFeedItem[];
  /** 技能发动者座位高亮时间戳（playerId -> ms） */
  skillActorAt: Record<string, number>;
  /** 技能指向受击/受影响目标座位脉冲（playerId -> { at, tone }） */
  skillHitAt: Record<string, { at: number; tone: 'harm' | 'buff' }>;
  /** 我的手牌显示顺序（cardId 数组；null = 默认排序）。按玩家持久化到 localStorage */
  handOrder: number[] | null;
  /** handOrder 所属的 playerId（换房间自动重载） */
  handOrderFor: string;
  /** 整理手牌模式（点两张牌交换位置） */
  organize: boolean;
  /** 自动过牌：轮到我且手里管不上时，延迟 1-2 秒自动过（持久化 localStorage `gdys.autoPass`） */
  autoPass: boolean;
  /** 信徒自动过牌：默认开启，开启时信徒接不上桌面牌直接自动过且不切换视角 */
  believerAutoPass: boolean;
  /** 新摸入我手牌的牌 id（入场动画标记；只增不删，跨局清空——每局牌 id 重新编号） */
  enteredCardIds: number[];
  /** 刚摸进我手牌、还没打出去的牌 id（手牌高亮：新版摸牌太快看不清哪些是新加的，2026-12-07 用户反馈） */
  freshCardIds: number[];
  /** 回合序号（turn:started 事件自增）：同一玩家连续两轮持牌权时驱动倒计时重置 */
  turnSeq: number;
  /** 最近谁摸了牌（值为摸牌时间戳，座位手牌数 pop 动画用） */
  drawnAt: Record<string, number>;
  /** 诅咒本回合生效的玩家 id（地坛）：其余被诅咒者是下一轮生效（半透明标） */
  curseActiveIds: string[];
  /** 诅咒基线所属的起牌者：turn:started 置空，下一次快照按当前 cursedPlayerIds 重取基线 */
  curseBaselineLeader: string;
  /** 顶部大事件横幅（终局/淘汰，2.6s 自消） */
  banner: { kind: 'win' | 'draw' | 'eliminated' | 'skill'; text: string } | null;
  /** FMVP 皮肤大牌/技能全屏微特效 */
  skinVfx: {
    id: number;
    kind: 'bigPlay' | 'skill' | 'summon';
    intensity: 'normal' | 'epic';
    label: string;
    sub?: string;
    reversed?: boolean;
  } | null;
  /** 钢蛋【染红】足球黄牌 / 两黄变一红裁判举牌特效 */
  footballCardVfx: { id: number; kind: 'yellow' | 'red' | 'clear'; text: string } | null;
  /** 修勾《枫夜辞》局内双形态状态机（playerId -> 'A' | 'B'，开局默认 'A'） */
  doggieForms: Record<string, FengYeCiForm>;
  /** 手动切换形态 5 秒防刷屏冷却截止时间（ms） */
  doggieFormCooldownUntil: number;
  /** 技能/变身动画期间禁止手动切形态（ms） */
  doggieFormAnimLockUntil: number;
  /** 修勾《枫夜辞》局内专属技能与双形态大牌特效触发信号 */
  fengYeCiVfx: {
    id: number;
    actorId: string;
    skill: 'da-yi' | 'kuang-fei' | 'big-play';
    form: FengYeCiForm;
    intensity?: 'normal' | 'epic';
  } | null;
  /** 修勾《枫夜辞》BP 锁定 / 开局 1.5 秒入场横幅 */
  fengYeCiBanner: { id: number; playerName: string; serial: string } | null;
  /** 巨渊《牧云谣》局内专属技能特效触发信号（5 状态 / 三处云朵小羊交互） */
  muYunYaoVfx: MuYunYaoVfxPayload | null;
  /** 巨渊《牧云谣》BP 锁定 / 开局绘本翻开登场横幅 */
  muYunYaoBanner: { id: number; playerName: string } | null;
  /** 海棠《银鳞渡》局内专属技能与大牌特效触发信号 */
  yinLinDuVfx: YinLinDuVfxPayload | null;
  /** 海棠《银鳞渡》BP 锁定 / 开局水墨展开登场横幅 */
  yinLinDuBanner: { id: number; playerName: string } | null;
  /** 敦煌壁画赛季皮肤 4 大通用特效原语触发信号 */
  dunhuangFx: DunhuangFxTriggerPayload | null;
  /** 最近淘汰时间戳（座位抖动动画用） */
  eliminatedAt: Record<string, number>;
  /** 石化入场/碎裂动画状态（playerId -> { phase, at }） */
  petrifyAnim: Record<string, { phase: 'enter' | 'shatter'; at: number }>;
  /** 永久失技时间戳（用于前端反馈） */
  skillsLostAt: Record<string, number>;
  /** 端庄（轴承）翻面：选中的翻面牌 id（须是当前桌面一手牌中的牌；快照桌面变化自动清空） */
  flippedCardId: number | null;
  /** 窃笑（轴承）/ 保密（房导）：私密查看到的手牌弹窗队列（服务端 skill:peek 定向发我，支持多人同时看） */
  peekedHands: { targetId: string; cards: Card[]; sourceSkillName?: string }[];
  /** 公主【大风】拖拽分牌：已经拖给谁的牌（一次性交互状态，不进快照） */
  giveGiven: { cardId: number; playerId: string }[];
  /** 直接在手牌区选中的技能用牌（pickCards/cutIn/selfFollow/proxyPlay，新询问自动清空） */
  askPickedIds: number[];
  /** 直接在座位/面板分配的数量（星劫水题/秋小姐共舞，新询问自动清空） */
  askAlloc: Record<string, number>;
  /** 党委【博学】拖牌/点选换牌映射（cardId -> targetPlayerId，新询问自动清空） */
  askExchange: Record<number, string>;
  /** 附带 optionCardIds 预览的 suit/choice 询问当前预选选项（如老虎【司洁】【值日】点花色抬起手牌再点确定） */
  askPreviewOption: string | null;

  // 生命周期
  init(): void;
  loginWithId(payload: AuthLoginPayload): Promise<{ ok: boolean; status?: AuthLoginAck['status']; error?: string }>;
  clearAuthPending(): void;
  logoutAccount(): Promise<void>;
  renameAccount(nickname: string): Promise<{ ok: boolean; error?: string }>;
  buySkin(skinId: string): Promise<{ ok: boolean; error?: string }>;
  exchangeSkin(skinId: string): Promise<{ ok: boolean; error?: string }>;
  pullGacha(count: 1 | 10): Promise<{ ok: boolean; data?: GachaPullAck; error?: string }>;
  claimGachaChest(): Promise<{ ok: boolean; data?: GachaChestAck; error?: string }>;
  dismissGachaBroadcast(): void;
  adminListPlayers(): Promise<AdminPlayerRow[] | null>;
  adminGrantSkin(playerId: string, skinId: string): Promise<AdminPlayerRow | null>;
  adminRevokeSkin(playerId: string, skinId: string): Promise<AdminPlayerRow | null>;
  adminAdjustBalance(playerId: string, pointsDelta?: number, tokensDelta?: number): Promise<AdminPlayerRow | null>;
  adminGrantAllPoints(pointsDelta: number): Promise<AdminGrantAllPointsAck | null>;
  adminDeletePlayer(playerId: string): Promise<boolean>;
  toast(kind: ToastItem['kind'], text: string): void;
  dismissToast(id: number): void;
  dismissSkillToast(): void;
  dismissBanner(): void;
  clearSkinVfx(): void;
  clearFengYeCiVfx(id?: number): void;
  clearFengYeCiBanner(): void;
  clearMuYunYaoVfx(id?: number): void;
  clearMuYunYaoBanner(): void;
  clearYinLinDuVfx(id?: number): void;
  clearYinLinDuBanner(): void;
  clearDunhuangFx(id?: number): void;
  toggleMyDoggieForm(): boolean;
  setScreen(screen: Screen): void;

  // 大厅/房间
  createRoom(mode?: RoomMode): Promise<boolean>;
  joinRoom(code: string): Promise<boolean>;
  leaveRoom(): void;
  setRoomMode(mode: RoomMode): Promise<void>;
  selectRole(roleId: string, targetPlayerId?: string): Promise<void>;
  bpBan(roleId: string): Promise<void>;
  bpPick(roleId: string): Promise<void>;
  setReady(ready: boolean): Promise<void>;
  startGame(): Promise<void>;
  rematch(): Promise<void>;
  addBot(): Promise<void>;
  removeBot(playerId: string): Promise<void>;
  setDevDraw(enabled: boolean): Promise<void>;
  syncRoleSkin(skinId: string, opts?: { serial?: string; form?: FengYeCiForm }): void;
  fetchScores(): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
  clearSessions(): Promise<void>;
  fetchStatsSummary(mode: StatsModeFilter): Promise<StatsSummaryAck | null>;
  deleteStatsMatches(payload: StatsDeletePayload): Promise<number | null>;
  /** 纯 BP 模拟器：保存本局结果（写云端 + 本地备份） */
  saveBpMatch(payload: BpMatchSavePayload): Promise<BpMatchSaveAck | null>;

  /** 纯 BP 联机房间 */
  bpRoomIdentity: BpRoomIdentity | null;
  bpRoom: BpOnlineRoomState | null;
  bpMyMemberId: string;
  pendingBpRoomCode: string;
  clearPendingBpRoomCode(): void;
  bpRoomCreate(seatNames?: string[]): Promise<boolean>;
  bpRoomJoin(bpRoomId: string): Promise<boolean>;
  bpRoomLeave(): Promise<void>;
  bpRoomClaimSeat(seatId: string | null, targetMemberId?: string): Promise<void>;
  bpRoomSetProxy(payload: BpRoomSetProxyPayload): Promise<void>;
  bpRoomUpdateSeats(op: BpRoomUpdateSeatsPayload['op']): Promise<void>;
  bpRoomAction(payload: BpRoomActionPayload): Promise<void>;
  bpRoomSetResult(payload: BpRoomSetResultPayload): Promise<void>;
  bpRoomSaveGame(): Promise<BpMatchSaveAck | null>;
  bpRoomNextGame(orderMode?: BpRoomNextGamePayload['orderMode']): Promise<void>;
  bpRoomClose(): Promise<void>;

  // 出牌
  toggleSelect(cardId: number): void;
  clearSelection(): void;
  toggleFlipSelect(cardId: number): void;
  /** 出牌；declared = 暂信（巨渊）：把其中一张盖下并声明点数 */
  play(declared?: { cardId: number; rank: number }): Promise<void>;
  pass(): Promise<void>;
  closePeek(): void;

  // 技能
  useSkillAction(skillId: string): Promise<void>;
  answerSkill(answer: SkillUsePayload): Promise<void>;
  /** 公主【大风】：把一张牌拖给某个玩家（满 3 张自动提交，带 0.6s 撤销窗口） */
  giveDrop(cardId: number, playerId: string): void;
  giveUndo(): void;
  giveReset(): void;
  toggleAskPick(cardId: number, max?: number): void;
  clearAskPick(): void;
  allocStep(playerId: string, delta: 1 | -1, total: number): void;
  allocEven(targets: readonly string[], total: number): void;
  setAskExchange(cardId: number, playerId: string | null): void;
  setAskPreviewOption(option: string | null): void;
  askUiReset(): void;

  // 手牌整理
  toggleOrganize(): void;
  /** 自动过牌开关（写 localStorage，跨局保持） */
  toggleAutoPass(): void;
  toggleBelieverAutoPass(): void;
  /** 切换判定/亮牌翻开方式（点牌堆顶逐张翻牌 / 自动逐张翻开） */
  toggleRevealMode(): void;
  /** 点牌堆顶（或自动模式步进）翻开下一张公开/判定牌 */
  flipNextRevealed(): void;
  /** 一键翻开当前剩余全部公开/判定牌 */
  flipAllRevealed(): void;
  sortHand(mode: HandSortMode): void;
  swapHand(aId: number, bId: number): void;

  // 服务端广播落地
  applyRoom(room: RoomState): void;
  applySnapshot(snap: GameSnapshot): void;
  applyEvent(e: { type: string } & Record<string, unknown>): void;
}

let toastSeq = 0;
let initialized = false;
let syncingRoom = false;

/** 拖拽分牌一次给的张数（公主【大风】固定 3 张） */
const GIVE_SLOTS = 3;
/** 满 3 张后的撤销窗口：拖错最后一张还能收手，超时才真发出去 */
const GIVE_COMMIT_MS = 600;
let giveTimer: ReturnType<typeof setTimeout> | null = null;
function stopGiveTimer(): void {
  if (giveTimer) {
    clearTimeout(giveTimer);
    giveTimer = null;
  }
}

/** 手牌上限（与引擎 checkHandLimit 同口径：无上限 ∞ → 自定义上限如耿子 30 → 贪婪 30 → 两倍 40 → 默认 20） */
export function handLimitOf(roleId: string): number {
  const role = getRole(roleId);
  if (role?.noHandLimit) return Number.POSITIVE_INFINITY;
  if (role?.handLimit !== undefined) return role.handLimit;
  if (role?.greedy) return 30;
  if (role?.doubleSupply) return defaultRules.hand.limit * 2;
  return defaultRules.hand.limit;
}

/** 手牌上限展示文本（无上限显示 ∞） */
export function handLimitLabel(roleId: string): string {
  const limit = handLimitOf(roleId);
  return Number.isFinite(limit) ? String(limit) : '∞';
}

/** 公开翻牌展示区的延迟清除定时器 */
let revealClearTimer: ReturnType<typeof setTimeout> | null = null;
/** 最近一次翻牌事件的时间戳（用于合并同一动作内循环 revealTop 产生的连续事件） */
let lastRevealAt = 0;

/**
 * 实体桌面零剧透翻牌演出冻结层：
 * 当 source === 'deck' 的判定/翻牌到来时，服务端会按序发 cards:revealed → 后果事件 → game:snapshot → game:skill-ask。
 * 在玩家点击牌堆顶把牌一张张翻完之前，暂存后续快照/事件/询问，绝不提前暴露总张数、牌堆降幅、淘汰、石化、黄牌或摸牌结果。
 */
let revealStageActive = false;
let replayingStagedEvents = false;
let stagedSnap: GameSnapshot | null = null;
let stagedAsk: SkillAsk | null = null;
let stagedEvents: ({ type: string } & Record<string, unknown>)[] = [];
let revealCommitTimer: ReturnType<typeof setTimeout> | null = null;
let stagedAskGuardTimer: ReturnType<typeof setTimeout> | null = null;

function clearRevealStageTimers() {
  if (revealCommitTimer) {
    clearTimeout(revealCommitTimer);
    revealCommitTimer = null;
  }
  if (stagedAskGuardTimer) {
    clearTimeout(stagedAskGuardTimer);
    stagedAskGuardTimer = null;
  }
}

function resetRevealStageHard() {
  clearRevealStageTimers();
  cancelRevealClear();
  revealStageActive = false;
  stagedSnap = null;
  stagedAsk = null;
  stagedEvents = [];
}

/** 结束本次牌堆翻牌冻结期：原子回放暂存事件、落地最新权威快照并放行挂起询问 */
function commitRevealStage(forceFlipAll: boolean) {
  clearRevealStageTimers();
  if (!revealStageActive) return;
  revealStageActive = false;
  const snapToApply = stagedSnap;
  const askToApply = stagedAsk;
  const eventsToReplay = stagedEvents;
  stagedSnap = null;
  stagedAsk = null;
  stagedEvents = [];

  const curRev = useStore.getState().revealed;
  if (forceFlipAll && curRev && useStore.getState().revealFlippedCount < curRev.cards.length) {
    useStore.setState({ revealFlippedCount: curRev.cards.length, revealStaging: false });
  } else {
    useStore.setState({ revealStaging: false });
  }

  replayingStagedEvents = true;
  try {
    for (const ev of eventsToReplay) {
      useStore.getState().applyEvent(ev);
    }
  } finally {
    replayingStagedEvents = false;
  }

  if (snapToApply) {
    useStore.getState().applySnapshot(snapToApply);
  }
  if (askToApply) {
    const st = useStore.getState();
    if (st.skillAsk?.askId !== askToApply.askId) {
      st.askUiReset();
    }
    useStore.setState({ skillAsk: askToApply });
  }

  if (useStore.getState().revealed) {
    scheduleRevealClearAfterFlipped(2800);
  }
}

function readRevealMode(): 'manual' | 'auto' {
  try {
    return localStorage.getItem('gdys.revealMode') === 'auto' ? 'auto' : 'manual';
  } catch {
    return 'manual';
  }
}

/** 判断本次从牌堆顶翻牌是否应由本端玩家亲自手动翻开（仅翻牌者本人或其信徒才手动点牌堆，旁观/他人翻牌自动逐张播放） */
export function isLocalPlayerRevealer(
  revealed: { actorId?: string; cardOwners?: { playerId: string }[] } | null | undefined,
  myId: string,
  players?: readonly { id: string; believer?: { ownerId: string } }[],
): boolean {
  if (!revealed || !myId) return false;
  const mine = new Set<string>([myId]);
  if (players) {
    for (const p of players) {
      if (p.believer?.ownerId === myId) mine.add(p.id);
    }
  }
  if (revealed.cardOwners && revealed.cardOwners.length > 0) {
    return revealed.cardOwners.some((o) => mine.has(o.playerId));
  }
  return !!revealed.actorId && mine.has(revealed.actorId);
}

function scheduleRevealClearAfterFlipped(holdMs = 2800) {
  cancelRevealClear();
  revealClearTimer = setTimeout(() => {
    revealClearTimer = null;
    if (revealStageActive) return;
    if ((useStore.getState().snap?.revealed.length ?? 0) === 0) {
      useStore.setState({ revealed: null, revealFlippedCount: 0, revealStaging: false });
    }
  }, holdMs);
}

function scheduleRevealClear(totalCards: number) {
  if (totalCards <= 0 || revealClearTimer !== null || revealStageActive) return;
  revealClearTimer = setTimeout(() => {
    revealClearTimer = null;
    if (revealStageActive) return;
    if ((useStore.getState().snap?.revealed.length ?? 0) === 0) {
      useStore.setState({ revealed: null, revealFlippedCount: 0, revealStaging: false });
    }
  }, 2800);
}

function cancelRevealClear() {
  if (revealClearTimer) {
    clearTimeout(revealClearTimer);
    revealClearTimer = null;
  }
}

/** 如痴（呓述者）瞬间收轮的桌面视觉缓冲定时器 */
let ruChiClearTimer: ReturnType<typeof setTimeout> | null = null;

function cancelRuChiClear() {
  if (ruChiClearTimer) {
    clearTimeout(ruChiClearTimer);
    ruChiClearTimer = null;
  }
}

/** 别人摸牌 toast 的延迟缓冲：轮末摸牌的「摸了 N 张」与 round:ended 的「继续出」重复，
 *  延迟 80ms 播出，round:ended 到达时撤销（事件批量顺序：cards:drawn 在前、round:ended 在后） */
let pendingDrawnToast: { playerId: string; timer: ReturnType<typeof setTimeout> } | null = null;

function cancelDrawnToast() {
  if (pendingDrawnToast) {
    clearTimeout(pendingDrawnToast.timer);
    pendingDrawnToast = null;
  }
}

const LS_BP_ROOM_IDENTITY = 'gdys.bpRoom.identity';

function loadBpRoomIdentity(): BpRoomIdentity | null {
  try {
    const raw = localStorage.getItem(LS_BP_ROOM_IDENTITY);
    if (!raw) return null;
    const v = JSON.parse(raw) as BpRoomIdentity;
    if (v && typeof v.bpRoomId === 'string' && typeof v.memberId === 'string' && typeof v.secret === 'string') return v;
  } catch {
    /* 忽略损坏数据 */
  }
  return null;
}

function readUrlBpRoomCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    const q = new URLSearchParams(window.location.search).get('bpRoom');
    return q ? q.trim().toUpperCase() : '';
  } catch {
    return '';
  }
}

function loadSavedAuth(): SavedAuth | null {
  try {
    const raw = localStorage.getItem(LS_AUTH);
    if (!raw) return null;
    const v = JSON.parse(raw) as SavedAuth;
    if (v && typeof v.playerId === 'string' && v.playerId.trim()) {
      return {
        playerId: v.playerId.trim(),
        ...(typeof v.passcode === 'string' && v.passcode ? { passcode: v.passcode } : {}),
      };
    }
  } catch {
    /* 忽略损坏数据 */
  }
  return null;
}

function saveAuth(auth: SavedAuth): void {
  try {
    localStorage.setItem(LS_AUTH, JSON.stringify(auth));
  } catch {
    /* 忽略写存储失败 */
  }
}

function clearSavedAuth(): void {
  try {
    localStorage.removeItem(LS_AUTH);
  } catch {
    /* 忽略 */
  }
}

function loadIdentity(): RejoinIdentity | null {
  try {
    const raw = localStorage.getItem(LS_IDENTITY);
    if (!raw) return null;
    const v = JSON.parse(raw) as RejoinIdentity;
    if (v && typeof v.roomId === 'string' && typeof v.playerId === 'string' && typeof v.secret === 'string') return v;
  } catch {
    /* 忽略损坏数据 */
  }
  return null;
}

/** 技能触发队列节奏参数（方便后续微调停留时间） */
export const SKILL_TOAST_TIMING = {
  shortMs: 650,
  normalMs: 750,
  longMs: 880,
} as const;

let skillToastSeq = 0;
let skillToastQueue: SkillFeedItem[] = [];
let skillToastTimer: ReturnType<typeof setTimeout> | null = null;
let drawBusyTimer: ReturnType<typeof setTimeout> | null = null;

function clearSkillToastQueue() {
  if (skillToastTimer) {
    clearTimeout(skillToastTimer);
    skillToastTimer = null;
  }
  skillToastQueue = [];
}

function showNextSkillToast() {
  if (skillToastTimer) {
    clearTimeout(skillToastTimer);
    skillToastTimer = null;
  }
  const next = skillToastQueue.shift() ?? null;
  useStore.setState({ activeSkillToast: next });
  if (!next) return;
  const len = next.effect.length;
  const dur =
    len <= 14 ? SKILL_TOAST_TIMING.shortMs : len <= 28 ? SKILL_TOAST_TIMING.normalMs : SKILL_TOAST_TIMING.longMs;
  skillToastTimer = setTimeout(() => {
    skillToastTimer = null;
    showNextSkillToast();
  }, dur);
}

function enqueueSkillToast(item: SkillFeedItem) {
  useStore.setState((s) => ({ skillLog: [...s.skillLog.slice(-29), item] }));
  if (!useStore.getState().activeSkillToast && !skillToastTimer) {
    skillToastQueue.push(item);
    showNextSkillToast();
  } else {
    skillToastQueue.push(item);
  }
}

function markDrawBusy(durationMs: number) {
  if (drawBusyTimer) clearTimeout(drawBusyTimer);
  useStore.setState({ drawBusy: true });
  drawBusyTimer = setTimeout(() => {
    drawBusyTimer = null;
    useStore.setState({ drawBusy: false });
  }, durationMs);
}

function clearDrawBusy() {
  if (drawBusyTimer) {
    clearTimeout(drawBusyTimer);
    drawBusyTimer = null;
  }
  useStore.setState({ drawBusy: false });
}

const HARM_RE = /弃|摸|禁|石化|诅咒|红楼梦|警告|黄牌|红牌|淘汰|踢|失技|罚|扣|抽走|受限|封/;

/** 战局技能日志标准化：[玩家名] 发动 [技能名]（对 [目标]）：简短效果结果 */
function buildSkillFeed(
  actorId: string,
  actorName: string,
  skillName: string,
  rawText: string,
  players: readonly { id: string; name: string }[],
): { item: SkillFeedItem; targetIds: string[]; tone: 'harm' | 'buff' } {
  let displaySkill = skillName;
  let body = rawText.trim();
  const exactPrefix = `【${skillName}】`;
  if (body.startsWith(exactPrefix)) {
    body = body.slice(exactPrefix.length).trim();
  } else {
    const subMatch = /^【([^】]+)】(.*)$/.exec(body);
    if (subMatch) {
      displaySkill = subMatch[1]!.trim();
      body = subMatch[2]!.trim();
    }
  }
  // 去掉开头的冗余冒号/分隔符及重复发动者名
  body = body.replace(/^[:：·\-\s]+/, '').trim();
  if (actorName && body.startsWith(actorName)) {
    const rest = body.slice(actorName.length).replace(/^[\s的]+/, '').trim();
    if (rest.length > 0) body = rest;
  }

  // 按名字长度降序匹配受影响的目标玩家（避免短名误伤长名）
  const others = players
    .filter((p) => p.id !== actorId && p.name.trim().length > 0)
    .sort((a, b) => b.name.length - a.name.length);
  const matched: { id: string; name: string }[] = [];
  for (const p of others) {
    if (body.includes(p.name)) {
      matched.push(p);
    }
  }
  const targetIds = matched.map((m) => m.id);
  const targetLabel =
    matched.length === 1
      ? matched[0]!.name
      : matched.length > 1
        ? matched.slice(0, 2).map((m) => m.name).join('、') + (matched.length > 2 ? '等' : '')
        : undefined;

  const effect = body || '生效';
  const formatted = targetLabel
    ? `${actorName} 发动【${displaySkill}】（对 ${targetLabel}）：${effect}`
    : `${actorName} 发动【${displaySkill}】：${effect}`;
  const tone: 'harm' | 'buff' = HARM_RE.test(effect) ? 'harm' : 'buff';
  return {
    item: {
      id: ++skillToastSeq,
      actor: actorName,
      skill: displaySkill,
      target: targetLabel,
      effect,
      formatted,
    },
    targetIds,
    tone,
  };
}

/** 判断两手 Combo 是否指向同一手桌面牌（按实体牌 id 交集/完全一致判断；若新桌面实体牌已被密贱等抽空则视作同手） */
function comboMatchesTable(entry: Combo, table: Combo): boolean {
  if (table.cards.length === 0) return true;
  if (entry.cards.length === 0) return false;
  if (entry.cards.length !== table.cards.length) return false;
  const ids = new Set(table.cards.map((c) => c.id));
  return entry.cards.every((c) => ids.has(c.id));
}

function comboOverlapsTable(entry: Combo, table: Combo): boolean {
  if (entry.cards.length === 0 || table.cards.length === 0) return false;
  const ids = new Set(table.cards.map((c) => c.id));
  return entry.cards.some((c) => ids.has(c.id));
}

/**
 * 以服务端快照为准对齐客户端本轮桌面记录（roundPlayLog / judgedCards / tablePlayerId）：
 * 1. 新回合开始（roundSeq 递增）或桌面已清空（snap.table === null）时，无条件清掉上一轮残留牌（修复雪灾巨石夺权、约等收回起牌手、重连等导致旧牌复现）；
 * 2. 同回合桌面回退到上一手（煞蔱约等收回压牌手）时，截断被收回的末条记录；
 * 3. 同回合最新一手被替换或重解析（澜猜想/密贱/洄游）时，同步最新牌面。
 */
function reconcileTableLog(
  prevSnap: GameSnapshot | null,
  nextSnap: GameSnapshot,
  curLog: { playerId: string; combo: Combo }[],
  curJudged: Card[],
  curTablePlayerId: string | null,
  ruChiPending: boolean,
): {
  roundPlayLog: { playerId: string; combo: Combo }[];
  judgedCards: Card[];
  tablePlayerId: string | null;
  swept: boolean;
} {
  const isNewRound =
    prevSnap !== null &&
    nextSnap.roundSeq !== undefined &&
    prevSnap.roundSeq !== undefined &&
    nextSnap.roundSeq !== prevSnap.roundSeq;

  // 如痴 1.8s 视觉缓冲期内不抢清，由定时器或下一手出牌接管
  if (nextSnap.table === null) {
    if (ruChiPending) {
      return { roundPlayLog: curLog, judgedCards: curJudged, tablePlayerId: curTablePlayerId, swept: false };
    }
    return {
      roundPlayLog: [],
      judgedCards: [],
      tablePlayerId: null,
      swept: curLog.length > 0,
    };
  }

  // 新回合快照直接自带桌面牌（如神阿毛 AH！NO 起牌自动翻起始牌，或跨轮重连）
  if (isNewRound) {
    const last = curLog[curLog.length - 1];
    if (curLog.length === 1 && last && comboMatchesTable(last.combo, nextSnap.table)) {
      return {
        roundPlayLog: [{ playerId: nextSnap.tableOwnerId ?? last.playerId, combo: nextSnap.table }],
        judgedCards: [],
        tablePlayerId: nextSnap.tableOwnerId ?? last.playerId,
        swept: false,
      };
    }
    return {
      roundPlayLog: [{ playerId: nextSnap.tableOwnerId ?? '', combo: nextSnap.table }],
      judgedCards: [],
      tablePlayerId: nextSnap.tableOwnerId,
      swept: curLog.length > 0,
    };
  }

  if (curLog.length === 0) {
    // 首回合（prevSnap 桌面为空或首次落地）快照直接自带桌面牌（如神阿毛首回合 AH！NO 起始牌）
    if (prevSnap === null || prevSnap.table === null) {
      return {
        roundPlayLog: [{ playerId: nextSnap.tableOwnerId ?? '', combo: nextSnap.table }],
        judgedCards: curJudged,
        tablePlayerId: nextSnap.tableOwnerId ?? curTablePlayerId,
        swept: false,
      };
    }
    return {
      roundPlayLog: curLog,
      judgedCards: curJudged,
      tablePlayerId: nextSnap.tableOwnerId ?? curTablePlayerId,
      swept: false,
    };
  }

  const last = curLog[curLog.length - 1]!;
  if (comboMatchesTable(last.combo, nextSnap.table)) {
    // 若服务端桌面实体牌已被完全抽离/收回（如神女【金玉良言】/煞蔱【约等】/阻滞等，cards 为空但保留虚拟残影），
    // 保留原 cards/resolved 供界面通过 tableRemovedCards 渲染带去向文字的逐张残影
    if (nextSnap.table.cards.length === 0 && last.combo.cards.length > 0) {
      const mergedCombo: Combo = {
        ...nextSnap.table,
        cards: last.combo.cards,
        resolved: last.combo.resolved,
      };
      const nextLog = [...curLog.slice(0, -1), { playerId: nextSnap.tableOwnerId ?? last.playerId, combo: mergedCombo }];
      return { roundPlayLog: nextLog, judgedCards: curJudged, tablePlayerId: nextSnap.tableOwnerId ?? last.playerId, swept: false };
    }
    // 同手牌：仅在 label/cards 变更（如洄游重算或密贱抽空）时轻更新末条
    if (last.combo !== nextSnap.table && (last.combo.label !== nextSnap.table.label || last.combo.cards.length !== nextSnap.table.cards.length)) {
      const nextLog = [...curLog.slice(0, -1), { playerId: nextSnap.tableOwnerId ?? last.playerId, combo: nextSnap.table }];
      return { roundPlayLog: nextLog, judgedCards: curJudged, tablePlayerId: nextSnap.tableOwnerId ?? last.playerId, swept: false };
    }
    return { roundPlayLog: curLog, judgedCards: curJudged, tablePlayerId: nextSnap.tableOwnerId ?? curTablePlayerId, swept: false };
  }

  // 检查是否回退到了本轮更早的一手牌（煞蔱【约等】收回刚压出的牌）
  for (let i = curLog.length - 2; i >= 0; i--) {
    if (comboOverlapsTable(curLog[i]!.combo, nextSnap.table)) {
      const nextLog = [
        ...curLog.slice(0, i),
        { playerId: nextSnap.tableOwnerId ?? curLog[i]!.playerId, combo: nextSnap.table },
      ];
      return {
        roundPlayLog: nextLog,
        judgedCards: curJudged,
        tablePlayerId: nextSnap.tableOwnerId ?? curLog[i]!.playerId,
        swept: false,
      };
    }
  }

  // 同轮最新一手实体牌被技能替换（如澜【猜想】/ 界柱【密贱】替换桌上牌）→ 同步最新牌面
  const syncedLog = [...curLog.slice(0, -1), { playerId: nextSnap.tableOwnerId ?? last.playerId, combo: nextSnap.table }];
  return {
    roundPlayLog: syncedLog,
    judgedCards: curJudged,
    tablePlayerId: nextSnap.tableOwnerId ?? last.playerId,
    swept: false,
  };
}

let lastRoundEndedAt = 0;
const believerNameCache = new Map<string, string>();
let gachaBroadcastQueue: GachaBroadcastEvent[] = [];
let gachaBroadcastTimer: ReturnType<typeof setTimeout> | null = null;

function advanceGachaBroadcast() {
  if (gachaBroadcastTimer) {
    clearTimeout(gachaBroadcastTimer);
    gachaBroadcastTimer = null;
  }
  const next = gachaBroadcastQueue.shift() ?? null;
  useStore.setState({ gachaBroadcast: next });
  if (next) {
    gachaBroadcastTimer = setTimeout(() => {
      gachaBroadcastTimer = null;
      advanceGachaBroadcast();
    }, 4800);
  }
}

function enqueueGachaBroadcast(ev: GachaBroadcastEvent) {
  gachaBroadcastQueue.push(ev);
  if (!useStore.getState().gachaBroadcast && !gachaBroadcastTimer) {
    advanceGachaBroadcast();
  }
}

let lastOtherVfxAt = 0;

export const useStore = create<AppStore>((set, get) => ({
  screen: readUrlBpRoomCode() ? 'bp' : 'lobby',
  connected: false,
  authProfile: null,
  authChecking: Boolean(loadSavedAuth()),
  authKickedMessage: null,
  authPendingAction: null,
  gachaBroadcast: null,
  playerName: localStorage.getItem(LS_NAME) ?? '',
  identity: loadIdentity(),
  bpRoomIdentity: loadBpRoomIdentity(),
  bpRoom: null,
  bpMyMemberId: loadBpRoomIdentity()?.memberId ?? '',
  pendingBpRoomCode: readUrlBpRoomCode(),
  room: null,
  snap: null,
  myId: loadIdentity()?.playerId ?? '',
  selectedCardIds: [],
  toasts: [],
  records: null,
  sessions: null,
  tablePlayerId: null,
  passedAt: {},
  roundPlayLog: [],
  lastPlayAt: 0,
  judgedCards: [],
  tableSideCards: [],
  stagedDiscards: [],
  skillAsk: null,
  revealed: null,
  revealMode: readRevealMode(),
  revealFlippedCount: 0,
  revealStaging: false,
  drawBusy: false,
  activeSkillToast: null,
  skillLog: [],
  skillActorAt: {},
  skillHitAt: {},
  handOrder: null,
  handOrderFor: '',
  organize: false,
  autoPass: localStorage.getItem('gdys.autoPass') === '1',
  believerAutoPass: localStorage.getItem('gdys.believerAutoPass') !== '0',
  enteredCardIds: [],
  freshCardIds: [],
  turnSeq: 0,
  drawnAt: {},
  curseActiveIds: [],
  curseBaselineLeader: '',
  banner: null,
  skinVfx: null,
  footballCardVfx: null,
  doggieForms: {},
  doggieFormCooldownUntil: 0,
  doggieFormAnimLockUntil: 0,
  fengYeCiVfx: null,
  fengYeCiBanner: null,
  muYunYaoVfx: null,
  muYunYaoBanner: null,
  yinLinDuVfx: null,
  yinLinDuBanner: null,
  dunhuangFx: null,
  eliminatedAt: {},
  petrifyAnim: {},
  skillsLostAt: {},
  flippedCardId: null,
  peekedHands: [],
  giveGiven: [],
  askPickedIds: [],
  askAlloc: {},
  askExchange: {},
  askPreviewOption: null,

  init() {
    if (initialized) return;
    initialized = true;
    loadAllRolesClient();
    const socket = getSocket();

    const syncRoomState = () => {
      const { identity, bpRoomIdentity } = get();
      if (!socket.connected || syncingRoom) return;
      if (!identity && !bpRoomIdentity) return;
      syncingRoom = true;
      const tasks: Promise<void>[] = [];
      if (identity) {
        tasks.push(
          emitAck(CLIENT_EVENTS.roomRejoin, {
            code: identity.roomId,
            playerId: identity.playerId,
            secret: identity.secret,
          })
            .then((res) => {
              if (!res.ok) {
                const inLobby = get().screen === 'lobby';
                localStorage.removeItem(LS_IDENTITY);
                set({ identity: null, myId: '', screen: inLobby || get().screen === 'bp' ? get().screen : 'lobby' });
                if (!inLobby && get().screen !== 'bp') get().toast('error', (res as { error: string }).error);
              }
            })
            .catch(() => undefined),
        );
      }
      if (bpRoomIdentity) {
        tasks.push(
          emitAck(CLIENT_EVENTS.bpRoomRejoin, {
            bpRoomId: bpRoomIdentity.bpRoomId,
            memberId: bpRoomIdentity.memberId,
            secret: bpRoomIdentity.secret,
          })
            .then((res) => {
              if (!res.ok) {
                const inBp = get().screen === 'bp';
                localStorage.removeItem(LS_BP_ROOM_IDENTITY);
                set({ bpRoomIdentity: null, bpMyMemberId: '', bpRoom: null });
                if (inBp) get().toast('info', '之前的纯 BP 联机房间已过期，已切回本地模式');
              }
            })
            .catch(() => undefined),
        );
      }
      void Promise.all(tasks).finally(() => {
        syncingRoom = false;
      });
    };

    socket.on('connect', () => {
      set({ connected: true });
      const curProfile = get().authProfile;
      const saved = loadSavedAuth();
      if (curProfile) {
        void get()
          .loginWithId({
            playerId: curProfile.playerId,
            passcode: saved?.passcode,
            auto: true,
          })
          .then((res) => {
            if (res.ok && res.status === 'ok') syncRoomState();
          });
      } else if (saved) {
        set({ authChecking: true });
        void get()
          .loginWithId({
            playerId: saved.playerId,
            passcode: saved.passcode,
            auto: true,
          })
          .then((res) => {
            if (res.ok && res.status === 'ok') syncRoomState();
          });
      } else {
        set({ authChecking: false });
      }
    });
    socket.on('disconnect', () => set({ connected: false }));

    socket.on(SERVER_EVENTS.authKicked, (ev: AuthKickedEvent) => {
      const reason = ev?.reason || '你的账号已在其他设备登录，当前连接已断开';
      clearSavedAuth();
      localStorage.removeItem(LS_IDENTITY);
      set({
        authProfile: null,
        authChecking: false,
        authPendingAction: null,
        authKickedMessage: reason,
        identity: null,
        myId: '',
        room: null,
        snap: null,
        screen: 'lobby',
      });
      get().toast('error', reason);
    });

    socket.on(SERVER_EVENTS.gachaBroadcast, (ev: GachaBroadcastEvent) => {
      if (ev && ev.skinName) enqueueGachaBroadcast(ev);
    });

    socket.on(SERVER_EVENTS.authProfileUpdated, (profile: PlayerProfile) => {
      const prev = get().authProfile;
      if (!prev || prev.playerId !== profile.playerId) return;
      const pDiff = profile.points - prev.points;
      const tDiff = profile.gachaTokens - prev.gachaTokens;
      pruneUnownedSkins(profile);
      set({ authProfile: profile, playerName: profile.nickname });
      if (pDiff > 0) {
        get().toast('info', `收到管理员发放 +${pDiff} 游戏点数`);
      } else if (pDiff < 0) {
        get().toast('info', `游戏点数已调整 ${pDiff}`);
      } else if (tDiff > 0) {
        get().toast('info', `收到管理员发放 +${tDiff} 抽奖积分`);
      } else if (tDiff < 0) {
        get().toast('info', `抽奖积分已调整 ${tDiff}`);
      } else if (profile.unlockedSkins.length !== prev.unlockedSkins.length) {
        get().toast('info', '你的皮肤库已由管理员实时更新');
      }
    });

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!socket.connected) {
        socket.connect();
      } else {
        syncRoomState();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleResume);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleResume);
    }

    socket.on(SERVER_EVENTS.roomUpdated, (room: RoomState) => {
      get().applyRoom(room);
    });
    socket.on(SERVER_EVENTS.bpRoomUpdated, (bpRoom: BpOnlineRoomState) => {
      set({ bpRoom });
    });
    socket.on(SERVER_EVENTS.snapshot, (snap: GameSnapshot) => {
      get().applySnapshot(snap);
    });
    socket.on(SERVER_EVENTS.event, (e: { type: string } & Record<string, unknown>) => {
      get().applyEvent(e);
    });
    socket.on(SERVER_EVENTS.skillAsk, (ask: SkillAsk) => {
      if (revealStageActive) {
        stagedAsk = ask;
        // 兜底保护：服务端已为翻牌期追加宽限时间，这里只在接近上限时兜底自动快进防误超时
        if (ask.timeoutMs && ask.timeoutMs > 0 && !stagedAskGuardTimer) {
          const guardMs = Math.max(6500, Math.floor((ask.timeoutMs + 6000) * 0.55));
          stagedAskGuardTimer = setTimeout(() => {
            stagedAskGuardTimer = null;
            if (revealStageActive) get().flipAllRevealed();
          }, guardMs);
        }
        return;
      }
      // 同一个 askId 重复下发（如重连/并发投票广播）不清空用户当前勾选/输入进度
      if (get().skillAsk?.askId !== ask.askId) {
        get().askUiReset();
      }
      set({ skillAsk: ask });
    });
    socket.on(SERVER_EVENTS.error, (msg: unknown) => {
      get().toast('error', typeof msg === 'string' ? msg : String(msg));
    });
  },

  async loginWithId(payload) {
    try {
      const res = await emitAck<AuthLoginAck>(CLIENT_EVENTS.authLogin, payload);
      if (!res.ok) {
        const err = (res as { error: string }).error;
        if (payload.auto) {
          clearSavedAuth();
          set({ authChecking: false, authProfile: null });
          get().toast('error', err);
        }
        return { ok: false, error: err };
      }
      if (res.status === 'ok') {
        const profile = res.profile;
        pruneUnownedSkins(profile);
        saveAuth({
          playerId: profile.playerId,
          ...(payload.passcode ? { passcode: payload.passcode } : {}),
        });
        localStorage.setItem(LS_NAME, profile.nickname);
        set({
          authProfile: profile,
          authChecking: false,
          authKickedMessage: null,
          authPendingAction: null,
          playerName: profile.nickname,
        });
        return { ok: true, status: 'ok' };
      }
      if (res.status === 'need_register') {
        if (payload.auto) {
          clearSavedAuth();
          set({ authChecking: false, authProfile: null, authPendingAction: null });
        } else {
          set({ authChecking: false, authPendingAction: { kind: 'register', playerId: res.playerId } });
        }
        return { ok: true, status: 'need_register' };
      }
      if (res.status === 'need_passcode') {
        set({
          authChecking: false,
          authPendingAction: { kind: 'passcode', playerId: res.playerId, nickname: res.nickname },
        });
        return { ok: true, status: 'need_passcode' };
      }
      if (res.status === 'need_takeover') {
        set({
          authChecking: false,
          authPendingAction: {
            kind: 'takeover',
            playerId: res.playerId,
            nickname: res.nickname,
            passcode: payload.passcode,
          },
        });
        return { ok: true, status: 'need_takeover' };
      }
      return { ok: false, error: '未知登录状态' };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (payload.auto) {
        set({ authChecking: false });
      }
      return { ok: false, error: msg };
    }
  },

  clearAuthPending() {
    set({ authPendingAction: null });
  },

  async logoutAccount() {
    try {
      await emitAck(CLIENT_EVENTS.authLogout);
    } catch {
      /* 忽略网络错误，本地仍强制登出 */
    }
    clearSavedAuth();
    pruneUnownedSkins(null);
    localStorage.removeItem(LS_IDENTITY);
    resetRevealStageHard();
    clearSkillToastQueue();
    clearDrawBusy();
    cancelRuChiClear();
    set({
      authProfile: null,
      authChecking: false,
      authKickedMessage: null,
      authPendingAction: null,
      identity: null,
      myId: '',
      room: null,
      snap: null,
      records: null,
      sessions: null,
      screen: 'lobby',
    });
  },

  async renameAccount(rawNickname) {
    const nickname = rawNickname.trim();
    if (!nickname) return { ok: false, error: '昵称不能为空' };
    if (nickname.length > 12) return { ok: false, error: '昵称长度不能超过 12 个字符' };
    try {
      const res = await emitAck<AuthRenameAck>(CLIENT_EVENTS.authRename, { nickname });
      if (!res.ok) {
        const err = (res as { error: string }).error;
        return { ok: false, error: err };
      }
      localStorage.setItem(LS_NAME, res.profile.nickname);
      set({
        authProfile: res.profile,
        playerName: res.profile.nickname,
      });
      get().toast('info', `已将昵称修改为「${res.profile.nickname}」`);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },

  async buySkin(skinId) {
    try {
      const res = await emitAck<ShopActionAck>(CLIENT_EVENTS.shopBuySkin, { skinId });
      if (!res.ok) {
        const err = (res as { error: string }).error;
        get().toast('error', err);
        return { ok: false, error: err };
      }
      set({ authProfile: res.profile });
      return { ok: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      get().toast('error', msg);
      return { ok: false, error: msg };
    }
  },

  async exchangeSkin(skinId) {
    try {
      const res = await emitAck<ShopActionAck>(CLIENT_EVENTS.shopExchangeSkin, { skinId });
      if (!res.ok) {
        const err = (res as { error: string }).error;
        get().toast('error', err);
        return { ok: false, error: err };
      }
      set({ authProfile: res.profile });
      return { ok: true };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      get().toast('error', msg);
      return { ok: false, error: msg };
    }
  },

  async pullGacha(count) {
    try {
      const res = await emitAck<GachaPullAck>(CLIENT_EVENTS.gachaPull, { count });
      if (!res.ok) {
        const err = (res as { error: string }).error;
        get().toast('error', err);
        return { ok: false, error: err };
      }
      set({ authProfile: res.profile });
      return { ok: true, data: res };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      get().toast('error', msg);
      return { ok: false, error: msg };
    }
  },

  async claimGachaChest() {
    try {
      const res = await emitAck<GachaChestAck>(CLIENT_EVENTS.gachaClaimChest, {});
      if (!res.ok) {
        const err = (res as { error: string }).error;
        get().toast('error', err);
        return { ok: false, error: err };
      }
      set({ authProfile: res.profile });
      return { ok: true, data: res };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      get().toast('error', msg);
      return { ok: false, error: msg };
    }
  },

  dismissGachaBroadcast() {
    advanceGachaBroadcast();
  },

  async adminListPlayers() {
    try {
      const res = await emitAck<AdminListPlayersAck>(CLIENT_EVENTS.adminListPlayers, {});
      if (!res.ok) {
        get().toast('error', (res as { error: string }).error);
        return null;
      }
      return res.players;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : String(e));
      return null;
    }
  },

  async adminGrantSkin(playerId, skinId) {
    try {
      const res = await emitAck<AdminPlayerOpAck>(CLIENT_EVENTS.adminGrantSkin, { playerId, skinId });
      if (!res.ok) {
        get().toast('error', (res as { error: string }).error);
        return null;
      }
      return res.player;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : String(e));
      return null;
    }
  },

  async adminRevokeSkin(playerId, skinId) {
    try {
      const res = await emitAck<AdminPlayerOpAck>(CLIENT_EVENTS.adminRevokeSkin, { playerId, skinId });
      if (!res.ok) {
        get().toast('error', (res as { error: string }).error);
        return null;
      }
      return res.player;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : String(e));
      return null;
    }
  },

  async adminAdjustBalance(playerId, pointsDelta = 0, tokensDelta = 0) {
    try {
      const res = await emitAck<AdminPlayerOpAck>(CLIENT_EVENTS.adminAdjustBalance, {
        playerId,
        pointsDelta,
        tokensDelta,
      });
      if (!res.ok) {
        get().toast('error', (res as { error: string }).error);
        return null;
      }
      return res.player;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : String(e));
      return null;
    }
  },

  async adminGrantAllPoints(pointsDelta) {
    try {
      const res = await emitAck<AdminGrantAllPointsAck>(CLIENT_EVENTS.adminGrantAllPoints, { pointsDelta });
      if (!res.ok) {
        get().toast('error', (res as { error: string }).error);
        return null;
      }
      return res;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : String(e));
      return null;
    }
  },

  async adminDeletePlayer(playerId) {
    try {
      const res = await emitAck<AdminDeletePlayerAck>(CLIENT_EVENTS.adminDeletePlayer, { playerId });
      if (!res.ok) {
        get().toast('error', (res as { error: string }).error);
        return false;
      }
      return true;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : String(e));
      return false;
    }
  },

  toast(kind, text) {
    const id = ++toastSeq;
    // 普通信息/错误通道最多保留 2 条，避免堆积遮挡桌面；技能播报统一走队列通道
    set((s) => ({ toasts: [...s.toasts.slice(-1), { id, kind, text }] }));
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 3200 : 1900);
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
  dismissSkillToast() {
    showNextSkillToast();
  },
  dismissBanner() {
    set({ banner: null });
  },
  clearSkinVfx() {
    set({ skinVfx: null });
  },

  clearFengYeCiVfx(id) {
    set((s) => (id === undefined || s.fengYeCiVfx?.id === id ? { fengYeCiVfx: null } : s));
  },

  clearFengYeCiBanner() {
    set({ fengYeCiBanner: null });
  },

  clearMuYunYaoVfx(id?: number) {
    set((s) => {
      if (id !== undefined && s.muYunYaoVfx && s.muYunYaoVfx.id !== id) return s;
      return { muYunYaoVfx: null };
    });
  },

  clearMuYunYaoBanner() {
    set({ muYunYaoBanner: null });
  },

  clearYinLinDuVfx(id?: number) {
    set((s) => {
      if (id !== undefined && s.yinLinDuVfx && s.yinLinDuVfx.id !== id) return s;
      return { yinLinDuVfx: null };
    });
  },

  clearYinLinDuBanner() {
    set({ yinLinDuBanner: null });
  },

  clearDunhuangFx(id?: number) {
    set((s) => (!id || s.dunhuangFx?.id === id ? { dunhuangFx: null } : {}));
  },

  toggleMyDoggieForm() {
    const st = get();
    const now = Date.now();
    if (now < st.doggieFormCooldownUntil || now < st.doggieFormAnimLockUntil) return false;
    const myId = st.myId;
    if (!myId) return false;
    const cur: FengYeCiForm = st.doggieForms[myId] ?? 'A';
    const next: FengYeCiForm = cur === 'A' ? 'B' : 'A';
    set({
      doggieForms: { ...st.doggieForms, [myId]: next },
      doggieFormCooldownUntil: now + FENG_YE_CI_CONFIG.manualCooldownMs,
      doggieFormAnimLockUntil: now + FENG_YE_CI_CONFIG.transitionMs,
    });
    if (st.room) {
      getSocket().emit(CLIENT_EVENTS.roomSetSkin, {
        skinId: FENG_YE_CI_SKIN_ID,
        serial: loadWushuangSerial(),
        form: next,
      });
    }
    return true;
  },
  setScreen(screen) {
    set({ screen });
  },

  async createRoom(mode = 'casual') {
    const name = get().playerName.trim();
    if (!name) return false;
    const res = await emitAck<{ code: string; playerId: string; secret: string }>(CLIENT_EVENTS.roomCreate, {
      name,
      mode,
    });
    if (!res.ok) {
      get().toast('error', (res as { error: string }).error);
      return false;
    }
    const identity = { roomId: res.code, playerId: res.playerId, secret: res.secret };
    localStorage.setItem(LS_NAME, name);
    localStorage.setItem(LS_IDENTITY, JSON.stringify(identity));
    set({ identity, myId: res.playerId, selectedCardIds: [], screen: 'room' });
    return true;
  },

  async joinRoom(code) {
    const name = get().playerName.trim();
    if (!name) return false;
    const res = await emitAck<{ code: string; playerId: string; secret: string }>(CLIENT_EVENTS.roomJoin, { code, name });
    if (!res.ok) {
      get().toast('error', (res as { error: string }).error);
      return false;
    }
    const identity = { roomId: res.code, playerId: res.playerId, secret: res.secret };
    localStorage.setItem(LS_NAME, name);
    localStorage.setItem(LS_IDENTITY, JSON.stringify(identity));
    set({ identity, myId: res.playerId, selectedCardIds: [], screen: 'room' });
    return true;
  },

  leaveRoom() {
    void emitAck(CLIENT_EVENTS.roomLeave).catch(() => undefined);
    localStorage.removeItem(LS_IDENTITY);
    resetRevealStageHard();
    clearSkillToastQueue();
    clearDrawBusy();
    cancelRuChiClear();
    set({
      identity: null,
      myId: '',
      room: null,
      snap: null,
      selectedCardIds: [],
      skillAsk: null,
      revealed: null,
      revealFlippedCount: 0,
      revealStaging: false,
      drawBusy: false,
      activeSkillToast: null,
      skillLog: [],
      skillActorAt: {},
      skillHitAt: {},
      organize: false,
      roundPlayLog: [],
      judgedCards: [],
      enteredCardIds: [],
      freshCardIds: [],
      turnSeq: 0,
      flippedCardId: null,
      peekedHands: [],
      screen: 'lobby',
    });
  },

  async setRoomMode(mode) {
    const res = await emitAck(CLIENT_EVENTS.roomSetMode, { mode });
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  async selectRole(roleId, targetPlayerId) {
    const res = await emitAck(CLIENT_EVENTS.roleSelect, {
      roleId,
      ...(targetPlayerId ? { targetPlayerId } : {}),
    });
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  async bpBan(roleId) {
    const res = await emitAck(CLIENT_EVENTS.bpBan, { roleId });
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  async bpPick(roleId) {
    const res = await emitAck(CLIENT_EVENTS.bpPick, { roleId });
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  async setReady(ready) {
    const res = await emitAck(CLIENT_EVENTS.roomReady, { ready });
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  async startGame() {
    const res = await emitAck(CLIENT_EVENTS.roomStart);
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  async rematch() {
    const res = await emitAck(CLIENT_EVENTS.roomRematch);
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  async addBot() {
    const res = await emitAck(CLIENT_EVENTS.roomAddBot);
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  async removeBot(playerId) {
    const res = await emitAck(CLIENT_EVENTS.roomRemoveBot, { playerId });
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  async setDevDraw(enabled) {
    const res = await emitAck(CLIENT_EVENTS.roomSetDevDraw, { enabled });
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  syncRoleSkin(skinId, opts) {
    if (!get().room) return;
    getSocket().emit(CLIENT_EVENTS.roomSetSkin, {
      skinId,
      ...(opts?.serial ? { serial: opts.serial } : {}),
      ...(opts?.form ? { form: opts.form } : {}),
    });
  },

  async fetchScores() {
    try {
      const res = await emitAck<ScoreListAck>(CLIENT_EVENTS.scoreList);
      if (res.ok) set({ records: res.records, sessions: res.sessions ?? [] });
      else get().toast('error', (res as { error: string }).error);
    } catch (e) {
      set({ records: [], sessions: [] });
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  async deleteSession(sessionId) {
    const prev = get().sessions;
    if (prev) set({ sessions: prev.filter((s) => s.id !== sessionId) });
    try {
      const res = await emitAck<ScoreDeleteAck>(CLIENT_EVENTS.scoreDelete, { sessionId });
      if (res.ok) {
        set({ sessions: res.sessions });
        get().toast('info', STR.scoreboard.deletedToast);
      } else {
        set({ sessions: prev });
        get().toast('error', (res as { error: string }).error);
      }
    } catch (e) {
      set({ sessions: prev });
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  async clearSessions() {
    const prev = get().sessions;
    set({ sessions: [] });
    try {
      const res = await emitAck<ScoreDeleteAck>(CLIENT_EVENTS.scoreDelete, { clearAll: true });
      if (res.ok) {
        set({ sessions: res.sessions });
        get().toast('info', STR.scoreboard.clearedToast);
      } else {
        set({ sessions: prev });
        get().toast('error', (res as { error: string }).error);
      }
    } catch (e) {
      set({ sessions: prev });
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  async fetchStatsSummary(mode) {
    try {
      const res = await emitAck<StatsSummaryAck>(CLIENT_EVENTS.statsSummary, { mode });
      if (res.ok) return res;
      get().toast('error', (res as { error: string }).error);
      return null;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
      return null;
    }
  },

  async deleteStatsMatches(payload) {
    try {
      const res = await emitAck<StatsDeleteAck>(CLIENT_EVENTS.statsDelete, payload);
      if (res.ok) return res.deleted;
      get().toast('error', (res as { error: string }).error);
      return null;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
      return null;
    }
  },

  async saveBpMatch(payload) {
    try {
      const res = await emitAck<BpMatchSaveAck>(CLIENT_EVENTS.bpMatchSave, payload);
      if (res.ok) return res;
      get().toast('error', (res as { error: string }).error);
      return null;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
      return null;
    }
  },

  clearPendingBpRoomCode() {
    set({ pendingBpRoomCode: '' });
  },

  async bpRoomCreate(seatNames) {
    const name = get().playerName.trim() || '房主';
    try {
      const res = await emitAck<BpRoomCreateAck>(CLIENT_EVENTS.bpRoomCreate, { name, seatNames });
      if (!res.ok) {
        get().toast('error', (res as { error: string }).error);
        return false;
      }
      const idObj: BpRoomIdentity = { bpRoomId: res.bpRoomId, memberId: res.memberId, secret: res.secret };
      localStorage.setItem(LS_NAME, name);
      localStorage.setItem(LS_BP_ROOM_IDENTITY, JSON.stringify(idObj));
      set({ bpRoomIdentity: idObj, bpMyMemberId: res.memberId, pendingBpRoomCode: '' });
      return true;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
      return false;
    }
  },

  async bpRoomJoin(bpRoomId) {
    const name = get().playerName.trim();
    if (!name) {
      get().toast('error', '请先输入你的昵称');
      return false;
    }
    try {
      const res = await emitAck<BpRoomCreateAck>(CLIENT_EVENTS.bpRoomJoin, { bpRoomId, name });
      if (!res.ok) {
        get().toast('error', (res as { error: string }).error);
        return false;
      }
      const idObj: BpRoomIdentity = { bpRoomId: res.bpRoomId, memberId: res.memberId, secret: res.secret };
      localStorage.setItem(LS_NAME, name);
      localStorage.setItem(LS_BP_ROOM_IDENTITY, JSON.stringify(idObj));
      set({ bpRoomIdentity: idObj, bpMyMemberId: res.memberId, pendingBpRoomCode: '' });
      return true;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
      return false;
    }
  },

  async bpRoomLeave() {
    try {
      await emitAck(CLIENT_EVENTS.bpRoomLeave);
    } catch {
      /* 忽略离线离开 */
    }
    localStorage.removeItem(LS_BP_ROOM_IDENTITY);
    set({ bpRoomIdentity: null, bpMyMemberId: '', bpRoom: null });
  },

  async bpRoomClaimSeat(seatId, targetMemberId) {
    try {
      const res = await emitAck(CLIENT_EVENTS.bpRoomClaimSeat, { seatId, targetMemberId });
      if (!res.ok) get().toast('error', (res as { error: string }).error);
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  async bpRoomSetProxy(payload) {
    try {
      const res = await emitAck(CLIENT_EVENTS.bpRoomSetProxy, payload);
      if (!res.ok) get().toast('error', (res as { error: string }).error);
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  async bpRoomUpdateSeats(op) {
    try {
      const res = await emitAck(CLIENT_EVENTS.bpRoomUpdateSeats, { op });
      if (!res.ok) get().toast('error', (res as { error: string }).error);
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  async bpRoomAction(payload) {
    try {
      const res = await emitAck(CLIENT_EVENTS.bpRoomAction, payload);
      if (!res.ok) get().toast('error', (res as { error: string }).error);
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  async bpRoomSetResult(payload) {
    try {
      const res = await emitAck(CLIENT_EVENTS.bpRoomSetResult, payload);
      if (!res.ok) get().toast('error', (res as { error: string }).error);
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  async bpRoomSaveGame() {
    try {
      const res = await emitAck<BpMatchSaveAck>(CLIENT_EVENTS.bpRoomSaveGame);
      if (res.ok) return res;
      get().toast('error', (res as { error: string }).error);
      return null;
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
      return null;
    }
  },

  async bpRoomNextGame(orderMode) {
    try {
      const res = await emitAck(CLIENT_EVENTS.bpRoomNextGame, { orderMode });
      if (!res.ok) get().toast('error', (res as { error: string }).error);
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  async bpRoomClose() {
    try {
      const res = await emitAck(CLIENT_EVENTS.bpRoomClose);
      if (!res.ok) get().toast('error', (res as { error: string }).error);
    } catch (e) {
      get().toast('error', e instanceof Error ? e.message : STR.common.requestTimeout);
    }
  },

  toggleSelect(cardId) {
    set((s) => ({
      selectedCardIds: s.selectedCardIds.includes(cardId)
        ? s.selectedCardIds.filter((id) => id !== cardId)
        : [...s.selectedCardIds, cardId],
    }));
  },

  clearSelection() {
    set({ selectedCardIds: [] });
  },

  toggleFlipSelect(cardId) {
    set((s) => ({ flippedCardId: s.flippedCardId === cardId ? null : cardId }));
  },

  async play(declared?: { cardId: number; rank: number }) {
    const { selectedCardIds, flippedCardId } = get();
    if (selectedCardIds.length === 0) return;
    const payload: { cardIds: number[]; flippedCardId?: number; declared?: { cardId: number; rank: number } } = {
      cardIds: selectedCardIds,
    };
    if (flippedCardId != null) payload.flippedCardId = flippedCardId;
    if (declared) payload.declared = declared;
    const res = await emitAck(CLIENT_EVENTS.gamePlay, payload);
    if (res.ok) set({ selectedCardIds: [], flippedCardId: null });
    else get().toast('error', (res as { error: string }).error);
  },

  async pass() {
    const res = await emitAck(CLIENT_EVENTS.gamePass);
    // 翻面选择随过牌作废（「翻面了但没接会自动翻回来」）
    if (res.ok) set({ selectedCardIds: [], flippedCardId: null });
    else get().toast('error', (res as { error: string }).error);
  },

  closePeek() {
    set({ peekedHands: [] });
  },

  async useSkillAction(skillId) {
    const { selectedCardIds } = get();
    const res = await emitAck(CLIENT_EVENTS.gameUseSkill, {
      skillId,
      ...(selectedCardIds.length > 0 ? { cardIds: selectedCardIds } : {}),
    });
    if (res.ok) set({ selectedCardIds: [] });
    else get().toast('error', (res as { error: string }).error);
  },

  async answerSkill(answer) {
    const res = await emitAck(CLIENT_EVENTS.gameUseSkill, answer);
    // 注意：不要在这里清 skillAsk——服务端先发新快照/下一步询问事件、后回 ack，
    // ack 到达时清空会误关多阶段询问的下一步弹窗（企鹅骚骚曾因此"发动不了"）。
    // 弹窗在快照 pendingAsk 为空或不再定向我时关闭（applySnapshot）。
    if (!res.ok) get().toast('error', (res as { error: string }).error);
  },

  giveDrop(cardId, playerId) {
    const { skillAsk, giveGiven } = get();
    if (!skillAsk || skillAsk.kind !== 'distribute' || !skillAsk.assignCards) return;
    // 党委【博学】的「逐张换」是可选的、也不走拖拽：这里直接拒绝，避免误触自动提交
    if (skillAsk.assignOptional) return;
    if (!(skillAsk.targetCandidates ?? []).includes(playerId)) return;
    if (giveGiven.some((g) => g.cardId === cardId)) return;
    const next = [...giveGiven, { cardId, playerId }];
    set({ giveGiven: next });
    if (next.length < GIVE_SLOTS) return;
    // 满 3 张：留一个撤销窗口再自动提交，避免最后一张拖错直接发出去
    stopGiveTimer();
    const askId = skillAsk.askId;
    giveTimer = setTimeout(() => {
      giveTimer = null;
      const s = get();
      if (!s.skillAsk || s.skillAsk.askId !== askId || s.giveGiven.length !== GIVE_SLOTS) return;
      const cardIds = s.giveGiven.map((g) => g.cardId);
      const distribution: Record<string, string> = {};
      for (const g of s.giveGiven) distribution[String(g.cardId)] = g.playerId;
      s.giveReset();
      void s.answerSkill({ askId, cardIds, distribution });
    }, GIVE_COMMIT_MS);
  },

  giveUndo() {
    stopGiveTimer();
    set((s) => ({ giveGiven: s.giveGiven.slice(0, -1) }));
  },

  giveReset() {
    stopGiveTimer();
    if (get().giveGiven.length > 0) set({ giveGiven: [] });
  },

  toggleAskPick(cardId, max) {
    set((s) => {
      if (s.askPickedIds.includes(cardId)) {
        return { askPickedIds: s.askPickedIds.filter((id) => id !== cardId) };
      }
      if (max !== undefined && s.askPickedIds.length >= max) {
        if (max === 1) return { askPickedIds: [cardId] };
        return s;
      }
      return { askPickedIds: [...s.askPickedIds, cardId] };
    });
  },

  clearAskPick() {
    if (get().askPickedIds.length > 0) set({ askPickedIds: [] });
  },

  allocStep(playerId, delta, total) {
    set((s) => {
      const cur = s.askAlloc[playerId] ?? 0;
      const sum = Object.values(s.askAlloc).reduce((a, b) => a + b, 0);
      if (delta > 0 && sum >= total) return s;
      const nextVal = Math.max(0, cur + delta);
      if (nextVal === cur) return s;
      const next = { ...s.askAlloc };
      if (nextVal === 0) delete next[playerId];
      else next[playerId] = nextVal;
      return { askAlloc: next };
    });
  },

  allocEven(targets, total) {
    if (targets.length === 0) return;
    const base = Math.floor(total / targets.length);
    let extra = total % targets.length;
    const next: Record<string, number> = {};
    for (const pid of targets) {
      const n = base + (extra > 0 ? 1 : 0);
      if (extra > 0) extra--;
      if (n > 0) next[pid] = n;
    }
    set({ askAlloc: next });
  },

  setAskExchange(cardId, playerId) {
    set((s) => {
      const next = { ...s.askExchange };
      if (!playerId || next[cardId] === playerId) delete next[cardId];
      else next[cardId] = playerId;
      return { askExchange: next };
    });
  },

  setAskPreviewOption(option) {
    set({ askPreviewOption: option });
  },

  askUiReset() {
    stopGiveTimer();
    set({ giveGiven: [], askPickedIds: [], askAlloc: {}, askExchange: {}, askPreviewOption: null });
  },

  toggleOrganize() {
    set((s) => ({ organize: !s.organize }));
  },

  toggleAutoPass() {
    set((s) => {
      const next = !s.autoPass;
      try {
        localStorage.setItem('gdys.autoPass', next ? '1' : '0');
      } catch {
        // 隐私模式/禁用存储：只在本次会话生效
      }
      return { autoPass: next };
    });
  },

  toggleBelieverAutoPass() {
    set((s) => {
      const next = !s.believerAutoPass;
      try {
        localStorage.setItem('gdys.believerAutoPass', next ? '1' : '0');
      } catch {
        // 隐私模式/禁用存储：只在本次会话生效
      }
      return { believerAutoPass: next };
    });
  },

  toggleRevealMode() {
    const prevMode = get().revealMode;
    const nextMode: 'manual' | 'auto' = prevMode === 'manual' ? 'auto' : 'manual';
    try {
      localStorage.setItem('gdys.revealMode', nextMode);
    } catch {
      // 隐私模式/禁用存储：只在本次会话生效
    }
    set({ revealMode: nextMode });
    // RevealPanel 的自动翻牌计时器响应 revealMode 变化自动接手或暂停，无需提前算总数
  },

  flipNextRevealed() {
    const { revealed, revealFlippedCount } = get();
    if (!revealed || revealed.cards.length === 0) return;
    const total = revealed.cards.length;
    if (revealFlippedCount >= total) return;
    const next = revealFlippedCount + 1;
    const flippedCard = revealed.cards[next - 1];
    const shouldAddJudged =
      !!flippedCard && revealed.purpose.includes('判定') && !revealed.purpose.includes('黑脸');
    set((s) => ({
      revealFlippedCount: next,
      ...(shouldAddJudged && !s.judgedCards.some((c) => c.id === flippedCard.id)
        ? { judgedCards: [...s.judgedCards, flippedCard] }
        : {}),
    }));
    if (next >= total) {
      if (revealStageActive) {
        clearRevealStageTimers();
        revealCommitTimer = setTimeout(() => {
          revealCommitTimer = null;
          commitRevealStage(false);
        }, 680);
      } else {
        scheduleRevealClearAfterFlipped(2800);
      }
    }
  },

  flipAllRevealed() {
    const { revealed, revealFlippedCount } = get();
    if (!revealed || revealed.cards.length === 0) {
      if (revealStageActive) commitRevealStage(true);
      return;
    }
    const total = revealed.cards.length;
    const addJudged =
      revealed.purpose.includes('判定') && !revealed.purpose.includes('黑脸')
        ? revealed.cards.slice(revealFlippedCount)
        : [];
    set((s) => {
      const seen = new Set(s.judgedCards.map((c) => c.id));
      const extra = addJudged.filter((c) => !seen.has(c.id));
      return {
        revealFlippedCount: total,
        ...(extra.length > 0 ? { judgedCards: [...s.judgedCards, ...extra] } : {}),
      };
    });
    if (revealStageActive) {
      clearRevealStageTimers();
      revealCommitTimer = setTimeout(() => {
        revealCommitTimer = null;
        commitRevealStage(false);
      }, 360);
    } else {
      scheduleRevealClearAfterFlipped(2800);
    }
  },

  sortHand(mode) {
    const { snap, myId } = get();
    const hand = snap?.players.find((p) => p.id === myId)?.hand ?? [];
    if (hand.length === 0) return;
    const order = SORT_FNS[mode](hand).map((c) => c.id);
    localStorage.setItem(orderKey(myId), JSON.stringify(order));
    set({ handOrder: order, handOrderFor: myId });
  },

  swapHand(aId, bId) {
    const { handOrder, myId } = get();
    if (!handOrder) return;
    const a = handOrder.indexOf(aId);
    const b = handOrder.indexOf(bId);
    if (a < 0 || b < 0 || a === b) return;
    const next = [...handOrder];
    [next[a], next[b]] = [next[b]!, next[a]!];
    localStorage.setItem(orderKey(myId), JSON.stringify(next));
    set({ handOrder: next });
  },

  applyRoom(room) {
    const prev = get().room;
    const screen = get().screen;
    let nextScreen: Screen = screen;
    // 大厅/BP → 房间；开局/对局中刷新恢复 → 游戏桌；再来一局投票通过（finished→lobby）→ 回房间重新选角色
    if (room.phase === 'lobby' || room.phase === 'bp') {
      nextScreen = 'room';
    } else if (screen === 'lobby' || screen === 'room') {
      nextScreen = 'game';
    }
    set({ room, screen: nextScreen });
    // 新一局开始（再来一局/重开）→ 清空桌面残留
    if (prev && prev.phase !== 'playing' && room.phase === 'playing') {
      // 防御性保护：若开局翻牌事件与首份快照已先于 room:state 抵达，绝不误清 stagedSnap/revealed 导致空桌卡死
      const keepOpeningReveal = revealStageActive && stagedSnap !== null;
      if (!keepOpeningReveal) {
        resetRevealStageHard();
      }
      clearSkillToastQueue();
      clearDrawBusy();
      cancelRuChiClear();
      const skinsNow = loadSkins();
      const myIdNow = get().myId;
      const fycPlayer = room.players.find((p) => {
        const sid = resolvePlayerSkinId(
          p.roleId,
          { isMe: p.id === myIdNow, isBot: p.isBot, remoteSkinId: p.roleSkinId },
          skinsNow,
        );
        return isFengYeCiSkin(p.roleId, sid);
      });
      const openingBanner = fycPlayer
        ? {
            id: Date.now() + Math.floor(Math.random() * 1000),
            playerName: fycPlayer.name,
            serial: fycPlayer.id === myIdNow ? loadWushuangSerial() : (fycPlayer.roleSkinSerial ?? 'No.001'),
          }
        : null;
      if (openingBanner) {
        const bid = openingBanner.id;
        setTimeout(() => {
          if (get().fengYeCiBanner?.id === bid) set({ fengYeCiBanner: null });
        }, FENG_YE_CI_CONFIG.entranceBannerMs);
      }
      const myyPlayer = room.players.find((p) => {
        const sid = resolvePlayerSkinId(
          p.roleId,
          { isMe: p.id === myIdNow, isBot: p.isBot, remoteSkinId: p.roleSkinId },
          skinsNow,
        );
        return isMuYunYaoSkin(p.roleId, sid);
      });
      const myyOpeningBanner = myyPlayer
        ? {
            id: Date.now() + Math.floor(Math.random() * 1000) + 17,
            playerName: myyPlayer.name,
          }
        : null;
      if (myyOpeningBanner) {
        const bid = myyOpeningBanner.id;
        setTimeout(() => {
          if (get().muYunYaoBanner?.id === bid) set({ muYunYaoBanner: null });
        }, MU_YUN_YAO_CONFIG.entranceBannerMs);
      }
      const yldPlayer = room.players.find((p) => {
        const sid = resolvePlayerSkinId(
          p.roleId,
          { isMe: p.id === myIdNow, isBot: p.isBot, remoteSkinId: p.roleSkinId },
          skinsNow,
        );
        return isYinLinDuSkin(p.roleId, sid);
      });
      const yldOpeningBanner = yldPlayer
        ? {
            id: Date.now() + Math.floor(Math.random() * 1000) + 19,
            playerName: yldPlayer.name,
          }
        : null;
      if (yldOpeningBanner) {
        const bid = yldOpeningBanner.id;
        setTimeout(() => {
          if (get().yinLinDuBanner?.id === bid) set({ yinLinDuBanner: null });
        }, YIN_LIN_DU_CONFIG.entranceBannerMs);
      }
      set({
        tablePlayerId: null,
        passedAt: {},
        roundPlayLog: [],
        judgedCards: [],
        tableSideCards: [],
        stagedDiscards: [],
        drawnAt: {},
        curseActiveIds: [],
        curseBaselineLeader: '',
        banner: null,
        skinVfx: null,
        doggieForms: {},
        doggieFormCooldownUntil: 0,
        doggieFormAnimLockUntil: 0,
        fengYeCiVfx: null,
        muYunYaoVfx: null,
        yinLinDuVfx: null,
        dunhuangFx: null,
        ...(openingBanner ? { fengYeCiBanner: openingBanner } : {}),
        ...(myyOpeningBanner ? { muYunYaoBanner: myyOpeningBanner } : {}),
        ...(yldOpeningBanner ? { yinLinDuBanner: yldOpeningBanner } : {}),
        eliminatedAt: {},
        flippedCardId: null,
        peekedHands: [],
        ...(keepOpeningReveal
          ? {}
          : {
              revealed: null,
              revealFlippedCount: 0,
              revealStaging: false,
            }),
        drawBusy: false,
        activeSkillToast: null,
        skillLog: [],
        skillActorAt: {},
        skillHitAt: {},
      });
    } else if (room.phase === 'bp' && prev) {
      // BP 阶段锁定修勾《枫夜辞》时弹出 1.5s 入场播报横幅
      const skinsNow = loadSkins();
      const myIdNow = get().myId;
      const newlyLockedFyc = room.players.find((p) => {
        const prevRole = prev.players.find((op) => op.id === p.id)?.roleId ?? '';
        if (prevRole === p.roleId || p.roleId !== 'doggie') return false;
        const sid = resolvePlayerSkinId(
          p.roleId,
          { isMe: p.id === myIdNow, isBot: p.isBot, remoteSkinId: p.roleSkinId },
          skinsNow,
        );
        return isFengYeCiSkin(p.roleId, sid);
      });
      if (newlyLockedFyc) {
        const bid = Date.now() + Math.floor(Math.random() * 1000);
        set({
          fengYeCiBanner: {
            id: bid,
            playerName: newlyLockedFyc.name,
            serial: newlyLockedFyc.id === myIdNow ? loadWushuangSerial() : (newlyLockedFyc.roleSkinSerial ?? 'No.001'),
          },
        });
        setTimeout(() => {
          if (get().fengYeCiBanner?.id === bid) set({ fengYeCiBanner: null });
        }, FENG_YE_CI_CONFIG.entranceBannerMs);
      }
      const newlyLockedMyy = room.players.find((p) => {
        const prevRole = prev.players.find((op) => op.id === p.id)?.roleId ?? '';
        if (prevRole === p.roleId || p.roleId !== 'juyuan') return false;
        const sid = resolvePlayerSkinId(
          p.roleId,
          { isMe: p.id === myIdNow, isBot: p.isBot, remoteSkinId: p.roleSkinId },
          skinsNow,
        );
        return isMuYunYaoSkin(p.roleId, sid);
      });
      if (newlyLockedMyy) {
        const bid = Date.now() + Math.floor(Math.random() * 1000) + 23;
        set({
          muYunYaoBanner: {
            id: bid,
            playerName: newlyLockedMyy.name,
          },
        });
        setTimeout(() => {
          if (get().muYunYaoBanner?.id === bid) set({ muYunYaoBanner: null });
        }, MU_YUN_YAO_CONFIG.entranceBannerMs);
      }
      const newlyLockedYld = room.players.find((p) => {
        const prevRole = prev.players.find((op) => op.id === p.id)?.roleId ?? '';
        if (prevRole === p.roleId || p.roleId !== 'fishy') return false;
        const sid = resolvePlayerSkinId(
          p.roleId,
          { isMe: p.id === myIdNow, isBot: p.isBot, remoteSkinId: p.roleSkinId },
          skinsNow,
        );
        return isYinLinDuSkin(p.roleId, sid);
      });
      if (newlyLockedYld) {
        const bid = Date.now() + Math.floor(Math.random() * 1000) + 29;
        set({
          yinLinDuBanner: {
            id: bid,
            playerName: newlyLockedYld.name,
          },
        });
        setTimeout(() => {
          if (get().yinLinDuBanner?.id === bid) set({ yinLinDuBanner: null });
        }, YIN_LIN_DU_CONFIG.entranceBannerMs);
      }
    } else if (room.phase === 'playing') {
      // 同步其他玩家手动切换的《枫夜辞》形态（不覆盖本人本地即时状态）
      const myIdNow = get().myId;
      const curForms = get().doggieForms;
      let changed = false;
      const nextForms = { ...curForms };
      for (const p of room.players) {
        if (p.id !== myIdNow && (p.roleSkinForm === 'A' || p.roleSkinForm === 'B') && nextForms[p.id] !== p.roleSkinForm) {
          nextForms[p.id] = p.roleSkinForm;
          changed = true;
        }
      }
      if (changed) set({ doggieForms: nextForms });
    }
    // 对局结束回到房间（再来一局全员投票通过）→ 清空对局状态，回房间重新选角色/准备
    if (prev && prev.phase === 'finished' && room.phase === 'lobby') {
      resetRevealStageHard();
      clearSkillToastQueue();
      clearDrawBusy();
      cancelRuChiClear();
      set({
        snap: null,
        skillAsk: null,
        revealed: null,
        revealFlippedCount: 0,
        revealStaging: false,
        drawBusy: false,
        activeSkillToast: null,
        skillLog: [],
        skillActorAt: {},
        skillHitAt: {},
        roundPlayLog: [],
        judgedCards: [],
        tableSideCards: [],
        stagedDiscards: [],
        selectedCardIds: [],
        organize: false,
        enteredCardIds: [],
        freshCardIds: [],
        turnSeq: 0,
        drawnAt: {},
        curseActiveIds: [],
        curseBaselineLeader: '',
        banner: null,
        skinVfx: null,
        doggieForms: {},
        doggieFormCooldownUntil: 0,
        doggieFormAnimLockUntil: 0,
        fengYeCiVfx: null,
        fengYeCiBanner: null,
        muYunYaoVfx: null,
        muYunYaoBanner: null,
        yinLinDuVfx: null,
        yinLinDuBanner: null,
        dunhuangFx: null,
        eliminatedAt: {},
        flippedCardId: null,
        peekedHands: [],
        tablePlayerId: null,
        passedAt: {},
      });
    }
  },

  applySnapshot(snap) {
    // 牌堆翻牌演出冻结期内：暂存权威快照，避免牌堆张数/淘汰/石化/黄牌/手牌数在翻牌前剧透
    if (revealStageActive) {
      stagedSnap = snap;
      const curSnap = get().snap;
      if (!curSnap) {
        // 开局首份快照在翻牌冻结期内抵达（如神阿毛首回合起牌翻 AH！NO 起始牌）：
        // 先落地一份无剧透的开局基线快照（展示座位、手牌与翻牌前牌堆厚度，隐藏未翻出的桌面牌且暂不放行出牌），
        // 避免界面空桌（牌堆 0 / 无座位 / 无手牌）；翻牌完成后由 commitRevealStage 原子落地真实 stagedSnap。
        const pendingFlipCount =
          get().revealed?.source === 'deck' ? get().revealed!.cards.length : 0;
        const bootstrapSnap: GameSnapshot = {
          ...snap,
          table: null,
          tableOwnerId: null,
          tableRankNote: null,
          turnPlayerId: null,
          deckCount: snap.deckCount + pendingFlipCount,
          revealed: [],
          pendingAsk: null,
        };
        const myId = get().myId;
        const myHand = bootstrapSnap.players.find((p) => p.id === myId)?.hand ?? [];
        const myHandIds = new Set(myHand.map((c) => c.id));
        let order: number[] | null = get().handOrder;
        if (get().handOrderFor !== myId) order = loadOrder(myId);
        if (order) {
          const kept = order.filter((id) => myHandIds.has(id));
          const added = sortByRank(myHand.filter((c) => !kept.includes(c.id))).map((c) => c.id);
          order = [...kept, ...added];
        }
        for (const p of bootstrapSnap.players) {
          if (p.believer) believerNameCache.set(p.id, p.name);
        }
        set({
          snap: bootstrapSnap,
          handOrder: order,
          handOrderFor: myId,
          curseActiveIds: bootstrapSnap.cursedPlayerIds,
          curseBaselineLeader: bootstrapSnap.roundLeaderId,
        });
        return;
      }
      // 若同一动作刚出完牌便自动触发翻牌（如钢蛋染红），仅把刚打出的桌面牌同步展现，其余状态保持冻结
      if (Date.now() - get().lastPlayAt < 250 && snap.table && curSnap.table !== snap.table) {
        set({
          snap: {
            ...curSnap,
            table: snap.table,
            tableOwnerId: snap.tableOwnerId,
            tableRankNote: snap.tableRankNote,
          },
        });
      }
      return;
    }
    const {
      selectedCardIds,
      flippedCardId,
      myId,
      handOrder,
      handOrderFor,
      revealed,
      snap: prevSnap,
      enteredCardIds,
      freshCardIds,
      curseActiveIds,
      curseBaselineLeader,
    } = get();
    const myHand = snap.players.find((p) => p.id === myId)?.hand ?? [];
    const myHandIds = new Set(myHand.map((c) => c.id));

    // 翻面选中牌已不在当前桌面（新一轮/被压/自己已出）→ 清空
    const tableCardIds = new Set(snap.table?.cards.map((c) => c.id) ?? []);
    const flipped = flippedCardId !== null && tableCardIds.has(flippedCardId) ? flippedCardId : null;

    // 新摸入我手牌的牌 id（旧快照手牌差集）；首局初始快照跳过——发牌不播入场动画
    let entered = enteredCardIds;
    // 手牌高亮：摸进来还没打出去的牌（打出去/换走自动消失；封顶 12 张防止越积越多）
    let freshIds = freshCardIds.filter((id) => myHandIds.has(id));
    const prevHand = prevSnap?.players.find((p) => p.id === myId)?.hand;
    if (prevHand) {
      const prevIds = new Set(prevHand.map((c) => c.id));
      const fresh = myHand.filter((c) => !prevIds.has(c.id)).map((c) => c.id);
      if (fresh.length > 0) {
        entered = [...entered, ...fresh].slice(-12);
        freshIds = [...freshIds, ...fresh].slice(-12);
      }
    }

    // 手牌顺序：换房间重载持久化顺序；旧顺序里不在手中的剔除，新摸到的牌按默认排序追加在末尾
    let order: number[] | null = handOrder;
    if (handOrderFor !== myId) order = loadOrder(myId);
    if (order) {
      const kept = order.filter((id) => myHandIds.has(id));
      const added = sortByRank(myHand.filter((c) => !kept.includes(c.id))).map((c) => c.id);
      order = [...kept, ...added];
    }

    // 快照翻牌池同步至公开展示区（重连/观股大涨依次选牌：被拿走的牌立即从展示区移除）
    let revealedNext = revealed;
    let flippedNext = get().revealFlippedCount;
    if (snap.revealed.length > 0) {
      const liveIds = new Set(snap.revealed.map((c) => c.id));
      const kept = (revealedNext?.cards ?? []).filter((c) => liveIds.has(c.id));
      const keptIds = new Set(kept.map((c) => c.id));
      const fresh = snap.revealed.filter((c) => !keptIds.has(c.id));
      const removed = kept.length !== (revealedNext?.cards.length ?? 0);
      if (fresh.length > 0 || removed) {
        const nextCards = [...kept, ...fresh];
        revealedNext = {
          cards: nextCards,
          purpose: revealedNext?.purpose ?? STR.game.defaultRevealPurpose,
          source: revealedNext?.source ?? 'hand',
          actorId: revealedNext?.actorId,
          actorName: revealedNext?.actorName,
          ...(revealedNext?.cardOwners?.length ? { cardOwners: revealedNext.cardOwners } : {}),
        };
        flippedNext = fresh.length > 0 ? nextCards.length : Math.min(flippedNext, nextCards.length);
      }
    }

    // 同步信徒名称缓存（防止 cards:drawn 等事件早于快照到达时露出原始 believer:id）
    for (const p of snap.players) {
      if (p.believer) believerNameCache.set(p.id, p.name);
    }

    // 询问已了结，或挂起的询问不再定向我（如隐匿答完→阿色抽你、观股依次自选轮到别人）
    // → 关闭我的弹窗；仍定向我时保留——服务端先发快照、后发定向 game:skill-ask，
    // 多阶段询问的下一步弹窗靠随后的事件更新（过早清空会闪关闪开）
    // 诅咒生效时机（地坛）：turn:started 事件已把基线置空 → 新回合首快照按当前
    // cursedPlayerIds 重取基线（= 本回合生效集）；同一回合内新增的被诅咒者下一轮生效
    const curActive = curseBaselineLeader === snap.roundLeaderId ? curseActiveIds : snap.cursedPlayerIds;
    const myControlledIds = new Set<string>([myId]);
    for (const p of snap.players) {
      if (p.believer?.ownerId === myId) myControlledIds.add(p.id);
    }
    const askedMe =
      (snap.pendingAsk?.playerId ? myControlledIds.has(snap.pendingAsk.playerId) : false) ||
      (snap.pendingAsk?.voters?.some((v) => myControlledIds.has(v)) ?? false);
    const nextAsk = askedMe ? get().skillAsk : null;
    // 询问结束（快照里不再有指向我的询问）：撤掉拖拽/手牌勾选/分配残留
    if (!nextAsk) get().askUiReset();

    const reconciled = reconcileTableLog(
      prevSnap,
      snap,
      get().roundPlayLog,
      get().judgedCards,
      get().tablePlayerId,
      ruChiClearTimer !== null,
    );
    if (reconciled.swept) sweepTableCards();

    // 巨渊《牧云谣》【暂信】盖牌瞬间：检测到新进入 ballot 投票且出牌者为装备《牧云谣》的巨渊
    let muYunYaoSealVfx: MuYunYaoVfxPayload | undefined;
    const curPendingAsk = snap.pendingAsk;
    const isNewBallot =
      curPendingAsk?.kind === 'ballot' &&
      (prevSnap?.pendingAsk?.kind !== 'ballot' ||
        prevSnap?.pendingAsk?.prompt !== curPendingAsk.prompt ||
        prevSnap?.turnPlayerId !== snap.turnPlayerId);
    if (isNewBallot && curPendingAsk && snap.turnPlayerId) {
      const ballotActor = snap.players.find((p) => p.id === snap.turnPlayerId);
      const ballotRoomP = get().room?.players.find((rp) => rp.id === snap.turnPlayerId);
      if (ballotActor) {
        const sid = resolvePlayerSkinId(
          ballotActor.roleId,
          { isMe: ballotActor.id === myId, isBot: ballotRoomP?.isBot ?? false, remoteSkinId: ballotRoomP?.roleSkinId },
          loadSkins(),
        );
        if (isMuYunYaoSkin(ballotActor.roleId, sid)) {
          muYunYaoSealVfx = {
            id: Date.now() + Math.floor(Math.random() * 1000),
            kind: 'seal',
            actorId: ballotActor.id,
            declaredRank: parseDeclaredRankFromText(curPendingAsk.prompt),
          };
        }
      }
    }

    if (muYunYaoSealVfx) {
      lastOtherVfxAt = Date.now();
    }

    // 海棠《银鳞渡》【洄游】银鱼逆流：
    // 1. 海棠为起牌者（或起牌首手）时不播放银鱼环，仅由桌布水流反向与边框反馈；
    // 2. 只要有其他大牌 / 技能 / 翻牌特效在播或刚触发，自动让路跳过，仅由桌布反馈；无冷却。
    let yinLinDuHuiYouVfx: YinLinDuVfxPayload | undefined;
    const orderFlippedInRound = Boolean(
      prevSnap && prevSnap.roundSeq === snap.roundSeq && prevSnap.orderReversed !== snap.orderReversed,
    );
    if (orderFlippedInRound) {
      const skinsNowSnap = loadSkins();
      const domTableSnap = typeof document !== 'undefined' ? document.documentElement.dataset.table : undefined;
      const roomNowSnap = get().room;
      const yldFishy = snap.players.find((p) => {
        if (p.roleId !== 'fishy') return false;
        const rp = roomNowSnap?.players.find((x) => x.id === p.id);
        const sid = resolvePlayerSkinId(
          p.roleId,
          { isMe: p.id === myId, isBot: rp?.isBot ?? false, remoteSkinId: rp?.roleSkinId },
          skinsNowSnap,
        );
        return isYinLinDuSkin(p.roleId, sid);
      });
      if (yldFishy || domTableSnap === YIN_LIN_DU_SKIN_ID) {
        const flipperId = yldFishy?.id ?? snap.tableOwnerId ?? myId;
        const isLeaderOrLeadPlay = Boolean(
          (yldFishy && snap.roundLeaderId === yldFishy.id) || prevSnap?.table === null,
        );
        const curState = get();
        const hasOtherActiveVfx = Boolean(
          muYunYaoSealVfx ||
            revealedNext ||
            curState.revealStaging ||
            curState.skinVfx ||
            curState.fengYeCiVfx ||
            curState.muYunYaoVfx ||
            curState.dunhuangFx ||
            curState.footballCardVfx ||
            (curState.yinLinDuVfx && curState.yinLinDuVfx.kind !== 'hui-you') ||
            Date.now() - lastOtherVfxAt < 500,
        );
        if (shouldPlayYinLinDuHuiYouVfx({ orderFlippedInRound, isLeaderOrLeadPlay, hasOtherActiveVfx })) {
          yinLinDuHuiYouVfx = {
            id: Date.now() + Math.floor(Math.random() * 1000) + 51,
            kind: 'hui-you',
            actorId: flipperId,
            reversed: snap.orderReversed,
          };
        }
      }
    }

    set((s) => ({
      snap,
      roundPlayLog: reconciled.roundPlayLog,
      judgedCards: reconciled.judgedCards,
      tablePlayerId: reconciled.tablePlayerId,
      tableSideCards: snap.tableSide,
      stagedDiscards: snap.stagedDiscards,
      selectedCardIds: selectedCardIds.filter((id) => myHandIds.has(id)),
      flippedCardId: flipped,
      skillAsk: nextAsk,
      revealed: revealedNext,
      revealFlippedCount: flippedNext,
      handOrder: order,
      handOrderFor: myId,
      enteredCardIds: entered,
      freshCardIds: freshIds,
      curseActiveIds: curActive,
      curseBaselineLeader: snap.roundLeaderId,
      ...(muYunYaoSealVfx ? { muYunYaoVfx: muYunYaoSealVfx } : {}),
      ...(yinLinDuHuiYouVfx
        ? { yinLinDuVfx: yinLinDuHuiYouVfx }
        : (muYunYaoSealVfx || revealedNext) && s.yinLinDuVfx?.kind === 'hui-you'
          ? { yinLinDuVfx: null }
          : {}),
    }));
  },

  applyEvent(e) {
    // 牌堆翻牌演出冻结期：拦截后果类事件按序暂存；若收到新的出牌或终局则立刻结算同步不脱节
    if (revealStageActive && !replayingStagedEvents) {
      if (e.type === 'cards:played' || e.type === 'table:attributed' || e.type === 'table:side') {
        commitRevealStage(true);
      } else if (e.type === 'game:ended') {
        stagedEvents.push(e);
        get().flipAllRevealed();
        return;
      } else if (e.type !== 'cards:revealed') {
        stagedEvents.push(e);
        return;
      }
    }
    const { room, toast } = get();
    const playerNameOf = (id: string): string =>
      get().snap?.players.find((p) => p.id === id)?.name ??
      room?.players.find((p) => p.id === id)?.name ??
      believerNameCache.get(id) ??
      (id.startsWith('believer:') ? '信徒' : id);
    const playerObjOf = (id: string): { id: string; name: string; roleId?: string } | undefined => {
      const sp = get().snap?.players.find((p) => p.id === id);
      if (sp) return sp;
      const rp = room?.players.find((p) => p.id === id);
      return rp;
    };
    const isSelfOrBeliever = (id: string): boolean => {
      const myId = get().myId;
      if (id === myId) return true;
      return get().snap?.players.find((p) => p.id === id)?.believer?.ownerId === myId;
    };
    switch (e.type) {
      case 'cards:played': {
        const wasRuChiPending = ruChiClearTimer !== null;
        cancelRuChiClear();
        const combo = e.combo as Combo;
        const actorId = e.playerId as string;
        const isSelfFollow = e.selfFollow === true;
        const rev = get().snap?.orderReversed ?? false;
        const isBigPlay = isSelfOrBeliever(actorId) && isBigPlayCombo(combo, rev);

        // 修勾《枫夜辞》【狂吠】与双形态大牌特效判定
        const actorObj = playerObjOf(actorId);
        const actorRoom = room?.players.find((rp) => rp.id === actorId);
        const actorRoleId = actorObj?.roleId;
        const skinsNow = loadSkins();
        const actorSkin = actorRoleId
          ? resolvePlayerSkinId(
              actorRoleId,
              { isMe: actorId === get().myId, isBot: actorRoom?.isBot ?? false, remoteSkinId: actorRoom?.roleSkinId },
              skinsNow,
            )
          : undefined;
        const actorIsFyc = Boolean(actorRoleId && isFengYeCiSkin(actorRoleId, actorSkin));
        const actorIsMyy = Boolean(actorRoleId && isMuYunYaoSkin(actorRoleId, actorSkin));
        const actorIsYld = Boolean(actorRoleId && isYinLinDuSkin(actorRoleId, actorSkin));
        const wasMyyBallotPending =
          actorIsMyy &&
          get().snap?.pendingAsk?.kind === 'ballot' &&
          get().snap?.turnPlayerId === actorId &&
          get().muYunYaoVfx?.kind !== 'challenge-fail' &&
          get().muYunYaoVfx?.kind !== 'challenge-success';
        let kuangFeiNextForm: FengYeCiForm | null = null;
        if (isSelfFollow && actorIsFyc) {
          const curForm: FengYeCiForm = get().doggieForms[actorId] ?? 'A';
          kuangFeiNextForm = curForm === 'A' ? 'B' : 'A';
        }
        const domTableNow = typeof document !== 'undefined' ? document.documentElement.dataset.table : undefined;
        const isFycBigPlay =
          isBigPlay &&
          !kuangFeiNextForm &&
          (actorIsFyc || domTableNow === 'feng-ye-ci-a' || domTableNow === 'feng-ye-ci-b');
        const isMyyBigPlay =
          isBigPlay &&
          !wasMyyBallotPending &&
          !kuangFeiNextForm &&
          !isFycBigPlay &&
          (actorIsMyy || domTableNow === 'mu-yun-yao');
        const yldBigPlayPlan =
          isBigPlay &&
          !wasMyyBallotPending &&
          !kuangFeiNextForm &&
          !isFycBigPlay &&
          !isMyyBigPlay &&
          (actorIsYld || domTableNow === YIN_LIN_DU_SKIN_ID)
            ? classifyYinLinDuBigPlay(combo, rev)
            : null;
        const isYldBigPlay = yldBigPlayPlan !== null;
        const bigPlayFycForm: FengYeCiForm = actorIsFyc
          ? (get().doggieForms[actorId] ?? 'A')
          : domTableNow === 'feng-ye-ci-b'
            ? 'B'
            : 'A';
        const bigPlayIntensity: 'normal' | 'epic' =
          combo.type === 'bomb' || combo.type === 'jokerPair' ? 'epic' : 'normal';
        const actorDunhuangSkin = getSeasonSkinById(actorSkin);
        const dunhuangPlayGlow: DunhuangFxTriggerPayload | null =
          isBigPlay && actorDunhuangSkin
            ? {
                id: Date.now() + Math.floor(Math.random() * 1000),
                skinId: actorDunhuangSkin.id,
                primitive: 'playGlow',
                title: actorDunhuangSkin.name,
                cardLabel: combo.label.slice(0, 2),
              }
            : null;

        const nowTs = Date.now();
        const triggersOtherPlayVfx = Boolean(
          wasMyyBallotPending ||
            isMyyBigPlay ||
            kuangFeiNextForm ||
            isFycBigPlay ||
            isBigPlay ||
            dunhuangPlayGlow,
        );
        if (triggersOtherPlayVfx || isYldBigPlay) lastOtherVfxAt = nowTs;
        set((s) => {
          // 只撤销出牌者自己的「过」气泡；其他人的气泡按各自 2.6s 计时自然消失
          // （此前整体清空 passedAt 会让真正过牌的人闪一下就没，2026-12-06 用户反馈）
          const nextPassed = { ...s.passedAt };
          delete nextPassed[actorId];
          const baseLog = wasRuChiPending ? [] : s.roundPlayLog;
          return {
            tablePlayerId: actorId,
            passedAt: nextPassed,
            tableSideCards: [],
            ...(wasRuChiPending ? { judgedCards: [] } : {}),
            lastPlayAt: nowTs,
            roundPlayLog: [...baseLog, { playerId: actorId, combo }],
            ...(wasMyyBallotPending
              ? {
                  muYunYaoVfx: {
                    id: nowTs + Math.floor(Math.random() * 1000) + 31,
                    kind: 'accept' as const,
                    actorId,
                  },
                }
              : isMyyBigPlay
                ? {
                    muYunYaoVfx: {
                      id: nowTs + Math.floor(Math.random() * 1000) + 33,
                      kind: 'big-play' as const,
                      actorId,
                      intensity: bigPlayIntensity,
                    },
                  }
                : {}),
            ...(yldBigPlayPlan
              ? {
                  yinLinDuVfx: {
                    id: nowTs + Math.floor(Math.random() * 1000) + 37,
                    kind: yldBigPlayPlan.kind,
                    actorId,
                    reversed: rev,
                    isPair: yldBigPlayPlan.isPair,
                  },
                }
              : triggersOtherPlayVfx && s.yinLinDuVfx?.kind === 'hui-you'
                ? { yinLinDuVfx: null }
                : {}),
            ...(kuangFeiNextForm
              ? {
                  doggieForms: { ...s.doggieForms, [actorId]: kuangFeiNextForm },
                  doggieFormAnimLockUntil: actorId === s.myId ? nowTs + 1150 : s.doggieFormAnimLockUntil,
                  fengYeCiVfx: {
                    id: nowTs + Math.floor(Math.random() * 1000),
                    actorId,
                    skill: 'kuang-fei' as const,
                    form: kuangFeiNextForm,
                  },
                }
              : isFycBigPlay
                ? {
                    fengYeCiVfx: {
                      id: nowTs + Math.floor(Math.random() * 1000),
                      actorId,
                      skill: 'big-play' as const,
                      form: bigPlayFycForm,
                      intensity: bigPlayIntensity,
                    },
                  }
                : {}),
            ...(isBigPlay && !kuangFeiNextForm && !isFycBigPlay && !isMyyBigPlay && !isYldBigPlay
              ? {
                  skinVfx: {
                    id: nowTs + Math.floor(Math.random() * 1000),
                    kind: 'bigPlay' as const,
                    intensity: bigPlayIntensity,
                    label: combo.label,
                    sub: playerNameOf(actorId),
                    reversed: rev,
                  },
                }
              : {}),
            ...(dunhuangPlayGlow ? { dunhuangFx: dunhuangPlayGlow } : {}),
          };
        });
        if (kuangFeiNextForm && actorId === get().myId && get().room) {
          getSocket().emit(CLIENT_EVENTS.roomSetSkin, {
            skinId: FENG_YE_CI_SKIN_ID,
            serial: loadWushuangSerial(),
            form: kuangFeiNextForm,
          });
        }
        scheduleRevealClear(get().revealed?.cards.length ?? 0);
        break;
      }
      case 'table:attributed': {
        // 桌面一手牌归属改写（再问/亢奋）：记录末条同步改归属（同手牌不新增）
        const to = e.playerId as string;
        set((s) => {
          const log = [...s.roundPlayLog];
          const last = log[log.length - 1];
          const c0 = last?.combo.cards[0]?.id;
          const e0 = (e.combo as Combo).cards[0]?.id;
          if (last && c0 !== undefined && c0 === e0) {
            log[log.length - 1] = { playerId: to, combo: last.combo };
          }
          return { tablePlayerId: to, roundPlayLog: log };
        });
        break;
      }
      case 'table:side':
        set((s) => ({ tableSideCards: [...s.tableSideCards, e.card as Card] }));
        break;
      case 'passed': {
        const pid = e.playerId as string;
        set((s) => ({ passedAt: { ...s.passedAt, [pid]: Date.now() } }));
        break;
      }
      case 'round:ended': {
        lastRoundEndedAt = Date.now();
        cancelDrawnToast(); // 轮末摸牌由 roundEndToast 播报（避免「摸了 N 张」重复）
        const curRev = get().revealed;
        const keepReveal = !!curRev;
        if (!keepReveal) cancelRevealClear();
        cancelRuChiClear();
        if ((e as { byRuChi?: boolean }).byRuChi) {
          // 如痴（呓述者）瞬间收轮：先清空展示牌与新牌高亮，保留桌面出牌记录 1.8s 作为视觉缓冲
          set({
            ...(keepReveal ? {} : { revealed: null }),
            freshCardIds: [],
          });
          ruChiClearTimer = setTimeout(() => {
            ruChiClearTimer = null;
            sweepTableCards();
            useStore.setState({
              tablePlayerId: null,
              roundPlayLog: [],
              judgedCards: [],
              tableSideCards: [],
            });
          }, 1800);
        } else {
          // 本轮牌全部进弃牌堆：清桌前先触发聚拢飞出动画，再清空中央暂存区与出牌记录
          sweepTableCards();
          set({
            tablePlayerId: null,
            roundPlayLog: [],
            judgedCards: [],
            tableSideCards: [],
            ...(keepReveal ? {} : { revealed: null }),
            freshCardIds: [],
          });
        }
        if (keepReveal && curRev) {
          scheduleRevealClear(curRev.cards.length);
        }
        const last = playerObjOf(e.lastPlayerId as string);
        if (e.byDeferred) {
          // 楼兰（公主）诅咒：她接上最后一手就直接收轮——不是「无人能管」，别播那句播报
        } else if (e.ledBy && e.ledBy !== e.lastPlayerId) {
          const banner = playerObjOf(e.ledBy as string);
          if (banner) {
            const kind = e.takeoverKind as 'curse' | 'forceLeader' | 'eliminated' | undefined;
            const sName = e.takeoverSkillName as string | undefined;
            const drewLabel = Number(e.drew) < 0 ? '若干' : String(e.drew);
            if (kind === 'forceLeader') {
              toast(
                'info',
                STR.game.forceLeaderTakeover
                  .replace('{skillPrefix}', sName ? `【${sName}】` : '')
                  .replace('{name}', banner.name)
                  .replace('{n}', drewLabel)
              );
            } else if (kind === 'eliminated') {
              toast(
                'info',
                STR.game.eliminatedTakeover
                  .replace('{skillPrefix}', sName ? `【${sName}】` : '')
                  .replace('{name}', banner.name)
                  .replace('{n}', drewLabel)
              );
            } else {
              toast(
                'info',
                STR.game.curseTakeover
                  .replace('{skill}', sName ?? '地坛')
                  .replace('{name}', banner.name)
                  .replace('{n}', drewLabel)
              );
            }
          }
        } else if (last) {
          const isMystic = last.roleId === 'xin-jian' && last.id !== get().myId;
          toast(
            'info',
            isMystic
              ? STR.game.roundEndToastMystic.replace('{name}', last.name)
              : STR.game.roundEndToast.replace('{name}', last.name).replace('{n}', String(e.drew))
          );
        }
        break;
      }
      case 'skill:triggered': {
        // 自定义摸牌（Elm 开发者账号）：换牌播报（roleId 'dev' 非角色，用固定文案）
        const role = getRole(e.roleId as string);
        const skillName = e.roleId === 'dev'
          ? STR.game.devSwapSkillName
          : role?.skills.find((s) => s.id === e.skillId)?.name ?? (e.skillId as string);
        const actorId = e.playerId as string;
        const actorName = playerNameOf(actorId);
        const rawText = String(e.text ?? '');
        const allPlayers = get().snap?.players ?? room?.players ?? [];
        const { item, targetIds, tone } = buildSkillFeed(actorId, actorName, skillName, rawText, allPlayers);
        const triggerSkillVfx = isSelfOrBeliever(actorId);
        const now = Date.now();

        enqueueSkillToast(item);
        let footballCardVfx: { id: number; kind: 'yellow' | 'red' | 'clear'; text: string } | undefined;
        if (e.skillId === 'ran-hong') {
          if (rawText.includes('红牌罚下')) {
            footballCardVfx = { id: now + Math.floor(Math.random() * 1000), kind: 'red', text: item.effect };
          } else if (rawText.includes('一张黄牌警告')) {
            footballCardVfx = { id: now + Math.floor(Math.random() * 1000), kind: 'yellow', text: item.effect };
          } else if (rawText.includes('撤销自身 1 张黄牌')) {
            footballCardVfx = { id: now + Math.floor(Math.random() * 1000), kind: 'clear', text: item.effect };
          }
          if (footballCardVfx) {
            const vfxId = footballCardVfx.id;
            setTimeout(() => {
              if (get().footballCardVfx?.id === vfxId) set({ footballCardVfx: null });
            }, 2400);
          }
        }
        // 修勾《枫夜辞》【答疑】：保持当前形态并触发对应形态专属光效
        let daYiVfx: { id: number; actorId: string; skill: 'da-yi'; form: FengYeCiForm } | undefined;
        if (e.roleId === 'doggie' && e.skillId === 'da-yi') {
          const actorRoom = room?.players.find((rp) => rp.id === actorId);
          const actorSkin = resolvePlayerSkinId(
            'doggie',
            { isMe: actorId === get().myId, isBot: actorRoom?.isBot ?? false, remoteSkinId: actorRoom?.roleSkinId },
            loadSkins(),
          );
          if (isFengYeCiSkin('doggie', actorSkin)) {
            daYiVfx = {
              id: now + Math.floor(Math.random() * 1000),
              actorId,
              skill: 'da-yi',
              form: get().doggieForms[actorId] ?? 'A',
            };
          }
        }
        // 巨渊《牧云谣》【暂信】质疑失败/成功 & 【晋升】不可质疑盖牌特效
        let myySkillVfx: MuYunYaoVfxPayload | undefined;
        if (e.roleId === 'juyuan' && (e.skillId === 'zan-xin' || e.skillId === 'jin-sheng')) {
          const actorRoom = room?.players.find((rp) => rp.id === actorId);
          const actorSkin = resolvePlayerSkinId(
            'juyuan',
            { isMe: actorId === get().myId, isBot: actorRoom?.isBot ?? false, remoteSkinId: actorRoom?.roleSkinId },
            loadSkins(),
          );
          if (isMuYunYaoSkin('juyuan', actorSkin)) {
            if (e.skillId === 'jin-sheng') {
              myySkillVfx = {
                id: now + Math.floor(Math.random() * 1000) + 41,
                kind: 'jin-sheng-seal',
                actorId,
                declaredRank: parseDeclaredRankFromText(rawText),
              };
            } else if (rawText.includes('质疑失败')) {
              const matchedTargets = (get().snap?.players ?? [])
                .filter((p) => p.id !== actorId && rawText.includes(p.name))
                .map((p) => p.id);
              myySkillVfx = {
                id: now + Math.floor(Math.random() * 1000) + 42,
                kind: 'challenge-fail',
                actorId,
                targetIds: matchedTargets,
              };
            } else if (rawText.includes('被识破')) {
              myySkillVfx = {
                id: now + Math.floor(Math.random() * 1000) + 43,
                kind: 'challenge-success',
                actorId,
              };
            }
          }
        }
        // 海棠《银鳞渡》【隐匿】潜波重铸特效
        let yldSkillVfx: YinLinDuVfxPayload | undefined;
        if (e.roleId === 'fishy' && e.skillId === 'yin-ni') {
          const actorRoom = room?.players.find((rp) => rp.id === actorId);
          const actorSkin = resolvePlayerSkinId(
            'fishy',
            { isMe: actorId === get().myId, isBot: actorRoom?.isBot ?? false, remoteSkinId: actorRoom?.roleSkinId },
            loadSkins(),
          );
          if (isYinLinDuSkin('fishy', actorSkin)) {
            yldSkillVfx = {
              id: now + Math.floor(Math.random() * 1000) + 47,
              kind: 'yin-ni',
              actorId,
            };
          }
        }
        // 敦煌壁画赛季皮肤 10 角色技能钩子：命中已装备对应皮肤的发动者时派发 4 大特效原语
        let dunhuangSkillFx: DunhuangFxTriggerPayload | null = null;
        if (typeof e.roleId === 'string' && typeof e.skillId === 'string') {
          const actorRoom = room?.players.find((rp) => rp.id === actorId);
          const actorSkin = resolvePlayerSkinId(
            e.roleId,
            { isMe: actorId === get().myId, isBot: actorRoom?.isBot ?? false, remoteSkinId: actorRoom?.roleSkinId },
            loadSkins(),
          );
          const seasonSkin = getSeasonSkinById(actorSkin);
          if (seasonSkin) {
            const firstTargetName = targetIds[0] ? playerNameOf(targetIds[0]) : undefined;
            dunhuangSkillFx = resolveDunhuangSkillFx(
              seasonSkin,
              e.skillId,
              rawText,
              actorName,
              firstTargetName,
              now + Math.floor(Math.random() * 1000),
            );
          }
        }
        const triggersOtherSkillVfx = Boolean(
          footballCardVfx || daYiVfx || myySkillVfx || dunhuangSkillFx || triggerSkillVfx,
        );
        if (triggersOtherSkillVfx || yldSkillVfx) lastOtherVfxAt = now;
        set((s) => {
          const nextHits = { ...s.skillHitAt };
          for (const tid of targetIds) nextHits[tid] = { at: now, tone };
          return {
            skillActorAt: { ...s.skillActorAt, [actorId]: now },
            skillHitAt: nextHits,
            ...(e.banner ? { banner: { kind: 'skill' as const, text: item.formatted } } : {}),
            ...(footballCardVfx ? { footballCardVfx } : {}),
            ...(daYiVfx ? { fengYeCiVfx: daYiVfx } : {}),
            ...(myySkillVfx ? { muYunYaoVfx: myySkillVfx } : {}),
            ...(yldSkillVfx
              ? { yinLinDuVfx: yldSkillVfx }
              : triggersOtherSkillVfx && s.yinLinDuVfx?.kind === 'hui-you'
                ? { yinLinDuVfx: null }
                : {}),
            ...(dunhuangSkillFx ? { dunhuangFx: dunhuangSkillFx } : {}),
            ...(triggerSkillVfx && !daYiVfx && !myySkillVfx && !yldSkillVfx && !dunhuangSkillFx
              ? {
                  skinVfx: {
                    id: now + Math.floor(Math.random() * 1000),
                    kind: 'skill' as const,
                    intensity: (e.banner ? 'epic' : 'normal') as 'normal' | 'epic',
                    label: item.skill,
                    sub: actorName,
                  },
                }
              : {}),
          };
        });
        break;
      }
      case 'deck:recycled': {
        toast('info', STR.game.deckRecycled.replace('{n}', String(e.count)));
        break;
      }
      case 'skill:peek': {
        // 窃笑（轴承）/ 保密（房导）：服务端定向发我的私密查看结果 → 合并进列表展示（多人同时看时不覆盖）
        const tid = e.targetId as string;
        const cards = e.cards as Card[];
        const sourceSkillName = e.sourceSkillName as string | undefined;
        set((s) => ({
          peekedHands: [
            ...s.peekedHands.filter((x) => x.targetId !== tid),
            { targetId: tid, cards, sourceSkillName },
          ],
        }));
        break;
      }
      case 'player:petrified': {
        const pid = e.playerId as string;
        const rounds = (e.rounds as number) ?? 0;
        const sName = (e.sourceSkillName as string | undefined) ?? '石化';
        const name = playerNameOf(pid);
        const at = Date.now();
        if (rounds > 0) {
          set((s) => ({
            petrifyAnim: { ...s.petrifyAnim, [pid]: { phase: 'enter', at } },
            skillHitAt: { ...s.skillHitAt, [pid]: { at, tone: 'harm' } },
          }));
          toast(
            'info',
            STR.game.petrifyEnterToast
              .replace('{skill}', sName)
              .replace('{name}', name)
              .replace('{n}', String(rounds))
          );
          setTimeout(() => {
            set((s) => {
              if (s.petrifyAnim[pid]?.at !== at) return s;
              const next = { ...s.petrifyAnim };
              delete next[pid];
              return { petrifyAnim: next };
            });
          }, 700);
        } else {
          set((s) => ({ petrifyAnim: { ...s.petrifyAnim, [pid]: { phase: 'shatter', at } } }));
          toast('info', STR.game.petrifyClearToast.replace('{name}', name));
          setTimeout(() => {
            set((s) => {
              if (s.petrifyAnim[pid]?.at !== at) return s;
              const next = { ...s.petrifyAnim };
              delete next[pid];
              return { petrifyAnim: next };
            });
          }, 750);
        }
        break;
      }
      case 'player:skillsLost': {
        const pid = e.playerId as string;
        const name = (e.name as string | undefined) ?? playerNameOf(pid);
        const sName = (e.sourceSkillName as string | undefined) ?? '失技';
        const now = Date.now();
        set((s) => ({
          skillsLostAt: { ...s.skillsLostAt, [pid]: now },
          skillHitAt: { ...s.skillHitAt, [pid]: { at: now, tone: 'harm' } },
        }));
        toast('info', STR.game.skillsLostToast.replace('{skill}', sName).replace('{name}', name));
        break;
      }
      case 'skill:peeked': {
        // 窃笑（轴承）：被查看者收到的定向提示（其余人不知道）
        const viewer = playerNameOf(e.viewerId as string);
        toast('info', STR.game.peekedToast.replace('{name}', viewer));
        break;
      }
      case 'player:eliminated': {
        scheduleRevealClear(get().revealed?.cards.length ?? 0);
        const name = playerNameOf(e.playerId as string);
        toast('info', STR.game.eliminatedToast.replace('{name}', name).replace('{reason}', String(e.reason)));
        set((s) => ({
          banner: { kind: 'eliminated', text: STR.game.eliminatedBanner.replace('{name}', name) },
          eliminatedAt: { ...s.eliminatedAt, [e.playerId as string]: Date.now() },
        }));
        break;
      }
      case 'believer:summoned': {
        const bId = e.believerId as string | undefined;
        const bName = (e.name as string | undefined) ?? '信徒';
        if (bId) believerNameCache.set(bId, bName);
        toast('info', `【${e.kind === 'native' ? '信徒' : '感化'}】召唤了 ${bName}！`);
        if (e.ownerId === get().myId) {
          lastOtherVfxAt = Date.now();
          set((s) => ({
            ...(s.yinLinDuVfx?.kind === 'hui-you' ? { yinLinDuVfx: null } : {}),
            skinVfx: {
              id: Date.now() + Math.floor(Math.random() * 1000),
              kind: 'summon',
              intensity: 'epic',
              label: e.kind === 'native' ? '飞莺降临' : '感化 · 飞莺寄生',
              sub: bName,
            },
          }));
        }
        break;
      }
      case 'believer:removed': {
        const bReason = (e.reason as string | undefined) ?? '离开牌桌';
        const bLabel = e.kind === 'native' ? '原生信徒' : '寄生信徒';
        toast('info', `${bLabel}已消失（${bReason}）`);
        break;
      }
      case 'cards:revealed': {
        const cards = (e.cards as Card[] | undefined) ?? [];
        if (cards.length > 0) {
          lastOtherVfxAt = Date.now();
          if (get().yinLinDuVfx?.kind === 'hui-you') set({ yinLinDuVfx: null });
          const purpose =
            (e.purpose as string | undefined) ?? get().revealed?.purpose ?? STR.game.defaultRevealPurpose;
          const source: 'deck' | 'hand' = (e.source as 'deck' | 'hand' | undefined) ?? 'deck';
          const revealerId = e.playerId as string;
          const revealer = playerNameOf(revealerId);
          const cardOwners = e.cardOwners as { playerId: string; playerName: string; badge?: string }[] | undefined;

          if (source === 'hand') {
            // 手牌/暗牌直接亮出（茄汤/吐饼/暂信/博弈/阻滞等）：不走点牌堆顶翻牌，立即明牌展示
            if (revealStageActive) commitRevealStage(true);
            cancelRevealClear();
            const prev = get().revealed;
            const isNewHandStream =
              !prev || prev.source !== 'hand' || prev.purpose !== purpose || purpose.includes('茄汤') || Date.now() - lastRevealAt > 300;
            const base = isNewHandStream ? [] : (prev?.cards ?? []);
            const seen = new Set(base.map((c) => c.id));
            const fresh = cards.filter((c) => !seen.has(c.id));
            if (fresh.length > 0) {
              const nextCards = [...base, ...fresh];
              lastRevealAt = Date.now();
              set({
                revealed: {
                  cards: nextCards,
                  purpose,
                  source: 'hand',
                  actorId: revealerId,
                  actorName: revealer,
                  ...(cardOwners?.length ? { cardOwners } : {}),
                },
                revealFlippedCount: nextCards.length,
                revealStaging: false,
              });
              scheduleRevealClearAfterFlipped(2800);
              if (isNewHandStream) {
                toast(
                  'info',
                  STR.game.revealedToast
                    .replace('{name}', revealer)
                    .replace('{n}', String(fresh.length))
                    .replace('{purpose}', purpose)
                );
              }
            }
            break;
          }

          // 从中央牌堆顶翻出的判定/展示牌：进入实体桌面零剧透演出冻结层（绝不提前泄露总张数与结算后果）
          const prev = get().revealed;
          const isNewStream =
            !prev || prev.source !== 'deck' || prev.purpose !== purpose || Date.now() - lastRevealAt > 300;
          if (isNewStream && revealStageActive) {
            commitRevealStage(true);
          }
          cancelRevealClear();
          const base = isNewStream ? [] : (get().revealed?.cards ?? []);
          const seen = new Set(base.map((c) => c.id));
          const fresh = cards.filter((c) => !seen.has(c.id));
          if (fresh.length > 0) {
            const nextCards = [...base, ...fresh];
            const prevOwners = isNewStream ? [] : (prev?.cardOwners ?? []);
            const nextOwners = cardOwners?.length
              ? [...prevOwners, ...cardOwners]
              : prevOwners.length > 0
                ? prevOwners
                : undefined;
            const nextRevealed = {
              cards: nextCards,
              purpose,
              source: 'deck' as const,
              actorId: isNewStream ? revealerId : (prev?.actorId ?? revealerId),
              actorName: isNewStream ? revealer : (prev?.actorName ?? revealer),
              ...(nextOwners ? { cardOwners: nextOwners } : {}),
            };
            lastRevealAt = Date.now();
            revealStageActive = true;
            set({
              revealed: nextRevealed,
              ...(isNewStream ? { revealFlippedCount: 0 } : {}),
              revealStaging: true,
            });
            // 新流开始仅播报「谁触发了什么判定」，严格隐藏总张数；仅翻牌者本人在手动模式下提示点击牌堆
            if (isNewStream) {
              const isMyReveal = isLocalPlayerRevealer(nextRevealed, get().myId, get().snap?.players);
              const tpl =
                get().revealMode === 'manual' && isMyReveal
                  ? STR.game.revealDeckStartToast
                  : STR.game.revealDeckAutoStartToast;
              toast('info', tpl.replace('{name}', revealer).replace('{purpose}', purpose));
            }
          }
        }
        break;
      }
      case 'turn:started':
        set((s) => ({
          turnSeq: s.turnSeq + 1,
          curseBaselineLeader: '', // 诅咒基线失效 → 下一快照按新回合的 cursedPlayerIds 重取
        }));
        scheduleRevealClear(get().revealed?.cards.length ?? 0);
        break;
      case 'cards:drawn': {
        // 别人摸牌 toast（自己的摸牌由手牌动画反馈）；轮末摸牌会紧随 round:ended，
        // 延迟 80ms 播出并在 round:ended 撤销，避免与「无人能管…继续出」重复
        const drawPlayerId = e.playerId as string;
        const drawCount = Math.max(1, Number(e.count ?? 1));
        const isMeDraw = drawPlayerId === get().myId;
        const drawnPlayer = playerObjOf(drawPlayerId);
        const isMystic = drawnPlayer?.roleId === 'xin-jian' && !isMeDraw;
        const afterRoundEnd = Date.now() - lastRoundEndedAt < 200;
        const drawInitialDelay = afterRoundEnd ? 120 : 0;
        // 摸牌飞行动画期间标记 drawBusy，让技能询问倒计时暂停不偷走玩家时间
        markDrawBusy(Math.min(1300, 420 + drawCount * 65 + drawInitialDelay));
        set((s) => ({
          drawnAt: { ...s.drawnAt, [drawPlayerId]: Date.now() },
        }));
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            flyDrawCards(drawPlayerId, drawCount, isMeDraw, isMystic, drawInitialDelay);
          });
        }
        if (isMeDraw) break;
        cancelDrawnToast();
        pendingDrawnToast = {
          playerId: e.playerId as string,
          timer: setTimeout(() => {
            pendingDrawnToast = null;
            const drawnName = playerNameOf(drawPlayerId);
            get().toast(
              'info',
              isMystic
                ? STR.game.drawnToastMystic.replace('{name}', drawnName)
                : STR.game.drawnToast.replace('{name}', drawnName).replace('{n}', String(e.count))
            );
          }, 80),
        };
        break;
      }
      case 'game:ended': {
        cancelDrawnToast();
        const curRev = get().revealed;
        if (!curRev) cancelRevealClear();
        // 胜负走顶部横幅 + 终局弹窗，不再发重复 info toast
        const winner = playerObjOf(e.winnerId as string);
        set({
          // 终局保留最后一手出牌记录与未播完的判定/展示牌，弹窗延迟出现让玩家看清
          judgedCards: [],
          banner: winner
            ? { kind: 'win', text: STR.game.winnerTitle.replace('{name}', winner.name) }
            : { kind: 'draw', text: STR.game.drawTitle },
        });
        if (curRev) {
          scheduleRevealClear(curRev.cards.length);
        }
        break;
      }
      default:
        break;
    }
  },
}));
