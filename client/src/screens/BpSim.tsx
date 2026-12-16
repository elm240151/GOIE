// 纯 BP 模拟器（极光电竞备战台）：
// 支持单人本地全代操 & 多人实时联机代点（断线重连防丢）、同房间多局战绩整合、赛后致敬加分（+0.5）与整场战报导出。
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BP_BANS_PER_PLAYER,
  BP_FACTIONS,
  BP_MAX_SEATS,
  BP_MIN_SEATS,
  aggregateBpRoomStandings,
  bpBanBlockReason,
  bpCharacterAvailability,
  bpFactionLabel,
  bpPickBlockReason,
  bpSimBan,
  bpSimCanEditSeats,
  bpSimCurrentSeat,
  bpSimMoveSeat,
  bpSimNextGame,
  bpSimPick,
  bpSimRenameSeats,
  bpSimSeriesPick,
  bpSimSetSeats,
  bpSimShuffleSeats,
  bpSimUndo,
  bpSimUsedCount,
  computeBpGameScores,
  createBpSim,
  defaultSeatNames,
  formatBpScore,
  getBpCharacter,
  getBpCharacterSkills,
  listBpCharacters,
  type BpCharacter,
  type BpOnlineGameSummary,
  type BpRoomReport,
  type BpSimState,
  type RecentMatchReport,
  type RoleBpStat,
  type StatsSummaryAck,
} from '@gdys/shared';
import RoleAvatar from '../components/RoleAvatar';
import { useStore } from '../store';
import { copyBpRoomSummary, copyTextWithFallback, exportBpRoomCsv } from '../utils/bpExport';

const POOL = listBpCharacters();
const LOCAL_STORAGE_KEY = 'gdys.bpSim.v3';

interface SeriesGroup {
  seriesId: string;
  label: string;
  base: BpCharacter;
  forms: BpCharacter[];
}

const SERIES_GROUPS: SeriesGroup[] = (() => {
  const bySeries = new Map<string, BpCharacter[]>();
  for (const c of POOL) {
    const arr = bySeries.get(c.seriesId);
    if (arr) arr.push(c);
    else bySeries.set(c.seriesId, [c]);
  }
  const out: SeriesGroup[] = [];
  for (const [seriesId, forms] of bySeries) {
    const base = forms.find((f) => f.name === f.seriesName) ?? forms[0]!;
    out.push({
      seriesId,
      label: base.seriesName || base.name,
      base,
      forms: [base, ...forms.filter((f) => f.id !== base.id)],
    });
  }
  return out;
})();

const SERIES_BY_ID = new Map(SERIES_GROUPS.map((g) => [g.seriesId, g]));

function matchedForm(group: SeriesGroup, kw: string): BpCharacter {
  if (!kw) return group.base;
  const hit = group.forms.find((c) => `${c.name} ${c.engineName ?? ''}`.toLowerCase().includes(kw));
  return hit ?? group.base;
}

function newLocalRoomId(): string {
  return `BP-${String(100000 + Math.floor(Math.random() * 900000))}`;
}

interface LocalPersistedSession {
  bpRoomId: string;
  createdAt: string;
  sim: BpSimState;
  gameNo: number;
  games: BpOnlineGameSummary[];
}

