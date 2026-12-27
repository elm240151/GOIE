// Socket.IO 协议：事件名常量 + 载荷类型（两端共用，避免字符串漂移）

import type { DevCardSpec } from '../roles/types';
import type { GachaVisualTier, SkinQuality } from '../skins/catalog';

export type RoomMode = 'casual' | 'match';

/** 战绩里的对局模式：普通 / 线上比赛 / 纯 BP 线下辅助模式 */
export type MatchMode = RoomMode | 'bp';

export const CLIENT_EVENTS = {
  authLogin: 'auth:login',
  authLogout: 'auth:logout',
  authRename: 'auth:rename',
  shopBuySkin: 'shop:buySkin',
  shopExchangeSkin: 'shop:exchangeSkin',
  gachaPull: 'gacha:pull',
  gachaClaimChest: 'gacha:claimChest',
  adminListPlayers: 'admin:listPlayers',
  adminGrantSkin: 'admin:grantSkin',
  adminRevokeSkin: 'admin:revokeSkin',
  adminAdjustBalance: 'admin:adjustBalance',
  adminGrantAllPoints: 'admin:grantAllPoints',
  adminDeletePlayer: 'admin:deletePlayer',
  roomCreate: 'room:create',
  roomJoin: 'room:join',
  roomRejoin: 'room:rejoin',
  roomSetMode: 'room:setMode',
  roleSelect: 'role:select',
  bpBan: 'bp:ban',
  bpPick: 'bp:pick',
  /** 纯 BP 模拟器：保存本局 BP + 胜负结果 */
  bpMatchSave: 'bp:saveMatch',
  /** 纯 BP 联机房间 */
  bpRoomCreate: 'bpRoom:create',
  bpRoomJoin: 'bpRoom:join',
  bpRoomRejoin: 'bpRoom:rejoin',
  bpRoomLeave: 'bpRoom:leave',
  bpRoomClaimSeat: 'bpRoom:claimSeat',
  bpRoomSetProxy: 'bpRoom:setProxy',
  bpRoomUpdateSeats: 'bpRoom:updateSeats',
  bpRoomAction: 'bpRoom:action',
  bpRoomSetResult: 'bpRoom:setResult',
  bpRoomSaveGame: 'bpRoom:saveGame',
  bpRoomNextGame: 'bpRoom:nextGame',
  bpRoomClose: 'bpRoom:close',
  roomReady: 'room:ready',
  roomStart: 'room:start',
  roomRematch: 'room:rematch',
  roomLeave: 'room:leave',
  roomAddBot: 'room:addBot',
  roomRemoveBot: 'room:removeBot',
  roomSetDevDraw: 'room:setDevDraw',
  roomSetSkin: 'room:setSkin',
  gamePlay: 'game:play',
  gamePass: 'game:pass',
  gameUseSkill: 'game:useSkill',
  scoreList: 'score:list',
  scoreDelete: 'score:delete',
  statsSummary: 'stats:summary',
  statsDelete: 'stats:delete',
} as const;

export const SERVER_EVENTS = {
  authKicked: 'auth:kicked',
  authProfileUpdated: 'auth:profileUpdated',
  gachaBroadcast: 'gacha:broadcast',
  roomUpdated: 'room:updated',
  snapshot: 'game:snapshot',
  event: 'game:event',
  error: 'game:error',
  scoreList: 'score:list',
  skillAsk: 'game:skill-ask',
  bpRoomUpdated: 'bpRoom:updated',
} as const;

/** ack 回调的统一返回：ok:true 带数据，ok:false 带中文错误 */
export type AckResult<T extends object = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string };

/** 玩家账号资料（对应数据库 players 表） */
export interface PlayerProfile {
  playerId: string;
  nickname: string;
  points: number;
  gachaTokens: number;
  totalPulls: number;
  claimedChests: number;
  unlockedSkins: string[];
  isAdmin: boolean;
  createdAt: string;
}

export interface AuthLoginPayload {
  playerId: string;
  /** 防手滑建废号：账号不存在时前端确认后传 true 才注册 */
  confirmRegister?: boolean;
  /** 防误顶号：账号已在线时前端确认后传 true 才强制接管 */
  forceTakeover?: boolean;
  /** 管理员口令（is_admin = true 时必传） */
  passcode?: string;
  /** 是否为页面加载时的自动校验登录 */
  auto?: boolean;
}

