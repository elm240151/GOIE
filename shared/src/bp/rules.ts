// 纯 BP 模拟器（线下辅助器）：不依赖对局引擎的 Ban/Pick 状态机。
// 规则顺序与线上比赛模式一致：按座次顺序（先手 → 后手）每人连续 Ban 2 个，再每人 Pick 1 个。
// 区别：角色池使用完整「角色大全」（含未上线新角色）；
// 同一局里同一系列（含衍生形态）只能被选一次；
// 全局 BP：跨连续多局记录每位玩家用过的系列，前八席系列整场最多用 2 次，其余系列整场最多 1 次。
import { getBpCharacter, type BpCharacter } from './characters';

export const BP_BANS_PER_PLAYER = 2;
export const BP_MIN_SEATS = 2;
export const BP_MAX_SEATS = 8;

export type BpSimPhase = 'ban' | 'pick' | 'done';

export interface BpSimSeat {
  /** 座位稳定 id */
  id: string;
  /** 玩家昵称 */
  name: string;
  /** 选到的角色（Pick 前为 null） */
  roleId: string | null;
}

export interface BpSimBan {
  roleId: string;
  seatId: string;
  /** 全局 Ban 顺序（1 起） */
  order: number;
}

export interface BpSimPick {
  seatId: string;
  roleId: string;
  /** 全局 Pick 顺序（1 起，即该玩家的「第几手」） */
  order: number;
}

/** 每位座位在整个连续场次（多局累计）里已用过的系列次数：seatId -> seriesId -> 次数 */
export type BpSimUsedBySeat = Record<string, Record<string, number>>;

/** 撤销栈里保存的“上一状态”快照（不含 history 自身） */
interface BpSimSnapshot {
  seats: BpSimSeat[];
  phase: BpSimPhase;
  actorIndex: number;
  bannedInTurn: number;
  bans: BpSimBan[];
  picks: BpSimPick[];
  usedBySeat: BpSimUsedBySeat;
}

export interface BpSimState {
  seats: BpSimSeat[];
  phase: BpSimPhase;
  /** 当前行动座位下标（phase==='done' 时等于 seats.length） */
  actorIndex: number;
  /** 当前行动者本轮已 Ban 数量（0 或 1） */
  bannedInTurn: number;
  bans: BpSimBan[];
  picks: BpSimPick[];
  /** 全局 BP：各座位在本场连续多局中的系列使用次数（含当前局已选的） */
  usedBySeat: BpSimUsedBySeat;
  history: BpSimSnapshot[];
}

export type BpSimResult = { ok: true; state: BpSimState } | { ok: false; reason: string };

function cloneSeats(seats: BpSimSeat[]): BpSimSeat[] {
  return seats.map((s) => ({ ...s }));
}

function cloneUsed(used: BpSimUsedBySeat): BpSimUsedBySeat {
  const out: BpSimUsedBySeat = {};
  for (const [seatId, counts] of Object.entries(used)) {
    out[seatId] = { ...counts };
  }
  return out;
}

function filterUsed(used: BpSimUsedBySeat, seatIds: Set<string>): BpSimUsedBySeat {
  const out: BpSimUsedBySeat = {};
  for (const seatId of seatIds) {
    if (used[seatId]) out[seatId] = { ...used[seatId]! };
  }
  return out;
}

function nextSeatId(seats: BpSimSeat[]): string {
  const used = new Set(seats.map((s) => s.id));
  let i = 1;
  while (used.has(`seat-${i}`)) i++;
  return `seat-${i}`;
}

function freshState(seats: BpSimSeat[], usedBySeat: BpSimUsedBySeat): BpSimState {
  return {
    seats: seats.map((s) => ({ ...s, roleId: null })),
    phase: 'ban',
    actorIndex: 0,
    bannedInTurn: 0,
    bans: [],
    picks: [],
    usedBySeat: cloneUsed(usedBySeat),
    history: [],
  };
}

