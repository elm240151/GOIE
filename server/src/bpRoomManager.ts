// 纯 BP 联机房间管理：支持多人实时认领座次、断线重连防丢、房主/授权代点（Ban/Pick/赛后致敬）与同房间多局战绩整合。
import { randomUUID } from 'node:crypto';
import {
  SERVER_EVENTS,
  aggregateBpRoomStandings,
  bpSimBan,
  bpSimCanEditSeats,
  bpSimCurrentSeat,
  bpSimMoveSeat,
  bpSimNextGame,
  bpSimPick,
  bpSimRenameSeats,
  bpSimSetSeats,
  bpSimShuffleSeats,
  bpSimUndo,
  computeBpGameScores,
  createBpSim,
  defaultSeatNames,
  getBpCharacter,
  type BpMatchSaveAck,
  type BpMatchSavePayload,
  type BpOnlineGameSummary,
  type BpOnlineMemberView,
  type BpOnlineRoomState,
  type BpOnlineSettlement,
  type BpRoomActionPayload,
  type BpRoomClaimSeatPayload,
  type BpRoomCreateAck,
  type BpRoomNextGamePayload,
  type BpRoomSetProxyPayload,
  type BpRoomSetResultPayload,
  type BpRoomStanding,
  type BpRoomUpdateSeatsPayload,
  type BpSimState,
} from '@gdys/shared';
import { generatePlayerSecret } from './reconnect';

export interface BpRoomSocket {
  id: string;
  emit(event: string, payload: unknown): void;
}

interface BpMember {
  id: string;
  name: string;
  secret: string;
  connected: boolean;
  isHost: boolean;
  canProxy: boolean;
  socket: BpRoomSocket | null;
}

interface BpRoomRecord {
  bpRoomId: string;
  hostId: string;
  allowAllProxy: boolean;
  closed: boolean;
  gameNo: number;
  createdAt: string;
  updatedAt: string;
  members: Map<string, BpMember>;
  /** seatId -> memberId */
  seatOwners: Record<string, string | null>;
  sim: BpSimState;
  settlement: BpOnlineSettlement;
  games: BpOnlineGameSummary[];
  standings: BpRoomStanding[];
}

function normalizeBpRoomCode(raw: string): string {
  const s = String(raw ?? '').trim().toUpperCase();
  if (/^\d{6}$/.test(s)) return `BP-${s}`;
  return s;
}

function emptySettlement(): BpOnlineSettlement {
  return {
    winnerSeatId: null,
    tributes: {},
    rounds: null,
    note: '',
    saved: false,
    saving: false,
  };
}

export class BpRoomManager {
  private readonly rooms = new Map<string, BpRoomRecord>();
  private readonly route = new Map<string, { room: BpRoomRecord; memberId: string }>();

  constructor(private readonly saveMatch: (payload: BpMatchSavePayload) => Promise<BpMatchSaveAck>) {}

  create(name: string, socket: BpRoomSocket, seatNames?: string[]): BpRoomCreateAck {
    const cleanName = String(name ?? '').trim().slice(0, 12);
    if (!cleanName) throw new Error('请输入你的昵称');

    // 若该 socket 原先在另一个 BP 房间，先静默解绑
    this.detachSocket(socket.id);

    const bpRoomId = this.newCode();
    const memberId = randomUUID();
    const secret = generatePlayerSecret();
    const names =
      Array.isArray(seatNames) && seatNames.length >= 2
        ? seatNames.map((n, i) => String(n ?? '').trim().slice(0, 12) || `玩家 ${i + 1}`)
        : defaultSeatNames(4);
    if (!Array.isArray(seatNames) || seatNames.length < 2) {
      names[0] = cleanName;
    }

    const sim = createBpSim(names);
    const seatOwners: Record<string, string | null> = {};
    sim.seats.forEach((s, idx) => {
      seatOwners[s.id] = idx === 0 ? memberId : null;
    });

    const now = new Date().toISOString();
    const room: BpRoomRecord = {
      bpRoomId,
      hostId: memberId,
      allowAllProxy: true,
      closed: false,
      gameNo: 1,
      createdAt: now,
      updatedAt: now,
      members: new Map([
        [
          memberId,
          {
            id: memberId,
            name: cleanName,
            secret,
            connected: true,
            isHost: true,
            canProxy: true,
            socket,
          },
        ],
      ]),
      seatOwners,
      sim,
      settlement: emptySettlement(),
      games: [],
      standings: [],
    };
    this.rooms.set(bpRoomId, room);
    this.route.set(socket.id, { room, memberId });
    this.broadcast(room);
    return { bpRoomId, memberId, secret };
  }

