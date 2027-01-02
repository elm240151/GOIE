// 房间：座位/角色选择/准备/开局/rematch/掉线自动过/技能询问/事件广播。
// 服务端权威：所有游戏动作走 shared 的 GameEngine，结果以事件 + 按人过滤的快照广播。
import { randomUUID } from 'node:crypto';
import {
  defaultRules,
  GameEngine,
  getRoleMeta,
  getRoleOriginId,
  listPlayableDdz,
  mulberry32,
  SERVER_EVENTS,
  type ActionResult,
  type BpState,
  type Combo,
  type DevCardSpec,
  type EnginePlayer,
  type GameEvent,
  type RoleRegistry,
  type RoomMode,
  type RoomState,
  type SessionRound,
  type SkillAsk,
  type SkillUsePayload,
} from '@gdys/shared';
import { autoPlayFallback, generatePlayerSecret } from './reconnect';
import { botBallotVote, BotMemoryTracker, planBotTurn, viewFromSnapshot } from './bot';
import { pickBotSkillAction, planBotAskAnswer } from './botSkill';
import type { ScoreStore } from './scoreStore';
import type { AnalyticsStore } from './supabaseStore';
import type { AskAnswer } from '@gdys/shared';

function sanitizeInts(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v.map(Number).filter((n) => Number.isInteger(n));
}

function sanitizeDevCardSpec(raw: unknown): DevCardSpec | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.joker === 'number' && Number.isInteger(o.joker)) {
    return { joker: o.joker };
  }
  if (
    typeof o.suit === 'number' &&
    Number.isInteger(o.suit) &&
    o.suit >= 0 &&
    o.suit <= 3 &&
    typeof o.rank === 'number' &&
    Number.isInteger(o.rank)
  ) {
    return { suit: o.suit as 0 | 1 | 2 | 3, rank: o.rank };
  }
  return undefined;
}

/** 客户端询问答案 → 引擎答案；**逐字段映射，新增字段必须同步**（漏字段 = 答案被当成超时/弃权） */
export function toAskAnswer(req: SkillUsePayload): AskAnswer {
  const allocation =
    req.allocation && typeof req.allocation === 'object' && !Array.isArray(req.allocation)
      ? Object.fromEntries(
          Object.entries(req.allocation).filter(([, v]) => typeof v === 'number' && Number.isInteger(v) && v >= 0),
        )
      : undefined;
  const distribution =
    req.distribution && typeof req.distribution === 'object' && !Array.isArray(req.distribution)
      ? Object.fromEntries(Object.entries(req.distribution).filter(([, v]) => typeof v === 'string'))
      : undefined;
  const swapSpec = sanitizeDevCardSpec(req.swapSpec);
  return {
    askId: typeof req.askId === 'string' ? req.askId : '',
    choice: typeof req.choice === 'string' ? req.choice : undefined,
    cardIds: sanitizeInts(req.cardIds),
    targetPlayerId: typeof req.targetPlayerId === 'string' ? req.targetPlayerId : undefined,
    guess: typeof req.guess === 'number' && Number.isInteger(req.guess) ? req.guess : undefined,
    swapSpec,
    // 分配面板（星劫【水题】）：目标玩家 id → 张数；漏传会让分配答案被当成「超时随机分」
    allocation,
    // 逐张指定（公主【大风】）：牌 id → 目标玩家 id；漏传会让「给谁」被丢弃
    distribution,
    // 牌序（嘟嘟可【星枢】）：漏传会让排序后的摸牌顺序被丢弃
    order: sanitizeInts(req.order),
  };
}

/** 房间对 socket 的最小依赖（Socket.IO 的 Socket 结构上满足；测试用假 socket） */
export interface RoomSocket {
  id: string;
  emit(ev: string, payload: unknown): unknown;
}

/** 自定义摸牌开发者名单：这些名字进房即开发者（可开关自定义摸牌；2026-10-08 用户要求加「挂哥」） */
export const DEV_NAMES = ['Elm', '挂哥'];

interface Seat {
  id: string;
  /** 绑定的固定账号 ID（来自登录系统 players.player_id，缺省时回退到座位 id） */
  accountId?: string;
  /** 账号是否为管理员（如 Elm；即使改名也保留开发者能力） */
  isAdmin?: boolean;
  name: string;
  roleId: string;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
  /** 人机：无 socket、无角色、自动行动（测试注入时缩小延迟） */
  isBot: boolean;
  /** 自定义摸牌开关（仅开发者账号 Elm / 挂哥 可切） */
  devDraw: boolean;
  /** 玩家为当前角色同步的皮肤 ID（仅视觉展示） */
  roleSkinId?: string;
  roleSkinSerial?: string;
  roleSkinForm?: 'A' | 'B';
  secret: string;
  socketId: string | null;
}

export interface RoomOptions {
  code: string;
  mode?: RoomMode;
  roles: RoleRegistry;
  scoreStore: ScoreStore;
  analyticsStore?: AnalyticsStore;
  autoPassMs: number;
  /** 人机出牌/过牌延迟（毫秒，缺省 800） */
  botTurnMs?: number;
  /** 人机被技能询问时的自动作答延迟（毫秒，缺省 400） */
  botAskMs?: number;
  /** 测试注入：自定义引擎（如指定手牌）；不传则正常随机发牌 */
  engineFactory?: (opts: {
    players: EnginePlayer[];
    startPlayerId: string;
    scores: Record<string, number>;
    devDrawPlayerIds: string[];
  }) => GameEngine;
}

export class Room {
  readonly code: string;
  phase: 'lobby' | 'bp' | 'playing' | 'finished' = 'lobby';
  mode: RoomMode = 'casual';
  private hostId = '';
  private readonly seats: Seat[] = [];
  private readonly sockets = new Map<string, RoomSocket>();
  private readonly roles: RoleRegistry;
  private readonly scoreStore: ScoreStore;
  private readonly analyticsStore?: AnalyticsStore;
  private readonly autoPassMs: number;
  private readonly botTurnMs: number;
  private readonly botAskMs: number;
  private readonly engineFactory: RoomOptions['engineFactory'];
  private engine: GameEngine | null = null;
  private totals: Record<string, number> = {};
  private lastWinnerId: string | null = null;
  private lastDeltas: Record<string, number> | null = null;
  private rematchVotes = new Set<string>();
  private autoPassTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private unoTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private askTimer: ReturnType<typeof setTimeout> | null = null;
  private botAskTimer: ReturnType<typeof setTimeout> | null = null;
  private activeAskId: string | null = null;
  private dispatchedBallotVoters = new Set<string>();
  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private botEarliestActAtMs = 0;
  private lastKnownTable: Combo | null = null;
  private bpBotTimer: ReturnType<typeof setTimeout> | null = null;
  /** 人机公牌记忆（纯观察公开事件：已现牌张数 + 对手过牌推断，绝不窥视手牌） */
  private botMemory = new BotMemoryTracker();
  /** 人机技能防死循环：本回合已尝试过的主动技 + 连续技能询问计数 */
  private botTriedSkills = new Map<string, Set<string>>();
  private botConsecutiveAsks = 0;
  /** 房间级整场战绩聚合（同一房间多小局合并一条 SessionRecord） */
  private readonly sessionId = randomUUID();
  private readonly sessionStartedAt = new Date().toISOString();
  private sessionRounds: SessionRound[] = [];
  private lastBannedRoleIds: string[] = [];
  /** 本局云端战绩采集：BP Ban 详情、Pick 顺位、开局时间与总回合数 */
  private lastBpBans: {
    roleId: string;
    roleName: string;
    bannedByPlayerId: string;
    bannedByName: string;
    bannedByFaction: string;
    banOrder: number;
  }[] = [];
  private lastBpPickOrder = new Map<string, number>();
  private gameStartedAtMs = 0;
  private gameRoundCount = 1;
  /** 比赛模式全局 BP：玩家 id -> 本场已用过的同源本体 id 集合 */
  private usedOriginsByPlayer = new Map<string, Set<string>>();
  /** 比赛模式 BP 阶段进度 */
  private bp: BpState | null = null;