function snapshotOf(state: BpSimState): BpSimSnapshot {
  return {
    seats: cloneSeats(state.seats),
    phase: state.phase,
    actorIndex: state.actorIndex,
    bannedInTurn: state.bannedInTurn,
    bans: state.bans.map((b) => ({ ...b })),
    picks: state.picks.map((p) => ({ ...p })),
    usedBySeat: cloneUsed(state.usedBySeat),
  };
}

/** 是否还能调整座次/顺序/人数（尚未进行任何 Ban/Pick） */
export function bpSimCanEditSeats(state: BpSimState): boolean {
  return state.phase === 'ban' && state.bans.length === 0 && state.picks.length === 0;
}

/** 新建一次 BP：按传入顺序就是先手→后手 */
export function createBpSim(seatNames: string[], usedBySeat?: BpSimUsedBySeat): BpSimState {
  const names = seatNames.length >= BP_MIN_SEATS ? seatNames : defaultSeatNames();
  const seats: BpSimSeat[] = names.slice(0, BP_MAX_SEATS).map((name, i) => ({
    id: `seat-${i + 1}`,
    name: name.trim() || `玩家 ${i + 1}`,
    roleId: null,
  }));
  const ids = new Set(seats.map((s) => s.id));
  return freshState(seats, usedBySeat ? filterUsed(usedBySeat, ids) : {});
}

export function defaultSeatNames(count = 4): string[] {
  const n = Math.min(BP_MAX_SEATS, Math.max(BP_MIN_SEATS, count));
  return Array.from({ length: n }, (_, i) => `玩家 ${i + 1}`);
}

/** 当前行动的座位（BP 已结束返回 null） */
export function bpSimCurrentSeat(state: BpSimState): BpSimSeat | null {
  if (state.phase === 'done') return null;
  return state.seats[state.actorIndex] ?? null;
}

/** 某系列当前（本局）已被选次数（同局同源互斥后只会是 0 或 1） */
export function bpSimSeriesPickCount(state: BpSimState, seriesId: string): number {
  let n = 0;
  for (const p of state.picks) {
    if (getBpCharacter(p.roleId)?.seriesId === seriesId) n++;
  }
  return n;
}

/** 某系列本局被谁选走了（没有返回 null） */
export function bpSimSeriesPick(state: BpSimState, seriesId: string): BpSimPick | null {
  for (const p of state.picks) {
    if (getBpCharacter(p.roleId)?.seriesId === seriesId) return p;
  }
  return null;
}

/** 某座位本场（连续多局累计）已用某系列的次数 */
export function bpSimUsedCount(state: BpSimState, seatId: string, seriesId: string): number {
  return state.usedBySeat[seatId]?.[seriesId] ?? 0;
}

/** Ban 能否进行；不能时返回中文原因 */
export function bpBanBlockReason(state: BpSimState, roleId: string): string | null {
  if (state.phase === 'ban') {
    // 继续走下面的通用校验
  } else if (state.phase === 'pick') {
    return '已进入选人阶段，不能再禁用';
  } else {
    return 'BP 已结束';
  }
  const role = getBpCharacter(roleId);
  if (!role) return '角色不存在';
  if (state.bans.some((b) => b.roleId === roleId)) return `【${role.name}】已经被禁用`;
  return null;
}

/** Pick 能否进行；不能时返回中文原因 */
export function bpPickBlockReason(state: BpSimState, roleId: string): string | null {
  if (state.phase === 'pick') {
    // 继续走下面的通用校验
  } else if (state.phase === 'ban') {
    return '还在禁用阶段';
  } else {
    return 'BP 已结束';
  }
  const role = getBpCharacter(roleId);
  if (!role) return '角色不存在';
  if (state.bans.some((b) => b.roleId === roleId)) return `【${role.name}】已经被禁用`;
  if (state.picks.some((p) => p.roleId === roleId)) return `【${role.name}】已经被选走`;
  // 同一局同一系列（含所有衍生形态）只能被选一次
  const seriesTaken = bpSimSeriesPick(state, role.seriesId);
  if (seriesTaken) {
    const takenRole = getBpCharacter(seriesTaken.roleId);
    return `【${role.seriesName}】系列本局已被选走（${takenRole?.name ?? ''}）`;
  }
  // 全局 BP：跨局累计，每位玩家前八席系列整场最多 2 次、其余系列 1 次
  const actor = bpSimCurrentSeat(state);
  const used = actor ? bpSimUsedCount(state, actor.id, role.seriesId) : 0;
  if (used >= role.seriesLimit) {
    return `你在本场已使用【${role.seriesName}】系列 ${used} 次（上限 ${role.seriesLimit} 次）`;
  }
  return null;
}