export type AuthLoginAck =
  | { status: 'ok'; profile: PlayerProfile }
  | { status: 'need_register'; playerId: string }
  | { status: 'need_passcode'; playerId: string; nickname: string }
  | { status: 'need_takeover'; playerId: string; nickname: string };

export interface AuthRenamePayload {
  nickname: string;
}

export interface AuthRenameAck {
  profile: PlayerProfile;
}

export interface AuthKickedEvent {
  reason: string;
}

export interface ShopSkinPayload {
  skinId: string;
}

export interface ShopActionAck {
  profile: PlayerProfile;
  skinId: string;
}

export interface GachaPullPayload {
  count: 1 | 10;
}

export interface GachaItemResult {
  kind: 'skin' | 'tokens';
  visualTier: GachaVisualTier;
  /** 是否抽中无双限定（触发红金二段爆发与专属大字弹窗） */
  isWushuang?: boolean;
  skinId?: string;
  skinName?: string;
  roleId?: string;
  roleName?: string;
  quality?: SkinQuality;
  /** 抽中已有皮肤（含管理员全皮重复转化）时为 true */
  isDuplicate?: boolean;
  /** 本项获得的积分（纯积分项、空池回退或重复转化） */
  tokensAwarded: number;
  label: string;
}

export interface GachaPullAck {
  profile: PlayerProfile;
  items: GachaItemResult[];
  highestTier: GachaVisualTier;
  /** 十连出金时 20% 概率触发「紫变金」改命彩蛋 */
  fakeoutPurpleToGold: boolean;
  totalTokensGained: number;
}

export interface GachaChestAck {
  profile: PlayerProfile;
  item: GachaItemResult;
}

export interface GachaBroadcastEvent {
  id: string;
  playerId: string;
  nickname: string;
  skinId: string;
  skinName: string;
  roleName: string;
  quality: 'wushuang' | 'precious';
  at: string;
}

/** 管理后台：带在线状态的玩家条目 */
export interface AdminPlayerRow extends PlayerProfile {
  isOnline: boolean;
}

export interface AdminListPlayersAck {
  players: AdminPlayerRow[];
}

export interface AdminSkinOpPayload {
  playerId: string;
  skinId: string;
}

export interface AdminAdjustBalancePayload {
  playerId: string;
  /** 点数变化量（可正可负，后端保证结果 >= 0） */
  pointsDelta?: number;
  /** 积分变化量（可正可负，后端保证结果 >= 0） */
  tokensDelta?: number;
}

export interface AdminPlayerOpAck {
  player: AdminPlayerRow;
}

export interface AdminGrantAllPointsPayload {
  pointsDelta: number;
}

export interface AdminGrantAllPointsAck {
  updatedCount: number;
  pointsDelta: number;
  players: AdminPlayerRow[];
}

export interface AdminDeletePlayerPayload {
  playerId: string;
}

export interface AdminDeletePlayerAck {
  deletedPlayerId: string;
}

export interface RoomCreatePayload {
  name: string;
  mode?: RoomMode;
}

export interface RoomSetModePayload {
  mode: RoomMode;
}

export interface BpActionPayload {
  roleId: string;
}

/** 纯 BP 模拟器：保存一局结果 */
export interface BpMatchSavePlayer {
  /** 座次（1 起，1 = 先手；也是选人顺位） */
  seat: number;
  playerName: string;
  roleId: string;
}

export interface BpMatchSaveBan {
  roleId: string;
  /** 发起 Ban 的座次（1 起） */
  seat: number;
  /** 全局 Ban 顺序（1 起） */
  banOrder: number;
}

export interface BpMatchTribute {
  fromSeat: number;
  toSeat: number;
}

export interface BpMatchSavePayload {
  /** 所属大场房间标识（同房间多局整合用；缺省时服务端自动生成） */
  bpRoomId?: string;
  /** 本房间第几小局（1 起） */
  gameNo?: number;
  players: BpMatchSavePlayer[];
  bans: BpMatchSaveBan[];
  /** 获胜座次（1 起） */
  winnerSeat: number;
  /** 赛后致敬明细（每收到 1 次致敬 +0.5 分，不可点自己） */
  tributes?: BpMatchTribute[];
  /** 可选：本局回合数 */
  rounds?: number;
  /** 可选：本局备注 */
  note?: string;
}