  join(rawCode: string, name: string, socket: BpRoomSocket): BpRoomCreateAck {
    const bpRoomId = normalizeBpRoomCode(rawCode);
    const room = this.rooms.get(bpRoomId);
    if (!room) throw new Error('BP 房间不存在');
    if (room.closed) throw new Error('该 BP 房间已结束');
    const cleanName = String(name ?? '').trim().slice(0, 12);
    if (!cleanName) throw new Error('请输入你的昵称');

    this.detachSocket(socket.id);

    const memberId = randomUUID();
    const secret = generatePlayerSecret();
    room.members.set(memberId, {
      id: memberId,
      name: cleanName,
      secret,
      connected: true,
      isHost: false,
      canProxy: false,
      socket,
    });
    room.updatedAt = new Date().toISOString();
    this.route.set(socket.id, { room, memberId });
    this.broadcast(room);
    return { bpRoomId, memberId, secret };
  }

  rejoin(rawCode: string, memberId: string, secret: string, socket: BpRoomSocket): BpOnlineRoomState {
    const bpRoomId = normalizeBpRoomCode(rawCode);
    const room = this.rooms.get(bpRoomId);
    if (!room) throw new Error('BP 房间不存在或已过期');
    const member = room.members.get(String(memberId ?? ''));
    if (!member || member.secret !== String(secret ?? '')) {
      throw new Error('重连凭证无效');
    }
    if (member.socket && member.socket.id !== socket.id) {
      this.route.delete(member.socket.id);
    }
    member.socket = socket;
    member.connected = true;
    this.route.set(socket.id, { room, memberId: member.id });
    const state = this.toState(room);
    this.broadcast(room, state);
    return state;
  }

  disconnect(socketId: string): void {
    const hit = this.route.get(socketId);
    if (!hit) return;
    this.route.delete(socketId);
    const member = hit.room.members.get(hit.memberId);
    if (member && member.socket?.id === socketId) {
      member.socket = null;
      member.connected = false;
      this.broadcast(hit.room);
    }
  }

  renameMember(socketId: string, newName: string): void {
    const hit = this.route.get(socketId);
    if (!hit) return;
    const clean = newName.trim();
    if (!clean) return;
    const member = hit.room.members.get(hit.memberId);
    if (!member || member.name === clean) return;
    member.name = clean;
    this.broadcast(hit.room);
  }

  leave(socketId: string): void {
    const hit = this.route.get(socketId);
    if (!hit) return;
    this.route.delete(socketId);
    const { room, memberId } = hit;
    const member = room.members.get(memberId);
    if (!member) return;

    // 释放该成员认领的座次
    for (const [sid, oid] of Object.entries(room.seatOwners)) {
      if (oid === memberId) room.seatOwners[sid] = null;
    }
    room.members.delete(memberId);

    if (room.members.size === 0) {
      this.rooms.delete(room.bpRoomId);
      return;
    }

    // 房主离开时自动移交给下一位在线成员（无在线成员则取第一位成员）
    if (room.hostId === memberId) {
      const all = [...room.members.values()];
      const nextHost = all.find((m) => m.connected) ?? all[0]!;
      nextHost.isHost = true;
      nextHost.canProxy = true;
      room.hostId = nextHost.id;
    }
    room.updatedAt = new Date().toISOString();
    this.broadcast(room);
  }