  constructor(opts: RoomOptions) {
    this.code = opts.code;
    this.mode = opts.mode ?? 'casual';
    this.roles = opts.roles;
    this.scoreStore = opts.scoreStore;
    this.analyticsStore = opts.analyticsStore;
    this.autoPassMs = opts.autoPassMs;
    this.botTurnMs = opts.botTurnMs ?? 800;
    this.botAskMs = opts.botAskMs ?? 400;
    this.engineFactory = opts.engineFactory;
  }

  get playerCount(): number {
    return this.seats.length;
  }

  state(): RoomState {
    const usedOriginsObj: Record<string, string[]> = {};
    for (const [pid, set] of this.usedOriginsByPlayer) {
      usedOriginsObj[pid] = [...set];
    }
    return {
      code: this.code,
      phase: this.phase,
      mode: this.mode,
      roundNumber: this.sessionRounds.length + (this.phase === 'bp' || this.phase === 'playing' ? 1 : 0),
      hostId: this.hostId,
      players: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        roleId: s.roleId,
        ready: s.ready,
        connected: s.connected,
        isHost: s.isHost,
        isBot: s.isBot,
        isDev: Boolean(s.isAdmin) || DEV_NAMES.includes(s.name),
        devDraw: s.devDraw,
        ...(s.roleSkinId !== undefined ? { roleSkinId: s.roleSkinId } : {}),
        ...(s.roleSkinSerial !== undefined ? { roleSkinSerial: s.roleSkinSerial } : {}),
        ...(s.roleSkinForm !== undefined ? { roleSkinForm: s.roleSkinForm } : {}),
      })),
      winnerId: this.lastWinnerId,
      scoreDeltas: this.lastDeltas,
      totals: { ...this.totals },
      rematchVotes: [...this.rematchVotes],
      bp: this.bp
        ? {
            ...this.bp,
            order: [...this.bp.order],
            bannedRoleIds: [...this.bp.bannedRoleIds],
            bansByPlayer: Object.fromEntries(
              Object.entries(this.bp.bansByPlayer).map(([k, v]) => [k, [...v]]),
            ),
          }
        : null,
      usedOriginsByPlayer: usedOriginsObj,
    };
  }

  // ---------- 大厅 ----------

  addPlayer(
    name: string,
    socket: RoomSocket,
    isHost: boolean,
    account?: { playerId: string; isAdmin?: boolean },
  ): { playerId: string; secret: string } {
    name = name.trim();
    if (!name || name.length > 12) throw new Error('名字需为 1-12 个字符');
    if (this.phase !== 'lobby') throw new Error('游戏已开始，无法加入');
    if (this.seats.length >= 6) throw new Error('房间已满（最多 6 人）');
    if (this.seats.some((s) => s.name === name)) throw new Error('名字已被使用');
    const playerId = randomUUID();
    const secret = generatePlayerSecret();
    this.seats.push({
      id: playerId,
      ...(account?.playerId ? { accountId: account.playerId } : {}),
      ...(account?.isAdmin ? { isAdmin: true } : {}),
      name,
      roleId: '',
      ready: false,
      connected: true,
      isHost,
      isBot: false,
      devDraw: false,
      secret,
      socketId: socket.id,
    });
    this.sockets.set(playerId, socket);
    if (isHost) this.hostId = playerId;
    return { playerId, secret };
  }

  /** 实时同步玩家改名（不影响固定账号 ID 与战绩归属） */
  renamePlayer(playerId: string, newName: string): void {
    const clean = newName.trim();
    if (!clean || clean.length > 12) return;
    const seat = this.seats.find((s) => s.id === playerId);
    if (!seat || seat.name === clean) return;
    seat.name = clean;
    if (this.engine) {
      this.engine.renamePlayer(playerId, clean);
      this.syncSnapshots();
    }
    this.broadcastState();
  }

  /** 房主加人机：按一次加一个；白板（无角色、自动准备），无 socket 由房间自动驱动 */
  addBot(playerId: string): void {
    if (this.phase !== 'lobby') throw new Error('游戏已开始，无法加入人机');
    if (playerId !== this.hostId) throw new Error('只有房主可以加入人机');
    if (this.seats.length >= 6) throw new Error('房间已满（最多 6 人）');
    let maxN = 0;
    for (const s of this.seats) {
      const m = s.isBot ? /^人机 (\d+)$/.exec(s.name) : null;
      if (m) maxN = Math.max(maxN, Number(m[1]));
    }
    this.seats.push({
      id: randomUUID(),
      name: `人机 ${maxN + 1}`,
      roleId: '',
      ready: true,
      connected: true,
      isHost: false,
      isBot: true,
      devDraw: false,
      secret: generatePlayerSecret(),
      socketId: null,
    });
    this.broadcastState();
  }

  /** 房主移除指定人机（仅大厅） */
  removeBot(playerId: string, botId: string): void {
    if (this.phase !== 'lobby') throw new Error('游戏中不能移除人机');
    if (playerId !== this.hostId) throw new Error('只有房主可以移除人机');
    const seat = this.seats.find((s) => s.id === botId);
    if (!seat) throw new Error('该座位不存在');
    if (!seat.isBot) throw new Error('只能移除人机座位');
    this.seats.splice(this.seats.indexOf(seat), 1);
    this.broadcastState();
  }

  /** 开发者账号（Elm / 挂哥）开关自定义摸牌：大厅或游戏中均可切 */
  setDevDraw(playerId: string, enabled: boolean): void {
    const seat = this.seats.find((s) => s.id === playerId);
    if (!seat) throw new Error('该座位不存在');
    if (!seat.isAdmin && !DEV_NAMES.includes(seat.name)) throw new Error('仅开发者账号（Elm / 挂哥）可用');
    seat.devDraw = enabled;
    if (this.engine) {
      this.engine.setDevDraw(playerId, enabled);
      // 关闭时若换牌询问正挂起：引擎已清挂起，把滞留事件与最新快照广播出去
      this.dispatchEvents(this.engine.drainEvents());
      this.syncSnapshots();
    }
    this.broadcastState();
  }

  /** 同步玩家当前角色的皮肤 ID、收藏编号与双形态（纯展示，大厅与局内均可切换） */
  setRoleSkin(playerId: string, skinId: string, serial?: string, form?: 'A' | 'B'): void {
    const seat = this.seats.find((s) => s.id === playerId);
    if (!seat) throw new Error('该座位不存在');
    const clean = typeof skinId === 'string' && /^[a-z0-9-]{1,40}$/.test(skinId.trim()) ? skinId.trim() : 'default';
    const cleanSerial =
      typeof serial === 'string'
        ? serial.trim().replace(/[^A-Za-z0-9.#_-]/g, '').slice(0, 12) || undefined
        : seat.roleSkinSerial;
    const cleanForm = form === 'A' || form === 'B' ? form : seat.roleSkinForm;
    if (seat.roleSkinId === clean && seat.roleSkinSerial === cleanSerial && seat.roleSkinForm === cleanForm) return;
    seat.roleSkinId = clean;
    seat.roleSkinSerial = cleanSerial;
    seat.roleSkinForm = cleanForm;
    this.broadcastState();
  }

  rejoin(playerId: string, secret: string, socket: RoomSocket): void {
    const seat = this.seats.find((s) => s.id === playerId);
    if (!seat) throw new Error('该房间没有这个座位');
    if (seat.secret !== secret) throw new Error('身份校验失败');
    seat.socketId = socket.id;
    seat.connected = true;
    this.cancelAutoPass(playerId);
    if (this.engine) {
      for (const k of [...this.autoPassTimers.keys()]) {
        if (this.engine.controllerOf(k) === playerId) this.cancelAutoPass(k);
      }
    }
    this.sockets.set(playerId, socket);
    this.broadcastState();
    if (this.engine) {
      socket.emit(SERVER_EVENTS.snapshot, this.engine.snapshotFor(playerId, this.viewOptsOf(seat)));
      // 重连时把未决的技能询问重新发给被询问者（含该玩家操控的信徒与多人投票）
      const voters = this.engine.pendingBallotVoters;
      if (voters && voters.length > 0) {
        for (const v of voters) {
          if (v === playerId || this.engine.controllerOf(v) === playerId) {
            const perAsk = this.engine.currentAsk(v);
            if (perAsk) socket.emit(SERVER_EVENTS.skillAsk, perAsk);
          }
        }
      } else {
        const askedId = this.engine.pendingAskPlayerId;
        if (askedId && (askedId === playerId || this.engine.controllerOf(askedId) === playerId)) {
          const ask = this.engine.currentAsk(askedId);
          if (ask) socket.emit(SERVER_EVENTS.skillAsk, ask);
        }
      }
    }
  }

  setMode(hostId: string, mode: RoomMode): void {
    if (this.phase !== 'lobby') throw new Error('游戏中不能切换模式');
    if (hostId !== this.hostId) throw new Error('只有房主可以切换模式');
    if (this.sessionRounds.length > 0) throw new Error('本场已开赛，不能切换模式');
    if (mode !== 'casual' && mode !== 'match') throw new Error('无效的模式');
    this.mode = mode;
    if (mode === 'match') {
      for (const s of this.seats) s.roleId = '';
    }
    this.broadcastState();
  }

  selectRole(playerId: string, roleId: string, targetPlayerId?: string): void {
    if (this.phase !== 'lobby') throw new Error('游戏中不能更换角色');
    if (this.mode === 'match') throw new Error('比赛模式请在开始后于 BP 阶段选将');
    let seat = this.seatOf(playerId);
    if (targetPlayerId && targetPlayerId !== playerId) {
      if (playerId !== this.hostId) throw new Error('只有房主可以为人机选角色');
      const botSeat = this.seats.find((s) => s.id === targetPlayerId);
      if (!botSeat || !botSeat.isBot) throw new Error('只能为人机座位指定角色');
      seat = botSeat;
    }
    if (roleId === '') {
      if (!seat.isBot) throw new Error('角色不存在');
      seat.roleId = '';
      seat.roleSkinId = undefined;
      this.broadcastState();
      return;
    }
    const role = this.roles.get(roleId);
    if (!role) throw new Error('角色不存在');
    const originId = getRoleOriginId(roleId);
    const taken = this.seats.filter(
      (s) => s.roleId && getRoleOriginId(s.roleId) === originId && s.id !== seat.id,
    ).length;
    if (taken >= (role.maxPerRoom ?? 1)) throw new Error('该角色（含衍生形态）已被别人选择');
    if (seat.roleId !== roleId) seat.roleSkinId = undefined;
    seat.roleId = roleId;
    this.broadcastState();
  }

  setReady(playerId: string, ready: boolean): void {
    if (this.phase !== 'lobby') throw new Error('当前不能更改准备状态');
    this.seatOf(playerId).ready = ready;
    this.broadcastState();
  }

  /** 房主开局：娱乐模式直接开局；比赛模式进入 BP 阶段 */
  startGame(hostId: string): void {
    if (this.phase !== 'lobby') throw new Error('游戏已在进行中');
    if (hostId !== this.hostId) throw new Error('只有房主可以开始游戏');
    if (this.seats.length < 2) throw new Error('至少需要 2 名玩家');
    if (!this.seats.every((s) => s.connected)) throw new Error('有玩家掉线，无法开始');
    if (!this.seats.every((s) => s.ready)) throw new Error('还有玩家未准备');

    if (this.mode === 'match') {
      for (const s of this.seats) s.roleId = '';
      const firstId =
        this.lastWinnerId && this.seats.some((s) => s.id === this.lastWinnerId)
          ? this.lastWinnerId
          : this.hostId;
      const startIdx = Math.max(0, this.seats.findIndex((s) => s.id === firstId));
      const order: string[] = [];
      for (let i = 0; i < this.seats.length; i++) {
        order.push(this.seats[(startIdx + i) % this.seats.length]!.id);
      }
      this.lastBpBans = [];
      this.lastBpPickOrder.clear();
      this.phase = 'bp';
      this.bp = {
        step: 'ban',
        order,
        actorIndex: 0,
        bannedInTurn: 0,
        bannedRoleIds: [],
        bansByPlayer: {},
      };
      this.broadcastState();
      this.scheduleBpBotIfNeeded();
      return;
    }

    if (!this.seats.every((s) => s.roleId || s.isBot)) throw new Error('还有玩家未选角色');
    for (const s of this.seats) {
      if (!s.isBot && !this.roles.has(s.roleId)) throw new Error('存在未注册的角色');
    }
    this.launchEngine();
  }

  /** 比赛模式 BP：当前行动者禁用 1 个具体形态角色（连 Ban 2 个后切下一人；Ban 仅禁单形态） */
  bpBan(playerId: string, roleId: string): void {
    if (this.phase !== 'bp' || !this.bp || this.bp.step !== 'ban') throw new Error('当前不是 Ban 阶段');
    if (this.bp.order[this.bp.actorIndex] !== playerId) throw new Error('尚未轮到你禁用');
    if (!this.roles.has(roleId)) throw new Error('角色不存在');
    if (this.bp.bannedRoleIds.includes(roleId)) throw new Error('该角色已被禁用');

    this.bp.bannedRoleIds.push(roleId);
    this.bp.bansByPlayer[playerId] = [...(this.bp.bansByPlayer[playerId] ?? []), roleId];
    this.bp.bannedInTurn++;
    const actorSeat = this.seats.find((s) => s.id === playerId);
    const bannedRole = this.roles.get(roleId);
    this.lastBpBans.push({
      roleId,
      roleName: bannedRole?.name ?? roleId,
      bannedByPlayerId: actorSeat?.accountId ?? playerId,
      bannedByName: actorSeat?.name ?? playerId,
      bannedByFaction: actorSeat?.roleId ? getRoleMeta(actorSeat.roleId).faction : 'unknown',
      banOrder: this.bp.bannedRoleIds.length,
    });

    if (this.bp.bannedInTurn >= 2) {
      this.bp.bannedInTurn = 0;
      this.bp.actorIndex++;
      if (this.bp.actorIndex >= this.bp.order.length) {
        this.bp.step = 'pick';
        this.bp.actorIndex = 0;
      }
    }
    this.broadcastState();
    this.scheduleBpBotIfNeeded();
  }

  /** 比赛模式 BP：当前行动者选定 1 个角色（不可选本局已 Ban、本局他人已选同系、自己本场已用同系） */
  bpPick(playerId: string, roleId: string): void {
    if (this.phase !== 'bp' || !this.bp || this.bp.step !== 'pick') throw new Error('当前不是 Pick 阶段');
    if (this.bp.order[this.bp.actorIndex] !== playerId) throw new Error('尚未轮到你选将');
    const role = this.roles.get(roleId);
    if (!role) throw new Error('角色不存在');
    if (this.bp.bannedRoleIds.includes(roleId)) throw new Error('该角色本局已被禁用');

    const originId = getRoleOriginId(roleId);
    const takenByOther = this.seats.some(
      (s) => s.id !== playerId && s.roleId && getRoleOriginId(s.roleId) === originId,
    );
    if (takenByOther) throw new Error('该角色（含衍生形态）已被别人选择');

    const myUsed = this.usedOriginsByPlayer.get(playerId);
    if (myUsed?.has(originId)) throw new Error('你在本场比赛已使用过该系列角色（全局 BP）');

    const seat = this.seatOf(playerId);
    if (seat.roleId !== roleId) seat.roleSkinId = undefined;
    seat.roleId = roleId;
    this.lastBpPickOrder.set(playerId, this.bp.actorIndex + 1);
    this.bp.actorIndex++;

    if (this.bp.actorIndex >= this.bp.order.length) {
      for (const s of this.seats) {
        if (!s.roleId) continue;
        let set = this.usedOriginsByPlayer.get(s.id);
        if (!set) {
          set = new Set();
          this.usedOriginsByPlayer.set(s.id, set);
        }
        set.add(getRoleOriginId(s.roleId));
      }
      this.lastBannedRoleIds = [...this.bp.bannedRoleIds];
      this.bp = null;
      this.launchEngine();
      return;
    }

    this.broadcastState();
    this.scheduleBpBotIfNeeded();
  }

  private scheduleBpBotIfNeeded(): void {
    this.cancelBpBot();
    if (this.phase !== 'bp' || !this.bp) return;
    const actorId = this.bp.order[this.bp.actorIndex];
    if (!actorId) return;
    const seat = this.seats.find((s) => s.id === actorId);
    if (!seat?.isBot) return;
    this.bpBotTimer = setTimeout(() => {
      this.bpBotTimer = null;
      try {
        if (this.phase !== 'bp' || !this.bp || this.bp.order[this.bp.actorIndex] !== actorId) return;
        const allIds = [...this.roles.keys()];
        const implementedIds = allIds.filter((id) => !this.roles.get(id)?.unimplemented);
        const preferredIds = implementedIds.length > 0 ? implementedIds : allIds;
        if (this.bp.step === 'ban') {
          const pool = preferredIds.filter((id) => !this.bp!.bannedRoleIds.includes(id));
          const fallback = allIds.filter((id) => !this.bp!.bannedRoleIds.includes(id));
          const list = pool.length > 0 ? pool : fallback;
          const pick = list[Math.floor(Math.random() * list.length)];
          if (pick) this.bpBan(actorId, pick);
        } else {
          const usedOrigins = this.usedOriginsByPlayer.get(actorId) ?? new Set<string>();
          const takenOrigins = new Set(
            this.seats.filter((s) => s.roleId).map((s) => getRoleOriginId(s.roleId)),
          );
          const canPick = (id: string) => {
            if (this.bp!.bannedRoleIds.includes(id)) return false;
            const orig = getRoleOriginId(id);
            return !usedOrigins.has(orig) && !takenOrigins.has(orig);
          };
          const pool = preferredIds.filter(canPick);
          const list = pool.length > 0 ? pool : allIds.filter(canPick);
          const pick = list[Math.floor(Math.random() * list.length)];
          if (pick) this.bpPick(actorId, pick);
        }
      } catch (e) {
        console.error(`[房间 ${this.code}] BP 人机自动行动异常:`, e);
      }
    }, this.botAskMs);
  }

  private cancelBpBot(): void {
    if (this.bpBotTimer) {
      clearTimeout(this.bpBotTimer);
      this.bpBotTimer = null;
    }
  }

  private launchEngine(): void {
    this.clearTimers();
    this.botEarliestActAtMs = 0;
    this.lastKnownTable = null;
    // 先手：上局赢家；首局房主
    const startPlayerId =
      this.lastWinnerId && this.seats.some((s) => s.id === this.lastWinnerId)
        ? this.lastWinnerId
        : this.hostId;
    const players = this.seats.map((s) => ({ id: s.id, name: s.name, roleId: s.roleId }));
    // 自定义摸牌（开发者）：开局前已开开关的座位 → 引擎开局即问初始手牌换牌
    const devDrawPlayerIds = this.seats.filter((s) => s.devDraw).map((s) => s.id);
    this.engine = this.engineFactory
      ? this.engineFactory({ players, startPlayerId, scores: this.totals, devDrawPlayerIds })
      : new GameEngine(defaultRules, players, {
          rng: mulberry32(Math.floor(Math.random() * 2 ** 31)),
          startPlayerId,
          roles: this.roles,
          scores: this.totals,
          devDrawPlayerIds,
        });
    this.phase = 'playing';
    this.gameStartedAtMs = Date.now();
    this.gameRoundCount = 1;
    this.botMemory.reset();
    this.botTriedSkills.clear();
    this.botConsecutiveAsks = 0;
    this.engine.start();
    // 先广播 room:state(phase='playing') 切屏并清掉上局残留，再发本局开局事件/首份快照/开局询问，
    // 防止开局即翻牌（如神阿毛首回合翻 AH！NO 起始牌）的冻结快照被后到的 room:state 清空导致空桌卡死
    this.broadcastState();
    const startEvents = this.engine.drainEvents();
    this.dispatchEvents(startEvents);
    this.syncSnapshots();
    const startRevealCount = startEvents
      .filter((e) => e.type === 'cards:revealed')
      .reduce((sum, e) => sum + ((e as { cards?: unknown[] }).cards?.length ?? 0), 0);
    const startRevealPauseMs =
      this.botTurnMs >= 300 && startRevealCount > 0 ? Math.min(12000, 3200 + startRevealCount * 900) : 0;
    this.handlePendingAsk(startRevealPauseMs); // 开局整备询问（如阿色首回合抽你）：直达被询问者 + 超时定时器
    if (startRevealPauseMs > 0) {
      this.botEarliestActAtMs = Math.max(this.botEarliestActAtMs, Date.now() + this.botTurnMs + startRevealPauseMs);
    }
    this.scheduleBotTurn(startRevealPauseMs); // 先手是人机（如上局赢家）→ 自动行动（开局翻牌留足缓冲）
    this.scheduleAutoPassIfDisconnectedTurn();
  }

  // ---------- 对局 ----------

  play(playerId: string, cardIds: number[], flippedCardId?: number, declared?: { cardId: number; rank: number }): void {
    const engine = this.requireEngine(); // 大厅/终局动作照常抛「游戏不在进行中」
    const turnId = engine.currentTurnPlayerId();
    const actingId = turnId && engine.controllerOf(turnId) === playerId ? turnId : playerId;
    let r: ActionResult;
    try {
      r = engine.playCards(actingId, cardIds, flippedCardId, declared);
    } catch (e) {
      this.abortGame(e);
      return;
    }
    if (!r.ok) {
      this.sendTo(playerId, SERVER_EVENTS.error, r.reason);
      return;
    }
    this.botConsecutiveAsks = 0;
    this.afterAction(r);
  }

  pass(playerId: string): void {
    const engine = this.requireEngine();
    const turnId = engine.currentTurnPlayerId();
    const actingId = turnId && engine.controllerOf(turnId) === playerId ? turnId : playerId;
    let r: ActionResult;
    try {
      r = engine.pass(actingId);
    } catch (e) {
      this.abortGame(e);
      return;
    }
    if (!r.ok) {
      this.sendTo(playerId, SERVER_EVENTS.error, r.reason);
      return;
    }
    this.botConsecutiveAsks = 0;
    this.afterAction(r);
  }

  /** 主动技（无 askId）或回答技能询问（有 askId，支持代操信徒作答） */
  useSkill(playerId: string, req: SkillUsePayload): void {
    const engine = this.requireEngine();
    let r: ActionResult;
    try {
      if (req.askId) {
        let actingId = playerId;
        const voters = engine.pendingBallotVoters;
        if (voters && voters.length > 0) {
          const controlled = voters.includes(playerId)
            ? playerId
            : voters.find((v) => engine.controllerOf(v) === playerId);
          if (controlled) actingId = controlled;
        } else {
          const askedId = engine.pendingAskPlayerId;
          if (askedId && engine.controllerOf(askedId) === playerId) actingId = askedId;
        }
        r = engine.resolveAsk(actingId, toAskAnswer(req));
      } else {
        r = engine.useSkillAction(playerId, {
          skillId: req.skillId ?? '',
          ...(req.cardIds?.length ? { cardIds: req.cardIds } : {}),
        });
      }
    } catch (e) {
      this.abortGame(e);
      return;
    }
    if (!r.ok) {
      this.sendTo(playerId, SERVER_EVENTS.error, r.reason);
      // 防御性同步：失败时客户端可能还挂着旧询问条（如询问已被引擎回收），只向本人推一次快照对齐
      this.syncSnapshotTo(playerId);
      return;
    }
    this.afterAction(r);
  }

  rematch(playerId: string): void {
    if (this.phase !== 'finished') throw new Error('当前不能发起再来一局');
    this.rematchVotes.add(playerId);
    // 人机自动同意再来一局
    for (const s of this.seats) if (s.isBot) this.rematchVotes.add(s.id);
    this.broadcastState();
    // 全员投票 → 回到房间，可重新选角色、重新准备（房主开局；先手仍给上局赢家）
    if (this.rematchVotes.size >= this.seats.length) {
      this.clearUnoTimers();
      this.rematchVotes.clear();
      this.phase = 'lobby';
      this.engine = null;
      this.bp = null;
      for (const s of this.seats) {
        if (this.mode === 'match') s.roleId = '';
        if (!s.isBot) s.ready = false; // 人机保持自动准备
      }
      this.broadcastState();
    }
  }

  leave(socketId: string): void {
    const seat = this.seats.find((s) => s.socketId === socketId);
    if (!seat) return;
    if (this.phase !== 'lobby') {
      // 对局中离开按掉线处理：座位保留，可随时重连回来
      this.onSocketDisconnect(socketId);
      return;
    }
    this.sockets.delete(seat.id);
    this.rematchVotes.delete(seat.id);
    this.seats.splice(this.seats.indexOf(seat), 1);
    if (this.hostId === seat.id) {
      const next = this.seats.find((s) => !s.isBot); // 房主让位跳过人机
      if (next) {
        next.isHost = true;
        this.hostId = next.id;
      }
    }
    // 只剩人机：清空座位，房间随人数归零被回收
    if (!this.seats.some((s) => !s.isBot)) this.seats.splice(0, this.seats.length);
    this.broadcastState();
  }

  onSocketDisconnect(socketId: string): void {
    const seat = this.seats.find((s) => s.socketId === socketId);
    if (!seat) return;
    seat.socketId = null;
    seat.connected = false;
    this.sockets.delete(seat.id);
    // 轮到掉线者或其操控的信徒 → 超时自动过（起牌者自动出最小牌）
    if (this.phase === 'playing' && this.engine) {
      const turnId = this.engine.currentTurnPlayerId();
      if (turnId && this.engine.controllerOf(turnId) === seat.id) this.scheduleAutoPass(turnId);
    }
    this.broadcastState();
  }

  clearTimers(): void {
    for (const t of this.autoPassTimers.values()) clearTimeout(t);
    this.autoPassTimers.clear();
    this.cancelAskTimer();
    this.cancelBotTurn();
    this.cancelBpBot();
    this.clearUnoTimers();
  }

  // ---------- 内部 ----------

  private seatOf(playerId: string): Seat {
    const seat = this.seats.find((s) => s.id === playerId);
    if (!seat) throw new Error('你不是这个房间的成员');
    return seat;
  }

  private requireEngine(): GameEngine {
    if (!this.engine || this.phase !== 'playing') throw new Error('游戏不在进行中');
    return this.engine;
  }

  /** 引擎异常安全网：本局终止并通知全员，绝不让角色 bug 杀死服务器进程 */
  private abortGame(e: unknown): void {
    console.error(`[房间 ${this.code}] 引擎异常，本局终止:`, e);
    if (this.phase !== 'playing') return;
    this.clearTimers();
    this.phase = 'finished';
    this.lastWinnerId = null;
    this.lastDeltas = null;
    this.broadcast(SERVER_EVENTS.error, '牌局出现异常，本局已终止');
    this.broadcastState();
  }

  private afterAction(r: ActionResult): void {
    if (!r.ok) return;
    this.dispatchEvents(r.events);
    const allEvents = [...r.events];
    // 「先出牌、后询问」（2026-12-06 用户）：挂起时引擎会把挂起前的事件扣在队列里（suspendedOk 返回 []），
    // 其中就包括触发技能的那手 cards:played。先把它发出去，玩家先看到别人打出的牌，再收到技能询问。
    if (r.suspended) {
      const drained = this.engine!.drainEvents();
      this.dispatchEvents(drained);
      allEvents.push(...drained);
    }
    this.syncSnapshots();
    if (allEvents.some((e) => e.type === 'round:ended')) this.gameRoundCount++;
    const ruChiPauseMs = allEvents.some((e) => e.type === 'round:ended' && e.byRuChi) ? 1800 : 0;
    const revealPauseCount = allEvents
      .filter((e) => e.type === 'cards:revealed')
      .reduce((sum, e) => sum + ((e as { cards?: unknown[] }).cards?.length ?? 0), 0);
    const drawPauseCount = allEvents
      .filter((e) => e.type === 'cards:drawn')
      .reduce((sum, e) => sum + Math.max(1, Number((e as { count?: number }).count ?? 1)), 0);
    // 真实对局（botTurnMs >= 300）统一为翻牌与摸牌动画留出节奏缓冲，且顺延人类技能询问超时（摸牌/翻牌时不偷走倒计时）；高速单测跳过
    const revealPauseMs =
      this.botTurnMs >= 300 && revealPauseCount > 0 ? Math.min(12000, 3200 + revealPauseCount * 900) : 0;
    const drawPauseMs =
      this.botTurnMs >= 300 && drawPauseCount > 0 ? Math.min(1600, 450 + drawPauseCount * 140) : 0;
    const askGraceMs = Math.max(revealPauseMs, drawPauseMs);
    this.handlePendingAsk(askGraceMs);
    // 神阿毛【AH！NO】报单 3.5s 后台定时窗口（不弹窗提示；超时未拍常驻按钮则罚摸 2 张）
    for (const ev of allEvents) {
      if (ev.type === 'uno:window-started') {
        this.scheduleUnoWindow(ev.playerId, ev.timeoutMs);
      }
    }
    const pauseMs = Math.max(ruChiPauseMs, revealPauseMs);
    if (pauseMs > 0) {
      this.botEarliestActAtMs = Math.max(this.botEarliestActAtMs, Date.now() + this.botTurnMs + pauseMs);
    }
    this.scheduleBotTurn(pauseMs);
    this.scheduleAutoPassIfDisconnectedTurn();
    // 终局判定看引擎真实 phase：dealing 期（如开发者自定义摸牌逐张询问中）快照会报 finished，不能误判终局
    if (this.engine!.isFinished) void this.onFinished();
  }

  /** 动作后出现技能询问：把完整询问发给被询问者并启动超时自动弃权（extraGraceMs 为摸牌/翻牌期宽限时间） */
  private handlePendingAsk(extraGraceMs = 0): void {
    const engine = this.engine;
    if (!engine || this.phase !== 'playing') {
      this.cancelAskTimer();
      return;
    }
    // 同步投票（巨渊【暂信】/ 谋·雪灾）或同步暗选展示牌（走读无名【无名】博弈）：逐人下发各自询问
    const voters = engine.pendingBallotVoters;
    if (voters && voters.length > 0) {
      const firstAsk = engine.currentAsk(voters[0]!);
      if (!firstAsk) {
        this.cancelAskTimer();
        return;
      }
      const askId = firstAsk.askId ?? '';
      // 新投票：重置旧计时器并一次性启动人类超时定时器（部分玩家先投票时不重置剩余时间、不重复下发弹窗）
      if (this.activeAskId !== askId) {
        this.cancelAskTimer();
        this.activeAskId = askId;
        const timeoutMs = firstAsk.timeoutMs ?? defaultRules.timeout.skillAskMs;
        if (timeoutMs > 0) {
          this.askTimer = setTimeout(() => {
            this.askTimer = null;
            try {
              if (this.phase !== 'playing' || !this.engine) return;
              const r = this.engine.expireBallot();
              if (r.ok) this.afterAction(r);
            } catch (e) {
              this.abortGame(e);
            }
          }, timeoutMs + extraGraceMs);
        }
      }
      for (const id of voters) {
        if (this.dispatchedBallotVoters.has(id)) continue;
        this.dispatchedBallotVoters.add(id);
        const perAsk = engine.currentAsk(id);
        if (perAsk) this.sendTo(engine.controllerOf(id), SERVER_EVENTS.skillAsk, perAsk);
      }
      // 人机投票/暗选：独立于人类超时的定时器，避免刷新人类倒计时
      this.cancelBotAskTimer();
      const botVoter = voters.find((id) => this.seats.find((s) => s.id === engine.controllerOf(id))?.isBot);
      if (botVoter) {
        this.botAskTimer = setTimeout(() => {
          this.botAskTimer = null;
          try {
            if (this.phase !== 'playing' || !this.engine) return;
            const cur = this.engine.currentAsk(botVoter);
            if (!cur) return;
            if (cur.kind === 'pickCards') {
              const pickId = cur.cards?.[0]?.id;
              const r = this.engine.resolveAsk(botVoter, {
                askId: cur.askId!,
                cardIds: pickId !== undefined ? [pickId] : [],
              });
              if (r.ok) this.afterAction(r);
              return;
            }
            const opts = cur.options ?? [];
            const voteChoice = opts.includes('challenge')
              ? botBallotVote(cur.askId!, botVoter, cur.declaredRank ?? 0)
              : (opts[Math.floor(Math.random() * opts.length)] ?? '♠');
            const r = this.engine.resolveAsk(botVoter, {
              askId: cur.askId!,
              choice: voteChoice,
            });
            if (r.ok) this.afterAction(r);
          } catch (e) {
            this.abortGame(e);
          }
        }, this.botAskMs);
      }
      return;
    }
    const askedId = engine.pendingAskPlayerId;
    if (!askedId) {
      this.cancelAskTimer();
      return;
    }
    const ask = engine.currentAsk(askedId);
    if (!ask) {
      this.cancelAskTimer();
      return;
    }
    const askId = ask.askId ?? '';
    const timeoutMs = ask.timeoutMs ?? defaultRules.timeout.skillAskMs;
    // 同一个 askId 仍在挂起中（例如被非询问动作触发 afterAction，如 AH!NO 窗口超时）：不重复弹框、不重置倒计时
    if (this.activeAskId === askId && (this.askTimer !== null || this.botAskTimer !== null || timeoutMs <= 0)) {
      return;
    }
    this.cancelAskTimer();
    this.activeAskId = askId;
    const controllerId = engine.controllerOf(askedId);
    this.sendTo(controllerId, SERVER_EVENTS.skillAsk, ask);
    // 被问者或其操控者是人机：智能作答（超连续上限或失败时安全回退 decline，防止死循环）
    const askedSeat = this.seats.find((s) => s.id === controllerId);
    if (askedSeat?.isBot) {
      const thinkDelay = this.botAskDelayMs(ask);
      this.botAskTimer = setTimeout(() => {
        this.botAskTimer = null;
        try {
          const cur = this.engine?.currentAsk(askedId);
          if (!cur || this.phase !== 'playing') return;
          this.botConsecutiveAsks++;
          const ans =
            this.botConsecutiveAsks > 8
              ? { askId: cur.askId!, choice: 'decline' }
              : planBotAskAnswer(cur, this.engine!.snapshotFor(askedId), askedId, this.engine!.soloJokerAllowed(askedId));
          let r = this.engine!.resolveAsk(askedId, ans);
          if (!r.ok && ans.choice !== 'decline') {
            r = this.engine!.resolveAsk(askedId, { askId: cur.askId!, choice: 'decline' });
          }
          if (r.ok) this.afterAction(r);
        } catch (e) {
          this.abortGame(e);
        }
      }, thinkDelay);
      return;
    }
    // timeoutMs === 0：不限时（开局准备阶段类询问，如嘟嘟可星枢排序，2026-12-09 用户要求）
    if (timeoutMs <= 0) return;
    this.askTimer = setTimeout(() => {
      this.askTimer = null;
      try {
        const cur = this.engine?.currentAsk(askedId);
        if (!cur || this.phase !== 'playing') return;
        const r = this.engine!.resolveAsk(askedId, { askId: cur.askId!, choice: 'decline' });
        if (r.ok) this.afterAction(r);
      } catch (e) {
        this.abortGame(e);
      }
    }, timeoutMs + extraGraceMs);
  }

  private cancelBotAskTimer(): void {
    if (this.botAskTimer) {
      clearTimeout(this.botAskTimer);
      this.botAskTimer = null;
    }
  }

  private cancelAskTimer(): void {
    if (this.askTimer) {
      clearTimeout(this.askTimer);
      this.askTimer = null;
    }
    this.cancelBotAskTimer();
    this.activeAskId = null;
    this.dispatchedBallotVoters.clear();
  }

  private scheduleUnoWindow(playerId: string, timeoutMs: number): void {
    const old = this.unoTimers.get(playerId);
    if (old) clearTimeout(old);
    const seat = this.seats.find((s) => s.id === playerId);
    if (seat?.isBot) {
      // 人机模拟快速反应拍下 AH！NO！
      const botWait = Math.min(600, Math.max(50, this.botAskMs));
      const t = setTimeout(() => {
        this.unoTimers.delete(playerId);
        try {
          if (!this.engine || this.phase !== 'playing') return;
          const r = this.engine.useSkillAction(playerId, { skillId: 'ah-no' });
          if (r.ok) this.afterAction(r);
        } catch (e) {
          this.abortGame(e);
        }
      }, botWait);
      this.unoTimers.set(playerId, t);
      return;
    }
    const t = setTimeout(() => {
      this.unoTimers.delete(playerId);
      try {
        if (!this.engine || this.phase !== 'playing') return;
        const r = this.engine.expireUnoCall(playerId);
        if (r.ok && r.events.length > 0) this.afterAction(r);
      } catch (e) {
        this.abortGame(e);
      }
    }, timeoutMs);
    this.unoTimers.set(playerId, t);
  }

  private clearUnoTimers(): void {
    for (const t of this.unoTimers.values()) clearTimeout(t);
    this.unoTimers.clear();
  }

  private async onFinished(): Promise<void> {
    this.clearTimers();
    const snap = this.engine!.snapshotFor(this.seats[0]!.id);
    this.phase = 'finished';
    this.lastWinnerId = snap.winnerId;
    this.lastDeltas = snap.scoreDeltas;
    this.totals = { ...snap.totals };
    this.broadcastState();
    const endedAt = new Date().toISOString();
    const roundPlayers = this.seats.map((s) => ({
      id: s.id,
      ...(s.accountId ? { accountId: s.accountId } : {}),
      name: s.name,
      roleId: s.roleId,
      score: snap.scoreDeltas?.[s.id] ?? 0,
    }));
    this.sessionRounds.push({
      round: this.sessionRounds.length + 1,
      endedAt,
      winnerId: snap.winnerId,
      ...(this.mode === 'match' && this.lastBannedRoleIds.length > 0
        ? { bannedRoleIds: [...this.lastBannedRoleIds] }
        : {}),
      players: roundPlayers,
    });
    const bansSnapshot = [...this.lastBpBans];
    const pickOrderSnapshot = new Map(this.lastBpPickOrder);
    this.lastBannedRoleIds = [];
    this.lastBpBans = [];
    this.lastBpPickOrder.clear();
    void this.scoreStore
      .add({
        at: endedAt,
        roomId: this.code,
        winnerId: snap.winnerId,
        players: roundPlayers,
      })
      .catch((e) => console.error('[战绩] 写入失败', e));
    void this.scoreStore
      .upsertSession({
        id: this.sessionId,
        roomCode: this.code,
        mode: this.mode,
        startedAt: this.sessionStartedAt,
        updatedAt: endedAt,
        players: this.seats.map((s) => ({
          id: s.id,
          ...(s.accountId ? { accountId: s.accountId } : {}),
          name: s.name,
          totalScore: snap.totals[s.id] ?? 0,
        })),
        rounds: this.sessionRounds.map((r) => ({ ...r, players: r.players.map((p) => ({ ...p })) })),
      })
      .catch((e) => console.error('[战绩] 会话写入失败', e));
    if (this.analyticsStore?.enabled && snap.winnerId !== null) {
      const winnerSeat = this.seats.find((s) => s.id === snap.winnerId);
      const winnerRoleId = winnerSeat?.roleId || null;
      const durationSeconds = this.gameStartedAtMs > 0 ? Math.max(1, Math.round((Date.now() - this.gameStartedAtMs) / 1000)) : 0;
      void this.analyticsStore.recordMatch({
        roomCode: this.code,
        mode: this.mode,
        durationSeconds,
        totalRounds: this.gameRoundCount,
        winnerPlayerId: winnerSeat?.accountId ?? snap.winnerId,
        winnerName: winnerSeat?.name ?? null,
        winnerRoleId,
        winnerRoleName: winnerRoleId ? (this.roles.get(winnerRoleId)?.name ?? winnerRoleId) : null,
        winnerFaction: winnerRoleId ? getRoleMeta(winnerRoleId).faction : null,
        players: this.seats.map((s) => {
          const sp = snap.players.find((p) => p.id === s.id);
          const rId = s.roleId || 'blank';
          const rName = s.roleId ? (this.roles.get(s.roleId)?.name ?? s.roleId) : '白板';
          return {
            playerId: s.accountId ?? s.id,
            playerName: s.name,
            roleId: rId,
            roleName: rName,
            faction: s.roleId ? getRoleMeta(s.roleId).faction : 'unknown',
            pickOrder: this.mode === 'match' ? (pickOrderSnapshot.get(s.id) ?? null) : null,
            isWinner: s.id === snap.winnerId,
            scoreDelta: snap.scoreDeltas?.[s.id] ?? 0,
            remainingCards: Math.max(0, sp?.handCount ?? 0),
            isEliminated: sp?.eliminated ?? false,
          };
        }),
        bans: this.mode === 'match' ? bansSnapshot : [],
      });
    }
  }

  private scheduleAutoPassIfDisconnectedTurn(): void {
    if (!this.engine || this.phase !== 'playing') return;
    const turnId = this.engine.currentTurnPlayerId();
    if (!turnId || this.autoPassTimers.has(turnId)) return;
    const controllerId = this.engine.controllerOf(turnId);
    const seat = this.seats.find((s) => s.id === controllerId);
    if (seat && !seat.connected && !seat.isBot) {
      this.scheduleAutoPass(turnId);
    }
  }

  private scheduleAutoPass(playerId: string): void {
    this.cancelAutoPass(playerId);
    const timer = setTimeout(() => {
      this.autoPassTimers.delete(playerId);
      try {
        if (!this.engine || this.phase !== 'playing') return;
        const controllerId = this.engine.controllerOf(playerId);
        const seat = this.seats.find((s) => s.id === controllerId);
        if (!seat || seat.connected) return;
        const turnId = this.engine.currentTurnPlayerId();
        if (turnId !== playerId) return;
        // 有技能询问挂起：动作全部被拦，等询问了结后重排定时器
        if (this.engine.pendingAskPlayerId || (this.engine.pendingBallotVoters?.length ?? 0) > 0) {
          this.scheduleAutoPass(playerId);
          return;
        }
        const r = autoPlayFallback(this.engine, playerId, defaultRules);
        if (r && r.ok) this.afterAction(r);
      } catch (e) {
        this.abortGame(e);
      }
    }, this.autoPassMs);
    this.autoPassTimers.set(playerId, timer);
  }

  private cancelAutoPass(playerId: string): void {
    const t = this.autoPassTimers.get(playerId);
    if (t) {
      clearTimeout(t);
      this.autoPassTimers.delete(playerId);
    }
  }

  // ---------- 人机 ----------

  /** 真实对局中的轻量级真人思考节奏延迟（测试环境短延迟原样保留，不拖慢单测） */
  private botTurnDelayMs(turnId: string, extraDelayMs: number): number {
    let base = this.botTurnMs + extraDelayMs;
    if (this.botTurnMs >= 300 && this.engine) {
      const snap = this.engine.snapshotFor(turnId);
      const myHandLen = snap.players.find((p) => p.id === turnId)?.hand?.length ?? 0;
      // 手牌较多或起牌决策略多想一点，并叠加随机自然抖动（180~620ms）
      const complexity = snap.table === null ? 160 : myHandLen >= 6 ? 220 : 80;
      const jitter = Math.floor(Math.random() * 420) + 120;
      base += complexity + jitter;
    }
    return Math.max(base, this.botEarliestActAtMs - Date.now());
  }

  private botAskDelayMs(ask: SkillAsk): number {
    if (this.botAskMs < 200) return this.botAskMs;
    // 抢先插队略快，复杂选牌/分配/确认略慢，模拟真人阅读提示并点击的节奏
    const kindBase =
      ask.kind === 'cutIn'
        ? 220
        : ask.kind === 'distribute' || ask.kind === 'pickCards' || ask.kind === 'order'
          ? 520
          : 340;
    const jitter = Math.floor(Math.random() * 380);
    return this.botAskMs + kindBase + jitter;
  }

  /** 每次动作结算后：轮到人机（或其操控的信徒）则排定时器自动行动 */
  private scheduleBotTurn(extraDelayMs = 0): void {
    this.cancelBotTurn();
    if (!this.engine || this.phase !== 'playing') return;
    const turnId = this.engine.currentTurnPlayerId();
    if (!turnId) return;
    const seat = this.seats.find((s) => s.id === this.engine!.controllerOf(turnId));
    if (!seat?.isBot) return;
    const delayMs = this.botTurnDelayMs(turnId, extraDelayMs);
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      try {
        this.botAct(turnId);
      } catch (e) {
        this.abortGame(e);
      }
    }, delayMs);
  }

  /** 人机行动：走 bot.ts 的启发式策略——按剩余手数估价、保炸弹/2/王、
   *  对手快出完才激进、跟牌代价高时选择过牌。起牌必须出、吃过饼不能过、
   *  留 2 禁收尾等硬约束仍由引擎校验兜底（候选被拒时自动回退到下一个）。 */
  private botAct(botId: string): void {
    const engine = this.engine;
    if (!engine || this.phase !== 'playing') return;
    // 技能询问挂起：动作被拦，询问了结后 afterAction 会重排（此处兜底自愈）
    if (engine.pendingAskPlayerId) {
      this.scheduleBotTurn();
      return;
    }
    if (engine.snapshotFor(this.seats[0]!.id).turnPlayerId !== botId) return;
    const mySnap = engine.snapshotFor(botId);
    this.botMemory.syncDeckCount(mySnap.deckCount);
    // 先尝试发动合适的主动技（含复制来的老师主动技）；本回合已试过的不再重复试
    let tried = this.botTriedSkills.get(botId);
    if (!tried) {
      tried = new Set<string>();
      this.botTriedSkills.set(botId, tried);
    }
    const skillId = pickBotSkillAction(mySnap, botId, tried);
    if (skillId) {
      tried.add(skillId);
      const sr = engine.useSkillAction(botId, { skillId });
      if (sr.ok) {
        this.afterAction(sr);
        return;
      }
    }
    const plan = planBotTurn(
      viewFromSnapshot(mySnap, botId, {
        soloJoker: engine.soloJokerAllowed(botId),
        memory: this.botMemory.snapshot(),
      })
    );
    let r: ActionResult | null = null;
    // 耿子【拙算】斗地主规则激活时：直接从斗地主合法牌型中选最优出牌（起牌优先走多张组合，跟牌优先非炸最小压牌）
    if (mySnap.gengZiDdzActive) {
      const myHand = mySnap.players.find((p) => p.id === botId)?.hand ?? [];
      const ddzPlays = listPlayableDdz(myHand, mySnap.table, defaultRules, mySnap.orderReversed);
      const isBombLike = (c: Combo) => c.type === 'bomb' || c.ddzKind === 'rocket';
      const sortedDdz = [...ddzPlays].sort((a, b) => {
        const ba = isBombLike(a) ? 1 : 0;
        const bb = isBombLike(b) ? 1 : 0;
        if (ba !== bb) return ba - bb;
        if (mySnap.table === null && b.length !== a.length) return b.length - a.length;
        return a.rank - b.rank;
      });
      for (const combo of sortedDdz) {
        const t = engine.playCards(botId, combo.cards.map((c) => c.id));
        if (t.ok) {
          r = t;
          break;
        }
      }
    }
    if (!r && plan.pass) {
      const p = engine.pass(botId);
      if (p.ok) r = p;
    }
    if (!r) {
      for (const combo of plan.plays) {
        const t = engine.playCards(botId, combo.cards.map((c) => c.id));
        if (t.ok) {
          r = t;
          break;
        }
      }
    }
    if (!r) {
      const p = engine.pass(botId);
      if (p.ok) r = p;
    }
    // 裸阳【灼痕】/苗条【尖叫】：起牌手牌仅剩单王但有可收回扣置牌时，先收回扣置牌再于下一拍正常起牌
    if (!r && mySnap.table === null) {
      const meSnap = mySnap.players.find((x) => x.id === botId);
      if (meSnap && meSnap.heldCount > 0) {
        const reclaimId = meSnap.heldGroups.some((g) => g.kind === 'zhuohen') ? 'zhuo-hen' : 'jian-jiao';
        const sr = engine.useSkillAction(botId, { skillId: reclaimId });
        if (sr.ok) {
          this.afterAction(sr);
          return;
        }
      }
    }
    if (!r) {
      this.abortGame(new Error('人机无牌可出且不能过（引擎死锁守卫未兜住）'));
      return;
    }
    this.botTriedSkills.delete(botId);
    this.botConsecutiveAsks = 0;
    this.afterAction(r);
  }

  private cancelBotTurn(): void {
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }
  }

  private dispatchEvents(events: GameEvent[]): void {
    const pubSnap = this.engine ? this.engine.snapshotFor('__public__') : null;
    if (pubSnap) this.botMemory.syncDeckCount(pubSnap.deckCount);
    const hiddenHandIds = new Set(
      (pubSnap?.players ?? []).filter((p) => p.handCount === -1).map((p) => p.id),
    );
    const curRev = pubSnap?.orderReversed ?? false;
    for (const e of events) {
      // 窃笑（轴承）：查看手牌是私密动作——skill:peek 只发查看者，skill:peeked 只发被查看者（信徒转发给所属莺酱）
      if (e.type === 'skill:peek') {
        const to = this.engine ? this.engine.controllerOf(e.viewerId) : e.viewerId;
        this.sendTo(to, SERVER_EVENTS.event, e);
        continue;
      }
      if (e.type === 'skill:peeked') {
        const to = this.engine ? this.engine.controllerOf(e.targetId) : e.targetId;
        this.sendTo(to, SERVER_EVENTS.event, e);
        continue;
      }
      // 私密技能播报（开发者自定义摸牌换牌：只发给本人，不广播）
      if (e.type === 'skill:triggered' && e.privateTo) {
        const to = this.engine ? this.engine.controllerOf(e.privateTo) : e.privateTo;
        this.sendTo(to, SERVER_EVENTS.event, e);
        continue;
      }
      // 引擎的定向拒绝（狂吠选牌不合法、插队被否决等）：只发给当事人（客户端走 error toast），不广播
      if (e.type === 'game:error') {
        const to = this.engine ? this.engine.controllerOf(e.playerId) : e.playerId;
        this.sendTo(to, SERVER_EVENTS.error, e.reason);
        continue;
      }
      // 仅观察公开广播事件更新人机公牌记忆（使用动作前的 lastKnownTable 避免过牌推断错位）
      if (e.type === 'cards:played') this.lastKnownTable = e.combo;
      this.botMemory.observe(e, this.lastKnownTable, curRev);
      if (e.type === 'round:ended') this.lastKnownTable = null;
      // 辛歼手牌数对他人隐藏：不经 cards:drawn / round:ended 向他人泄露具体摸牌张数
      if (e.type === 'cards:drawn' && hiddenHandIds.has(e.playerId)) {
        const ownerCtrl = this.engine ? this.engine.controllerOf(e.playerId) : e.playerId;
        const masked: GameEvent = { ...e, count: -1 };
        for (const s of this.seats) {
          const socket = this.sockets.get(s.id);
          if (!socket) continue;
          const canSee = s.id === ownerCtrl || DEV_NAMES.includes(s.name);
          socket.emit(SERVER_EVENTS.event, canSee ? e : masked);
        }
        continue;
      }
      if (e.type === 'round:ended' && hiddenHandIds.has(e.ledBy ?? e.lastPlayerId)) {
        const drawTarget = e.ledBy ?? e.lastPlayerId;
        const ownerCtrl = this.engine ? this.engine.controllerOf(drawTarget) : drawTarget;
        const masked: GameEvent = { ...e, drew: -1 };
        for (const s of this.seats) {
          const socket = this.sockets.get(s.id);
          if (!socket) continue;
          const canSee = s.id === ownerCtrl || DEV_NAMES.includes(s.name);
          socket.emit(SERVER_EVENTS.event, canSee ? e : masked);
        }
        continue;
      }
      this.broadcast(SERVER_EVENTS.event, e);
    }
  }

  private syncSnapshotTo(playerId: string): void {
    const seat = this.seats.find((s) => s.id === playerId);
    const socket = this.sockets.get(playerId);
    if (seat && socket && this.engine) {
      socket.emit(SERVER_EVENTS.snapshot, this.engine.snapshotFor(seat.id, this.viewOptsOf(seat)));
    }
  }

  private syncSnapshots(): void {
    for (const s of this.seats) {
      const socket = this.sockets.get(s.id);
      if (socket) socket.emit(SERVER_EVENTS.snapshot, this.engine!.snapshotFor(s.id, this.viewOptsOf(s)));
    }
  }

  /** 开发者账号（Elm / 挂哥）测试便利：快照里带上所有人的手牌 */
  private viewOptsOf(seat: { name: string }): { revealAll: boolean } {
    return { revealAll: DEV_NAMES.includes(seat.name) };
  }

  private sendTo(playerId: string, ev: string, payload: unknown): void {
    const socket = this.sockets.get(playerId);
    if (socket) socket.emit(ev, payload);
  }

  private broadcast(ev: string, payload: unknown): void {
    for (const socket of this.sockets.values()) socket.emit(ev, payload);
  }

  broadcastState(): void {
    this.broadcast(SERVER_EVENTS.roomUpdated, this.state());
  }
}