export interface BpMatchSaveAck {
  /** 战绩编号 / room_code（如 BP-123456） */
  roomCode: string;
  /** 所属大场房间标识 */
  bpRoomId: string;
  /** 本房间第几小局 */
  gameNo: number;
  /** supabase = 已写入云端；local = 云端未配置，仅写入本地战绩 */
  storage: 'supabase' | 'local';
  savedAt: string;
}

/** 纯 BP 房间：整场总积分榜单项 */
export interface BpRoomStanding {
  playerName: string;
  games: number;
  wins: number;
  winRatePct: number;
  baseScore: number;
  tributeCount: number;
  tributeScore: number;
  totalScore: number;
}

/** 纯 BP 房间：整场多局整合战报 */
export interface BpRoomReport {
  bpRoomId: string;
  totalGames: number;
  startedAt: string;
  updatedAt: string;
  standings: BpRoomStanding[];
  games: RecentMatchReport[];
}

/** 纯 BP 联机房间：成员信息 */
export interface BpOnlineMemberView {
  id: string;
  name: string;
  connected: boolean;
  isHost: boolean;
  canProxy: boolean;
  seatId: string | null;
}

/** 纯 BP 联机房间：已结算小局摘要 */
export interface BpOnlineGameSummary {
  gameNo: number;
  roomCode: string;
  storage: 'supabase' | 'local';
  savedAt: string;
  winnerSeatId: string;
  winnerName: string;
  winnerRoleId: string;
  winnerRoleName: string;
  rounds: number | null;
  note: string;
  bans: { order: number; seatId: string; seatName: string; roleId: string; roleName: string }[];
  players: {
    seatNo: number;
    seatId: string;
    playerName: string;
    roleId: string;
    roleName: string;
    isWinner: boolean;
    baseScore: number;
    tributeCount: number;
    tributeScore: number;
    totalScore: number;
  }[];
  tributes: { fromSeatId: string; toSeatId: string }[];
}

/** 纯 BP 联机房间：赛后结算草稿 */
export interface BpOnlineSettlement {
  winnerSeatId: string | null;
  /** fromSeatId -> toSeatId */
  tributes: Record<string, string>;
  rounds: number | null;
  note: string;
  saved: boolean;
  saving: boolean;
}

/** 纯 BP 联机房间：全量同步状态 */
export interface BpOnlineRoomState {
  bpRoomId: string;
  hostId: string;
  allowAllProxy: boolean;
  closed: boolean;
  gameNo: number;
  createdAt: string;
  updatedAt: string;
  members: BpOnlineMemberView[];
  /** seatId -> memberId（null 表示空座/仅靠代点） */
  seatOwners: Record<string, string | null>;
  sim: {
    seats: { id: string; name: string; roleId: string | null }[];
    phase: 'ban' | 'pick' | 'done';
    actorIndex: number;
    bannedInTurn: number;
    bans: { roleId: string; seatId: string; order: number }[];
    picks: { seatId: string; roleId: string; order: number }[];
    usedBySeat: Record<string, Record<string, number>>;
    canUndo: boolean;
  };
  settlement: BpOnlineSettlement;
  games: BpOnlineGameSummary[];
  standings: BpRoomStanding[];
}

export interface BpRoomCreatePayload {
  name: string;
  seatNames?: string[];
}

export interface BpRoomCreateAck {
  bpRoomId: string;
  memberId: string;
  secret: string;
}

export interface BpRoomJoinPayload {
  bpRoomId: string;
  name: string;
}

export interface BpRoomRejoinPayload {
  bpRoomId: string;
  memberId: string;
  secret: string;
}

export interface BpRoomClaimSeatPayload {
  seatId: string | null;
  targetMemberId?: string;
}

export interface BpRoomSetProxyPayload {
  allowAllProxy?: boolean;
  memberId?: string;
  canProxy?: boolean;
}