  claimSeat(socketId: string, payload: BpRoomClaimSeatPayload): void {
    const { room, member } = this.locate(socketId);
    this.assertOpen(room);
    const targetId = payload.targetMemberId && member.isHost ? payload.targetMemberId : member.id;
    const targetMember = room.members.get(targetId);
    if (!targetMember) throw new Error('目标成员不存在');

    if (payload.seatId === null) {
      for (const [sid, oid] of Object.entries(room.seatOwners)) {
        if (oid === targetId) room.seatOwners[sid] = null;
      }
      room.updatedAt = new Date().toISOString();
      this.broadcast(room);
      return;
    }

    const seatIdx = room.sim.seats.findIndex((s) => s.id === payload.seatId);
    if (seatIdx < 0) throw new Error('座次不存在');
    const curOwner = room.seatOwners[payload.seatId];
    if (curOwner && curOwner !== targetId && !member.isHost) {
      throw new Error('该座次已被其他玩家认领');
    }

    // 先清掉 targetMember 原来占的座次
    for (const [sid, oid] of Object.entries(room.seatOwners)) {
      if (oid === targetId) room.seatOwners[sid] = null;
    }
    room.seatOwners[payload.seatId] = targetId;

    // 认领空座且该座还是默认名「玩家 X」时，自动同步成认领者昵称（不覆盖自定义昵称）
    const seat = room.sim.seats[seatIdx]!;
    if (/^玩家 \d+$/.test(seat.name)) {
      const names = room.sim.seats.map((s, i) => (i === seatIdx ? targetMember.name : s.name));
      room.sim = bpSimRenameSeats(room.sim, names);
    }

    room.updatedAt = new Date().toISOString();
    this.broadcast(room);
  }

  setProxy(socketId: string, payload: BpRoomSetProxyPayload): void {
    const { room, member } = this.locate(socketId);
    this.assertOpen(room);
    if (!member.isHost) throw new Error('只有房主可以调整代点权限');
    if (typeof payload.allowAllProxy === 'boolean') {
      room.allowAllProxy = payload.allowAllProxy;
    }
    if (payload.memberId && typeof payload.canProxy === 'boolean') {
      const target = room.members.get(payload.memberId);
      if (!target) throw new Error('目标成员不存在');
      if (!target.isHost) target.canProxy = payload.canProxy;
    }
    room.updatedAt = new Date().toISOString();
    this.broadcast(room);
  }

  updateSeats(socketId: string, payload: BpRoomUpdateSeatsPayload): void {
    const { room, member } = this.locate(socketId);
    this.assertOpen(room);
    if (room.settlement.saving) throw new Error('战绩正在保存中，请稍候');
    if (!this.hasProxyRights(room, member)) {
      throw new Error('需要房主或代点权限才能调整座次');
    }

    const op = payload?.op;
    if (!op || typeof op !== 'object') throw new Error('无效的座次操作');

    if (op.type === 'rename') {
      if (!Array.isArray(op.names)) throw new Error('无效的座次名称列表');
      room.sim = bpSimRenameSeats(room.sim, op.names.map((x) => String(x ?? '')));
    } else if (op.type === 'setSeats' || op.type === 'shuffle' || op.type === 'move') {
      if (!bpSimCanEditSeats(room.sim)) {
        throw new Error('BP 开始后不能调整座次人数或顺序');
      }
      if (op.type === 'setSeats') {
        if (!Array.isArray(op.names)) throw new Error('无效的座次名称列表');
        room.sim = bpSimSetSeats(room.sim, op.names.map((x) => String(x ?? '')));
        const validIds = new Set(room.sim.seats.map((s) => s.id));
        const nextOwners: Record<string, string | null> = {};
        for (const s of room.sim.seats) {
          nextOwners[s.id] = room.seatOwners[s.id] && validIds.has(s.id) ? room.seatOwners[s.id]! : null;
        }
        room.seatOwners = nextOwners;
      } else if (op.type === 'shuffle') {
        room.sim = bpSimShuffleSeats(room.sim, Math.random);
      } else if (op.type === 'move') {
        if (!Number.isInteger(op.from) || !Number.isInteger(op.to)) {
          throw new Error('无效的座次移动下标');
        }
        room.sim = bpSimMoveSeat(room.sim, op.from, op.to);
      }
    } else {
      throw new Error('无效的座次操作');
    }
    room.updatedAt = new Date().toISOString();
    this.broadcast(room);
  }

