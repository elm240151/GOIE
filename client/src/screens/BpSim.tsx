// 纯 BP 模拟器 / 线下辅助器：独立于对局引擎的 Ban/Pick + 胜负录入 + 战绩统计。
// 2.0（2026-12-14）：
// - 选将台式布局：角色按「系列」分组（同系列多形态合成一个格子，显示本体），点开后在右侧详情里切换形态；
// - 右侧按钮「禁用此形态 / 锁定选用」，不再用 hover 切换详情，右侧不会抖动；
// - 全局 BP（跨连续多局）：每位玩家前八席系列整场最多用 2 次、其余系列 1 次；
//   同一局里同一系列（含所有衍生形态）只能被选一次；
// - 连续多局：保留座次与已用记录，「开始下一局」可把上一局赢家排到先手；进度与记录持久化到 localStorage。
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BP_BANS_PER_PLAYER,
  BP_FACTIONS,
  BP_MAX_SEATS,
  BP_MIN_SEATS,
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
  createBpSim,
  defaultSeatNames,
  getBpCharacter,
  getRole,
  listBpCharacters,
  type BpCharacter,
  type BpSimState,
  type RecentMatchReport,
  type RoleBpStat,
  type StatsSummaryAck,
} from '@gdys/shared';
import RoleAvatar from '../components/RoleAvatar';
import { useStore } from '../store';

const POOL = listBpCharacters();

const STORAGE_KEY = 'gdys.bpSim.v2';

interface SeriesGroup {
  seriesId: string;
  label: string;
  base: BpCharacter;
  forms: BpCharacter[];
}

/** 按系列分组（顺序沿用角色大全 JSON 的出现顺序）；同系列所有形态共享 seriesId/seriesName/seriesLimit */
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
  const hit = group.forms.find((c) =>
    `${c.name} ${c.engineName ?? ''}`.toLowerCase().includes(kw),
  );
  return hit ?? group.base;
}

interface SavedGame {
  no: number;
  roomCode: string;
  storage: 'supabase' | 'local';
  winnerSeatId: string;
  winnerName: string;
  winnerRole: string;
  picks: { seatNo: number; seatName: string; roleId: string; roleName: string }[];
  savedAt: string;
  note: string;
  rounds: number | null;
}

interface PersistedSession {
  sim: BpSimState;
  gameNo: number;
  games: SavedGame[];
}

function loadSession(myName: string): PersistedSession {
  const fresh = (): PersistedSession => {
    const names = defaultSeatNames(4);
    if (myName.trim()) names[0] = myName.trim().slice(0, 12);
    return { sim: createBpSim(names), gameNo: 1, games: [] };
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fresh();
    const data = JSON.parse(raw) as Partial<PersistedSession> | null;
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
    const rawPhase = data.sim.phase;
    const phase = rawPhase === 'pick' || rawPhase === 'done' ? rawPhase : 'ban';
    const bans = Array.isArray(data.sim.bans)
      ? data.sim.bans.filter(
          (b) => b && typeof b.roleId === 'string' && !!getBpCharacter(b.roleId) && seatIds.has(b.seatId),
        )
      : [];
    const picks = Array.isArray(data.sim.picks)
      ? data.sim.picks.filter(
          (p) => p && typeof p.roleId === 'string' && !!getBpCharacter(p.roleId) && seatIds.has(p.seatId),
        )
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
      ? data.games.filter((g) => g && typeof g.roomCode === 'string' && Array.isArray(g.picks))
      : [];
    const gameNo =
      typeof data.gameNo === 'number' && Number.isFinite(data.gameNo) && data.gameNo >= 1
        ? Math.floor(data.gameNo)
        : 1;
    return {
      sim: { seats, phase, actorIndex, bannedInTurn, bans, picks, usedBySeat, history: [] },
      gameNo,
      games,
    };
  } catch {
    return fresh();
  }
}

