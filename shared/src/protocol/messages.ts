// Socket.IO 协议：事件名常量 + 载荷类型（两端共用，避免字符串漂移）

import type { DevCardSpec } from '../roles/types';

export type RoomMode = 'casual' | 'match';

/** 战绩里的对局模式：普通 / 线上比赛 / 纯 BP 线下辅助模式 */
export type MatchMode = RoomMode | 'bp';

export const CLIENT_EVENTS = {
  roomCreate: 'room:create',
  roomJoin: 'room:join',
  roomRejoin: 'room:rejoin',
  roomSetMode: 'room:setMode',
  roleSelect: 'role:select',
  bpBan: 'bp:ban',
  bpPick: 'bp:pick',
  /** 纯 BP 模拟器：保存本局 BP + 胜负结果 */
  bpMatchSave: 'bp:saveMatch',
  roomReady: 'room:ready',
  roomStart: 'room:start',
  roomRematch: 'room:rematch',
  roomLeave: 'room:leave',
  roomAddBot: 'room:addBot',
  roomRemoveBot: 'room:removeBot',
  roomSetDevDraw: 'room:setDevDraw',
  gamePlay: 'game:play',
  gamePass: 'game:pass',
  gameUseSkill: 'game:useSkill',
  scoreList: 'score:list',
  scoreDelete: 'score:delete',
  statsSummary: 'stats:summary',
} as const;

export const SERVER_EVENTS = {
  roomUpdated: 'room:updated',
  snapshot: 'game:snapshot',
  event: 'game:event',
  error: 'game:error',
  scoreList: 'score:list',
  skillAsk: 'game:skill-ask',
} as const;

/** ack 回调的统一返回：ok:true 带数据，ok:false 带中文错误 */
export type AckResult<T extends object = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; error: string };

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

export interface BpMatchSavePayload {
  players: BpMatchSavePlayer[];
  bans: BpMatchSaveBan[];
  /** 获胜座次（1 起） */
  winnerSeat: number;
  /** 可选：本局回合数 */
  rounds?: number;
  /** 可选：本局备注 */
  note?: string;
}

export interface BpMatchSaveAck {
  /** 战绩编号 / room_code（如 BP-123456） */
  roomCode: string;
  /** supabase = 已写入云端；local = 云端未配置，仅写入本地战绩 */
  storage: 'supabase' | 'local';
  savedAt: string;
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
  players: { id: string; name: string; roleId: string; score: number }[];
}

export interface SessionRoundPlayer {
  id: string;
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
  players: { id: string; name: string; totalScore: number }[];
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
  playerName: string;
  roleId: string;
  roleName: string;
  faction: string;
  pickOrder: number | null;
  isWinner: boolean;
  scoreDelta: number;
  remainingCards: number;
}

export interface RecentMatchReport {
  id: string;
  roomCode: string;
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
}