export interface BpRoomUpdateSeatsPayload {
  op:
    | { type: 'rename'; names: string[] }
    | { type: 'setSeats'; names: string[] }
    | { type: 'shuffle' }
    | { type: 'move'; from: number; to: number };
}

export interface BpRoomActionPayload {
  type: 'ban' | 'pick' | 'undo';
  roleId?: string;
}

export interface BpRoomSetResultPayload {
  winnerSeatId?: string | null;
  rounds?: number | null;
  note?: string;
  tribute?: { fromSeatId: string; toSeatId: string | null };
}

export interface BpRoomNextGamePayload {
  orderMode?: 'winnerFirst' | 'keep' | 'shuffle';
}

export interface RoomCreateAck {
  code: string;
  playerId: string;
  secret: string;
}

export interface RoomJoinPayload {
  code: string;
  name: string;
}

export interface RoomRejoinPayload {
  code: string;
  playerId: string;
  secret: string;
}

export interface RoleSelectPayload {
  roleId: string;
  /** 房主为人机选角色时传入该人机的 playerId；缺省为选自己 */
  targetPlayerId?: string;
}

export interface ReadyPayload {
  ready: boolean;
}

/** 房主移除指定人机座位 */
export interface RoomRemoveBotPayload {
  playerId: string;
}

/** 开发者账号（Elm）开关自定义摸牌 */
export interface RoomSetDevDrawPayload {
  enabled: boolean;
}

/** 玩家同步当前所选角色的皮肤 ID、无双收藏编号与双形态（纯展示，零规则影响） */
export interface RoomSetSkinPayload {
  skinId: string;
  serial?: string;
  form?: 'A' | 'B';
}

export interface PlayPayload {
  cardIds: number[];
  /** 端庄（轴承）翻面：翻面的桌面牌 id（缺省 = 普通出牌） */
  flippedCardId?: number;
  /** 暂信（巨渊）：把 cardId 这张盖下、声明成 rank 点数 */
  declared?: { cardId: number; rank: number };
}

/** 主动技 / 技能询问回答（有 askId = 回答询问；否则 = 发动主动技） */
export interface SkillUsePayload {
  askId?: string;
  skillId?: string;
  choice?: string;
  cardIds?: number[];
  targetPlayerId?: string;
  /** 障目（辛歼）猜对方手牌数（1-20） */
  guess?: number;
  /** 自定义摸牌（Elm 开发者账号）：刚摸到的牌换成这张（devSwap 询问回答） */
  swapSpec?: DevCardSpec;
  /** 分配面板（星劫【水题】）：目标玩家 id → 分给他几张，一次分完 */
  allocation?: Record<string, number>;
  /** 逐张指定（公主【大风】）：牌 id → 目标玩家 id，一次分完 */
  distribution?: Record<string, string>;
  /** 牌序（嘟嘟可【星枢】开局排序）：按这个顺序排放，index 0 = 最先摸到 */
  order?: number[];
}

/** 大厅/房间公开状态（所有成员可见，广播用） */
export interface RoomPlayerView {
  id: string;
  name: string;
  roleId: string;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
  /** 人机（白板无角色，房主可加入/移除） */
  isBot: boolean;
  /** 开发者账号（名字为 Elm）：拥有自定义摸牌能力 */
  isDev: boolean;
  /** 自定义摸牌开关（仅 Elm 可切） */
  devDraw: boolean;
  /** 玩家当前为已选角色装备的皮肤 ID（'default' 表示默认立绘，未传则客户端按本地回落） */
  roleSkinId?: string;
  /** 玩家同步的皮肤收藏编号（如无双限定 No.001，纯展示） */
  roleSkinSerial?: string;
  /** 玩家同步的双形态皮肤当前形态（如《枫夜辞》'A' | 'B'，纯展示） */
  roleSkinForm?: 'A' | 'B';
}

/** 比赛模式 Ban/Pick 状态 */
export interface BpState {
  step: 'ban' | 'pick';
  /** 本局 BP 行动座次（从上局赢家或房主开始） */
  order: string[];
  actorIndex: number;
  /** 当前玩家在本小轮 Ban 中已禁用的角色数（0 或 1，满 2 切下一人） */
  bannedInTurn: number;
  /** 本局已禁用的具体形态 roleId（仅禁单形态，不连坐衍生物） */
  bannedRoleIds: string[];
  /** 每位玩家本局 Ban 掉的 roleId 列表 */
  bansByPlayer: Record<string, string[]>;
}

