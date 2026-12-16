// 纯 BP 模拟器（线下辅助器）：校验保存请求、生成战绩记录、本地降级存储。
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  BP_TRIBUTE_BONUS,
  getBpCharacter,
  getRole,
  getRoleMeta,
  roundHalf,
  type BpMatchSavePayload,
  type RecentMatchBan,
  type RecentMatchPlayer,
} from '@gdys/shared';
import type { MatchAnalyticsInput, MatchBanInput, MatchPlayerInput, RawMatchRow } from './supabaseStore';

/** 校验客户端提交的 BP 结果，整理成统一战绩输入；不合法时抛中文 Error */
export function buildBpMatchInput(payload: BpMatchSavePayload): MatchAnalyticsInput {
  const rawPlayers = Array.isArray(payload?.players) ? payload.players : [];
  const rawBans = (Array.isArray(payload?.bans) ? payload.bans : [])
    .slice()
    .sort((a, b) => Number(a?.banOrder ?? 0) - Number(b?.banOrder ?? 0));
  if (rawPlayers.length < 2) throw new Error('至少需要 2 名玩家');
  if (rawPlayers.length > 8) throw new Error('最多 8 名玩家');

  const seenSeats = new Set<number>();
  const seenNames = new Set<string>();
  const seenRoles = new Set<string>();
  const seriesCount = new Map<string, number>();
  const players: MatchPlayerInput[] = [];

  for (const p of rawPlayers) {
    const seat = Number(p?.seat);
    if (!Number.isInteger(seat) || seat < 1 || seat > rawPlayers.length) {
      throw new Error('座次编号不合法');
    }
    if (seenSeats.has(seat)) throw new Error('座次编号重复');
    seenSeats.add(seat);
    const name = String(p?.playerName ?? '').trim();
    if (!name) throw new Error('玩家昵称不能为空');
    if (seenNames.has(name)) throw new Error(`昵称【${name}】重复，请给不同玩家不同的昵称`);
    seenNames.add(name);
    const roleId = String(p?.roleId ?? '');
    const char = getBpCharacter(roleId);
    if (!char) throw new Error(`未知角色：${roleId}`);
    if (seenRoles.has(roleId)) throw new Error(`【${char.name}】被重复选择`);
    seenRoles.add(roleId);
    const n = (seriesCount.get(char.seriesId) ?? 0) + 1;
    if (n > char.seriesLimit) {
      throw new Error(`【${char.seriesName}】系列本局最多选 ${char.seriesLimit} 次`);
    }
    seriesCount.set(char.seriesId, n);
    const engineRole = char.engine ? getRole(roleId) : undefined;
    players.push({
      playerId: `bp-seat-${seat}`,
      playerName: name,
      roleId,
      roleName: engineRole?.name ?? char.name,
      faction: char.engine ? getRoleMeta(roleId).faction : char.faction,
      pickOrder: seat,
      isWinner: false,
      scoreDelta: 0,
      remainingCards: 0,
      isEliminated: false,
    });
  }
  players.sort((a, b) => (a.pickOrder ?? 0) - (b.pickOrder ?? 0));

  const winnerSeat = Number(payload?.winnerSeat);
  if (!Number.isInteger(winnerSeat) || winnerSeat < 1 || winnerSeat > rawPlayers.length) {
    throw new Error('请选择获胜座次');
  }

  // 赛后致敬加分校验：零和扣分（收到 +0.5，送出 -0.5），不可点自己，同一座次不可重复致敬
  const tributeCountBySeat = new Map<number, number>();
  const seenTributeFrom = new Set<number>();
  const rawTributes = Array.isArray(payload?.tributes) ? payload.tributes : [];
  for (const t of rawTributes) {
    const fromSeat = Number(t?.fromSeat);
    const toSeat = Number(t?.toSeat);
    if (!Number.isInteger(fromSeat) || fromSeat < 1 || fromSeat > rawPlayers.length) {
      throw new Error('致敬发起座次不合法');
    }
    if (!Number.isInteger(toSeat) || toSeat < 1 || toSeat > rawPlayers.length) {
      throw new Error('致敬目标座次不合法');
    }
    if (fromSeat === toSeat) {
      throw new Error('不能给自己点致敬');
    }
    if (seenTributeFrom.has(fromSeat)) {
      throw new Error('同一座次每局只能致敬一次');
    }
    seenTributeFrom.add(fromSeat);
    tributeCountBySeat.set(toSeat, (tributeCountBySeat.get(toSeat) ?? 0) + 1);
  }

  const winner = players[winnerSeat - 1]!;
  const others = players.length - 1;
  for (const p of players) {
    const seatNo = p.pickOrder ?? 0;
    const isWin = p.playerId === winner.playerId;
    const baseScore = isWin ? others : -1;
    const tributeCount = tributeCountBySeat.get(seatNo) ?? 0;
    const givenCount = seenTributeFrom.has(seatNo) ? 1 : 0;
    const tributeScore = roundHalf((tributeCount - givenCount) * BP_TRIBUTE_BONUS);
    p.isWinner = isWin;
    p.baseScore = baseScore;
    p.tributeCount = tributeCount;
    p.tributeScore = tributeScore;
    p.scoreDelta = roundHalf(baseScore + tributeScore);
  }

  const seenBans = new Set<string>();
  const bans: MatchBanInput[] = [];
  for (const b of rawBans) {
    const seat = Number(b?.seat);
    if (!Number.isInteger(seat) || seat < 1 || seat > rawPlayers.length) throw new Error('Ban 发起座次不合法');
    const roleId = String(b?.roleId ?? '');
    const char = getBpCharacter(roleId);
    if (!char) throw new Error(`未知被禁角色：${roleId}`);
    if (seenBans.has(roleId)) throw new Error(`【${char.name}】被重复禁用`);
    if (seenRoles.has(roleId)) throw new Error(`【${char.name}】同时出现在禁用与选用中`);
    seenBans.add(roleId);
    const engineRole = char.engine ? getRole(roleId) : undefined;
    const actor = players.find((p) => p.playerId === `bp-seat-${seat}`);
    bans.push({
      roleId,
      roleName: engineRole?.name ?? char.name,
      bannedByPlayerId: `bp-seat-${seat}`,
      bannedByName: actor?.playerName ?? `座次 ${seat}`,
      bannedByFaction: 'unknown',
      banOrder: bans.length + 1,
    });
  }

  const roundsRaw = Number(payload?.rounds);
  const totalRounds = Number.isFinite(roundsRaw) && roundsRaw > 0 ? Math.min(9999, Math.round(roundsRaw)) : 1;
  const note = String(payload?.note ?? '').trim().slice(0, 500);
  const bpRoomRaw = String(payload?.bpRoomId ?? '').trim().slice(0, 32);
  const bpRoomId = bpRoomRaw || newBpRoomCode();
  const gameNoRaw = Number(payload?.gameNo);
  const gameNo = Number.isInteger(gameNoRaw) && gameNoRaw >= 1 ? Math.min(999, gameNoRaw) : 1;

  return {
    roomCode: bpRoomId,
    bpRoomId,
    gameNo,
    mode: 'bp',
    durationSeconds: 0,
    totalRounds,
    winnerPlayerId: winner.playerId,
    winnerName: winner.playerName,
    winnerRoleId: winner.roleId,
    winnerRoleName: winner.roleName,
    winnerFaction: winner.faction,
    note: note || null,
    players,
    bans,
  };
}