  action(socketId: string, payload: BpRoomActionPayload): void {
    const { room, member } = this.locate(socketId);
    this.assertOpen(room);
    if (room.settlement.saving) throw new Error('战绩正在保存中，请稍候');

    if (payload?.type !== 'ban' && payload?.type !== 'pick' && payload?.type !== 'undo') {
      throw new Error('无效的 BP 操作类型');
    }

    if (payload.type === 'undo') {
      if (room.settlement.saved) throw new Error('本局战绩已保存锁定，无法撤回');
      if (room.sim.history.length === 0) throw new Error('没有可撤回的步骤');
      if (!this.hasProxyRights(room, member)) {
        throw new Error('只有房主或代点权限可以撤回');
      }
      room.sim = bpSimUndo(room.sim);
      if (room.sim.phase !== 'done') {
        room.settlement = emptySettlement();
      }
      room.updatedAt = new Date().toISOString();
      this.broadcast(room);
      return;
    }

    const currentSeat = bpSimCurrentSeat(room.sim);
    if (!currentSeat) throw new Error('本局 BP 已结束');
    if (!this.canActForSeat(room, member, currentSeat.id)) {
      throw new Error(`当前轮到【${currentSeat.name}】行动（或由房主/代点代操）`);
    }

    const roleId = String(payload.roleId ?? '');
    const res = payload.type === 'ban' ? bpSimBan(room.sim, roleId) : bpSimPick(room.sim, roleId);
    if (!res.ok) throw new Error(res.reason);
    room.sim = res.state;
    room.updatedAt = new Date().toISOString();
    this.broadcast(room);
  }

  setResult(socketId: string, payload: BpRoomSetResultPayload): void {
    const { room, member } = this.locate(socketId);
    this.assertOpen(room);
    if (room.sim.phase !== 'done') throw new Error('本局 BP 完成后才能录入结果');
    if (room.settlement.saved) throw new Error('本局战绩已保存锁定');
    if (room.settlement.saving) throw new Error('战绩正在保存中，请稍候');

    if (payload.tribute) {
      const { fromSeatId, toSeatId } = payload.tribute;
      const fromSeat = room.sim.seats.find((s) => s.id === fromSeatId);
      if (!fromSeat) throw new Error('致敬发起座次不存在');
      if (!this.canActForSeat(room, member, fromSeatId)) {
        throw new Error(`你没有权限代【${fromSeat.name}】点致敬`);
      }
      if (toSeatId === null) {
        delete room.settlement.tributes[fromSeatId];
      } else {
        if (toSeatId === fromSeatId) throw new Error('不能给自己点致敬');
        if (!room.sim.seats.some((s) => s.id === toSeatId)) throw new Error('致敬目标座次不存在');
        room.settlement.tributes[fromSeatId] = toSeatId;
      }
    }

    if (payload.winnerSeatId !== undefined || payload.rounds !== undefined || payload.note !== undefined) {
      if (!this.hasProxyRights(room, member)) {
        throw new Error('只有房主或代点权限可以修改胜者与备注');
      }
      if (payload.winnerSeatId !== undefined) {
        if (payload.winnerSeatId !== null && !room.sim.seats.some((s) => s.id === payload.winnerSeatId)) {
          throw new Error('获胜座次不存在');
        }
        room.settlement.winnerSeatId = payload.winnerSeatId;
      }
      if (payload.rounds !== undefined) {
        room.settlement.rounds =
          payload.rounds !== null && Number.isFinite(payload.rounds) && payload.rounds > 0
            ? Math.min(9999, Math.round(payload.rounds))
            : null;
      }
      if (payload.note !== undefined) {
        room.settlement.note = String(payload.note ?? '').slice(0, 200);
      }
    }

    room.updatedAt = new Date().toISOString();
    this.broadcast(room);
  }