/** 当前行动座位 Ban 一个角色 */
export function bpSimBan(state: BpSimState, roleId: string): BpSimResult {
  const reason = bpBanBlockReason(state, roleId);
  if (reason) return { ok: false, reason };
  const actor = bpSimCurrentSeat(state);
  if (!actor) return { ok: false, reason: 'BP 已结束' };

  const history = [...state.history, snapshotOf(state)];
  const bans = [...state.bans, { roleId, seatId: actor.id, order: state.bans.length + 1 }];
  let bannedInTurn = state.bannedInTurn + 1;
  let actorIndex = state.actorIndex;
  let phase: BpSimPhase = state.phase;
  if (bannedInTurn >= BP_BANS_PER_PLAYER) {
    bannedInTurn = 0;
    actorIndex = state.actorIndex + 1;
    if (actorIndex >= state.seats.length) {
      actorIndex = 0;
      phase = 'pick';
    }
  }
  return {
    ok: true,
    state: {
      ...state,
      bans,
      bannedInTurn,
      actorIndex,
      phase,
      history,
    },
  };
}

/** 当前行动座位 Pick 一个角色 */
export function bpSimPick(state: BpSimState, roleId: string): BpSimResult {
  const reason = bpPickBlockReason(state, roleId);
  if (reason) return { ok: false, reason };
  const actor = bpSimCurrentSeat(state);
  if (!actor) return { ok: false, reason: 'BP 已结束' };
  const role = getBpCharacter(roleId);
  if (!role) return { ok: false, reason: '角色不存在' };

  const history = [...state.history, snapshotOf(state)];
  const seats = cloneSeats(state.seats);
  seats[state.actorIndex] = { ...seats[state.actorIndex]!, roleId };
  const picks = [...state.picks, { seatId: actor.id, roleId, order: state.picks.length + 1 }];
  const usedBySeat = cloneUsed(state.usedBySeat);
  const seatUsed = { ...(usedBySeat[actor.id] ?? {}) };
  seatUsed[role.seriesId] = (seatUsed[role.seriesId] ?? 0) + 1;
  usedBySeat[actor.id] = seatUsed;
  let actorIndex = state.actorIndex + 1;
  let phase: BpSimPhase = state.phase;
  if (actorIndex >= seats.length) {
    actorIndex = seats.length;
    phase = 'done';
  }
  return {
    ok: true,
    state: {
      ...state,
      seats,
      picks,
      usedBySeat,
      actorIndex,
      phase,
      history,
    },
  };
}

/** 撤回上一步（Ban 或 Pick 均可；全局 BP 使用次数一并回退） */
export function bpSimUndo(state: BpSimState): BpSimState {
  if (state.history.length === 0) return state;
  const history = state.history.slice(0, -1);
  const prev = state.history[state.history.length - 1]!;
  return {
    seats: cloneSeats(prev.seats),
    phase: prev.phase,
    actorIndex: prev.actorIndex,
    bannedInTurn: prev.bannedInTurn,
    bans: prev.bans.map((b) => ({ ...b })),
    picks: prev.picks.map((p) => ({ ...p })),
    usedBySeat: cloneUsed(prev.usedBySeat),
    history,
  };
}

/** 开始下一局：保留座次与全局 BP 已用记录，清空本局 Ban/Pick；可把上一局赢家排到先手 */
export function bpSimNextGame(state: BpSimState, winnerSeatId?: string | null): BpSimState {
  const base = state.seats.map((s) => ({ ...s, roleId: null }));
  let seats = base;
  if (winnerSeatId) {
    const idx = base.findIndex((s) => s.id === winnerSeatId);
    if (idx > 0) seats = [...base.slice(idx), ...base.slice(0, idx)];
  }
  return freshState(seats, state.usedBySeat);
}