/** 纯 BP 模式的战绩编号（仅用于展示与导出识别） */
export function newBpRoomCode(): string {
  return `BP-${String(100000 + Math.floor(Math.random() * 900000))}`;
}

export function bpInputToRawRow(input: MatchAnalyticsInput, id: string, createdAt: string): RawMatchRow {
  const players: RecentMatchPlayer[] = input.players.map((p) => ({
    playerName: p.playerName,
    roleId: p.roleId,
    roleName: p.roleName,
    faction: p.faction,
    pickOrder: p.pickOrder,
    isWinner: p.isWinner,
    scoreDelta: p.scoreDelta,
    remainingCards: p.remainingCards,
    ...(p.baseScore !== undefined ? { baseScore: p.baseScore } : {}),
    ...(p.tributeCount !== undefined ? { tributeCount: p.tributeCount } : {}),
    ...(p.tributeScore !== undefined ? { tributeScore: p.tributeScore } : {}),
  }));
  const bans: RecentMatchBan[] = input.bans.map((b) => ({
    roleId: b.roleId,
    roleName: b.roleName,
    bannedByName: b.bannedByName,
    bannedByFaction: b.bannedByFaction,
    banOrder: b.banOrder,
  }));
  return {
    id,
    room_code: input.roomCode,
    bp_room_id: input.bpRoomId ?? input.roomCode,
    game_no: input.gameNo ?? 1,
    mode: input.mode,
    duration_seconds: input.durationSeconds,
    total_rounds: input.totalRounds,
    winner_name: input.winnerName,
    winner_role_name: input.winnerRoleName,
    note: input.note ?? null,
    created_at: createdAt,
    players,
    bans,
  };
}

