// 首页「历史战绩与角色统计」入口弹窗：支持全部/仅比赛筛选、角色BP榜、玩家榜、近期战报与 Excel CSV 导出。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAnimatedOpen } from '../hooks/useAnimatedOpen';
import { bpFactionLabel, formatBpScore, type StatsModeFilter, type StatsSummaryAck } from '@gdys/shared';
import { useStore } from '../store';
import { copyBpRoomSummary, downloadCsvFile, exportBpRoomCsv } from '../utils/bpExport';
import { recomputeStatsExcluding } from '../utils/statsFilter';

const LS_EXCLUDED_KEY = 'gdys.stats.excludedIds';

function loadExcludedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(LS_EXCLUDED_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

interface Props {
  open: boolean;
  onClose: () => void;
}

type StatsTab = 'roles' | 'players' | 'matches' | 'bpRooms';

const FACTION_LABEL: Record<string, string> = {
  top8: '前八席',
  teachers: '教谕院',
  stars: '群星署',
  unknown: '—',
};

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function StatsModal({ open, onClose }: Props) {
  const authProfile = useStore((s) => s.authProfile);
  const fetchStatsSummary = useStore((s) => s.fetchStatsSummary);
  const deleteStatsMatches = useStore((s) => s.deleteStatsMatches);
  const toast = useStore((s) => s.toast);
  const [mode, setMode] = useState<StatsModeFilter>('all');
  const [tab, setTab] = useState<StatsTab>('roles');
  const [expandedRoomId, setExpandedRoomId] = useState<string | null>(null);
  const [rawData, setRawData] = useState<StatsSummaryAck | null>(null);
  const [excludedIds, setExcludedIds] = useState<string[]>(() => loadExcludedIds());
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { mounted, closing } = useAnimatedOpen(open, 220);

  const reload = useCallback(async () => {
    setLoading(true);
    const res = await fetchStatsSummary(mode);
    setRawData(res);
    setLoading(false);
  }, [fetchStatsSummary, mode]);

  useEffect(() => {
    if (!open) return;
    void reload();
  }, [open, reload]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_EXCLUDED_KEY, JSON.stringify(excludedIds));
    } catch {
      /* 忽略写存储失败 */
    }
  }, [excludedIds]);

  const excludedSet = useMemo(() => new Set(excludedIds), [excludedIds]);

  const data = useMemo(
    () => (rawData ? recomputeStatsExcluding(rawData, excludedSet) : null),
    [rawData, excludedSet],
  );

  // 当前模式下实际被剔除的数量（用于顶部提示与批量清理）
  const activeExcludedInRaw = useMemo(() => {
    if (!rawData) return [];
    return rawData.recentMatches.filter((m) => excludedSet.has(m.id)).map((m) => m.id);
  }, [rawData, excludedSet]);

  const toggleMatchValid = (matchId: string) => {
    setExcludedIds((prev) =>
      prev.includes(matchId) ? prev.filter((id) => id !== matchId) : [...prev, matchId],
    );
  };

  const toggleRoomValid = (gameIds: string[]) => {
    const allExcluded = gameIds.length > 0 && gameIds.every((id) => excludedSet.has(id));
    setExcludedIds((prev) => {
      if (allExcluded) return prev.filter((id) => !gameIds.includes(id));
      const next = new Set(prev);
      for (const id of gameIds) next.add(id);
      return [...next];
    });
  };

  const handleDeleteMatch = async (matchId: string) => {
    if (deleting) return;
    if (!window.confirm('确认永久删除这一局战绩？（云端与本地均会删除，不可恢复）')) return;
    setDeleting(true);
    const cnt = await deleteStatsMatches({ matchIds: [matchId] });
    setDeleting(false);
    if (cnt !== null) {
      setExcludedIds((prev) => prev.filter((id) => id !== matchId));
      toast('info', '已删除该局战绩');
      await reload();
    }
  };

  const handleDeleteRoom = async (bpRoomId: string, gameIds: string[]) => {
    if (deleting) return;
    if (!window.confirm(`确认永久删除房间 ${bpRoomId} 的全部 ${gameIds.length} 局战绩？（不可恢复）`)) return;
    setDeleting(true);
    const cnt = await deleteStatsMatches({ bpRoomId });
    setDeleting(false);
    if (cnt !== null) {
      setExcludedIds((prev) => prev.filter((id) => !gameIds.includes(id)));
      toast('info', `已删除房间 ${bpRoomId} 的战绩`);
      await reload();
    }
  };

  const handlePurgeExcluded = async () => {
    if (deleting || activeExcludedInRaw.length === 0) return;
    if (
      !window.confirm(
        `确认永久删除当前已剔除的 ${activeExcludedInRaw.length} 场测试战绩？（不可恢复）`,
      )
    ) {
      return;
    }
    setDeleting(true);
    const cnt = await deleteStatsMatches({ matchIds: activeExcludedInRaw });
    setDeleting(false);
    if (cnt !== null) {
      const removed = new Set(activeExcludedInRaw);
      setExcludedIds((prev) => prev.filter((id) => !removed.has(id)));
      toast('info', `已永久删除 ${cnt} 场战绩`);
      await reload();
    }
  };

  const sortedRoles = useMemo(() => {
    if (!data) return [];
    return [...data.roles].sort((a, b) =>
      mode === 'match' || mode === 'bp'
        ? b.bpPresencePct - a.bpPresencePct || b.banCount - a.banCount || b.winRatePct - a.winRatePct
        : b.picks - a.picks || b.winRatePct - a.winRatePct || b.banCount - a.banCount,
    );
  }, [data, mode]);
  const modeTag = (mode: string) => (mode === 'match' ? '比赛模式' : mode === 'bp' ? '纯 BP 模式' : '普通模式');
  const filterTag = (m: StatsModeFilter) => (m === 'match' ? '比赛模式' : m === 'bp' ? '纯BP模式' : '全部模式');

  if (!mounted) return null;

  const exportRoleCsv = () => {
    if (!data) return;
    const tag = filterTag(mode);
    downloadCsvFile(
      `干瞪眼_角色BP统计_${tag}.csv`,
      ['角色ID', '角色名', '阵营', '总出场', '总胜场', '胜率(%)', '比赛出场', '比赛胜场', '比赛被Ban次数', '被Ban率(%)', 'BP参与率(%)'],
      sortedRoles.map((r) => [
        r.roleId,
        r.roleName,
        FACTION_LABEL[r.faction] ?? bpFactionLabel(r.faction),
        r.picks,
        r.wins,
        r.winRatePct,
        r.matchPicks,
        r.matchWins,
        r.banCount,
        r.banRatePct,
        r.bpPresencePct,
      ]),
    );
  };

  const exportMatchesCsv = () => {
    if (!data) return;
    const tag = filterTag(mode);
    downloadCsvFile(
      `干瞪眼_对战明细_${tag}.csv`,
      ['时间', '房间号', '局号', '模式', '总回合', '时长(秒)', '胜者', '胜者角色', '对局Players明细', '比赛Ban位明细'],
      data.recentMatches.map((m) => [
        formatTime(m.createdAt),
        m.bpRoomId ?? m.roomCode,
        m.gameNo ? `第${m.gameNo}局` : '—',
        modeTag(m.mode),
        m.totalRounds,
        m.durationSeconds,
        m.winnerName ?? '流局',
        m.winnerRoleName ?? '—',
        m.players
          .map(
            (p) =>
              `${p.playerName}(${p.roleName}${p.pickOrder ? `#${p.pickOrder}` : ''}:${formatBpScore(p.scoreDelta)}${
                p.tributeCount ? `·赞${p.tributeCount}` : ''
              })`,
          )
          .join(' | '),
        m.bans.map((b) => `#${b.banOrder} ${b.roleName}(${b.bannedByName})`).join(' | '),
      ]),
    );
  };

  return (
    <div className={`sb-modal-backdrop overlay-in ${closing ? 'overlay-closing' : ''}`} role="dialog" aria-modal="true" onClick={onClose}>
      <div className={`sb-modal modal-in stats-modal ${closing ? 'modal-closing' : ''}`} onClick={(e) => e.stopPropagation()}>
        <header className="sb-modal-head stats-modal-head">
          <div className="sb-modal-title-wrap">
            <h2>历史战绩与角色统计</h2>
            <span className={`stats-source-pill ${data?.source === 'supabase' ? 'is-cloud' : 'is-local'}`}>
              {data?.source === 'supabase' ? 'Supabase 云端' : '本地战绩'}
            </span>
            {authProfile && (
              <span className={`stats-source-pill ${authProfile.isAdmin ? 'is-admin-scope' : 'is-self-scope'}`}>
                {authProfile.isAdmin ? '管理员视图 · 全服战绩' : `仅本人对局 (${authProfile.playerId})`}
              </span>
            )}
            {data && (
              <span className="stats-summary-count">
                共 {data.totalMatches} 局（比赛 {data.matchModeTotal} 局
                {data.bpModeTotal ? ` · 纯BP ${data.bpModeTotal} 局` : ''}）
              </span>
            )}
          </div>
          <div className="sb-modal-actions">
            <button type="button" className="sb-modal-close" onClick={onClose}>
              关闭
            </button>
          </div>
        </header>

        <div className="stats-toolbar">
          <div className="stats-filter-group" role="tablist" aria-label="模式筛选">
            <button
              type="button"
              className={`roster-filter-chip ${mode === 'all' ? 'is-active' : ''}`}
              onClick={() => setMode('all')}
            >
              全部模式
            </button>
            <button
              type="button"
              className={`roster-filter-chip ${mode === 'match' ? 'is-active' : ''}`}
              onClick={() => setMode('match')}
            >
              仅比赛模式
            </button>
            <button
              type="button"
              className={`roster-filter-chip ${mode === 'bp' ? 'is-active' : ''}`}
              onClick={() => setMode('bp')}
            >
              仅纯 BP 模式
            </button>
          </div>

          <div className="stats-tabs" role="tablist">
            <button
              type="button"
              className={`stats-tab-btn ${tab === 'roles' ? 'is-active' : ''}`}
              onClick={() => setTab('roles')}
            >
              角色强度与 BP 榜
            </button>
            <button
              type="button"
              className={`stats-tab-btn ${tab === 'players' ? 'is-active' : ''}`}
              onClick={() => setTab('players')}
            >
              玩家战绩榜
            </button>
            <button
              type="button"
              className={`stats-tab-btn ${tab === 'matches' ? 'is-active' : ''}`}
              onClick={() => setTab('matches')}
            >
              近期对局战报
            </button>
            <button
              type="button"
              className={`stats-tab-btn ${tab === 'bpRooms' ? 'is-active' : ''}`}
              onClick={() => setTab('bpRooms')}
            >
              房间整场战报
            </button>
          </div>

          <div className="stats-export-group">
            <button type="button" className="stats-export-btn" disabled={!data || loading} onClick={exportRoleCsv}>
              导出角色 BP 统计 CSV
            </button>
            <button type="button" className="stats-export-btn" disabled={!data || loading} onClick={exportMatchesCsv}>
              导出对战明细 CSV
            </button>
          </div>
        </div>

        {rawData && (
          <div className="stats-valid-bar">
            <span>
              当前统计有效场次：<b>{data?.totalMatches ?? 0}</b> / {rawData.totalMatches} 场
              {activeExcludedInRaw.length > 0 && `（已剔除 ${activeExcludedInRaw.length} 场测试/无效对局）`}
            </span>
            <div className="stats-valid-actions">
              {activeExcludedInRaw.length > 0 && (
                <>
                  <button
                    type="button"
                    className="roster-filter-chip"
                    onClick={() => {
                      const drop = new Set(activeExcludedInRaw);
                      setExcludedIds((prev) => prev.filter((id) => !drop.has(id)));
                    }}
                  >
                    恢复全部有效
                  </button>
                  <button
                    type="button"
                    className="roster-filter-chip bp4-danger-chip"
                    disabled={deleting}
                    onClick={() => void handlePurgeExcluded()}
                  >
                    {deleting ? '删除中…' : `永久删除已剔除 (${activeExcludedInRaw.length})`}
                  </button>
                </>
              )}
              <span className="stats-valid-hint">可在「近期对局战报 / 房间整场战报」中勾选或删除</span>
            </div>
          </div>
        )}

        <div className="sb-matrix-wrap stats-body">
          {loading || !data ? (
            <p className="sb-empty">统计数据加载中...</p>
          ) : tab === 'roles' ? (
            sortedRoles.length === 0 ? (
              <p className="sb-empty">暂无角色对局记录</p>
            ) : (
              <table className="sb-matrix stats-table">
                <thead>
                  <tr>
                    <th>角色</th>
                    <th>阵营</th>
                    <th>出场</th>
                    <th>胜场</th>
                    <th>胜率</th>
                    <th>被 Ban</th>
                    <th>被 Ban 率</th>
                    <th>BP 参与率</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedRoles.map((r) => (
                    <tr key={r.roleId}>
                      <td className="stats-strong">{r.roleName}</td>
                      <td>{FACTION_LABEL[r.faction] ?? bpFactionLabel(r.faction)}</td>
                      <td>{r.picks}</td>
                      <td>{r.wins}</td>
                      <td className={r.winRatePct >= 50 ? 'is-plus' : ''}>{r.winRatePct}%</td>
                      <td>{r.banCount}</td>
                      <td>{r.banRatePct}%</td>
                      <td className="stats-bp-cell">{r.bpPresencePct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : tab === 'players' ? (
            data.players.length === 0 ? (
              <p className="sb-empty">暂无玩家战绩记录</p>
            ) : (
              <table className="sb-matrix stats-table">
                <thead>
                  <tr>
                    <th>玩家昵称</th>
                    <th>总场次</th>
                    <th>胜场</th>
                    <th>胜率</th>
                    <th>累计净胜分</th>
                    <th>最常使用角色</th>
                  </tr>
                </thead>
                <tbody>
                  {data.players.map((p) => (
                    <tr key={p.playerName}>
                      <td className="stats-strong">{p.playerName}</td>
                      <td>{p.totalGames}</td>
                      <td>{p.wins}</td>
                      <td className={p.winRatePct >= 50 ? 'is-plus' : ''}>{p.winRatePct}%</td>
                      <td className={p.totalScore > 0 ? 'is-plus' : p.totalScore < 0 ? 'is-minus' : ''}>
                        {formatBpScore(p.totalScore)}
                      </td>
                      <td>{p.favoriteRoleName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : tab === 'bpRooms' ? (
            !rawData?.bpRooms || rawData.bpRooms.length === 0 ? (
              <p className="sb-empty">暂无纯 BP 房间整场战报</p>
            ) : (
              <ul className="stats-match-list">
                {rawData.bpRooms.map((rawRoom) => {
                  const gameIds = rawRoom.games.map((g) => g.id);
                  const excludedCount = gameIds.filter((id) => excludedSet.has(id)).length;
                  const allChecked = excludedCount === 0;
                  const effectiveRoom = data?.bpRooms?.find((r) => r.bpRoomId === rawRoom.bpRoomId) ?? rawRoom;
                  const expanded = expandedRoomId === rawRoom.bpRoomId;
                  const top = effectiveRoom.standings[0];
                  return (
                    <li
                      key={rawRoom.bpRoomId}
                      className={`stats-match-card bp2-stats-room-card ${!allChecked ? 'is-excluded' : ''}`}
                    >
                      <div className="stats-match-head">
                        <label className="stats-valid-check" title="勾选纳入统计，取消勾选则从统计中剔除该房间">
                          <input
                            type="checkbox"
                            checked={allChecked}
                            onChange={() => toggleRoomValid(gameIds)}
                          />
                          <span>{allChecked ? '有效' : excludedCount === gameIds.length ? '已剔除' : '部分有效'}</span>
                        </label>
                        <span className="sb-mode-tag is-bp">BP 整场</span>
                        <span className="sb-room">房间 {rawRoom.bpRoomId}</span>
                        <span className="stats-meta-dim">
                          {effectiveRoom.totalGames}/{rawRoom.totalGames} 局
                        </span>
                        <span className="sb-time">{formatTime(rawRoom.updatedAt)}</span>
                        {top && allChecked && (
                          <span className="stats-match-winner">
                            榜首：{top.playerName}（{formatBpScore(top.totalScore)}）
                          </span>
                        )}
                        <div className="bp2-stats-room-actions">
                          <button
                            type="button"
                            className="roster-filter-chip"
                            onClick={() => setExpandedRoomId(expanded ? null : rawRoom.bpRoomId)}
                          >
                            {expanded ? '收起明细' : '展开整合汇总'}
                          </button>
                          <button
                            type="button"
                            className="roster-filter-chip"
                            disabled={effectiveRoom.totalGames === 0}
                            onClick={() => exportBpRoomCsv(effectiveRoom)}
                          >
                            导出整场 CSV
                          </button>
                          <button
                            type="button"
                            className="roster-filter-chip"
                            disabled={effectiveRoom.totalGames === 0}
                            onClick={() =>
                              void copyBpRoomSummary(effectiveRoom).then((ok) =>
                                toast(ok ? 'info' : 'error', ok ? `已复制房间 ${rawRoom.bpRoomId} 战报摘要` : '复制失败'),
                              )
                            }
                          >
                            复制战报
                          </button>
                          <button
                            type="button"
                            className="roster-filter-chip bp4-danger-chip"
                            disabled={deleting}
                            onClick={() => void handleDeleteRoom(rawRoom.bpRoomId, gameIds)}
                          >
                            删除整场
                          </button>
                        </div>
                      </div>

                      {expanded && (
                        <div className="bp2-stats-room-detail">
                          {effectiveRoom.standings.length > 0 && (
                            <table className="sb-matrix stats-table">
                              <thead>
                                <tr>
                                  <th>排名</th>
                                  <th>玩家</th>
                                  <th>胜/局</th>
                                  <th>胜率</th>
                                  <th>基础分</th>
                                  <th>获致敬</th>
                                  <th>总积分</th>
                                </tr>
                              </thead>
                              <tbody>
                                {effectiveRoom.standings.map((st, idx) => (
                                  <tr key={st.playerName}>
                                    <td>#{idx + 1}</td>
                                    <td className="stats-strong">{st.playerName}</td>
                                    <td>
                                      {st.wins}/{st.games}
                                    </td>
                                    <td>{st.winRatePct}%</td>
                                    <td>{formatBpScore(st.baseScore)}</td>
                                    <td>
                                      {st.tributeCount} 次 ({formatBpScore(st.tributeScore)})
                                    </td>
                                    <td className={st.totalScore > 0 ? 'is-plus' : st.totalScore < 0 ? 'is-minus' : ''}>
                                      {formatBpScore(st.totalScore)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}

                          <div className="bp2-stats-games-list">
                            {rawRoom.games.map((g, gIdx) => {
                              const gExcluded = excludedSet.has(g.id);
                              return (
                                <div key={g.id} className={`bp2-game-item ${gExcluded ? 'is-excluded' : ''}`}>
                                  <div className="bp2-game-item-head">
                                    <label className="stats-valid-check">
                                      <input
                                        type="checkbox"
                                        checked={!gExcluded}
                                        onChange={() => toggleMatchValid(g.id)}
                                      />
                                      <b>第 {g.gameNo ?? gIdx + 1} 局</b>
                                    </label>
                                    <span>
                                      胜者：{g.winnerName ?? '—'}
                                      {g.winnerRoleName ? `（${g.winnerRoleName}）` : ''}
                                    </span>
                                    <small>{formatTime(g.createdAt)}</small>
                                    <button
                                      type="button"
                                      className="stats-mini-del"
                                      disabled={deleting}
                                      onClick={() => void handleDeleteMatch(g.id)}
                                    >
                                      删除
                                    </button>
                                  </div>
                                  <div className="bp2-game-item-picks">
                                    {g.players.map((p, pIdx) => (
                                      <span key={`${g.id}-p-${pIdx}`} className={`bp2-game-pill ${p.isWinner ? 'is-win' : ''}`}>
                                        {p.playerName}·{p.roleName} {formatBpScore(p.scoreDelta)}
                                        {p.tributeCount ? ` (赞${p.tributeCount})` : ''}
                                      </span>
                                    ))}
                                  </div>
                                  {g.bans.length > 0 && (
                                    <div className="bp2-game-item-bans">
                                      Ban：{g.bans.map((b) => `#${b.banOrder}${b.roleName}`).join('、')}
                                    </div>
                                  )}
                                  {g.note && <div className="bp4-game-card-note">备注：{g.note}</div>}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )
          ) : !rawData || rawData.recentMatches.length === 0 ? (
            <p className="sb-empty">暂无近期对局战报</p>
          ) : (
            <ul className="stats-match-list">
              {rawData.recentMatches.map((m) => {
                const isExcluded = excludedSet.has(m.id);
                return (
                <li key={m.id} className={`stats-match-card ${isExcluded ? 'is-excluded' : ''}`}>
                  <div className="stats-match-head">
                    <label className="stats-valid-check" title="勾选纳入统计，取消勾选则不计入角色胜率/玩家榜">
                      <input
                        type="checkbox"
                        checked={!isExcluded}
                        onChange={() => toggleMatchValid(m.id)}
                      />
                      <span>{isExcluded ? '已剔除' : '有效'}</span>
                    </label>
                    <span
                      className={`sb-mode-tag ${
                        m.mode === 'match' ? 'is-match' : m.mode === 'bp' ? 'is-bp' : 'is-casual'
                      }`}
                    >
                      {modeTag(m.mode)}
                    </span>
                    <span className="sb-time">{formatTime(m.createdAt)}</span>
                    <span className="sb-room">
                      房间 {m.bpRoomId ?? m.roomCode}
                      {m.gameNo ? ` · 第${m.gameNo}局` : ''}
                    </span>
                    {m.durationSeconds > 0 && <span className="stats-meta-dim">{m.durationSeconds}s · {m.totalRounds} 轮</span>}
                    <span className="stats-match-winner">
                      胜者：{m.winnerName ?? '流局'}
                      {m.winnerRoleName ? `（${m.winnerRoleName}）` : ''}
                    </span>
                    <button
                      type="button"
                      className="stats-mini-del"
                      disabled={deleting}
                      onClick={() => void handleDeleteMatch(m.id)}
                    >
                      删除
                    </button>
                  </div>
                  <div className="stats-match-players">
                    {m.players.map((p, idx) => (
                      <span key={`${m.id}-p-${idx}`} className={`stats-player-pill ${p.isWinner ? 'is-win' : ''}`}>
                        {p.pickOrder ? `#${p.pickOrder} ` : ''}
                        {p.playerName} · {p.roleName}
                        <em>
                          {formatBpScore(p.scoreDelta)}
                          {p.tributeCount ? ` ·赞${p.tributeCount}` : ''}
                        </em>
                      </span>
                    ))}
                  </div>
                  {(m.mode === 'match' || m.mode === 'bp') && m.bans.length > 0 && (
                    <div className="stats-match-bans">
                      <span className="stats-bans-label">Ban 位：</span>
                      {m.bans.map((b, idx) => (
                        <span key={`${m.id}-b-${idx}`} className="bp-banned-chip">
                          #{b.banOrder} {b.roleName}
                          {b.bannedByName && b.bannedByName !== '—' ? ` (${b.bannedByName})` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                  {m.mode === 'bp' && m.note && (
                    <div className="stats-match-note">
                      <span className="stats-bans-label">备注：</span>
                      {m.note}
                    </div>
                  )}
                </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