/** 修改昵称（任意阶段都可改；不影响 BP 进度） */
export function bpSimRenameSeats(state: BpSimState, names: string[]): BpSimState {
  const seats = state.seats.map((s, i) => ({
    ...s,
    name: (names[i] ?? '').trim() || s.name,
  }));
  // 有历史记录时，同步更新历史快照里的昵称，避免撤回后名字回退
  const history = state.history.map((h) => ({
    ...h,
    seats: h.seats.map((s, i) => ({ ...s, name: seats[i]?.name ?? s.name })),
  }));
  return { ...state, seats, history };
}

/** 调整座位数量/顺序（仅尚未开始 BP 时可用；已有座位 id 保留，全局 BP 记录随人保留） */
export function bpSimSetSeats(state: BpSimState, seatNames: string[]): BpSimState {
  if (!bpSimCanEditSeats(state)) return state;
  const names = seatNames.slice(0, BP_MAX_SEATS);
  if (names.length === 0) return createBpSim(defaultSeatNames());
  const seats: BpSimSeat[] = [];
  for (let i = 0; i < names.length; i++) {
    const old = state.seats[i];
    seats.push({
      id: old?.id ?? nextSeatId(seats),
      name: names[i]!.trim() || `玩家 ${i + 1}`,
      roleId: null,
    });
  }
  while (seats.length < BP_MIN_SEATS) {
    const i = seats.length;
    seats.push({ id: nextSeatId(seats), name: `玩家 ${i + 1}`, roleId: null });
  }
  return freshState(seats, filterUsed(state.usedBySeat, new Set(seats.map((s) => s.id))));
}

/** 一键随机座次（Fisher–Yates；仅尚未开始 BP 时可用；座位 id 随人走） */
export function bpSimShuffleSeats(state: BpSimState, rng: () => number): BpSimState {
  if (!bpSimCanEditSeats(state)) return state;
  const seats = state.seats.map((s) => ({ ...s, roleId: null }));
  for (let i = seats.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [seats[i], seats[j]] = [seats[j]!, seats[i]!];
  }
  return freshState(seats, state.usedBySeat);
}

/** 按整体从上到下移一位座位（仅尚未开始 BP 时可用；座位 id 随人走） */
export function bpSimMoveSeat(state: BpSimState, from: number, to: number): BpSimState {
  if (!bpSimCanEditSeats(state)) return state;
  if (from < 0 || from >= state.seats.length || to < 0 || to >= state.seats.length || from === to) return state;
  const seats = state.seats.map((s) => ({ ...s, roleId: null }));
  const [moved] = seats.splice(from, 1);
  seats.splice(to, 0, moved!);
  return freshState(seats, state.usedBySeat);
}

/** 角色在当前 BP 状态下的可选性汇总（给界面着色/禁用用） */
export function bpCharacterAvailability(
  state: BpSimState,
  roleId: string,
): { status: 'available' | 'banned' | 'picked' | 'blocked'; reason: string | null } {
  const role = getBpCharacter(roleId);
  if (!role) return { status: 'blocked', reason: '角色不存在' };
  const banned = state.bans.some((b) => b.roleId === roleId);
  if (banned) return { status: 'banned', reason: '已禁用' };
  if (state.picks.some((p) => p.roleId === roleId)) return { status: 'picked', reason: '已选走' };
  if (bpSimSeriesPick(state, role.seriesId)) {
    return { status: 'blocked', reason: `【${role.seriesName}】系列本局已被选走` };
  }
  if (state.phase === 'pick') {
    const reason = bpPickBlockReason(state, roleId);
    if (reason) return { status: 'blocked', reason };
  } else if (state.phase === 'ban') {
    const reason = bpBanBlockReason(state, roleId);
    if (reason) return { status: 'blocked', reason };
  } else {
    return { status: 'blocked', reason: 'BP 已结束' };
  }
  return { status: 'available', reason: null };
}

export type { BpCharacter };
