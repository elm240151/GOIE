// 房间管理：建房/加入/回收（6 位数字房间号），socket → 房间路由。
import type {
  BpMatchSaveAck,
  BpMatchSavePayload,
  RoleRegistry,
  RoomMode,
  SkillUsePayload,
  StatsDeleteAck,
  StatsDeletePayload,
  StatsModeFilter,
  StatsSummaryAck,
} from '@gdys/shared';
import { Room, type RoomOptions, type RoomSocket } from './room';
import type { ScoreStore } from './scoreStore';
import {
  buildSessionMatchRows,
  computeAnalyticsFromRecords,
  filterMatchRowsForViewer,
  type AnalyticsStore,
  type RawMatchRow,
  type StatsViewerFilter,
} from './supabaseStore';
import { bpInputToRawRow, buildBpMatchInput, MemoryBpMatchStore, type BpMatchStore } from './bpMatch';

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly route = new Map<string, { room: Room; playerId: string }>();
  private readonly roles: RoleRegistry;
  private readonly scoreStore: ScoreStore;
  private readonly analyticsStore?: AnalyticsStore;
  private readonly bpStore: BpMatchStore;
  private readonly autoPassMs: number;
  private readonly botTurnMs: number;
  private readonly botAskMs: number;
  private readonly engineFactory: RoomOptions['engineFactory'];

  constructor(opts: {
    roles: RoleRegistry;
    scoreStore: ScoreStore;
    analyticsStore?: AnalyticsStore;
    bpStore?: BpMatchStore;
    autoPassMs?: number;
    botTurnMs?: number;
    botAskMs?: number;
    engineFactory?: RoomOptions['engineFactory'];
  }) {
    this.roles = opts.roles;
    this.scoreStore = opts.scoreStore;
    this.analyticsStore = opts.analyticsStore;
    this.bpStore = opts.bpStore ?? new MemoryBpMatchStore();
    this.autoPassMs = opts.autoPassMs ?? 30_000;
    this.botTurnMs = opts.botTurnMs ?? 800;
    this.botAskMs = opts.botAskMs ?? 400;
    this.engineFactory = opts.engineFactory;
  }

  create(
    name: string,
    socket: RoomSocket,
    mode: RoomMode = 'casual',
    account?: { playerId: string; isAdmin?: boolean },
  ): { code: string; playerId: string; secret: string } {
    this.detachSocket(socket.id);
    const room = new Room({
      code: this.newCode(),
      mode,
      roles: this.roles,
      scoreStore: this.scoreStore,
      analyticsStore: this.analyticsStore,
      autoPassMs: this.autoPassMs,
      botTurnMs: this.botTurnMs,
      botAskMs: this.botAskMs,
      engineFactory: this.engineFactory,
    });
    const seat = room.addPlayer(name, socket, true, account);
    this.rooms.set(room.code, room);
    this.route.set(socket.id, { room, playerId: seat.playerId });
    room.broadcastState();
    return { code: room.code, playerId: seat.playerId, secret: seat.secret };
  }

  join(
    code: string,
    name: string,
    socket: RoomSocket,
    account?: { playerId: string; isAdmin?: boolean },
  ): { code: string; playerId: string; secret: string } {
    const room = this.rooms.get(String(code ?? '').trim());
    if (!room) throw new Error('房间不存在');
    this.detachSocket(socket.id);
    const seat = room.addPlayer(name, socket, false, account);
    this.route.set(socket.id, { room, playerId: seat.playerId });
    room.broadcastState();
    return { code: room.code, playerId: seat.playerId, secret: seat.secret };
  }

  /** 若该 socket 当前在房间内，实时同步其昵称并广播房间状态/快照 */
  renamePlayer(socketId: string, newName: string): void {
    const hit = this.route.get(socketId);
    if (!hit) return;
    hit.room.renamePlayer(hit.playerId, newName);
  }

  rejoin(code: string, playerId: string, secret: string, socket: RoomSocket): void {
    const room = this.rooms.get(String(code ?? '').trim());
    if (!room) throw new Error('房间不存在');
    const prevHit = this.route.get(socket.id);
    if (prevHit && (prevHit.room !== room || prevHit.playerId !== playerId)) {
      this.detachSocket(socket.id);
    }
    // 清理该座位旧 socket 的路由映射，防止旧连接断开时误伤已重连的新连接
    for (const [sid, entry] of this.route) {
      if (sid !== socket.id && entry.room === room && entry.playerId === playerId) {
        this.route.delete(sid);
      }
    }
    room.rejoin(playerId, secret, socket);
    this.route.set(socket.id, { room, playerId });
  }

  setMode(socketId: string, mode: RoomMode): void {
    const { room, playerId } = this.locate(socketId);
    room.setMode(playerId, mode);
  }

  selectRole(socketId: string, roleId: string, targetPlayerId?: string): void {
    const { room, playerId } = this.locate(socketId);
    room.selectRole(playerId, roleId, targetPlayerId);
  }

  bpBan(socketId: string, roleId: string): void {
    const { room, playerId } = this.locate(socketId);
    room.bpBan(playerId, roleId);
  }

  bpPick(socketId: string, roleId: string): void {
    const { room, playerId } = this.locate(socketId);
    room.bpPick(playerId, roleId);
  }

  setReady(socketId: string, ready: boolean): void {
    const { room, playerId } = this.locate(socketId);
    room.setReady(playerId, ready);
  }

  startGame(socketId: string): void {
    const { room, playerId } = this.locate(socketId);
    room.startGame(playerId);
  }

  play(socketId: string, cardIds: number[], flippedCardId?: number, declared?: { cardId: number; rank: number }): void {
    const { room, playerId } = this.locate(socketId);
    room.play(playerId, cardIds, flippedCardId, declared);
  }

  pass(socketId: string): void {
    const { room, playerId } = this.locate(socketId);
    room.pass(playerId);
  }

  useSkill(socketId: string, req: SkillUsePayload): void {
    const { room, playerId } = this.locate(socketId);
    room.useSkill(playerId, req);
  }

  rematch(socketId: string): void {
    const { room, playerId } = this.locate(socketId);
    room.rematch(playerId);
  }

  addBot(socketId: string): void {
    const { room, playerId } = this.locate(socketId);
    room.addBot(playerId);
  }

  removeBot(socketId: string, botId: string): void {
    const { room, playerId } = this.locate(socketId);
    room.removeBot(playerId, botId);
  }

  /** 开发者账号（Elm / 挂哥）开关自定义摸牌 */
  setDevDraw(socketId: string, enabled: boolean): void {
    const { room, playerId } = this.locate(socketId);
    room.setDevDraw(playerId, enabled);
  }

  setRoleSkin(socketId: string, skinId: string, serial?: string, form?: 'A' | 'B'): void {
    const { room, playerId } = this.locate(socketId);
    room.setRoleSkin(playerId, skinId, serial, form);
  }

  leave(socketId: string): void {
    const hit = this.route.get(socketId);
    if (!hit) return;
    hit.room.leave(socketId);
    this.route.delete(socketId);
    if (hit.room.playerCount === 0) {
      hit.room.clearTimers();
      this.rooms.delete(hit.room.code);
    }
  }

  disconnect(socketId: string): void {
    const hit = this.route.get(socketId);
    if (!hit) return;
    hit.room.onSocketDisconnect(socketId);
    this.route.delete(socketId);
  }

  async listScores(viewer?: StatsViewerFilter) {
    const all = await this.scoreStore.list();
    if (!viewer || viewer.isAdmin) return all;
    return all.filter((rec) => rec.players.some((p) => (p.accountId ?? p.id) === viewer.playerId));
  }

  async listSessions(viewer?: StatsViewerFilter) {
    const all = await this.scoreStore.listSessions();
    if (!viewer || viewer.isAdmin) return all;
    return all.filter((s) => s.players.some((p) => (p.accountId ?? p.id) === viewer.playerId));
  }

  async deleteSession(id: string) {
    return this.scoreStore.deleteSession(id);
  }

  async clearSessions() {
    return this.scoreStore.clearSessions();
  }

  async getStatsSummary(mode: StatsModeFilter, viewer?: StatsViewerFilter): Promise<StatsSummaryAck> {
    if (this.analyticsStore?.enabled) {
      try {
        return await this.analyticsStore.getSummary(mode, viewer);
      } catch (e) {
        console.error('[Supabase] getSummary 失败，降级使用本地战绩:', e);
      }
    }
    const rows: RawMatchRow[] = [
      ...buildSessionMatchRows(await this.scoreStore.listSessions()),
      ...(await this.bpStore.list()),
    ];
    return computeAnalyticsFromRecords(filterMatchRowsForViewer(rows, viewer), mode, 'local');
  }

  /** 删除指定场次或整场纯 BP 房间战绩（同步清理云端与本地缓存） */
  async deleteStatsMatches(payload: StatsDeletePayload): Promise<StatsDeleteAck> {
    let deleted = 0;
    const bpRoomId = String(payload?.bpRoomId ?? '').trim();
    const rawIds = Array.isArray(payload?.matchIds)
      ? payload.matchIds.map((x) => String(x ?? '').trim()).filter(Boolean)
      : [];

    if (bpRoomId) {
      if (this.analyticsStore?.enabled && this.analyticsStore.deleteBpRoom) {
        deleted += await this.analyticsStore.deleteBpRoom(bpRoomId);
      }
      const localRemoved = await this.bpStore.deleteByRoomId(bpRoomId);
      if (!this.analyticsStore?.enabled) deleted += localRemoved;
      return { deleted };
    }

    if (rawIds.length === 0) return { deleted: 0 };

    const cloudIds: string[] = [];
    const localBpIds: string[] = [];
    for (const id of rawIds) {
      if (id.startsWith('local-bp-')) {
        localBpIds.push(id);
      } else if (id.includes('#')) {
        const hashIdx = id.lastIndexOf('#');
        const sessionId = id.slice(0, hashIdx);
        const roundNo = Number(id.slice(hashIdx + 1));
        if (sessionId && Number.isInteger(roundNo)) {
          const ok = await this.scoreStore.deleteSessionRound(sessionId, roundNo);
          if (ok && !this.analyticsStore?.enabled) deleted++;
        }
      } else {
        cloudIds.push(id);
      }
    }

    if (localBpIds.length > 0) {
      const removed = await this.bpStore.deleteByIds(localBpIds);
      if (!this.analyticsStore?.enabled) deleted += removed;
    }
    if (cloudIds.length > 0 && this.analyticsStore?.enabled && this.analyticsStore.deleteMatches) {
      deleted += await this.analyticsStore.deleteMatches(cloudIds);
    }

    return { deleted };
  }

  /** 纯 BP 模拟器：保存一局结果（写云端 + 本地备份；云端未配置时仅本地） */
  async saveBpMatch(payload: BpMatchSavePayload): Promise<BpMatchSaveAck> {
    const input = buildBpMatchInput(payload);
    const savedAt = new Date().toISOString();
    const localRow = bpInputToRawRow(
      input,
      `local-bp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      savedAt,
    );
    await this.bpStore.append(localRow);
    if (this.analyticsStore?.enabled) {
      await this.analyticsStore.recordMatch(input);
    }
    return {
      roomCode: input.roomCode,
      bpRoomId: input.bpRoomId ?? input.roomCode,
      gameNo: input.gameNo ?? 1,
      storage: this.analyticsStore?.enabled ? 'supabase' : 'local',
      savedAt,
    };
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  private detachSocket(socketId: string): void {
    if (this.route.has(socketId)) {
      this.leave(socketId);
    }
  }

  private locate(socketId: string): { room: Room; playerId: string } {
    const hit = this.route.get(socketId);
    if (!hit) throw new Error('你还没有加入房间');
    return hit;
  }

  private newCode(): string {
    for (let i = 0; i < 100; i++) {
      const code = String(100000 + Math.floor(Math.random() * 900000));
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('房间号生成失败，请重试');
  }
}
