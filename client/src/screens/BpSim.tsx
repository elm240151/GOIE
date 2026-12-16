// 纯 BP 模拟器（《王者万象棋》备战席极简风格）：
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
  getRole,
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

  // ── 统一视图模型（在线房 vs 本地全代操） ──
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
  const activeRole = activeChar ? getRole(activeChar.id) : undefined;
  const activeStat: RoleBpStat | undefined = useMemo(
    () => (activeChar ? stats?.roles.find((r) => r.roleId === activeChar.id) : undefined),
    [activeChar, stats],
  );

  const activeRoleId = activeChar?.id ?? null;
  const activeSeriesId = activeChar?.seriesId ?? null;
  const activeUsed = activeSeriesId && currentSeat ? bpSimUsedCount(sim, currentSeat.id, activeSeriesId) : 0;
  const activeLimit = activeChar?.seriesLimit ?? 1;
  const activeBanReason = activeRoleId && sim.phase === 'ban' ? bpBanBlockReason(sim, activeRoleId) : null;
  const activePickReason = activeRoleId && sim.phase === 'pick' ? bpPickBlockReason(sim, activeRoleId) : null;

  // ── 进度条数字 ──
  const totalBans = sim.seats.length * BP_BANS_PER_PLAYER;
  const totalPicks = sim.seats.length;
  const progressText =
    sim.phase === 'ban'
      ? `Ban 第 ${Math.min(sim.bans.length + 1, totalBans)}/${totalBans} 手`
      : sim.phase === 'pick'
        ? `Pick 第 ${Math.min(sim.picks.length + 1, totalPicks)}/${totalPicks} 手`
        : '赛后结算';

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
    setSelectedId(null);
    toast('info', '已开启全新本地 BP 房间');
  };

  const handleCopyInvite = async () => {
    const url = `${window.location.origin}${window.location.pathname}?bpRoom=${encodeURIComponent(activeRoomId)}`;
    const ok = await copyTextWithFallback(isOnline ? url : activeRoomId);
    toast(ok ? 'info' : 'error', ok ? (isOnline ? `已复制联机邀请链接（${activeRoomId}）` : `已复制房间号 ${activeRoomId}`) : '复制失败，请手动复制');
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

  const renderSeatBadges = (seatId: string) => {
    if (!bpRoom) return null;
    const ownerId = bpRoom.seatOwners[seatId];
    const owner = ownerId ? bpRoom.members.find((m) => m.id === ownerId) : null;
    if (!owner) {
      return (
        <button
          type="button"
          className="bp2-seat-claim-btn"
          onClick={() => void bpRoomClaimSeat(seatId)}
          disabled={roomClosed}
        >
          认领座次
        </button>
      );
    }
    const isMe = owner.id === bpMyMemberId;
    return (
      <span className={`bp2-seat-owner ${owner.connected ? 'is-on' : 'is-off'}`}>
        <i className="bp2-dot" />
        {isMe ? '我' : owner.name}
        {!owner.connected && '·离线(可代点)'}
        {isMe && !roomClosed && (
          <button type="button" className="bp2-unclaim" onClick={() => void bpRoomClaimSeat(null)} title="释放座次">
            ×
          </button>
        )}
      </span>
    );
  };

  const renderBoardContent = () => (
    <>
      <div className="bp2-board-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={boardTab === 'live'}
          className={`bp2-board-tab ${boardTab === 'live' ? 'is-active' : ''}`}
          onClick={() => setBoardTab('live')}
        >
          本局实时战况
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={boardTab === 'standings'}
          className={`bp2-board-tab ${boardTab === 'standings' ? 'is-active' : ''}`}
          onClick={() => setBoardTab('standings')}
        >
          本房间总积分榜 ({activeGames.length})
        </button>
      </div>

      {boardTab === 'live' ? (
        <div className="bp2-board-scroll">
          <div className="bp2-seat-cards">
            {sim.seats.map((seat, i) => {
              const isCur = currentSeat?.id === seat.id;
              const pickedChar = seat.roleId ? getBpCharacter(seat.roleId) : null;
              const seatBans = sim.bans.filter((b) => b.seatId === seat.id);
              const usedEntries = Object.entries(sim.usedBySeat[seat.id] ?? {});
              return (
                <div key={seat.id} className={`bp2-seat-card ${isCur ? 'is-current' : ''} ${pickedChar ? 'is-picked' : ''}`}>
                  <div className="bp2-seat-card-top">
                    <span className="bp2-seat-num">{i + 1}</span>
                    <strong className="bp2-seat-name">{seat.name}</strong>
                    {isCur && <span className="bp2-turn-pill">{sim.phase === 'ban' ? '禁用中' : '选人中'}</span>}
                    {renderSeatBadges(seat.id)}
                  </div>
                  <div className="bp2-seat-card-strip">
                    <div className="bp2-seat-pick-slot">
                      {pickedChar ? (
                        <div className="bp2-mini-pick" title={`已选：${pickedChar.name}`}>
                          <RoleAvatar role={pickedChar} size="sm" />
                          <span>{pickedChar.name}</span>
                        </div>
                      ) : (
                        <span className="bp2-slot-placeholder">待选将</span>
                      )}
                    </div>
                    <div className="bp2-seat-ban-slots" aria-label="已禁用">
                      {[0, 1].map((slotIdx) => {
                        const b = seatBans[slotIdx];
                        const bc = b ? getBpCharacter(b.roleId) : null;
                        return bc ? (
                          <div key={`${b!.roleId}-${slotIdx}`} className="bp2-mini-ban" title={`已禁：${bc.name}`}>
                            <RoleAvatar role={bc} size="sm" />
                            <span className="bp2-mini-slash" aria-hidden="true" />
                          </div>
                        ) : (
                          <div key={slotIdx} className="bp2-mini-ban is-empty" title="空 Ban 位">
                            Ban
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  {usedEntries.length > 0 && (
                    <div className="bp2-seat-used">
                      {usedEntries.map(([sid, cnt]) => {
                        const g = SERIES_BY_ID.get(sid);
                        const lim = g?.base.seriesLimit ?? 1;
                        return (
                          <span key={sid} className={`bp2-used-tag ${cnt >= lim ? 'is-full' : ''}`}>
                            {g?.label ?? sid} {cnt}/{lim}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {activeChar && (
            <div className="bp2-char-intel">
              <div className="bp2-char-intel-head">
                <RoleAvatar role={activeChar} size="sm" />
                <div>
                  <strong>{activeChar.name}</strong>
                  <span className={`g-bp-faction-tag f-${activeChar.faction}`}>{bpFactionLabel(activeChar.faction)}</span>
                </div>
                <span className="bp2-intel-series">
                  系列 {activeChar.seriesName} · {currentSeat?.name ?? '—'} {activeUsed}/{activeLimit}
                </span>
              </div>
              <div className="bp2-intel-metrics">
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
                  <b>{activeStat ? `${activeStat.picks} 场` : '0 场'}</b>
                </div>
              </div>
              {activeRole ? (
                <div className="bp2-intel-skills">
                  {activeRole.skills.map((sk) => (
                    <div key={sk.id} className="bp2-intel-skill">
                      <strong>【{sk.name}】</strong>
                      <span>{sk.description}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="bp2-intel-empty">未上线引擎角色，暂无技能描述。</p>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="bp2-board-scroll">
          <div className="bp2-standings-toolbar">
            <span>房间 {activeRoomId} · 共 {activeGames.length} 局</span>
            <div className="bp2-export-btns">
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
            <p className="bp2-intel-empty">本房间还没有已结算的小局，保存赛后结果后自动汇总。</p>
          ) : (
            <div className="bp2-rank-list">
              {standings.map((st, idx) => (
                <div key={st.playerName} className={`bp2-rank-row ${idx === 0 ? 'is-top' : ''}`}>
                  <span className="bp2-rank-no">{idx + 1}</span>
                  <div className="bp2-rank-main">
                    <strong>{st.playerName}</strong>
                    <small>
                      {st.wins}/{st.games} 胜 ({st.winRatePct}%) · 基础 {formatBpScore(st.baseScore)} · 致敬{' '}
                      {st.tributeCount}次 ({formatBpScore(st.tributeScore)})
                    </small>
                  </div>
                  <span className={`bp2-rank-score ${st.totalScore >= 0 ? 'is-plus' : 'is-minus'}`}>
                    {formatBpScore(st.totalScore)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {activeGames.length > 0 && (
            <div className="bp2-games-history">
              <h4>各小局选将与致敬明细</h4>
              {[...activeGames].reverse().map((g) => (
                <div key={g.gameNo} className="bp2-game-item">
                  <div className="bp2-game-item-head">
                    <b>第 {g.gameNo} 局</b>
                    <span>
                      {g.winnerName} 胜{g.winnerRoleName ? `（${g.winnerRoleName}）` : ''}
                    </span>
                    <small>{fmtTime(g.savedAt)}</small>
                  </div>
                  <div className="bp2-game-item-picks">
                    {g.players.map((p) => (
                      <span key={p.seatNo} className={`bp2-game-pill ${p.isWinner ? 'is-win' : ''}`}>
                        {p.playerName}·{p.roleName} {formatBpScore(p.totalScore)}
                        {p.tributeCount > 0 ? ` (赞${p.tributeCount})` : ''}
                      </span>
                    ))}
                  </div>
                  {g.bans.length > 0 && (
                    <div className="bp2-game-item-bans">Ban：{g.bans.map((b) => b.roleName).join('、')}</div>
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
    <div className="screen g-bp bp2-shell">
      {/* ── 顶部《王者万象棋》备战席风格极简进度条 ── */}
      <header className="bp2-topbar">
        <div className="bp2-top-left">
          <button type="button" className="btn g-btn-tonal bp2-btn-sm" onClick={() => setScreen('lobby')}>
            ← 大厅
          </button>
          <button
            type="button"
            className="bp2-room-pill"
            onClick={() => void handleCopyInvite()}
            title="点击复制房间号/邀请链接"
          >
            <span className={`bp2-mode-dot ${isOnline ? 'is-online' : 'is-local'}`} />
            <strong>{activeRoomId}</strong>
            <span>{isOnline ? `联机(${bpRoom.members.filter((m) => m.connected).length}人)` : '单机全代操'}</span>
          </button>
          {!isOnline ? (
            <button type="button" className="btn g-btn-filled bp2-btn-sm" onClick={() => setRoomModalOpen(true)}>
              联机建房 / 加入
            </button>
          ) : (
            <button type="button" className="btn g-btn-tonal bp2-btn-sm" onClick={() => setRoomModalOpen(true)}>
              房间与代点设置
            </button>
          )}
        </div>

        <div className="bp2-progress-center">
          <span className="bp2-game-badge">第 {activeGameNo} 局</span>
          <span className={`bp2-phase-pill ${sim.phase}`}>{progressText}</span>
          {currentSeat ? (
            <span className="bp2-actor-pill">
              当前行动：<b>{currentSeat.name}</b>
              {sim.phase === 'ban' && ` (${sim.bannedInTurn}/${BP_BANS_PER_PLAYER})`}
              {isOnline && bpRoom.seatOwners[currentSeat.id] !== bpMyMemberId && hasProxyRights && (
                <em>可代点</em>
              )}
            </span>
          ) : (
            <span className="bp2-actor-pill is-done">{roomClosed ? '房间已结束' : 'BP 完成 · 请结算'}</span>
          )}
        </div>

        <div className="bp2-top-actions">
          <button type="button" className="roster-filter-chip" onClick={() => setSeatDrawerOpen((v) => !v)}>
            座次 ({sim.seats.length})
          </button>
          <button type="button" className="roster-filter-chip" onClick={handleUndo} disabled={!canUndo}>
            ↩ 撤回
          </button>
          {sim.phase === 'done' && !roomClosed && (
            <button type="button" className="btn g-btn-filled bp2-btn-sm" onClick={handleNextGame}>
              开启第 {activeGameNo + 1} 局
            </button>
          )}
          {isOnline && isHost && !roomClosed && (
            <button
              type="button"
              className="roster-filter-chip bp2-danger-chip"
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

      {/* ── 可折叠座次设置抽屉 ── */}
      {seatDrawerOpen && (
        <section className="bp2-seat-drawer">
          <div className="bp2-seat-drawer-head">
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
          <div className="bp2-seat-drawer-grid">
            {sim.seats.map((s, i) => (
              <div key={s.id} className="bp2-seat-edit-row">
                <span className="bp2-seat-num">{i + 1}</span>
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

      {/* ── 主工作区：中间备战席阵列池 + 右侧精简双 Tab 看板 ── */}
      <div className="bp2-workspace">
        <main className="bp2-center">
          {/* 顶部一行极简阵营筛选胶囊 + 搜索框 */}
          <div className="bp2-filter-bar">
            <div className="bp2-factions" role="tablist" aria-label="阵营筛选">
              <button
                type="button"
                className={`roster-filter-chip ${faction === 'all' ? 'is-active' : ''}`}
                onClick={() => setFaction('all')}
              >
                全部 ({SERIES_GROUPS.length})
              </button>
              {BP_FACTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`roster-filter-chip ${faction === f.id ? 'is-active' : ''}`}
                  onClick={() => setFaction(f.id)}
                >
                  {bpFactionLabel(f.id)} ({factionCounts.get(f.id) ?? 0})
                </button>
              ))}
            </div>
            <div className="bp2-search">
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

          {/* 赛后结算面板（BP 完成后浮现于备战池上方） */}
          {sim.phase === 'done' && (
            <section className="bp2-settle-card">
              <div className="bp2-settle-head">
                <h2>第 {activeGameNo} 局 · 赛后结算与致敬</h2>
                <span className="bp2-settle-tip">每收到 1 次致敬 +0.5 分，不可点自己；房主/代点可替队友点选</span>
              </div>

              <div className="bp2-winner-strip">
                <span className="bp2-settle-label">胜者：</span>
                {sim.seats.map((s, i) => {
                  const c = s.roleId ? getBpCharacter(s.roleId) : null;
                  const active = curSettlement.winnerSeatId === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={curSettlement.saved || roomClosed || !hasProxyRights}
                      className={`bp2-winner-chip ${active ? 'is-active' : ''}`}
                      onClick={() => handleSetWinner(s.id)}
                    >
                      <span>{i + 1}席 {s.name}</span>
                      {c && <small>{c.name}</small>}
                    </button>
                  );
                })}
              </div>

              <div className="bp2-tribute-grid">
                {sim.seats.map((fromSeat, i) => {
                  const chosenTo = curSettlement.tributes[fromSeat.id] ?? '';
                  const scoreInfo = seatScoresPreview[i]!;
                  const editable = !curSettlement.saved && !roomClosed && canActSeat(fromSeat.id);
                  return (
                    <div key={fromSeat.id} className="bp2-tribute-row">
                      <div className="bp2-tribute-who">
                        <span className="bp2-seat-num">{i + 1}</span>
                        <strong>{fromSeat.name}</strong>
                        <span className="bp2-tribute-score">
                          基础 {formatBpScore(scoreInfo.baseScore)} + 致敬 {formatBpScore(scoreInfo.tributeScore)} ={' '}
                          <b>{formatBpScore(scoreInfo.totalScore)}</b>
                        </span>
                      </div>
                      <div className="bp2-tribute-targets">
                        <span className="bp2-tribute-label">致敬给：</span>
                        {sim.seats
                          .filter((target) => target.id !== fromSeat.id)
                          .map((target) => (
                            <button
                              key={target.id}
                              type="button"
                              disabled={!editable}
                              className={`bp2-tribute-btn ${chosenTo === target.id ? 'is-active' : ''}`}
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

              <div className="bp2-settle-footer">
                <input
                  className="bp2-settle-input bp2-rounds-input"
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
                  className="bp2-settle-input bp2-note-input"
                  maxLength={200}
                  placeholder="本局备注（可选，例如：线下第2局）"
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
                    {curSettlement.saving ? '写入战绩中…' : `确认保存第 ${activeGameNo} 局`}
                  </button>
                ) : (
                  <div className="bp2-next-bar">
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

          {/* 中间角色阵列池（《王者万象棋》备战席紧凑卡片网格） */}
          <div className="bp2-grid">
            {filteredGroups.length === 0 && <p className="g-bp-empty">没有匹配的角色。</p>}
            {filteredGroups.map((g) => {
              const disp = matchedForm(g, kw);
              const seriesPick = bpSimSeriesPick(sim, g.seriesId);
              const pickSeat = seriesPick ? sim.seats.find((s) => s.id === seriesPick.seatId) : null;
              const isMine = !!pickSeat && pickSeat.id === currentSeat?.id;
              const actorUsed = currentSeat ? bpSimUsedCount(sim, currentSeat.id, g.seriesId) : 0;
              const limit = g.base.seriesLimit;
              const usedUp = sim.phase === 'pick' && actorUsed >= limit;
              const dispBanned = sim.bans.some((b) => b.roleId === disp.id);
              const avail = bpCharacterAvailability(sim, disp.id);
              const isBanned = dispBanned || avail.status === 'banned';
              const isPicked = !!seriesPick || avail.status === 'picked';
              const inspecting = activeSeriesId === g.seriesId;

              return (
                <button
                  key={g.seriesId}
                  type="button"
                  className={`bp2-card ${inspecting ? 'is-selected' : ''} ${isBanned ? 'is-banned' : ''} ${
                    isPicked ? 'is-picked' : ''
                  } ${usedUp && !isPicked && !isBanned ? 'is-usedup' : ''}`}
                  onClick={() => setSelectedId(disp.id)}
                  title={`${disp.name} · ${bpFactionLabel(disp.faction)}`}
                >
                  <span className={`bp2-faction-dot f-${disp.faction}`} title={bpFactionLabel(disp.faction)} />
                  {g.forms.length > 1 && <span className="bp2-forms-badge">{g.forms.length}形态</span>}
                  {actorUsed > 0 && (
                    <span className={`bp2-used-badge ${actorUsed >= limit ? 'is-full' : ''}`}>
                      {actorUsed}/{limit}
                    </span>
                  )}
                  <div className="bp2-card-avatar">
                    <RoleAvatar role={disp} size="md" />
                    {isBanned && <span className="bp2-ban-slash" aria-hidden="true" />}
                  </div>
                  <span className="bp2-card-name">{disp.name}</span>
                  {isPicked && (
                    <span className={`bp2-card-lock ${isMine ? 'is-mine' : ''}`}>
                      {pickSeat?.name ?? '已选'}
                    </span>
                  )}
                  {!isPicked && isBanned && <span className="bp2-card-ban-tag">已禁</span>}
                </button>
              );
            })}
          </div>

          {/* 底部紧凑操作确认栏（Dock） */}
          {activeChar && (
            <div className="bp2-dock">
              <div className="bp2-dock-char">
                <RoleAvatar role={activeChar} size="sm" />
                <div className="bp2-dock-meta">
                  <strong>{activeChar.name}</strong>
                  <span className={`g-bp-faction-tag f-${activeChar.faction}`}>{bpFactionLabel(activeChar.faction)}</span>
                </div>
                {activeGroup && activeGroup.forms.length > 1 && (
                  <div className="bp2-dock-forms">
                    {activeGroup.forms.map((f) => {
                      const fAvail = bpCharacterAvailability(sim, f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          className={`bp2-form-pill ${f.id === activeChar.id ? 'is-active' : ''} ${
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

              <div className="bp2-dock-act">
                {sim.phase === 'ban' && (
                  <button
                    type="button"
                    className="detail-ban-btn bp2-act-btn"
                    disabled={!!activeBanReason || !canActCurrent}
                    onClick={handleBan}
                  >
                    {!canActCurrent
                      ? `等待 ${currentSeat?.name ?? '队友'}`
                      : activeBanReason ?? `禁用【${activeChar.name}】`}
                  </button>
                )}
                {sim.phase === 'pick' && (
                  <button
                    type="button"
                    className="detail-pick-btn bp2-act-btn"
                    disabled={!!activePickReason || !canActCurrent}
                    onClick={handlePick}
                  >
                    {!canActCurrent
                      ? `等待 ${currentSeat?.name ?? '队友'}`
                      : activePickReason ?? `锁定选用【${activeChar.name}】`}
                  </button>
                )}
                {sim.phase === 'done' && (
                  <span className="bp2-dock-done">BP 已完成，请在上方结算</span>
                )}
              </div>
            </div>
          )}
        </main>

        {/* 右侧桌面端看板（手机端隐藏，改走底部紧凑抽屉） */}
        <aside className="bp2-board-desktop">{renderBoardContent()}</aside>
      </div>

      {/* 手机端底部可展开看板抽屉 */}
      <div className={`bp2-mobile-drawer ${mobileBoardOpen ? 'is-open' : ''}`}>
        <button
          type="button"
          className="bp2-mobile-drawer-handle"
          onClick={() => setMobileBoardOpen((v) => !v)}
        >
          <span>{mobileBoardOpen ? '▼ 收起看板' : '▲ 展开实时战况 & 房间总积分榜'}</span>
          <small>{activeGames.length} 局已汇总</small>
        </button>
        {mobileBoardOpen && <div className="bp2-mobile-drawer-body">{renderBoardContent()}</div>}
      </div>

      {/* 联机房间与代点权限管理弹窗 */}
      {roomModalOpen && (
        <div className="sb-modal-backdrop" role="dialog" aria-modal="true" onClick={() => setRoomModalOpen(false)}>
          <div className="sb-modal bp2-room-modal" onClick={(e) => e.stopPropagation()}>
            <header className="sb-modal-head">
              <h2>{isOnline ? `联机 BP 房间 · ${bpRoom.bpRoomId}` : '多人联机纯 BP 房间'}</h2>
              <button type="button" className="sb-modal-close" onClick={() => setRoomModalOpen(false)}>
                关闭
              </button>
            </header>

            {!isOnline ? (
              <div className="bp2-modal-body">
                <div className="bp2-modal-section">
                  <h3>创建联机房间</h3>
                  <p className="g-bp-note">将当前座次与规则带入联机房间，生成邀请链接，队友加入后可各自认领座次，房主可随时替掉线/线下队友代点。</p>
                  <button
                    type="button"
                    className="btn g-btn-filled"
                    disabled={!connected}
                    onClick={() => void handleCreateOnlineRoom()}
                  >
                    创建多人联机 BP 房间
                  </button>
                </div>
                <div className="bp2-modal-section">
                  <h3>通过房间号加入</h3>
                  <div className="bp2-join-row">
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
              <div className="bp2-modal-body">
                <div className="bp2-modal-section bp2-modal-invite">
                  <span>邀请链接：</span>
                  <button type="button" className="btn g-btn-tonal bp2-btn-sm" onClick={() => void handleCopyInvite()}>
                    复制房间链接 ({bpRoom.bpRoomId})
                  </button>
                  {isHost && (
                    <label className="bp2-proxy-toggle">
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

                <div className="bp2-modal-section">
                  <h3>房内成员与代点权限（{bpRoom.members.length} 人）</h3>
                  <div className="bp2-member-list">
                    {bpRoom.members.map((m) => {
                      const seatIdx = m.seatId ? sim.seats.findIndex((s) => s.id === m.seatId) : -1;
                      return (
                        <div key={m.id} className="bp2-member-row">
                          <span className={`bp2-dot ${m.connected ? 'is-on' : 'is-off'}`} />
                          <strong>{m.name}</strong>
                          {m.isHost && <span className="bp2-tag-host">房主</span>}
                          <span className="bp2-member-seat">
                            {seatIdx >= 0 ? `${seatIdx + 1}席 (${sim.seats[seatIdx]?.name})` : '旁观/未认领'}
                          </span>
                          {isHost && !m.isHost && (
                            <label className="bp2-proxy-inline">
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

                <div className="bp2-modal-footer">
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