export interface RoomState {
  code: string;
  phase: 'lobby' | 'bp' | 'playing' | 'finished';
  mode: RoomMode;
  roundNumber: number;
  hostId: string;
  players: RoomPlayerView[];
  winnerId: string | null;
  scoreDeltas: Record<string, number> | null;
  /** 跨局累计分 */
  totals: Record<string, number>;
  rematchVotes: string[];
  /** 比赛模式 BP 阶段进度（非 bp 阶段为 null） */
  bp: BpState | null;
  /** 全局 BP：每位玩家本场已使用过的同源本体 id（含其所有衍生物不可再选） */
  usedOriginsByPlayer: Record<string, string[]>;
}

/** 一局战绩记录（落盘用）；winnerId 为 null 表示流局 */
export interface GameRecord {
  at: string;
  roomId: string;
  winnerId: string | null;
  players: { id: string; accountId?: string; name: string; roleId: string; score: number }[];
}

export interface SessionRoundPlayer {
  id: string;
  accountId?: string;
  name: string;
  roleId: string;
  score: number;
}

export interface SessionRound {
  round: number;
  endedAt: string;
  winnerId: string | null;
  bannedRoleIds?: string[];
  players: SessionRoundPlayer[];
}

/** 按房间聚合的整场战绩（含每一小局用将与得分明细） */
export interface SessionRecord {
  id: string;
  roomCode: string;
  mode: RoomMode;
  startedAt: string;
  updatedAt: string;
  players: { id: string; accountId?: string; name: string; totalScore: number }[];
  rounds: SessionRound[];
}

export interface ScoreListAck {
  records: GameRecord[];
  sessions: SessionRecord[];
}

export interface ScoreDeletePayload {
  sessionId?: string;
  clearAll?: boolean;
}

export interface ScoreDeleteAck {
  sessions: SessionRecord[];
}

export type StatsModeFilter = 'all' | 'match' | 'bp';

export interface StatsSummaryPayload {
  mode?: StatsModeFilter;
}

export interface StatsDeletePayload {
  matchIds?: string[];
  bpRoomId?: string;
}

export interface StatsDeleteAck {
  deleted: number;
}

export interface RoleBpStat {
  roleId: string;
  roleName: string;
  faction: string;
  picks: number;
  wins: number;
  winRatePct: number;
  matchPicks: number;
  matchWins: number;
  banCount: number;
  banRatePct: number;
  bpPresencePct: number;
}

export interface PlayerRankStat {
  playerName: string;
  totalGames: number;
  wins: number;
  winRatePct: number;
  totalScore: number;
  favoriteRoleId: string;
  favoriteRoleName: string;
}

export interface RecentMatchBan {
  roleId: string;
  roleName: string;
  bannedByName: string;
  bannedByFaction: string;
  banOrder: number;
}

export interface RecentMatchPlayer {
  playerId?: string;
  playerName: string;
  roleId: string;
  roleName: string;
  faction: string;
  pickOrder: number | null;
  isWinner: boolean;
  scoreDelta: number;
  remainingCards: number;
  baseScore?: number;
  tributeCount?: number;
  tributeScore?: number;
}

export interface RecentMatchReport {
  id: string;
  roomCode: string;
  bpRoomId?: string | null;
  gameNo?: number | null;
  mode: MatchMode;
  durationSeconds: number;
  totalRounds: number;
  winnerName: string | null;
  winnerRoleName: string | null;
  /** 纯 BP 模式的手动备注（可选） */
  note?: string | null;
  createdAt: string;
  players: RecentMatchPlayer[];
  bans: RecentMatchBan[];
}

export interface StatsSummaryAck {
  source: 'supabase' | 'local';
  mode: StatsModeFilter;
  totalMatches: number;
  matchModeTotal: number;
  /** 纯 BP（线下辅助）模式总局数 */
  bpModeTotal?: number;
  roles: RoleBpStat[];
  players: PlayerRankStat[];
  recentMatches: RecentMatchReport[];
  /** 按纯 BP 大场房间整合的整场战报 */
  bpRooms?: BpRoomReport[];
}