/** 本地纯 BP 战绩存储（Supabase 未配置时的降级持久化，统计数据仍可聚合） */
export interface BpMatchStore {
  list(): Promise<RawMatchRow[]>;
  append(row: RawMatchRow): Promise<void>;
  deleteByIds(ids: string[]): Promise<number>;
  deleteByRoomId(bpRoomId: string): Promise<number>;
}

export class MemoryBpMatchStore implements BpMatchStore {
  private readonly rows: RawMatchRow[] = [];

  async list(): Promise<RawMatchRow[]> {
    return [...this.rows];
  }

  async append(row: RawMatchRow): Promise<void> {
    this.rows.push(row);
  }

  async deleteByIds(ids: string[]): Promise<number> {
    const idSet = new Set(ids);
    let removed = 0;
    for (let i = this.rows.length - 1; i >= 0; i--) {
      if (idSet.has(this.rows[i]!.id)) {
        this.rows.splice(i, 1);
        removed++;
      }
    }
    return removed;
  }

  async deleteByRoomId(bpRoomId: string): Promise<number> {
    let removed = 0;
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const r = this.rows[i]!;
      if (r.bp_room_id === bpRoomId || r.room_code === bpRoomId) {
        this.rows.splice(i, 1);
        removed++;
      }
    }
    return removed;
  }
}

export class JsonFileBpMatchStore implements BpMatchStore {
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const task = this.writeQueue.then(fn, fn);
    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  async list(): Promise<RawMatchRow[]> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'));
      return Array.isArray(parsed) ? (parsed as RawMatchRow[]) : [];
    } catch {
      return [];
    }
  }

  async append(row: RawMatchRow): Promise<void> {
    return this.enqueue(async () => {
      const all = await this.list();
      all.push(row);
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(this.file, JSON.stringify(all, null, 2), 'utf8');
    });
  }

  async deleteByIds(ids: string[]): Promise<number> {
    return this.enqueue(async () => {
      const idSet = new Set(ids);
      const all = await this.list();
      const next = all.filter((r) => !idSet.has(r.id));
      const removed = all.length - next.length;
      if (removed > 0) {
        await mkdir(dirname(this.file), { recursive: true });
        await writeFile(this.file, JSON.stringify(next, null, 2), 'utf8');
      }
      return removed;
    });
  }

  async deleteByRoomId(bpRoomId: string): Promise<number> {
    return this.enqueue(async () => {
      const all = await this.list();
      const next = all.filter((r) => r.bp_room_id !== bpRoomId && r.room_code !== bpRoomId);
      const removed = all.length - next.length;
      if (removed > 0) {
        await mkdir(dirname(this.file), { recursive: true });
        await writeFile(this.file, JSON.stringify(next, null, 2), 'utf8');
      }
      return removed;
    });
  }
}