function sameLocalDay(iso: string, ref: Date): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === ref.getFullYear() &&
    d.getMonth() === ref.getMonth() &&
    d.getDate() === ref.getDate()
  );
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes(),
  ).padStart(2, '0')}`;
}

/** 从今日纯 BP 战绩里聚合玩家积分榜 */
function buildStandings(matches: RecentMatchReport[]) {
  const map = new Map<
    string,
    { playerName: string; games: number; wins: number; score: number }
  >();
  for (const m of matches) {
    if (m.mode !== 'bp') continue;
    for (const p of m.players) {
      const name = p.playerName || '匿名玩家';
      const cur = map.get(name) ?? { playerName: name, games: 0, wins: 0, score: 0 };
      cur.games++;
      if (p.isWinner) cur.wins++;
      cur.score += p.scoreDelta;
      map.set(name, cur);
    }
  }
  return [...map.values()]
    .map((p) => ({ ...p, winRatePct: p.games > 0 ? Math.round((p.wins / p.games) * 1000) / 10 : 0 }))
    .sort((a, b) => b.wins - a.wins || b.winRatePct - a.winRatePct || b.score - a.score);
}

export default function BpSim() {
  const setScreen = useStore((s) => s.setScreen);
  const connected = useStore((s) => s.connected);
  const myName = useStore((s) => s.playerName);
  const fetchStatsSummary = useStore((s) => s.fetchStatsSummary);
  const saveBpMatch = useStore((s) => s.saveBpMatch);
  const toast = useStore((s) => s.toast);

  const [initial] = useState<PersistedSession>(() => loadSession(myName));
  const [sim, setSim] = useState<BpSimState>(initial.sim);
  const [gameNo, setGameNo] = useState(initial.gameNo);
  const [games, setGames] = useState<SavedGame[]>(initial.games);
  const [faction, setFaction] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [winnerSeat, setWinnerSeat] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [rounds, setRounds] = useState('');
  const [saving, setSaving] = useState(false);
  const [stats, setStats] = useState<StatsSummaryAck | null>(null);

  // 持久化：随时把当前进度、局号、本场记录写回 localStorage，刷新不丢连场进度
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ sim, gameNo, games }));
    } catch {
      // 隐私模式等写不进去时忽略
    }
  }, [sim, gameNo, games]);

  const refreshStats = useCallback(async () => {
    const res = await fetchStatsSummary('all');
    if (res) setStats(res);
  }, [fetchStatsSummary]);

  useEffect(() => {
    void refreshStats();
  }, [refreshStats]);

  const currentSeat = bpSimCurrentSeat(sim);
  const canEdit = bpSimCanEditSeats(sim);
  const curStat = currentSeat
    ? stats?.players.find((p) => p.playerName === currentSeat.name)
    : undefined;

  const factionCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of SERIES_GROUPS) map.set(g.base.faction, (map.get(g.base.faction) ?? 0) + 1);
    return map;
  }, []);

  const todayMatches = useMemo(() => {
    if (!stats) return [];
    const now = new Date();
    return stats.recentMatches.filter((m) => m.mode === 'bp' && sameLocalDay(m.createdAt, now));
  }, [stats]);

  const todayStandings = useMemo(() => buildStandings(todayMatches), [todayMatches]);

  const kw = search.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    return SERIES_GROUPS.filter((g) => {
      if (faction !== 'all' && g.base.faction !== faction) return false;
      if (!kw) return true;
      return g.forms.some((c) =>
        `${c.name} ${c.engineName ?? ''} ${c.seriesName}`.toLowerCase().includes(kw),
      );
    });
  }, [faction, kw]);

  // ── 右侧详情（只由点击选择决定，不做 hover 切换，避免「边上有莫名其妙的抖动」） ──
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
  const activeBanned = !!activeRoleId && sim.bans.some((b) => b.roleId === activeRoleId);
  const activePick = activeRoleId ? sim.picks.find((p) => p.roleId === activeRoleId) : undefined;
  const activeSeatName = activePick
    ? sim.seats.find((s) => s.id === activePick.seatId)?.name ?? ''
    : '';
  const activeSeriesPick = activeSeriesId ? bpSimSeriesPick(sim, activeSeriesId) : null;
  const activeSeriesSeatName = activeSeriesPick
    ? sim.seats.find((s) => s.id === activeSeriesPick.seatId)?.name ?? ''
    : '';
  const activeUsed =
    activeSeriesId && currentSeat ? bpSimUsedCount(sim, currentSeat.id, activeSeriesId) : 0;
  const activeLimit = activeChar?.seriesLimit ?? 1;
  const activeBanReason =
    activeRoleId && sim.phase === 'ban' ? bpBanBlockReason(sim, activeRoleId) : null;
  const activePickReason =
    activeRoleId && sim.phase === 'pick' ? bpPickBlockReason(sim, activeRoleId) : null;

  const activeState = activePick
    ? { text: `已选·${activeSeatName}`, cls: 'is-taken' }
    : activeBanned
      ? { text: '已禁用', cls: 'is-taken' }
      : activeSeriesPick
        ? { text: `系列已选·${activeSeriesSeatName}`, cls: 'is-taken' }
        : sim.phase === 'pick' && activeUsed >= activeLimit
          ? { text: `本场已用 ${activeUsed}/${activeLimit}`, cls: 'is-taken' }
          : { text: '可选', cls: 'is-avail' };

  const handleBan = () => {
    if (!activeChar) return;
    const res = bpSimBan(sim, activeChar.id);
    if (!res.ok) {
      toast('error', res.reason);
      return;
    }
    setSim(res.state);
  };

  const handlePick = () => {
    if (!activeChar) return;
    const res = bpSimPick(sim, activeChar.id);
    if (!res.ok) {
      toast('error', res.reason);
      return;
    }
    setSim(res.state);
  };

  const handleUndo = () => {
    if (sim.history.length === 0) return;
    setSim(bpSimUndo(sim));
  };

  const savedGameNos = useMemo(() => new Set(games.map((g) => g.no)), [games]);
  const savedRecord = games.find((g) => g.no === gameNo);
  const alreadySaved = !!savedRecord;

  const handleNextGame = () => {
    if (sim.phase !== 'done') {
      toast('info', '本局 BP 完成后才能开始下一局');
      return;
    }
    if (!alreadySaved) {
      const ok = window.confirm(
        `第 ${gameNo} 局结果还没保存战绩，开始下一局后不能再补存本局战绩。继续吗？`,
      );
      if (!ok) return;
    }
    const winnerId = winnerSeat ? sim.seats[winnerSeat - 1]?.id ?? null : null;
    setSim(bpSimNextGame(sim, winnerId));
    setGameNo((n) => n + 1);
    setWinnerSeat(null);
    setNote('');
    setRounds('');
    setSelectedId(null);
    toast('info', winnerId ? '已把上一局赢家排到先手，继续下一局' : '开始下一局（座次不变）');
  };

  const handleResetSeries = () => {
    if (!window.confirm('重置本场：清空已用系列与全部本场记录，重新从第 1 局开始。确定吗？')) {
      return;
    }
    const names = sim.seats.map((s) => s.name);
    setSim(createBpSim(names.length >= BP_MIN_SEATS ? names : defaultSeatNames(4)));
    setGameNo(1);
    setGames([]);
    setWinnerSeat(null);
    setNote('');
    setRounds('');
    setSelectedId(null);
    toast('info', '已重置本场');
  };

  const handleShuffle = () => {
    if (!canEdit) {
      toast('info', 'BP 开始后不能随机座次');
      return;
    }
    setSim(bpSimShuffleSeats(sim, Math.random));
  };

  const handleRename = (index: number, value: string) => {
    const names = sim.seats.map((s, i) => (i === index ? value : s.name));
    setSim((prev) => bpSimRenameSeats(prev, names));
  };

  const handleMove = (from: number, to: number) => {
    if (!canEdit) {
      toast('info', 'BP 开始后不能调整座次顺序');
      return;
    }
    setSim(bpSimMoveSeat(sim, from, to));
  };

  const handleSeatCount = (delta: number) => {
    if (!canEdit) {
      toast('info', 'BP 开始后不能增减座位');
      return;
    }
    const names = sim.seats.map((s) => s.name);
    const next = delta > 0 ? [...names, `玩家 ${names.length + 1}`] : names.slice(0, -1);
    if (next.length < BP_MIN_SEATS || next.length > BP_MAX_SEATS) return;
    setSim(bpSimSetSeats(sim, next));
  };

  const canSave =
    sim.phase === 'done' && winnerSeat !== null && !saving && !alreadySaved && sim.seats.every((s) => !!s.roleId);

  const handleSave = async () => {
    if (!canSave || winnerSeat === null) return;
    setSaving(true);
    const roundsNum = rounds.trim() ? Number(rounds.trim()) : undefined;
    const payload = {
      players: sim.seats.map((s, i) => ({
        seat: i + 1,
        playerName: s.name,
        roleId: s.roleId ?? '',
      })),
      bans: sim.bans.map((b) => ({
        roleId: b.roleId,
        seat: Number(b.seatId.replace('seat-', '')),
        banOrder: b.order,
      })),
      winnerSeat,
      ...(roundsNum && Number.isFinite(roundsNum) && roundsNum > 0 ? { rounds: roundsNum } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    const res = await saveBpMatch(payload);
    setSaving(false);
    if (!res) return;
    toast(
      'info',
      res.storage === 'supabase'
        ? `已保存到云端战绩（${res.roomCode}）`
        : `已保存到本地战绩（${res.roomCode}，云端未配置）`,
    );
    const winner = sim.seats[winnerSeat - 1];
    const winnerChar = winner?.roleId ? getBpCharacter(winner.roleId) : undefined;
    setGames((list) => [
      {
        no: gameNo,
        roomCode: res.roomCode,
        storage: res.storage,
        winnerSeatId: winner?.id ?? '',
        winnerName: winner?.name ?? '',
        winnerRole: winnerChar?.name ?? '',
        picks: sim.seats.map((s, i) => {
          const c = s.roleId ? getBpCharacter(s.roleId) : undefined;
          return { seatNo: i + 1, seatName: s.name, roleId: s.roleId ?? '', roleName: c?.name ?? '' };
        }),
        savedAt: res.savedAt,
        note: note.trim(),
        rounds: roundsNum && Number.isFinite(roundsNum) ? roundsNum : null,
      },
      ...list.slice(0, 19),
    ]);
    void refreshStats();
  };

  const bpHint =
    sim.phase === 'ban'
      ? `禁用阶段：每人禁 ${BP_BANS_PER_PLAYER} 个（按座次顺序）`
      : sim.phase === 'pick'
        ? '选人阶段：每人选 1 个（按座次顺序）'
        : 'BP 已完成，请录入本局结果';

  const seriesPickedCount = sim.picks.length;

  return (
    <div className="screen g-bp">
      <header className="g-bp-head">
        <button type="button" className="btn g-btn-tonal g-bp-back" onClick={() => setScreen('lobby')}>
          ← 返回大厅
        </button>
        <div className="g-bp-title-wrap">
          <h1>纯 BP 模拟器</h1>
          <span>
            线下 / 语音开黑辅助 · 不进入对局引擎 · 第 {gameNo} 局 · 本局已选 {seriesPickedCount}/{sim.seats.length}
          </span>
        </div>
        <div className="g-bp-head-actions">
          <button
            type="button"
            className="btn g-btn-filled"
            onClick={handleNextGame}
            disabled={sim.phase !== 'done'}
            title={sim.phase === 'done' ? '保留座次与已用系列，开始下一局' : '本局 BP 完成后才能开始下一局'}
          >
            开始下一局
          </button>
          <button type="button" className="btn g-btn-tonal" onClick={handleResetSeries} title="清空已用系列与本场所有记录">
            重置本场
          </button>
        </div>
      </header>
      {!connected && (
        <div className="g-bp-offline">未连接到服务器：保存战绩需要先连接成功并刷新页面（BP 进度仍保存在本机）。</div>
      )}
      <div className="g-bp-layout">
        <main className="g-bp-main">
          <section className="g-bp-card">
            <div className="g-bp-card-head">
              <h2>座次设置</h2>
              <div className="g-bp-seat-tools">
                <button
                  type="button"
                  className="roster-filter-chip"
                  onClick={() => handleSeatCount(-1)}
                  disabled={!canEdit || sim.seats.length <= BP_MIN_SEATS}
                >
                  − 减少座位
                </button>
                <button
                  type="button"
                  className="roster-filter-chip"
                  onClick={() => handleSeatCount(1)}
                  disabled={!canEdit || sim.seats.length >= BP_MAX_SEATS}
                >
                  + 增加座位
                </button>
                <button type="button" className="roster-filter-chip" onClick={handleShuffle} disabled={!canEdit}>
                  🎲 随机座次
                </button>
              </div>
            </div>
            <div className="g-bp-seats">
              {sim.seats.map((seat, i) => (
                <div key={seat.id} className={`g-bp-seat ${currentSeat?.id === seat.id ? 'is-current' : ''}`}>
                  <span className="g-bp-seat-no">{i + 1}</span>
                  <input
                    className="g-bp-seat-name"
                    value={seat.name}
                    maxLength={12}
                    onChange={(e) => handleRename(i, e.target.value)}
                    aria-label={`第 ${i + 1} 席昵称`}
                  />
                  <span className="g-bp-seat-order-tag">{i === 0 ? '先手' : '后手'}</span>
                  <div className="g-bp-seat-btns">
                    <button
                      type="button"
                      title="上移"
                      disabled={!canEdit || i === 0}
                      onClick={() => handleMove(i, i - 1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      title="下移"
                      disabled={!canEdit || i === sim.seats.length - 1}
                      onClick={() => handleMove(i, i + 1)}
                    >
                      ↓
                    </button>
                  </div>
                </div>
              ))}
            </div>
            {!canEdit && <p className="g-bp-note">已开始 Ban/Pick：座次顺序与人数已锁定（昵称仍可修改）。</p>}
          </section>

          <section className="g-bp-card">
            <div className="g-bp-card-head">
              <h2>BP 进度</h2>
              <div className="g-bp-progress-tools">
                <span className={`g-bp-phase ${sim.phase}`}>{bpHint}</span>
                <button
                  type="button"
                  className="roster-filter-chip"
                  onClick={handleUndo}
                  disabled={sim.history.length === 0}
                >
                  ↩ 撤回上一步
                </button>
              </div>
            </div>
            {currentSeat ? (
              <div className="g-bp-actor">
                当前行动：<strong>{currentSeat.name}</strong>（第 {sim.actorIndex + 1} 席，
                {sim.phase === 'ban'
                  ? `本次已禁 ${sim.bannedInTurn}/${BP_BANS_PER_PLAYER}`
                  : '选人'}
                ）
                {curStat && (
                  <span className="g-bp-actor-stat">
                    历史 {curStat.totalGames} 局 · 胜率 {curStat.winRatePct}%
                  </span>
                )}
              </div>
            ) : (
              <div className="g-bp-actor">全员已完成 BP。</div>
            )}
            <div className="g-bp-lists">
              <div className="g-bp-list-col">
                <h3>已 Ban（{sim.bans.length}）</h3>
                {sim.bans.length === 0 ? (
                  <span className="g-bp-empty">暂无</span>
                ) : (
                  <div className="g-bp-chip-row">
                    {sim.bans.map((b) => {
                      const c = getBpCharacter(b.roleId);
                      const seat = sim.seats.find((s) => s.id === b.seatId);
                      return (
                        <span key={`${b.roleId}-${b.order}`} className="g-bp-ban-chip">
                          #{b.order} {c?.name ?? b.roleId}
                          <small>{seat?.name ?? b.seatId}</small>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="g-bp-list-col">
                <h3>已 Pick（{sim.picks.length}）</h3>
                {sim.picks.length === 0 ? (
                  <span className="g-bp-empty">暂无</span>
                ) : (
                  <div className="g-bp-chip-row">
                    {sim.picks.map((p) => {
                      const c = getBpCharacter(p.roleId);
                      const seat = sim.seats.find((s) => s.id === p.seatId);
                      return (
                        <span key={`${p.roleId}-${p.order}`} className="g-bp-pick-chip">
                          #{p.order} {c?.name ?? p.roleId}
                          <small>{seat?.name ?? p.seatId}</small>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="g-bp-card">
            <div className="g-bp-card-head">
              <h2>本场已用系列（全局 BP）</h2>
              <span className="g-bp-note">每位玩家：前八席系列整场最多 2 次、其余系列 1 次；同局同系列只能选一次</span>
            </div>
            <div className="g-bp-used-grid">
              {sim.seats.map((s, i) => {
                const counts = Object.entries(sim.usedBySeat[s.id] ?? {});
                return (
                  <div key={s.id} className="g-bp-used-row">
                    <span className="g-bp-seat-no">{i + 1}</span>
                    <strong>{s.name}</strong>
                    <span className="g-bp-used-chips">
                      {counts.length === 0 ? (
                        <span className="g-bp-empty">尚未使用</span>
                      ) : (
                        counts.map(([seriesId, count]) => {
                          const g = SERIES_BY_ID.get(seriesId);
                          const limit = g?.base.seriesLimit ?? 1;
                          const full = count >= limit;
                          return (
                            <span
                              key={seriesId}
                              className={`g-bp-used-chip ${full ? 'is-full' : ''}`}
                              title={`${g?.label ?? seriesId}：本场已用 ${count}/${limit} 次`}
                            >
                              {g?.label ?? seriesId} {count}/{limit}
                            </span>
                          );
                        })
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="g-bp-card g-bp-roster-card">
            <div className="roster-split g-bp-roster-split">
              <section className="roster-left">
                <div className="roster-toolbar">
                  <div className="roster-toolbar-left">
                    <h2>角色池</h2>
                    <span className="roster-count">
                      {filteredGroups.length} 系列 / {POOL.length} 形态
                    </span>
                  </div>
                  <div className="roster-toolbar-right">
                    <div className="roster-search">
                      <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="搜索角色名 / 系列名…"
                        aria-label="搜索角色"
                      />
                      {search && (
                        <button
                          type="button"
                          className="roster-search-clear"
                          onClick={() => setSearch('')}
                          aria-label="清空搜索"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <div className="roster-filter-bar g-bp-factions" role="tablist" aria-label="阵营筛选">
                  <button
                    type="button"
                    className={`roster-filter-chip ${faction === 'all' ? 'is-active' : ''}`}
                    onClick={() => setFaction('all')}
                  >
                    全部（{SERIES_GROUPS.length}）
                  </button>
                  {BP_FACTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`roster-filter-chip ${faction === f.id ? 'is-active' : ''}`}
                      onClick={() => setFaction(f.id)}
                    >
                      {bpFactionLabel(f.id)}（{factionCounts.get(f.id) ?? 0}）
                    </button>
                  ))}
                </div>
                <div className="roster-grid g-bp-roster-grid">
                  {filteredGroups.length === 0 && <p className="g-bp-empty">没有匹配的角色。</p>}
                  {filteredGroups.map((g) => {
                    const disp = matchedForm(g, kw);
                    const seriesPick = bpSimSeriesPick(sim, g.seriesId);
                    const pickSeat = seriesPick
                      ? sim.seats.find((s) => s.id === seriesPick.seatId)
                      : null;
                    const isMine = !!pickSeat && pickSeat.id === currentSeat?.id;
                    const actorUsed = currentSeat
                      ? bpSimUsedCount(sim, currentSeat.id, g.seriesId)
                      : 0;
                    const limit = g.base.seriesLimit;
                    const usedUp = sim.phase === 'pick' && actorUsed >= limit;
                    const dispBanned = sim.bans.some((b) => b.roleId === disp.id);
                    const avail = bpCharacterAvailability(sim, disp.id);
                    const taken = avail.status === 'banned' || avail.status === 'picked' || !!seriesPick || usedUp;
                    const inspecting = activeSeriesId === g.seriesId;
                    const tag = seriesPick
                      ? { text: isMine ? '已选·我' : pickSeat?.name ?? '已选', cls: isMine ? 'is-mine' : 'is-taken' }
                      : dispBanned
                        ? { text: '已禁', cls: 'is-banned' }
                        : usedUp
                          ? { text: '本场用尽', cls: 'is-used' }
                          : null;
                    return (
                      <button
                        key={g.seriesId}
                        type="button"
                        className={`roster-tile ${taken ? 'is-taken' : ''} ${inspecting ? 'is-inspecting' : ''}`}
                        title={`${disp.name} · ${bpFactionLabel(disp.faction)}${
                          g.forms.length > 1 ? ` · 本系列含 ${g.forms.length} 个形态（选中后在右侧切换）` : ''
                        }`}
                        onClick={() => setSelectedId(disp.id)}
                      >
                        {g.forms.length > 1 && (
                          <span className="roster-tile-forms">{g.forms.length} 形态</span>
                        )}
                        <RoleAvatar role={disp} size="md" />
                        <span className="roster-tile-name">{disp.name}</span>
                        {actorUsed > 0 && (
                          <span className="g-bp-tile-sub">
                            本场 {actorUsed}/{limit}
                          </span>
                        )}
                        {tag && <span className={`roster-tile-tag ${tag.cls}`}>{tag.text}</span>}
                      </button>
                    );
                  })}
                </div>
              </section>

              <aside className="roster-detail g-bp-detail-panel">
                {activeChar ? (
                  <>
                    <div className="detail-banner">
                      <div className="detail-banner-meta">
                        <div className="detail-meta-left">
                          <span className={`g-bp-faction-tag f-${activeChar.faction}`}>
                            {bpFactionLabel(activeChar.faction)}
                          </span>
                          {activeChar.engine === false && (
                            <span className="detail-gender-tag">未上线新角色</span>
                          )}
                          {activeChar.engineName && activeChar.engineName !== activeChar.name && (
                            <span className="detail-gender-tag">正式名：{activeChar.engineName}</span>
                          )}
                        </div>
                        <span className={`detail-state ${activeState.cls}`}>{activeState.text}</span>
                      </div>
                      <div className="detail-portrait-wrap">
                        <RoleAvatar role={activeChar} size="lg" />
                        <h3 className="detail-name">{activeChar.name}</h3>
                      </div>
                      {activeGroup && activeGroup.forms.length > 1 && (
                        <div className="detail-forms-switch" role="tablist" aria-label="切换该系列的形态">
                          {activeGroup.forms.map((f) => {
                            const fAvail = bpCharacterAvailability(sim, f.id);
                            const fTaken = fAvail.status !== 'available';
                            return (
                              <button
                                key={f.id}
                                type="button"
                                role="tab"
                                aria-selected={f.id === activeChar.id}
                                className={`detail-form-tab ${f.id === activeChar.id ? 'is-active' : ''} ${
                                  fTaken ? 'is-taken' : ''
                                }`}
                                title={fTaken ? fAvail.reason ?? '不可选' : f.name}
                                onClick={() => setSelectedId(f.id)}
                              >
                                {f.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div className="detail-skills">
                      {activeRole ? (
                        activeRole.skills.map((sk) => (
                          <div key={sk.id} className="detail-skill-item">
                            <div className="detail-skill-head">
                              <span className="detail-skill-name">【{sk.name}】</span>
                              {sk.locked && <em className="detail-skill-type is-locked">锁定技</em>}
                            </div>
                            <p className="detail-skill-desc">{sk.description}</p>
                          </div>
                        ))
                      ) : (
                        <p className="detail-empty">该角色尚未上线引擎，暂无技能描述。</p>
                      )}
                    </div>
                    <div className="g-bp-detail-extra">
                      <div className="g-bp-detail-stats">
                        <span>系列：{activeChar.seriesName}</span>
                        <span>
                          本场已用：{currentSeat?.name ?? '—'} {activeUsed}/{activeLimit} 次
                        </span>
                        {activeStat && (
                          <>
                            <span>
                              出场 <b>{activeStat.picks}</b>
                            </span>
                            <span>
                              胜率 <b>{activeStat.winRatePct}%</b>
                            </span>
                          </>
                        )}
                      </div>
                      {currentSeat && curStat && (
                        <div className="g-bp-detail-stats g-bp-detail-player">
                          <span>
                            当前行动 <b>{currentSeat.name}</b>：历史 {curStat.totalGames} 局 · 胜场{' '}
                            {curStat.wins} · 胜率 {curStat.winRatePct}%
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="detail-actions">
                      {sim.phase === 'done' && (
                        <button type="button" className="btn detail-ready-btn" disabled>
                          本局 BP 已结束
                        </button>
                      )}
                      {sim.phase === 'ban' && (
                        <>
                          <button
                            type="button"
                            className="detail-ban-btn"
                            disabled={!!activeBanReason}
                            onClick={handleBan}
                          >
                            {activeBanReason ? '无法禁用' : `禁用【${activeChar.name}】`}
                          </button>
                          {activeBanReason && <p className="g-bp-detail-hint">{activeBanReason}</p>}
                        </>
                      )}
                      {sim.phase === 'pick' && (
                        <>
                          <button
                            type="button"
                            className="detail-pick-btn"
                            disabled={!!activePickReason}
                            onClick={handlePick}
                          >
                            {activePickReason ? '无法选用' : `锁定选用【${activeChar.name}】`}
                          </button>
                          {activePickReason && <p className="g-bp-detail-hint">{activePickReason}</p>}
                        </>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="detail-empty">点左侧角色查看技能并切换形态。</p>
                )}
              </aside>
            </div>
          </section>

          {sim.phase === 'done' && (
            <section className="g-bp-card g-bp-result">
              <h2>录入本局结果</h2>
              <div className="g-bp-winner-row">
                <span className="g-bp-label">获胜座次：</span>
                {sim.seats.map((s, i) => {
                  const c = s.roleId ? getBpCharacter(s.roleId) : undefined;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={`g-bp-winner-btn ${winnerSeat === i + 1 ? 'is-active' : ''}`}
                      onClick={() => setWinnerSeat(i + 1)}
                    >
                      {i + 1} 席 · {s.name}
                      {c ? `（${c.name}）` : ''}
                    </button>
                  );
                })}
              </div>
              <div className="g-bp-result-fields">
                <label className="g-field">
                  <span>本局回合数（可选）</span>
                  <input
                    type="number"
                    min={1}
                    value={rounds}
                    onChange={(e) => setRounds(e.target.value)}
                    placeholder="例如 6"
                  />
                </label>
                <label className="g-field g-bp-note-field">
                  <span>本局备注（可选）</span>
                  <input
                    value={note}
                    maxLength={200}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="例如：线下语音局 / 某技能很关键"
                  />
                </label>
              </div>
              {alreadySaved ? (
                <p className="g-bp-note">
                  第 {gameNo} 局已保存战绩（房间 {savedRecord?.roomCode}）。可以直接点右上角「开始下一局」。
                </p>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn g-btn-filled"
                    disabled={!canSave}
                    onClick={() => void handleSave()}
                  >
                    {saving ? '保存中…' : `保存第 ${gameNo} 局结果`}
                  </button>
                  {winnerSeat === null && <p className="g-bp-note">请先选择获胜座次；不保存也可以直接开始下一局。</p>}
                </>
              )}
            </section>
          )}
        </main>

        <aside className="g-bp-side">
          <section className="g-bp-card">
            <h2>本场实时对阵总览</h2>
            <div className="g-bp-overview">
              {sim.seats.map((s, i) => {
                const c = s.roleId ? getBpCharacter(s.roleId) : undefined;
                const seatBans = sim.bans.filter((b) => b.seatId === s.id);
                const pStat = stats?.players.find((p) => p.playerName === s.name);
                return (
                  <div key={s.id} className="g-bp-overview-row">
                    <div className="g-bp-overview-main">
                      <span className="g-bp-seat-no">{i + 1}</span>
                      <strong>{s.name}</strong>
                      <span className={`g-bp-faction-tag f-${c?.faction ?? 'none'}`}>
                        {c ? bpFactionLabel(c.faction) : '未选'}
                      </span>
                      {pStat && (
                        <span className="g-bp-mini-stat" title="该玩家历史胜率（全部模式）">
                          历史胜率 {pStat.winRatePct}%
                        </span>
                      )}
                    </div>
                    <div className="g-bp-overview-sub">
                      <span>
                        选人：{c ? `${c.name}` : '—'}
                        {c && c.engine === false ? '（新）' : ''}
                      </span>
                      <span>
                        Ban：
                        {seatBans.length > 0
                          ? seatBans
                              .map((b) => getBpCharacter(b.roleId)?.name ?? b.roleId)
                              .join('、')
                          : '—'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            <h3>各阵营选人状态</h3>
            <div className="g-bp-faction-status">
              {BP_FACTIONS.map((f) => {
                let picked = 0;
                let banned = 0;
                for (const p of sim.picks) {
                  if (getBpCharacter(p.roleId)?.faction === f.id) picked++;
                }
                for (const b of sim.bans) {
                  if (getBpCharacter(b.roleId)?.faction === f.id) banned++;
                }
                return (
                  <div key={f.id} className="g-bp-faction-status-row">
                    <span className={`g-bp-faction-tag f-${f.id}`}>{bpFactionLabel(f.id)}</span>
                    <span>已选 {picked}</span>
                    <span>已禁 {banned}</span>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="g-bp-card">
            <h2>今日 BP 积分榜</h2>
            {todayStandings.length === 0 ? (
              <p className="g-bp-empty">今天还没有纯 BP 战绩，录入后会自动刷新。</p>
            ) : (
              <div className="g-bp-standings">
                {todayStandings.map((p, i) => (
                  <div key={p.playerName} className="g-bp-standings-row">
                    <span className="g-bp-rank">{i + 1}</span>
                    <strong>{p.playerName}</strong>
                    <span>{p.games} 局</span>
                    <span>{p.wins} 胜</span>
                    <span>积分 {p.score > 0 ? `+${p.score}` : p.score}</span>
                    <span>{p.winRatePct}%</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {games.length > 0 && (
            <section className="g-bp-card">
              <h2>本场记录（{games.length} 局）</h2>
              <div className="g-bp-saved-list">
                {games.map((g) => (
                  <div key={`${g.no}-${g.roomCode}`} className="g-bp-saved-row">
                    <span className="g-bp-saved-no">#{g.no}</span>
                    <span>
                      {g.winnerName} 胜{g.winnerRole ? `（${g.winnerRole}）` : ''}
                    </span>
                    <span className="g-bp-saved-tag">
                      {g.storage === 'supabase' ? '云端' : '本地'}
                    </span>
                    <span>{g.roomCode}</span>
                    {g.rounds && <span>{g.rounds} 回合</span>}
                    <span>{fmtTime(g.savedAt)}</span>
                    {g.note && <span className="g-bp-saved-note">{g.note}</span>}
                    <span className="g-bp-saved-picks">
                      {g.picks.map((p) => `${p.seatName}：${p.roleName}`).join(' · ')}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