  async saveGame(socketId: string): Promise<BpMatchSaveAck> {
    const { room, member } = this.locate(socketId);
    this.assertOpen(room);
    if (!this.hasProxyRights(room, member)) {
      throw new Error('只有房主或代点权限可以确认保存本局战绩');
    }
    if (room.sim.phase !== 'done') throw new Error('本局 BP 尚未完成');
    if (room.settlement.saved) throw new Error('本局战绩已保存');
    if (room.settlement.saving) throw new Error('战绩正在保存中，请勿重复提交');

    const winnerIdx = room.sim.seats.findIndex((s) => s.id === room.settlement.winnerSeatId);
    if (winnerIdx < 0) throw new Error('请先选择获胜座次');

    const seatNoById = new Map<string, number>();
    room.sim.seats.forEach((s, i) => seatNoById.set(s.id, i + 1));

    const tributes = Object.entries(room.settlement.tributes)
      .filter(([fromId, toId]) => fromId !== toId && seatNoById.has(fromId) && seatNoById.has(toId))
      .map(([fromId, toId]) => ({
        fromSeat: seatNoById.get(fromId)!,
        toSeat: seatNoById.get(toId)!,
      }));

    const frozenSeats = room.sim.seats.map((s) => ({ ...s }));
    const frozenBans = room.sim.bans.map((b) => ({ ...b }));
    const frozenWinnerSeatId = room.settlement.winnerSeatId;
    const frozenTributes = { ...room.settlement.tributes };
    const frozenRounds = room.settlement.rounds;
    const frozenNote = room.settlement.note.trim();
    const frozenGameNo = room.gameNo;

    const payload: BpMatchSavePayload = {
      bpRoomId: room.bpRoomId,
      gameNo: frozenGameNo,
      players: frozenSeats.map((s, i) => ({
        seat: i + 1,
        playerName: s.name,
        roleId: s.roleId ?? '',
      })),
      bans: frozenBans.map((b) => ({
        roleId: b.roleId,
        seat: seatNoById.get(b.seatId) ?? 1,
        banOrder: b.order,
      })),
      winnerSeat: winnerIdx + 1,
      tributes,
      ...(frozenRounds ? { rounds: frozenRounds } : {}),
      ...(frozenNote ? { note: frozenNote } : {}),
    };

    room.settlement.saving = true;
    this.broadcast(room);

    try {
      const ack = await this.saveMatch(payload);
      const computed = computeBpGameScores(frozenSeats, frozenWinnerSeatId, frozenTributes);
      const winnerSeat = frozenSeats[winnerIdx]!;
      const winnerChar = winnerSeat.roleId ? getBpCharacter(winnerSeat.roleId) : undefined;

      const summary: BpOnlineGameSummary = {
        gameNo: frozenGameNo,
        roomCode: ack.roomCode,
        storage: ack.storage,
        savedAt: ack.savedAt,
        winnerSeatId: winnerSeat.id,
        winnerName: winnerSeat.name,
        winnerRoleId: winnerSeat.roleId ?? '',
        winnerRoleName: winnerChar?.name ?? '',
        rounds: frozenRounds,
        note: frozenNote,
        bans: frozenBans.map((b) => {
          const seat = frozenSeats.find((s) => s.id === b.seatId);
          return {
            order: b.order,
            seatId: b.seatId,
            seatName: seat?.name ?? b.seatId,
            roleId: b.roleId,
            roleName: getBpCharacter(b.roleId)?.name ?? b.roleId,
          };
        }),
        players: frozenSeats.map((s, i) => {
          const sc = computed[i]!;
          const c = s.roleId ? getBpCharacter(s.roleId) : undefined;
          return {
            seatNo: i + 1,
            seatId: s.id,
            playerName: s.name,
            roleId: s.roleId ?? '',
            roleName: c?.name ?? s.roleId ?? '',
            isWinner: sc.isWinner,
            baseScore: sc.baseScore,
            tributeCount: sc.tributeCount,
            tributeScore: sc.tributeScore,
            totalScore: sc.totalScore,
          };
        }),
        tributes: Object.entries(frozenTributes)
          .filter(([fromId, toId]) => fromId !== toId && seatNoById.has(fromId) && seatNoById.has(toId))
          .map(([fromSeatId, toSeatId]) => ({ fromSeatId, toSeatId })),
      };

      room.games.push(summary);
      room.standings = aggregateBpRoomStandings(room.games);
      room.settlement.saved = true;
      room.settlement.saving = false;
      room.updatedAt = new Date().toISOString();
      this.broadcast(room);
      return ack;
    } catch (e) {
      room.settlement.saving = false;
      this.broadcast(room);
      throw e;
    }
  }