function loadLocalSession(myName: string): LocalPersistedSession {
  const fresh = (): LocalPersistedSession => {
    const names = defaultSeatNames(4);
    if (myName.trim()) names[0] = myName.trim().slice(0, 12);
    return {
      bpRoomId: newLocalRoomId(),
      createdAt: new Date().toISOString(),
      sim: createBpSim(names),
      gameNo: 1,
      games: [],
    };
  };
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return fresh();
    const data = JSON.parse(raw) as Partial<LocalPersistedSession> | null;
    if (!data || typeof data !== 'object' || !data.sim || !Array.isArray(data.sim.seats)) return fresh();
    const seats = data.sim.seats
      .filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string')
      .slice(0, BP_MAX_SEATS)
      .map((s, i) => ({
        id: s.id,
        name: s.name.slice(0, 12) || `玩家 ${i + 1}`,
        roleId: typeof s.roleId === 'string' && getBpCharacter(s.roleId) ? s.roleId : null,
      }));
    if (seats.length < BP_MIN_SEATS) return fresh();
    const seatIds = new Set(seats.map((s) => s.id));
    const phase = data.sim.phase === 'pick' || data.sim.phase === 'done' ? data.sim.phase : 'ban';
    const bans = Array.isArray(data.sim.bans)
      ? data.sim.bans.filter((b) => b && typeof b.roleId === 'string' && !!getBpCharacter(b.roleId) && seatIds.has(b.seatId))
      : [];
    const picks = Array.isArray(data.sim.picks)
      ? data.sim.picks.filter((p) => p && typeof p.roleId === 'string' && !!getBpCharacter(p.roleId) && seatIds.has(p.seatId))
      : [];
    const usedBySeat: Record<string, Record<string, number>> = {};
    if (data.sim.usedBySeat && typeof data.sim.usedBySeat === 'object') {
      for (const [sid, counts] of Object.entries(data.sim.usedBySeat)) {
        if (!seatIds.has(sid) || !counts || typeof counts !== 'object') continue;
        const clean: Record<string, number> = {};
        for (const [seriesId, n] of Object.entries(counts)) {
          if (typeof n === 'number' && Number.isFinite(n) && n > 0) clean[seriesId] = Math.floor(n);
        }
        usedBySeat[sid] = clean;
      }
    }
    const actorIndex =
      typeof data.sim.actorIndex === 'number' && Number.isFinite(data.sim.actorIndex)
        ? Math.max(0, Math.min(seats.length, Math.floor(data.sim.actorIndex)))
        : 0;
    const bannedInTurn =
      typeof data.sim.bannedInTurn === 'number' && Number.isFinite(data.sim.bannedInTurn)
        ? Math.max(0, Math.min(1, Math.floor(data.sim.bannedInTurn)))
        : 0;
    const games = Array.isArray(data.games)
      ? data.games.filter((g) => g && typeof g.roomCode === 'string' && Array.isArray(g.players))
      : [];
    const gameNo =
      typeof data.gameNo === 'number' && Number.isFinite(data.gameNo) && data.gameNo >= 1 ? Math.floor(data.gameNo) : 1;
    return {
      bpRoomId: typeof data.bpRoomId === 'string' && data.bpRoomId.trim() ? data.bpRoomId.trim() : newLocalRoomId(),
      createdAt: typeof data.createdAt === 'string' ? data.createdAt : new Date().toISOString(),
      sim: { seats, phase, actorIndex, bannedInTurn, bans, picks, usedBySeat, history: [] },
      gameNo,
      games,
    };
  } catch {
    return fresh();
  }
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes(),
  ).padStart(2, '0')}`;
}

function toRoomReport(bpRoomId: string, createdAt: string, games: readonly BpOnlineGameSummary[]): BpRoomReport {
  const sorted = [...games].sort((a, b) => a.gameNo - b.gameNo);
  const recentGames: RecentMatchReport[] = sorted.map((g) => ({
    id: `${bpRoomId}-${g.gameNo}`,
    roomCode: g.roomCode,
    bpRoomId,
    gameNo: g.gameNo,
    mode: 'bp',
    durationSeconds: 0,
    totalRounds: g.rounds ?? 1,
    winnerName: g.winnerName,
    winnerRoleName: g.winnerRoleName,
    note: g.note || null,
    createdAt: g.savedAt,
    players: g.players.map((p) => ({
      playerName: p.playerName,
      roleId: p.roleId,
      roleName: p.roleName,
      faction: getBpCharacter(p.roleId)?.faction ?? 'unknown',
      pickOrder: p.seatNo,
      isWinner: p.isWinner,
      scoreDelta: p.totalScore,
      baseScore: p.baseScore,
      tributeCount: p.tributeCount,
      tributeScore: p.tributeScore,
      remainingCards: 0,
    })),
    bans: g.bans.map((b) => ({
      roleId: b.roleId,
      roleName: b.roleName,
      bannedByName: b.seatName,
      bannedByFaction: 'unknown',
      banOrder: b.order,
    })),
  }));
  return {
    bpRoomId,
    totalGames: sorted.length,
    startedAt: createdAt,
    updatedAt: sorted[sorted.length - 1]?.savedAt ?? createdAt,
    standings: aggregateBpRoomStandings(sorted),
    games: recentGames,
  };
}

export default function BpSim() {
  const setScreen = useStore((s) => s.setScreen);
  const connected = useStore((s) => s.connected);
  const myName = useStore((s) => s.playerName);
  const fetchStatsSummary = useStore((s) => s.fetchStatsSummary);
  const saveBpMatch = useStore((s) => s.saveBpMatch);
  const toast = useStore((s) => s.toast);

  const bpRoom = useStore((s) => s.bpRoom);
  const bpMyMemberId = useStore((s) => s.bpMyMemberId);
  const pendingBpRoomCode = useStore((s) => s.pendingBpRoomCode);
  const clearPendingBpRoomCode = useStore((s) => s.clearPendingBpRoomCode);
  const bpRoomCreate = useStore((s) => s.bpRoomCreate);
  const bpRoomJoin = useStore((s) => s.bpRoomJoin);
  const bpRoomLeave = useStore((s) => s.bpRoomLeave);
  const bpRoomClaimSeat = useStore((s) => s.bpRoomClaimSeat);
  const bpRoomSetProxy = useStore((s) => s.bpRoomSetProxy);
  const bpRoomUpdateSeats = useStore((s) => s.bpRoomUpdateSeats);
  const bpRoomAction = useStore((s) => s.bpRoomAction);
  const bpRoomSetResult = useStore((s) => s.bpRoomSetResult);
  const bpRoomSaveGame = useStore((s) => s.bpRoomSaveGame);
  const bpRoomNextGame = useStore((s) => s.bpRoomNextGame);
  const bpRoomClose = useStore((s) => s.bpRoomClose);

  // ── 本地单人全代操状态 ──
  const [localInit] = useState<LocalPersistedSession>(() => loadLocalSession(myName));
  const [localRoomId, setLocalRoomId] = useState(localInit.bpRoomId);
  const [localCreatedAt, setLocalCreatedAt] = useState(localInit.createdAt);
  const [localSim, setLocalSim] = useState<BpSimState>(localInit.sim);
  const [localGameNo, setLocalGameNo] = useState(localInit.gameNo);
  const [localGames, setLocalGames] = useState<BpOnlineGameSummary[]>(localInit.games);
  const [localWinnerSeatId, setLocalWinnerSeatId] = useState<string | null>(null);
  const [localTributes, setLocalTributes] = useState<Record<string, string>>({});
  const [localRounds, setLocalRounds] = useState('');
  const [localNote, setLocalNote] = useState('');
  const [localSaving, setLocalSaving] = useState(false);

  // ── UI 状态 ──
  const [faction, setFaction] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectSeatId, setInspectSeatId] = useState<string | null>(null);
  const [boardTab, setBoardTab] = useState<'live' | 'standings'>('live');
  const [mobileBoardOpen, setMobileBoardOpen] = useState(false);
  const [seatDrawerOpen, setSeatDrawerOpen] = useState(false);
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState(pendingBpRoomCode);
  const [nextOrderMode, setNextOrderMode] = useState<'winnerFirst' | 'keep' | 'shuffle'>('winnerFirst');

  const [stats, setStats] = useState<StatsSummaryAck | null>(null);

  useEffect(() => {
    if (pendingBpRoomCode && !bpRoom) {
      setJoinCodeInput(pendingBpRoomCode);
      setRoomModalOpen(true);
    }
  }, [pendingBpRoomCode, bpRoom]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        LOCAL_STORAGE_KEY,
        JSON.stringify({
          bpRoomId: localRoomId,
          createdAt: localCreatedAt,
          sim: localSim,
          gameNo: localGameNo,
          games: localGames,
        }),
      );
    } catch {
      /* 忽略写存储失败 */
    }
  }, [localRoomId, localCreatedAt, localSim, localGameNo, localGames]);

  const refreshStats = useCallback(async () => {
    const res = await fetchStatsSummary('all');
    if (res) setStats(res);
  }, [fetchStatsSummary]);

  useEffect(() => {
    void refreshStats();
  }, [refreshStats]);

  // ── 统一视图模型 ──
  const isOnline = !!bpRoom;
  const sim: BpSimState = useMemo(() => {
    if (!bpRoom) return localSim;
    return {
      seats: bpRoom.sim.seats,
      phase: bpRoom.sim.phase,
      actorIndex: bpRoom.sim.actorIndex,
      bannedInTurn: bpRoom.sim.bannedInTurn,
      bans: bpRoom.sim.bans,
      picks: bpRoom.sim.picks,
      usedBySeat: bpRoom.sim.usedBySeat,
      history: [],
    };
  }, [bpRoom, localSim]);

  const activeRoomId = bpRoom ? bpRoom.bpRoomId : localRoomId;
  const activeGameNo = bpRoom ? bpRoom.gameNo : localGameNo;
  const activeGames = bpRoom ? bpRoom.games : localGames;
  const activeCreatedAt = bpRoom ? bpRoom.createdAt : localCreatedAt;
  const roomClosed = bpRoom?.closed ?? false;

  const myMember = useMemo(
    () => (bpRoom ? bpRoom.members.find((m) => m.id === bpMyMemberId) ?? null : null),
    [bpRoom, bpMyMemberId],
  );
  const isHost = !bpRoom || !!myMember?.isHost;
  const hasProxyRights = !bpRoom || !!myMember?.isHost || !!bpRoom.allowAllProxy || !!myMember?.canProxy;
  const canActSeat = useCallback(
    (seatId: string) => {
      if (!bpRoom) return true;
      if (bpRoom.closed) return false;
      if (hasProxyRights) return true;
      return bpRoom.seatOwners[seatId] === bpMyMemberId;
    },
    [bpRoom, hasProxyRights, bpMyMemberId],
  );

  const currentSeat = bpSimCurrentSeat(sim);
  // 视角座次：默认跟随当前行动者，也可点击右侧任意座次卡单独透视该玩家本场已用系列
  const focusSeat = useMemo(() => {
    if (inspectSeatId) {
      const hit = sim.seats.find((s) => s.id === inspectSeatId);
      if (hit) return hit;
    }
    return currentSeat ?? sim.seats[0] ?? null;
  }, [inspectSeatId, sim.seats, currentSeat]);

  const isCustomFocus = !!inspectSeatId && inspectSeatId !== currentSeat?.id;
  const canEditSeats = !roomClosed && bpSimCanEditSeats(sim) && hasProxyRights;
  const canActCurrent = !roomClosed && !!currentSeat && canActSeat(currentSeat.id);
  const canUndo = !roomClosed && hasProxyRights && (bpRoom ? bpRoom.sim.canUndo : localSim.history.length > 0);

  const curSettlement = useMemo(() => {
    if (bpRoom) return bpRoom.settlement;
    const saved = localGames.some((g) => g.gameNo === localGameNo);
    return {
      winnerSeatId: localWinnerSeatId,
      tributes: localTributes,
      rounds: localRounds.trim() ? Number(localRounds.trim()) : null,
      note: localNote,
      saved,
      saving: localSaving,
    };
  }, [bpRoom, localGames, localGameNo, localWinnerSeatId, localTributes, localRounds, localNote, localSaving]);

  const seatScoresPreview = useMemo(
    () => computeBpGameScores(sim.seats, curSettlement.winnerSeatId, curSettlement.tributes),
    [sim.seats, curSettlement.winnerSeatId, curSettlement.tributes],
  );

  const roomReport = useMemo(
    () => toRoomReport(activeRoomId, activeCreatedAt, activeGames),
    [activeRoomId, activeCreatedAt, activeGames],
  );
  const standings = bpRoom ? bpRoom.standings : roomReport.standings;

  // ── 角色池筛选 ──
  const kw = search.trim().toLowerCase();
  const factionCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of SERIES_GROUPS) map.set(g.base.faction, (map.get(g.base.faction) ?? 0) + 1);
    return map;
  }, []);

  const filteredGroups = useMemo(() => {
    return SERIES_GROUPS.filter((g) => {
      if (faction !== 'all' && g.base.faction !== faction) return false;
      if (!kw) return true;
      return g.forms.some((c) => `${c.name} ${c.engineName ?? ''} ${c.seriesName}`.toLowerCase().includes(kw));
    });
  }, [faction, kw]);

  const activeChar = useMemo(() => {
    if (selectedId) {
      const c = getBpCharacter(selectedId);
      if (c) return c;
    }
    return filteredGroups[0]?.base ?? SERIES_GROUPS[0]?.base ?? null;
  }, [selectedId, filteredGroups]);

  const activeGroup = activeChar ? SERIES_BY_ID.get(activeChar.seriesId) ?? null : null;
  const activeSkills = useMemo(() => (activeChar ? getBpCharacterSkills(activeChar.id) : []), [activeChar]);
  const activeStat: RoleBpStat | undefined = useMemo(
    () => (activeChar ? stats?.roles.find((r) => r.roleId === activeChar.id) : undefined),
    [activeChar, stats],
  );

  const activeRoleId = activeChar?.id ?? null;
  const activeSeriesId = activeChar?.seriesId ?? null;
  const activeUsed = activeSeriesId && focusSeat ? bpSimUsedCount(sim, focusSeat.id, activeSeriesId) : 0;
  const activeLimit = activeChar?.seriesLimit ?? 1;
  const activeBanReason = activeRoleId && sim.phase === 'ban' ? bpBanBlockReason(sim, activeRoleId) : null;
  const activePickReason = activeRoleId && sim.phase === 'pick' ? bpPickBlockReason(sim, activeRoleId) : null;

  const totalBans = sim.seats.length * BP_BANS_PER_PLAYER;
  const totalPicks = sim.seats.length;
  const progressText =
    sim.phase === 'ban'
      ? `Ban ${Math.min(sim.bans.length + 1, totalBans)}/${totalBans}`
      : sim.phase === 'pick'
        ? `Pick ${Math.min(sim.picks.length + 1, totalPicks)}/${totalPicks}`
        : '赛后结算';

  const actingByProxy =
    isOnline && !!currentSeat && bpRoom.seatOwners[currentSeat.id] !== bpMyMemberId && hasProxyRights;

  // ── 动作处理 ──
  const handleBan = () => {
    if (!activeChar || roomClosed) return;
    if (bpRoom) {
      void bpRoomAction({ type: 'ban', roleId: activeChar.id });
      return;
    }
    const res = bpSimBan(localSim, activeChar.id);
    if (!res.ok) {
      toast('error', res.reason);
      return;
    }
    setLocalSim(res.state);
  };

  const handlePick = () => {
    if (!activeChar || roomClosed) return;
    if (bpRoom) {
      void bpRoomAction({ type: 'pick', roleId: activeChar.id });
      return;
    }
    const res = bpSimPick(localSim, activeChar.id);
    if (!res.ok) {
      toast('error', res.reason);
      return;
    }
    setLocalSim(res.state);
  };

  const handleUndo = () => {
    if (!canUndo) return;
    if (bpRoom) {
      void bpRoomAction({ type: 'undo' });
      return;
    }
    setLocalSim(bpSimUndo(localSim));
  };

  const handleRename = (idx: number, val: string) => {
    const names = sim.seats.map((s, i) => (i === idx ? val : s.name));
    if (bpRoom) {
      void bpRoomUpdateSeats({ type: 'rename', names });
      return;
    }
    setLocalSim((prev) => bpSimRenameSeats(prev, names));
  };

  const handleSeatCount = (delta: number) => {
    if (!canEditSeats) return;
    const names = sim.seats.map((s) => s.name);
    const next = delta > 0 ? [...names, `玩家 ${names.length + 1}`] : names.slice(0, -1);
    if (next.length < BP_MIN_SEATS || next.length > BP_MAX_SEATS) return;
    if (bpRoom) {
      void bpRoomUpdateSeats({ type: 'setSeats', names: next });
      return;
    }
    setLocalSim(bpSimSetSeats(localSim, next));
  };

  const handleMoveSeat = (from: number, to: number) => {
    if (!canEditSeats) return;
    if (bpRoom) {
      void bpRoomUpdateSeats({ type: 'move', from, to });
      return;
    }
    setLocalSim(bpSimMoveSeat(localSim, from, to));
  };

  const handleShuffleSeats = () => {
    if (!canEditSeats) return;
    if (bpRoom) {
      void bpRoomUpdateSeats({ type: 'shuffle' });
      return;
    }
    setLocalSim(bpSimShuffleSeats(localSim, Math.random));
  };

  const handleSetWinner = (seatId: string) => {
    if (curSettlement.saved || roomClosed || !hasProxyRights) return;
    if (bpRoom) {
      void bpRoomSetResult({ winnerSeatId: seatId });
      return;
    }
    setLocalWinnerSeatId(seatId);
  };

  const handleSetTribute = (fromSeatId: string, toSeatId: string | null) => {
    if (curSettlement.saved || roomClosed || !canActSeat(fromSeatId)) return;
    if (bpRoom) {
      void bpRoomSetResult({ tribute: { fromSeatId, toSeatId } });
      return;
    }
    setLocalTributes((prev) => {
      const next = { ...prev };
      if (!toSeatId || toSeatId === fromSeatId) delete next[fromSeatId];
      else next[fromSeatId] = toSeatId;
      return next;
    });
  };

  const handleSaveGame = async () => {
    if (curSettlement.saved || curSettlement.saving || roomClosed) return;
    if (!curSettlement.winnerSeatId) {
      toast('error', '请先选择本局胜者');
      return;
    }
    if (bpRoom) {
      const res = await bpRoomSaveGame();
      if (res) {
        toast('info', res.storage === 'supabase' ? `第 ${res.gameNo} 局已写入云端战绩` : `第 ${res.gameNo} 局已保存到本地`);
        setBoardTab('standings');
        void refreshStats();
      }
      return;
    }

    const winnerIdx = localSim.seats.findIndex((s) => s.id === curSettlement.winnerSeatId);
    if (winnerIdx < 0) return;
    const seatNoById = new Map<string, number>();
    localSim.seats.forEach((s, i) => seatNoById.set(s.id, i + 1));

    const tributes = Object.entries(localTributes)
      .filter(([fromId, toId]) => fromId !== toId && seatNoById.has(fromId) && seatNoById.has(toId))
      .map(([fromId, toId]) => ({
        fromSeat: seatNoById.get(fromId)!,
        toSeat: seatNoById.get(toId)!,
      }));

    const roundsNum = localRounds.trim() ? Number(localRounds.trim()) : undefined;
    setLocalSaving(true);
    const res = await saveBpMatch({
      bpRoomId: localRoomId,
      gameNo: localGameNo,
      players: localSim.seats.map((s, i) => ({
        seat: i + 1,
        playerName: s.name,
        roleId: s.roleId ?? '',
      })),
      bans: localSim.bans.map((b) => ({
        roleId: b.roleId,
        seat: seatNoById.get(b.seatId) ?? 1,
        banOrder: b.order,
      })),
      winnerSeat: winnerIdx + 1,
      tributes,
      ...(roundsNum && Number.isFinite(roundsNum) && roundsNum > 0 ? { rounds: roundsNum } : {}),
      ...(localNote.trim() ? { note: localNote.trim() } : {}),
    });
    setLocalSaving(false);
    if (!res) return;

    const winnerSeat = localSim.seats[winnerIdx]!;
    const winnerChar = winnerSeat.roleId ? getBpCharacter(winnerSeat.roleId) : undefined;
    const summary: BpOnlineGameSummary = {
      gameNo: localGameNo,
      roomCode: res.roomCode,
      storage: res.storage,
      savedAt: res.savedAt,
      winnerSeatId: winnerSeat.id,
      winnerName: winnerSeat.name,
      winnerRoleId: winnerSeat.roleId ?? '',
      winnerRoleName: winnerChar?.name ?? '',
      rounds: roundsNum && Number.isFinite(roundsNum) && roundsNum > 0 ? Math.round(roundsNum) : null,
      note: localNote.trim(),
      bans: localSim.bans.map((b) => ({
        order: b.order,
        seatId: b.seatId,
        seatName: localSim.seats.find((s) => s.id === b.seatId)?.name ?? b.seatId,
        roleId: b.roleId,
        roleName: getBpCharacter(b.roleId)?.name ?? b.roleId,
      })),
      players: localSim.seats.map((s, i) => {
        const sc = seatScoresPreview[i]!;
        return {
          seatNo: i + 1,
          seatId: s.id,
          playerName: s.name,
          roleId: s.roleId ?? '',
          roleName: (s.roleId ? getBpCharacter(s.roleId)?.name : undefined) ?? '',
          isWinner: sc.isWinner,
          baseScore: sc.baseScore,
          tributeCount: sc.tributeCount,
          tributeScore: sc.tributeScore,
          totalScore: sc.totalScore,
        };
      }),
      tributes: Object.entries(localTributes)
        .filter(([fromId, toId]) => fromId !== toId && seatNoById.has(fromId) && seatNoById.has(toId))
        .map(([fromSeatId, toSeatId]) => ({ fromSeatId, toSeatId })),
    };
    setLocalGames((prev) => [...prev, summary]);
    setBoardTab('standings');
    toast('info', res.storage === 'supabase' ? `第 ${localGameNo} 局已写入云端战绩` : `第 ${localGameNo} 局已保存到本地`);
    void refreshStats();
  };

  const handleNextGame = () => {
    if (sim.phase !== 'done' || roomClosed) {
      toast('info', '本局 BP 完成后才能开启下一局');
      return;
    }
    if (!curSettlement.saved) {
      const ok = window.confirm(`第 ${activeGameNo} 局尚未保存战绩，开启下一局后无法补存本局。确定继续吗？`);
      if (!ok) return;
    }
    setInspectSeatId(null);
    if (bpRoom) {
      void bpRoomNextGame(nextOrderMode);
      setSelectedId(null);
      return;
    }
    const winnerId = nextOrderMode === 'winnerFirst' ? curSettlement.winnerSeatId : null;
    let next = bpSimNextGame(localSim, winnerId);
    if (nextOrderMode === 'shuffle') next = bpSimShuffleSeats(next, Math.random);
    setLocalSim(next);
    setLocalGameNo((n) => n + 1);
    setLocalWinnerSeatId(null);
    setLocalTributes({});
    setLocalRounds('');
    setLocalNote('');
    setSelectedId(null);
    toast('info', `已开启本房间第 ${localGameNo + 1} 局`);
  };

  const handleResetLocalRoom = () => {
    if (!window.confirm('结束当前本地房间并开启全新房间？当前房间未保存的进度将清空。')) return;
    const names = localSim.seats.map((s) => s.name);
    setLocalRoomId(newLocalRoomId());
    setLocalCreatedAt(new Date().toISOString());
    setLocalSim(createBpSim(names));
    setLocalGameNo(1);
    setLocalGames([]);
    setLocalWinnerSeatId(null);
    setLocalTributes({});
    setLocalRounds('');
    setLocalNote('');
    setInspectSeatId(null);
    setSelectedId(null);
    toast('info', '已开启全新本地 BP 房间');
  };

  const handleCopyInvite = async () => {
    const url = `${window.location.origin}${window.location.pathname}?bpRoom=${encodeURIComponent(activeRoomId)}`;
    const ok = await copyTextWithFallback(isOnline ? url : activeRoomId);
    toast(
      ok ? 'info' : 'error',
      ok ? (isOnline ? `已复制联机邀请链接（${activeRoomId}）` : `已复制房间号 ${activeRoomId}`) : '复制失败，请手动复制',
    );
  };

  const handleCreateOnlineRoom = async () => {
    const ok = await bpRoomCreate(localSim.seats.map((s) => s.name));
    if (ok) {
      setRoomModalOpen(false);
      toast('info', '已创建多人联机 BP 房间，可复制房间链接发给队友');
    }
  };

  const handleJoinOnlineRoom = async () => {
    if (!joinCodeInput.trim()) {
      toast('error', '请输入房间号');
      return;
    }
    const ok = await bpRoomJoin(joinCodeInput.trim());
    if (ok) {
      setRoomModalOpen(false);
      clearPendingBpRoomCode();
      toast('info', '已加入联机 BP 房间，可在右侧看板认领座次');
    }
  };

  const renderSeatOwnerBadge = (seatId: string) => {
    if (!bpRoom) return null;
    const ownerId = bpRoom.seatOwners[seatId];
    const owner = ownerId ? bpRoom.members.find((m) => m.id === ownerId) : null;
    if (!owner) {
      return (
        <button
          type="button"
          className="bp3-claim-btn"
          onClick={(e) => {
            e.stopPropagation();
            void bpRoomClaimSeat(seatId);
          }}
          disabled={roomClosed}
        >
          认领
        </button>
      );
    }
    const isMe = owner.id === bpMyMemberId;
    return (
      <span
        className={`bp3-owner-pill ${owner.connected ? 'is-on' : 'is-off'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <i className="bp3-dot" />
        {isMe ? '我' : owner.name}
        {!owner.connected && '·离线'}
        {isMe && !roomClosed && (
          <button
            type="button"
            className="bp3-unclaim"
            onClick={() => void bpRoomClaimSeat(null)}
            title="释放座次"
          >
            ×
          </button>
        )}
      </span>
    );
  };

  const renderBoardContent = () => (
    <>
      <div className="bp3-board-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={boardTab === 'live'}
          className={`bp3-board-tab ${boardTab === 'live' ? 'is-active' : ''}`}
          onClick={() => setBoardTab('live')}
        >
          本局战况 & 角色情报
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={boardTab === 'standings'}
          className={`bp3-board-tab ${boardTab === 'standings' ? 'is-active' : ''}`}
          onClick={() => setBoardTab('standings')}
        >
          房间总积分榜 ({activeGames.length})
        </button>
      </div>

      {boardTab === 'live' ? (
        <div className="bp3-board-scroll">
          {/* 1. 各座次实时战况 + 全局 BP 已用系列（头像 + 次数点直观呈现） */}
          <div className="bp3-seat-list">
            {sim.seats.map((seat, i) => {
              const isCur = currentSeat?.id === seat.id;
              const isFocus = focusSeat?.id === seat.id;
              const pickedChar = seat.roleId ? getBpCharacter(seat.roleId) : null;
              const seatBans = sim.bans.filter((b) => b.seatId === seat.id);
              const usedEntries = Object.entries(sim.usedBySeat[seat.id] ?? {});

              return (
                <div
                  key={seat.id}
                  className={`bp3-seat-card ${isCur ? 'is-current' : ''} ${isFocus ? 'is-focused' : ''}`}
                  onClick={() => setInspectSeatId((prev) => (prev === seat.id ? null : seat.id))}
                  title="点击切换该玩家视角（在左侧直接查看其全局可用系列）"
                >
                  <div className="bp3-seat-head">
                    <span className={`bp3-seat-num ${isCur ? 'is-cur' : ''}`}>{i + 1}</span>
                    <strong className="bp3-seat-name">{seat.name}</strong>
                    {isCur && (
                      <span className={`bp3-turn-tag ${sim.phase}`}>
                        {sim.phase === 'ban' ? '禁用中' : '选人中'}
                      </span>
                    )}
                    {renderSeatOwnerBadge(seat.id)}
                  </div>

                  <div className="bp3-seat-bp-row">
                    <div className="bp3-seat-pick">
                      {pickedChar ? (
                        <div className="bp3-pick-chip">
                          <RoleAvatar role={pickedChar} size="sm" />
                          <div className="bp3-pick-chip-meta">
                            <b>{pickedChar.name}</b>
                            <span className={`bp3-faction-text f-${pickedChar.faction}`}>
                              {bpFactionLabel(pickedChar.faction)}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <span className="bp3-empty-slot">待选将</span>
                      )}
                    </div>

                    <div className="bp3-seat-bans" aria-label="已禁用">
                      {[0, 1].map((slotIdx) => {
                        const b = seatBans[slotIdx];
                        const bc = b ? getBpCharacter(b.roleId) : null;
                        return bc ? (
                          <div key={`${b!.roleId}-${slotIdx}`} className="bp3-ban-thumb" title={`已禁：${bc.name}`}>
                            <RoleAvatar role={bc} size="sm" />
                            <span className="bp3-ban-slash-sm" aria-hidden="true" />
                          </div>
                        ) : (
                          <div key={slotIdx} className="bp3-ban-thumb is-empty" title="空 Ban 位">
                            禁
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 全局 BP：本场已用系列视觉条（头像 + 系列名 + 剩余次数点） */}
                  <div className="bp3-used-section">
                    <span className="bp3-used-label">本场已用</span>
                    {usedEntries.length === 0 ? (
                      <span className="bp3-used-none">尚未使用</span>
                    ) : (
                      <div className="bp3-used-pills">
                        {usedEntries.map(([sid, cnt]) => {
                          const g = SERIES_BY_ID.get(sid);
                          const lim = g?.base.seriesLimit ?? 1;
                          const full = cnt >= lim;
                          return (
                            <span
                              key={sid}
                              className={`bp3-used-pill ${full ? 'is-full' : 'is-warn'}`}
                              title={`${g?.label ?? sid}：本场已用 ${cnt}/${lim} 次`}
                            >
                              {g?.base && <RoleAvatar role={g.base} size="sm" />}
                              <span className="bp3-used-name">{g?.label ?? sid}</span>
                              <span className="bp3-used-pips" aria-label={`${cnt}/${lim}`}>
                                {lim === 2 ? (
                                  <>
                                    <i className="is-on" />
                                    <i className={cnt >= 2 ? 'is-on' : ''} />
                                  </>
                                ) : (
                                  <em className="bp3-lock-mini">锁</em>
                                )}
                              </span>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 2. 选中角色情报与完整技能列表 */}
          {activeChar && (
            <div className="bp3-intel-card">
              <div className={`bp3-intel-accent f-${activeChar.faction}`} />
              <div className="bp3-intel-head">
                <RoleAvatar role={activeChar} size="md" />
                <div className="bp3-intel-title">
                  <div className="bp3-intel-name-row">
                    <strong>{activeChar.name}</strong>
                    <span className={`bp3-faction-badge f-${activeChar.faction}`}>
                      {bpFactionLabel(activeChar.faction)}
                    </span>
                    {!activeChar.engine && <span className="bp3-new-badge">纲要角色</span>}
                  </div>
                  <div className="bp3-intel-sub">
                    <span>{activeChar.seriesName}系列</span>
                    <span>
                      {focusSeat?.name ?? '—'} 本场 {activeUsed}/{activeLimit}
                    </span>
                  </div>
                </div>
              </div>

              <div className="bp3-intel-stats">
                <div>
                  <span>历史胜率</span>
                  <b>{activeStat ? `${activeStat.winRatePct}%` : '—'}</b>
                </div>
                <div>
                  <span>被 Ban 率</span>
                  <b>{activeStat ? `${activeStat.banRatePct}%` : '—'}</b>
                </div>
                <div>
                  <span>BP 参与</span>
                  <b>{activeStat ? `${activeStat.bpPresencePct}%` : '—'}</b>
                </div>
                <div>
                  <span>历史出场</span>
                  <b>{activeStat ? `${activeStat.picks}场` : '0场'}</b>
                </div>
              </div>

              <div className="bp3-skills-list">
                {activeSkills.length > 0 ? (
                  activeSkills.map((sk) => (
                    <div key={sk.name} className="bp3-skill-item">
                      <div className="bp3-skill-head">
                        <span className="bp3-skill-name">【{sk.name}】</span>
                        {sk.tag && <span className="bp3-skill-tag">{sk.tag}</span>}
                      </div>
                      <p className="bp3-skill-desc">{sk.description}</p>
                    </div>
                  ))
                ) : (
                  <p className="bp3-intel-empty">该角色暂无录入技能描述。</p>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bp3-board-scroll">
          <div className="bp3-standings-head">
            <div>
              <strong>房间 {activeRoomId}</strong>
              <small>已结算 {activeGames.length} 局</small>
            </div>
            <div className="bp3-export-btns">
              <button
                type="button"
                className="roster-filter-chip"
                disabled={activeGames.length === 0}
                onClick={() => exportBpRoomCsv(roomReport)}
              >
                导出 CSV
              </button>
              <button
                type="button"
                className="roster-filter-chip"
                disabled={activeGames.length === 0}
                onClick={() =>
                  void copyBpRoomSummary(roomReport).then((ok) =>
                    toast(ok ? 'info' : 'error', ok ? '已复制本房间整场战报摘要' : '复制失败'),
                  )
                }
              >
                复制战报
              </button>
            </div>
          </div>

          {standings.length === 0 ? (
            <div className="bp3-empty-board">
              <p>本房间还没有已结算的小局</p>
              <small>完成 BP 并保存赛后结果后，总积分榜与明细会自动汇总到这里。</small>
            </div>
          ) : (
            <div className="bp3-rank-list">
              {standings.map((st, idx) => (
                <div key={st.playerName} className={`bp3-rank-row ${idx === 0 ? 'is-first' : ''}`}>
                  <span className={`bp3-rank-badge r-${Math.min(idx + 1, 4)}`}>{idx + 1}</span>
                  <div className="bp3-rank-info">
                    <strong>{st.playerName}</strong>
                    <small>
                      {st.wins}/{st.games} 胜 ({st.winRatePct}%) · 基础 {formatBpScore(st.baseScore)} · 致敬{' '}
                      {st.tributeCount}次 ({formatBpScore(st.tributeScore)})
                    </small>
                  </div>
                  <span className={`bp3-rank-score ${st.totalScore >= 0 ? 'is-plus' : 'is-minus'}`}>
                    {formatBpScore(st.totalScore)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {activeGames.length > 0 && (
            <div className="bp3-games-list">
              <h4>各小局记录</h4>
              {[...activeGames].reverse().map((g) => (
                <div key={g.gameNo} className="bp3-game-card">
                  <div className="bp3-game-card-head">
                    <b>第 {g.gameNo} 局</b>
                    <span>
                      {g.winnerName} 胜{g.winnerRoleName ? `（${g.winnerRoleName}）` : ''}
                    </span>
                    <small>{fmtTime(g.savedAt)}</small>
                  </div>
                  <div className="bp3-game-card-picks">
                    {g.players.map((p) => (
                      <span key={p.seatNo} className={`bp3-game-pill ${p.isWinner ? 'is-win' : ''}`}>
                        {p.playerName}·{p.roleName} {formatBpScore(p.totalScore)}
                        {p.tributeCount > 0 ? ` 赞${p.tributeCount}` : ''}
                      </span>
                    ))}
                  </div>
                  {g.bans.length > 0 && (
                    <div className="bp3-game-card-bans">Ban：{g.bans.map((b) => b.roleName).join('、')}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );

  return (
    <div className="screen g-bp bp3-shell">
      {/* ── 顶部指挥进度条 ── */}
      <header className="bp3-topbar">
        <div className="bp3-top-left">
          <button type="button" className="btn g-btn-tonal bp3-btn-sm" onClick={() => setScreen('lobby')}>
            ← 大厅
          </button>
          <button
            type="button"
            className="bp3-room-badge"
            onClick={() => void handleCopyInvite()}
            title="点击复制房间号 / 邀请链接"
          >
            <span className={`bp3-mode-dot ${isOnline ? 'is-online' : ''}`} />
            <strong>{activeRoomId}</strong>
            <span>{isOnline ? `联机 · ${bpRoom.members.filter((m) => m.connected).length}人` : '本地全代操'}</span>
          </button>
          <button
            type="button"
            className={`btn ${isOnline ? 'g-btn-tonal' : 'g-btn-filled'} bp3-btn-sm`}
            onClick={() => setRoomModalOpen(true)}
          >
            {isOnline ? '联机设置' : '联机建房 / 加入'}
          </button>
        </div>

        <div className="bp3-top-progress">
          <span className="bp3-round-chip">第 {activeGameNo} 局</span>
          <span className={`bp3-phase-chip ${sim.phase}`}>{progressText}</span>
          {currentSeat ? (
            <span className="bp3-actor-chip">
              轮到 <b>{currentSeat.name}</b>
              {sim.phase === 'ban' && ` (${sim.bannedInTurn}/${BP_BANS_PER_PLAYER})`}
              {actingByProxy && <em>可代点</em>}
            </span>
          ) : (
            <span className="bp3-actor-chip is-done">{roomClosed ? '房间已结束' : 'BP 完成 · 请结算'}</span>
          )}
        </div>

        <div className="bp3-top-right">
          <button type="button" className="roster-filter-chip" onClick={() => setSeatDrawerOpen((v) => !v)}>
            座次 ({sim.seats.length})
          </button>
          <button type="button" className="roster-filter-chip" onClick={handleUndo} disabled={!canUndo}>
            ↩ 撤回
          </button>
          {sim.phase === 'done' && !roomClosed && (
            <button type="button" className="btn g-btn-filled bp3-btn-sm" onClick={handleNextGame}>
              开启第 {activeGameNo + 1} 局
            </button>
          )}
          {isOnline && isHost && !roomClosed && (
            <button
              type="button"
              className="roster-filter-chip bp3-danger-chip"
              onClick={() => {
                if (window.confirm('确认手动结束该纯 BP 房间？结束后不可继续开局，战绩仍保留查看与导出。')) {
                  void bpRoomClose();
                }
              }}
            >
              结束房间
            </button>
          )}
          {!isOnline && (
            <button type="button" className="roster-filter-chip" onClick={handleResetLocalRoom}>
              新开房间
            </button>
          )}
        </div>
      </header>

      {!connected && (
        <div className="g-bp-offline">未连接服务器：本地 BP 可继续操作，保存战绩或联机需等待重连成功。</div>
      )}

      {/* ── 可折叠座次管理抽屉 ── */}
      {seatDrawerOpen && (
        <section className="bp3-seat-drawer">
          <div className="bp3-seat-drawer-head">
            <strong>座次顺序与昵称设置</strong>
            <div className="g-bp-seat-tools">
              <button
                type="button"
                className="roster-filter-chip"
                onClick={() => handleSeatCount(-1)}
                disabled={!canEditSeats || sim.seats.length <= BP_MIN_SEATS}
              >
                − 减座
              </button>
              <button
                type="button"
                className="roster-filter-chip"
                onClick={() => handleSeatCount(1)}
                disabled={!canEditSeats || sim.seats.length >= BP_MAX_SEATS}
              >
                + 加座
              </button>
              <button type="button" className="roster-filter-chip" onClick={handleShuffleSeats} disabled={!canEditSeats}>
                🎲 随机座次
              </button>
              <button type="button" className="roster-filter-chip" onClick={() => setSeatDrawerOpen(false)}>
                收起
              </button>
            </div>
          </div>
          <div className="bp3-seat-drawer-grid">
            {sim.seats.map((s, i) => (
              <div key={s.id} className="bp3-seat-edit-item">
                <span className="bp3-seat-num">{i + 1}</span>
                <input
                  value={s.name}
                  maxLength={12}
                  disabled={!hasProxyRights || roomClosed}
                  onChange={(e) => handleRename(i, e.target.value)}
                  aria-label={`第 ${i + 1} 席昵称`}
                />
                <button
                  type="button"
                  disabled={!canEditSeats || i === 0}
                  onClick={() => handleMoveSeat(i, i - 1)}
                  title="上移"
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={!canEditSeats || i === sim.seats.length - 1}
                  onClick={() => handleMoveSeat(i, i + 1)}
                  title="下移"
                >
                  ↓
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── 主工作区：中间备战阵列 + 右侧双 Tab 看板 ── */}
      <div className="bp3-workspace">
        <main className="bp3-arena">
          {/* 阵营筛选与搜索 */}
          <div className="bp3-toolbar">
            <div className="bp3-factions" role="tablist" aria-label="阵营筛选">
              <button
                type="button"
                className={`bp3-faction-pill ${faction === 'all' ? 'is-active' : ''}`}
                onClick={() => setFaction('all')}
              >
                全部 <span>{SERIES_GROUPS.length}</span>
              </button>
              {BP_FACTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`bp3-faction-pill f-${f.id} ${faction === f.id ? 'is-active' : ''}`}
                  onClick={() => setFaction(f.id)}
                >
                  {bpFactionLabel(f.id)} <span>{factionCounts.get(f.id) ?? 0}</span>
                </button>
              ))}
              {isCustomFocus && focusSeat && (
                <button
                  type="button"
                  className="bp3-focus-reset"
                  onClick={() => setInspectSeatId(null)}
                  title="点击恢复当前行动者视角"
                >
                  透视：{focusSeat.name} ×
                </button>
              )}
            </div>

            <div className="bp3-search">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索角色 / 系列…"
                aria-label="搜索角色"
              />
              {search && (
                <button type="button" onClick={() => setSearch('')} aria-label="清空">
                  ×
                </button>
              )}
            </div>
          </div>

          {/* 赛后结算面板（BP 完成后展示） */}
          {sim.phase === 'done' && (
            <section className="bp3-settle">
              <div className="bp3-settle-head">
                <h2>第 {activeGameNo} 局 · 赛后结算</h2>
                <span>每收到 1 次致敬 +0.5 分（不可点自己 · 支持房主/代点）</span>
              </div>

              <div className="bp3-winner-row">
                <span className="bp3-settle-label">本局胜者</span>
                {sim.seats.map((s, i) => {
                  const c = s.roleId ? getBpCharacter(s.roleId) : null;
                  const active = curSettlement.winnerSeatId === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={curSettlement.saved || roomClosed || !hasProxyRights}
                      className={`bp3-winner-btn ${active ? 'is-active' : ''}`}
                      onClick={() => handleSetWinner(s.id)}
                    >
                      <b>
                        {i + 1}席 {s.name}
                      </b>
                      {c && <small>{c.name}</small>}
                    </button>
                  );
                })}
              </div>

              <div className="bp3-tribute-list">
                {sim.seats.map((fromSeat, i) => {
                  const chosenTo = curSettlement.tributes[fromSeat.id] ?? '';
                  const scoreInfo = seatScoresPreview[i]!;
                  const editable = !curSettlement.saved && !roomClosed && canActSeat(fromSeat.id);
                  return (
                    <div key={fromSeat.id} className="bp3-tribute-row">
                      <div className="bp3-tribute-who">
                        <span className="bp3-seat-num">{i + 1}</span>
                        <strong>{fromSeat.name}</strong>
                        <span className="bp3-tribute-calc">
                          基础 {formatBpScore(scoreInfo.baseScore)} + 致敬 {formatBpScore(scoreInfo.tributeScore)} ={' '}
                          <b>{formatBpScore(scoreInfo.totalScore)}</b>
                        </span>
                      </div>
                      <div className="bp3-tribute-btns">
                        <span className="bp3-tribute-hint">致敬：</span>
                        {sim.seats
                          .filter((target) => target.id !== fromSeat.id)
                          .map((target) => (
                            <button
                              key={target.id}
                              type="button"
                              disabled={!editable}
                              className={`bp3-tribute-btn ${chosenTo === target.id ? 'is-active' : ''}`}
                              onClick={() => handleSetTribute(fromSeat.id, chosenTo === target.id ? null : target.id)}
                            >
                              {target.name}
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="bp3-settle-foot">
                <input
                  className="bp3-input bp3-rounds"
                  type="number"
                  min={1}
                  placeholder="回合数(可选)"
                  disabled={curSettlement.saved || roomClosed || !hasProxyRights}
                  value={bpRoom ? (curSettlement.rounds ?? '') : localRounds}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (bpRoom) {
                      const n = v.trim() ? Number(v.trim()) : null;
                      void bpRoomSetResult({ rounds: n && Number.isFinite(n) && n > 0 ? n : null });
                    } else {
                      setLocalRounds(v);
                    }
                  }}
                />
                <input
                  className="bp3-input bp3-note"
                  maxLength={200}
                  placeholder="本局备注（可选，如：线上友谊赛）"
                  disabled={curSettlement.saved || roomClosed || !hasProxyRights}
                  value={bpRoom ? curSettlement.note : localNote}
                  onChange={(e) => {
                    if (bpRoom) void bpRoomSetResult({ note: e.target.value });
                    else setLocalNote(e.target.value);
                  }}
                />
                {!curSettlement.saved ? (
                  <button
                    type="button"
                    className="btn g-btn-filled"
                    disabled={!curSettlement.winnerSeatId || curSettlement.saving || roomClosed || !hasProxyRights}
                    onClick={() => void handleSaveGame()}
                  >
                    {curSettlement.saving ? '写入战绩中…' : `保存第 ${activeGameNo} 局战绩`}
                  </button>
                ) : (
                  <div className="bp3-next-wrap">
                    <select
                      aria-label="下一局座次顺序"
                      value={nextOrderMode}
                      onChange={(e) => setNextOrderMode(e.target.value as 'winnerFirst' | 'keep' | 'shuffle')}
                      disabled={roomClosed}
                    >
                      <option value="winnerFirst">上局赢家先手</option>
                      <option value="keep">保持本局座次</option>
                      <option value="shuffle">随机打乱座次</option>
                    </select>
                    <button
                      type="button"
                      className="btn g-btn-filled"
                      disabled={roomClosed || !hasProxyRights}
                      onClick={handleNextGame}
                    >
                      开启第 {activeGameNo + 1} 局 →
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 备战席角色卡片网格 */}
          <div className="bp3-grid">
            {filteredGroups.length === 0 && <p className="bp3-empty-grid">没有匹配的角色。</p>}
            {filteredGroups.map((g) => {
              const disp = matchedForm(g, kw);
              const seriesPick = bpSimSeriesPick(sim, g.seriesId);
              const pickSeat = seriesPick ? sim.seats.find((s) => s.id === seriesPick.seatId) : null;
              const isMine = !!pickSeat && pickSeat.id === focusSeat?.id;
              const focusUsed = focusSeat ? bpSimUsedCount(sim, focusSeat.id, g.seriesId) : 0;
              const limit = g.base.seriesLimit;
              const usedUp = focusUsed >= limit;
              const dispBanned = sim.bans.some((b) => b.roleId === disp.id);
              const avail = bpCharacterAvailability(sim, disp.id);
              const isBanned = dispBanned || avail.status === 'banned';
              const isPicked = !!seriesPick || avail.status === 'picked';
              const inspecting = activeSeriesId === g.seriesId;

              return (
                <button
                  key={g.seriesId}
                  type="button"
                  className={`bp3-card ${inspecting ? 'is-selected' : ''} ${isBanned ? 'is-banned' : ''} ${
                    isPicked ? 'is-picked' : ''
                  } ${usedUp && !isPicked && !isBanned ? 'is-usedup' : ''}`}
                  onClick={() => setSelectedId(disp.id)}
                  title={`${disp.name} · ${bpFactionLabel(disp.faction)}`}
                >
                  <span className={`bp3-card-bar f-${disp.faction}`} />
                  <div className="bp3-card-badges">
                    {g.forms.length > 1 && <span className="bp3-forms-tag">{g.forms.length}态</span>}
                    {focusUsed > 0 && (
                      <span className={`bp3-used-dot ${usedUp ? 'is-full' : ''}`} title={`本场已用 ${focusUsed}/${limit}`}>
                        {focusUsed}/{limit}
                      </span>
                    )}
                  </div>
                  <div className="bp3-card-avatar">
                    <RoleAvatar role={disp} size="md" />
                    {isBanned && <span className="bp3-ban-slash" aria-hidden="true" />}
                  </div>
                  <span className="bp3-card-name">{disp.name}</span>
                  {isPicked && (
                    <span className={`bp3-lock-tag ${isMine ? 'is-mine' : ''}`}>{pickSeat?.name ?? '已选'}</span>
                  )}
                  {!isPicked && isBanned && <span className="bp3-ban-tag">BAN</span>}
                </button>
              );
            })}
          </div>

          {/* 底部悬浮动作台 */}
          {activeChar && (
            <div className="bp3-dock">
              <div className="bp3-dock-left">
                <RoleAvatar role={activeChar} size="sm" />
                <div className="bp3-dock-info">
                  <strong>{activeChar.name}</strong>
                  <span className={`bp3-faction-badge f-${activeChar.faction}`}>{bpFactionLabel(activeChar.faction)}</span>
                </div>
                {activeGroup && activeGroup.forms.length > 1 && (
                  <div className="bp3-dock-forms">
                    {activeGroup.forms.map((f) => {
                      const fAvail = bpCharacterAvailability(sim, f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          className={`bp3-form-btn ${f.id === activeChar.id ? 'is-active' : ''} ${
                            fAvail.status !== 'available' ? 'is-taken' : ''
                          }`}
                          onClick={() => setSelectedId(f.id)}
                        >
                          {f.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="bp3-dock-right">
                {sim.phase === 'ban' && (
                  <button
                    type="button"
                    className="bp3-action-btn is-ban"
                    disabled={!!activeBanReason || !canActCurrent}
                    onClick={handleBan}
                  >
                    {!canActCurrent
                      ? `等待 ${currentSeat?.name ?? '队友'}`
                      : activeBanReason ?? `${actingByProxy ? `代 ${currentSeat?.name} ` : ''}禁用 · ${activeChar.name}`}
                  </button>
                )}
                {sim.phase === 'pick' && (
                  <button
                    type="button"
                    className="bp3-action-btn is-pick"
                    disabled={!!activePickReason || !canActCurrent}
                    onClick={handlePick}
                  >
                    {!canActCurrent
                      ? `等待 ${currentSeat?.name ?? '队友'}`
                      : activePickReason ??
                        `${actingByProxy ? `代 ${currentSeat?.name} ` : ''}锁定选用 · ${activeChar.name}`}
                  </button>
                )}
                {sim.phase === 'done' && <span className="bp3-dock-done">BP 已完成，请在上方结算</span>}
              </div>
            </div>
          )}
        </main>

        <aside className="bp3-board-desktop">{renderBoardContent()}</aside>
      </div>

      {/* 手机端底部可展开看板抽屉 */}
      <div className={`bp3-mobile-drawer ${mobileBoardOpen ? 'is-open' : ''}`}>
        <button type="button" className="bp3-mobile-handle" onClick={() => setMobileBoardOpen((v) => !v)}>
          <span>{mobileBoardOpen ? '▼ 收起看板' : '▲ 展开本局战况 & 房间总积分榜'}</span>
          <small>{activeGames.length} 局已汇总</small>
        </button>
        {mobileBoardOpen && <div className="bp3-mobile-body">{renderBoardContent()}</div>}
      </div>

      {/* 联机房间与代点权限管理弹窗 */}
      {roomModalOpen && (
        <div className="sb-modal-backdrop" role="dialog" aria-modal="true" onClick={() => setRoomModalOpen(false)}>
          <div className="sb-modal bp3-room-modal" onClick={(e) => e.stopPropagation()}>
            <header className="sb-modal-head">
              <h2>{isOnline ? `联机 BP 房间 · ${bpRoom.bpRoomId}` : '多人联机纯 BP 房间'}</h2>
              <button type="button" className="sb-modal-close" onClick={() => setRoomModalOpen(false)}>
                关闭
              </button>
            </header>

            {!isOnline ? (
              <div className="bp3-modal-body">
                <div className="bp3-modal-block">
                  <h3>创建联机房间</h3>
                  <p className="g-bp-note">
                    将当前座次带入联机房间并生成邀请链接。队友加入后可认领座次，房主可随时替掉线或同屏队友代点。
                  </p>
                  <button
                    type="button"
                    className="btn g-btn-filled"
                    disabled={!connected}
                    onClick={() => void handleCreateOnlineRoom()}
                  >
                    创建多人联机 BP 房间
                  </button>
                </div>
                <div className="bp3-modal-block">
                  <h3>通过房间号加入</h3>
                  <div className="bp3-join-row">
                    <input
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                      placeholder="输入房间号（如 BP-123456 或 6位数字）"
                    />
                    <button
                      type="button"
                      className="btn g-btn-tonal"
                      disabled={!connected}
                      onClick={() => void handleJoinOnlineRoom()}
                    >
                      加入房间
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bp3-modal-body">
                <div className="bp3-modal-invite">
                  <button type="button" className="btn g-btn-tonal bp3-btn-sm" onClick={() => void handleCopyInvite()}>
                    复制邀请链接 ({bpRoom.bpRoomId})
                  </button>
                  {isHost && (
                    <label className="bp3-proxy-check">
                      <input
                        type="checkbox"
                        checked={bpRoom.allowAllProxy}
                        disabled={roomClosed}
                        onChange={(e) => void bpRoomSetProxy({ allowAllProxy: e.target.checked })}
                      />
                      允许全员代点任意座次
                    </label>
                  )}
                </div>

                <div className="bp3-modal-block">
                  <h3>房内成员与代点权限（{bpRoom.members.length} 人）</h3>
                  <div className="bp3-member-list">
                    {bpRoom.members.map((m) => {
                      const seatIdx = m.seatId ? sim.seats.findIndex((s) => s.id === m.seatId) : -1;
                      return (
                        <div key={m.id} className="bp3-member-row">
                          <span className={`bp3-dot ${m.connected ? 'is-on' : 'is-off'}`} />
                          <strong>{m.name}</strong>
                          {m.isHost && <span className="bp3-host-tag">房主</span>}
                          <span className="bp3-member-seat">
                            {seatIdx >= 0 ? `${seatIdx + 1}席 (${sim.seats[seatIdx]?.name})` : '未认领'}
                          </span>
                          {isHost && !m.isHost && (
                            <label className="bp3-proxy-inline">
                              <input
                                type="checkbox"
                                checked={m.canProxy}
                                disabled={roomClosed}
                                onChange={(e) => void bpRoomSetProxy({ memberId: m.id, canProxy: e.target.checked })}
                              />
                              代点权限
                            </label>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="bp3-modal-foot">
                  <button
                    type="button"
                    className="btn g-btn-tonal"
                    onClick={() => {
                      void bpRoomLeave().then(() => {
                        setRoomModalOpen(false);
                        toast('info', '已退出联机房间，回到本地全代操模式');
                      });
                    }}
                  >
                    退出联机房间
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