  nextGame(socketId: string, payload?: BpRoomNextGamePayload): void {
    const { room, member } = this.locate(socketId);
    this.assertOpen(room);
    if (room.settlement.saving) throw new Error('战绩正在保存中，请稍候');
    if (!this.hasProxyRights(room, member)) {
      throw new Error('只有房主或代点权限可以开启下一局');
    }
    if (room.sim.phase !== 'done') {
      throw new Error('本局 BP 完成后才能开启下一局');
    }

    const mode = payload?.orderMode ?? 'winnerFirst';
    const winnerId = mode === 'winnerFirst' ? room.settlement.winnerSeatId : null;
    let next = bpSimNextGame(room.sim, winnerId);
    if (mode === 'shuffle') {
      next = bpSimShuffleSeats(next, Math.random);
    }
    room.sim = next;
    room.gameNo += 1;
    room.settlement = emptySettlement();
    room.updatedAt = new Date().toISOString();
    this.broadcast(room);
  }

  close(socketId: string): void {
    const { room, member } = this.locate(socketId);
    if (room.settlement.saving) throw new Error('战绩正在保存中，请稍候');
    if (!member.isHost) throw new Error('只有房主可以结束本场房间');
    room.closed = true;
    room.updatedAt = new Date().toISOString();
    this.broadcast(room);
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  private detachSocket(socketId: string): void {
    if (this.route.has(socketId)) {
      this.disconnect(socketId);
    }
  }

  private locate(socketId: string): { room: BpRoomRecord; member: BpMember } {
    const hit = this.route.get(socketId);
    if (!hit) throw new Error('你还没有加入纯 BP 房间');
    const member = hit.room.members.get(hit.memberId);
    if (!member) throw new Error('成员不在房间内');
    return { room: hit.room, member };
  }

  private assertOpen(room: BpRoomRecord): void {
    if (room.closed) throw new Error('该 BP 房间已结束，不可继续操作');
  }

  private hasProxyRights(room: BpRoomRecord, member: BpMember): boolean {
    return member.isHost || room.allowAllProxy || member.canProxy;
  }

  private canActForSeat(room: BpRoomRecord, member: BpMember, seatId: string): boolean {
    if (this.hasProxyRights(room, member)) return true;
    return room.seatOwners[seatId] === member.id;
  }

  private toState(room: BpRoomRecord): BpOnlineRoomState {
    const memberSeat = new Map<string, string>();
    for (const [sid, oid] of Object.entries(room.seatOwners)) {
      if (oid) memberSeat.set(oid, sid);
    }
    const members: BpOnlineMemberView[] = [...room.members.values()].map((m) => ({
      id: m.id,
      name: m.name,
      connected: m.connected,
      isHost: m.isHost,
      canProxy: m.canProxy,
      seatId: memberSeat.get(m.id) ?? null,
    }));
    return {
      bpRoomId: room.bpRoomId,
      hostId: room.hostId,
      allowAllProxy: room.allowAllProxy,
      closed: room.closed,
      gameNo: room.gameNo,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      members,
      seatOwners: { ...room.seatOwners },
      sim: {
        seats: room.sim.seats.map((s) => ({ ...s })),
        phase: room.sim.phase,
        actorIndex: room.sim.actorIndex,
        bannedInTurn: room.sim.bannedInTurn,
        bans: room.sim.bans.map((b) => ({ ...b })),
        picks: room.sim.picks.map((p) => ({ ...p })),
        usedBySeat: Object.fromEntries(
          Object.entries(room.sim.usedBySeat).map(([k, v]) => [k, { ...v }]),
        ),
        canUndo: room.sim.history.length > 0,
      },
      settlement: {
        winnerSeatId: room.settlement.winnerSeatId,
        tributes: { ...room.settlement.tributes },
        rounds: room.settlement.rounds,
        note: room.settlement.note,
        saved: room.settlement.saved,
        saving: room.settlement.saving,
      },
      games: room.games.map((g) => ({ ...g })),
      standings: room.standings.map((s) => ({ ...s })),
    };
  }

  private broadcast(room: BpRoomRecord, prebuilt?: BpOnlineRoomState): void {
    const state = prebuilt ?? this.toState(room);
    for (const m of room.members.values()) {
      m.socket?.emit(SERVER_EVENTS.bpRoomUpdated, state);
    }
  }

  private newCode(): string {
    for (let i = 0; i < 100; i++) {
      const code = `BP-${String(100000 + Math.floor(Math.random() * 900000))}`;
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('BP 房间号生成失败，请重试');
  }
}
