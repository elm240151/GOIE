// 管理员后台弹窗（仅 is_admin === true 可见，所有操作由后端二次校验管理员口令态）：
// Tab 1: 玩家与资产管理（列表、发放/收回皮肤、增减点数/积分、全员发福利、删除废号）
// Tab 2: 全局战绩总览（全服对局记录 + 按玩家 ID / 昵称筛选）
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  getSkinCatalogItem,
  SKIN_CATALOG,
  SKIN_QUALITY_CONFIG,
  type AdminPlayerRow,
  type StatsModeFilter,
  type StatsSummaryAck,
} from '@gdys/shared';
import { useAnimatedOpen } from '../hooks/useAnimatedOpen';
import { useStore } from '../store';

interface Props {
  open: boolean;
  onClose: () => void;
}

type AdminTab = 'players' | 'matches';

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function AdminModal({ open, onClose }: Props) {
  const authProfile = useStore((s) => s.authProfile);
  const adminListPlayers = useStore((s) => s.adminListPlayers);
  const adminGrantSkin = useStore((s) => s.adminGrantSkin);
  const adminRevokeSkin = useStore((s) => s.adminRevokeSkin);
  const adminAdjustBalance = useStore((s) => s.adminAdjustBalance);
  const adminGrantAllPoints = useStore((s) => s.adminGrantAllPoints);
  const adminDeletePlayer = useStore((s) => s.adminDeletePlayer);
  const fetchStatsSummary = useStore((s) => s.fetchStatsSummary);
  const toast = useStore((s) => s.toast);
  const { mounted, closing } = useAnimatedOpen(open, 220);

  const [tab, setTab] = useState<AdminTab>('players');
  const [players, setPlayers] = useState<AdminPlayerRow[]>([]);
  const [loadingPlayers, setLoadingPlayers] = useState(false);
  const [selectedId, setSelectedId] = useState<string>('');
  const [playerSearch, setPlayerSearch] = useState('');
  const [busy, setBusy] = useState(false);

  // 单人资产操作表单
  const [selectedSkinId, setSelectedSkinId] = useState<string>(SKIN_CATALOG[0]?.id ?? 'feng-ye-ci');
  const [pointsDeltaInput, setPointsDeltaInput] = useState('');
  const [tokensDeltaInput, setTokensDeltaInput] = useState('');

  // 全员发福利弹窗状态
  const [welfareOpen, setWelfareOpen] = useState(false);
  const [welfarePointsInput, setWelfarePointsInput] = useState('500');

  // 删除废号二次确认弹窗
  const [deleteTarget, setDeleteTarget] = useState<AdminPlayerRow | null>(null);

  // Tab 2: 全局战绩总览
  const [statsMode, setStatsMode] = useState<StatsModeFilter>('all');
  const [statsData, setStatsData] = useState<StatsSummaryAck | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [matchPlayerDropdown, setMatchPlayerDropdown] = useState('');
  const [matchPlayerSearch, setMatchPlayerSearch] = useState('');

  const loadPlayers = useCallback(async () => {
    setLoadingPlayers(true);
    const list = await adminListPlayers();
    setLoadingPlayers(false);
    if (list) {
      setPlayers(list);
      setSelectedId((cur) => (cur && list.some((p) => p.playerId === cur) ? cur : list[0]?.playerId ?? ''));
    }
  }, [adminListPlayers]);

  const loadStats = useCallback(async () => {
    setLoadingStats(true);
    const data = await fetchStatsSummary(statsMode);
    setLoadingStats(false);
    if (data) setStatsData(data);
  }, [fetchStatsSummary, statsMode]);

  useEffect(() => {
    if (!open || !authProfile?.isAdmin) return;
    void loadPlayers();
  }, [open, authProfile?.isAdmin, loadPlayers]);

  useEffect(() => {
    if (!open || !authProfile?.isAdmin || tab !== 'matches') return;
    void loadStats();
  }, [open, authProfile?.isAdmin, tab, loadStats]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deleteTarget) setDeleteTarget(null);
        else if (welfareOpen) setWelfareOpen(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, deleteTarget, welfareOpen, onClose]);

  const grantableSkins = useMemo(
    () => SKIN_CATALOG.filter((s) => s.quality !== 'season'),
    [],
  );

  const filteredPlayers = useMemo(() => {
    const q = playerSearch.trim().toLowerCase();
    if (!q) return players;
    return players.filter(
      (p) => p.playerId.toLowerCase().includes(q) || p.nickname.toLowerCase().includes(q),
    );
  }, [players, playerSearch]);

  const selectedPlayer = useMemo(
    () => players.find((p) => p.playerId === selectedId) ?? null,
    [players, selectedId],
  );

  // 战绩筛选下拉选项：合并注册玩家 + 战绩中出现过的所有玩家
  const matchPlayerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of players) {
      map.set(p.playerId, p.nickname === p.playerId ? p.playerId : `${p.nickname} (${p.playerId})`);
    }
    for (const m of statsData?.recentMatches ?? []) {
      for (const mp of m.players) {
        const key = mp.playerId || mp.playerName;
        if (key && !map.has(key)) {
          map.set(key, mp.playerId && mp.playerId !== mp.playerName ? `${mp.playerName} (${mp.playerId})` : mp.playerName);
        }
      }
    }
    return [...map.entries()].map(([value, label]) => ({ value, label }));
  }, [players, statsData]);

  const filteredMatches = useMemo(() => {
    const all = statsData?.recentMatches ?? [];
    const drop = matchPlayerDropdown.trim().toLowerCase();
    const query = matchPlayerSearch.trim().toLowerCase();
    return all.filter((m) => {
      if (drop) {
        const hitDrop = m.players.some(
          (p) => (p.playerId ?? '').toLowerCase() === drop || p.playerName.toLowerCase() === drop,
        );
        if (!hitDrop) return false;
      }
      if (query) {
        const hitQuery = m.players.some(
          (p) => (p.playerId ?? '').toLowerCase().includes(query) || p.playerName.toLowerCase().includes(query),
        );
        if (!hitQuery) return false;
      }
      return true;
    });
  }, [statsData, matchPlayerDropdown, matchPlayerSearch]);

  if (!mounted || !authProfile?.isAdmin) return null;

  const replaceRow = (updated: AdminPlayerRow) => {
    setPlayers((prev) => prev.map((p) => (p.playerId === updated.playerId ? updated : p)));
  };

  const handleGrantSkin = async () => {
    if (!selectedPlayer || !selectedSkinId || busy) return;
    setBusy(true);
    const updated = await adminGrantSkin(selectedPlayer.playerId, selectedSkinId);
    setBusy(false);
    if (updated) {
      replaceRow(updated);
      const sk = getSkinCatalogItem(selectedSkinId);
      toast('info', `已向 ${updated.nickname} 发放皮肤「${sk?.name ?? selectedSkinId}」`);
    }
  };

  const handleRevokeSkin = async (skinId = selectedSkinId) => {
    if (!selectedPlayer || !skinId || busy) return;
    setBusy(true);
    const updated = await adminRevokeSkin(selectedPlayer.playerId, skinId);
    setBusy(false);
    if (updated) {
      replaceRow(updated);
      const sk = getSkinCatalogItem(skinId);
      toast('info', `已从 ${updated.nickname} 收回皮肤「${sk?.name ?? skinId}」`);
    }
  };

  const handleAdjustPoints = async () => {
    if (!selectedPlayer || busy) return;
    const delta = Number(pointsDeltaInput.trim());
    if (!Number.isInteger(delta) || delta === 0) {
      toast('error', '请输入非零整数点数（正数为增加，负数为扣除）');
      return;
    }
    setBusy(true);
    const updated = await adminAdjustBalance(selectedPlayer.playerId, delta, 0);
    setBusy(false);
    if (updated) {
      replaceRow(updated);
      setPointsDeltaInput('');
      toast('info', `已调整 ${updated.nickname} 点数 ${delta > 0 ? `+${delta}` : delta}（当前 ${updated.points}）`);
    }
  };

  const handleAdjustTokens = async () => {
    if (!selectedPlayer || busy) return;
    const delta = Number(tokensDeltaInput.trim());
    if (!Number.isInteger(delta) || delta === 0) {
      toast('error', '请输入非零整数积分（正数为增加，负数为扣除）');
      return;
    }
    setBusy(true);
    const updated = await adminAdjustBalance(selectedPlayer.playerId, 0, delta);
    setBusy(false);
    if (updated) {
      replaceRow(updated);
      setTokensDeltaInput('');
      toast('info', `已调整 ${updated.nickname} 积分 ${delta > 0 ? `+${delta}` : delta}（当前 ${updated.gachaTokens}）`);
    }
  };

  const handleGrantAllWelfare = async () => {
    if (busy) return;
    const delta = Number(welfarePointsInput.trim());
    if (!Number.isInteger(delta) || delta <= 0) {
      toast('error', '请输入大于 0 的整数点数');
      return;
    }
    setBusy(true);
    const res = await adminGrantAllPoints(delta);
    setBusy(false);
    if (res) {
      setPlayers(res.players);
      setWelfareOpen(false);
      toast('info', `全员福利发放成功：共为 ${res.updatedCount} 位玩家增加 +${res.pointsDelta} 点数`);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || busy) return;
    setBusy(true);
    const ok = await adminDeletePlayer(deleteTarget.playerId);
    setBusy(false);
    if (ok) {
      const removedId = deleteTarget.playerId;
      setDeleteTarget(null);
      setPlayers((prev) => {
        const next = prev.filter((p) => p.playerId !== removedId);
        if (selectedId === removedId) {
          setSelectedId(next[0]?.playerId ?? '');
        }
        return next;
      });
      toast('info', `已永久删除账号「${removedId}」`);
    }
  };

  const onlineCount = players.filter((p) => p.isOnline).length;

  return createPortal(
    <div
      className={`shop-backdrop ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="管理员后台"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleteTarget && !welfareOpen) onClose();
      }}
    >
      <div className={`shop-modal admin-modal ${closing ? 'is-closing' : ''}`}>
        <header className="shop-header">
          <div className="shop-title-group">
            <h2>管理员控制台</h2>
            <span className="shop-admin-pill">口令已验证 · {authProfile.playerId}</span>
            <span className="admin-stat-chip">
              注册 {players.length} 人 · 在线 {onlineCount} 人
            </span>
          </div>
          <div className="shop-wallet">
            {tab === 'players' && (
              <button
                type="button"
                className="shop-action-btn"
                onClick={() => setWelfareOpen(true)}
              >
                ✦ 全员发福利
              </button>
            )}
            <button type="button" className="shop-close-btn" onClick={onClose}>
              关闭
            </button>
          </div>
        </header>

        <nav className="shop-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'players'}
            className={`shop-tab ${tab === 'players' ? 'is-active' : ''}`}
            onClick={() => setTab('players')}
          >
            玩家与资产管理
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'matches'}
            className={`shop-tab ${tab === 'matches' ? 'is-active' : ''}`}
            onClick={() => setTab('matches')}
          >
            全局战绩总览
          </button>
        </nav>

        <div className="shop-body">
          {tab === 'players' && (
            <div className="admin-players-layout shop-tab-panel" key="players">
              {/* 左侧玩家列表 */}
              <section className="admin-players-list-col">
                <div className="admin-toolbar">
                  <input
                    className="admin-input"
                    value={playerSearch}
                    onChange={(e) => setPlayerSearch(e.target.value)}
                    placeholder="搜索玩家 ID 或昵称…"
                  />
                  <button
                    type="button"
                    className="shop-close-btn"
                    disabled={loadingPlayers}
                    onClick={() => void loadPlayers()}
                  >
                    {loadingPlayers ? '刷新中…' : '刷新'}
                  </button>
                </div>

                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>状态</th>
                        <th>账号 ID / 昵称</th>
                        <th>点数</th>
                        <th>积分</th>
                        <th>皮肤</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPlayers.map((p) => {
                        const active = p.playerId === selectedId;
                        return (
                          <tr
                            key={p.playerId}
                            className={active ? 'is-selected' : ''}
                            onClick={() => setSelectedId(p.playerId)}
                          >
                            <td>
                              <span className={`admin-online-dot ${p.isOnline ? 'is-on' : ''}`} />
                              {p.isOnline ? '在线' : '离线'}
                            </td>
                            <td>
                              <div className="admin-cell-id">
                                <strong>{p.playerId}</strong>
                                {p.isAdmin && <em className="shop-admin-pill">管</em>}
                              </div>
                              <div className="admin-cell-nick">{p.nickname}</div>
                            </td>
                            <td className="is-num">{p.points}</td>
                            <td className="is-num">{p.gachaTokens}</td>
                            <td className="is-num">{p.isAdmin ? '全皮' : p.unlockedSkins.length}</td>
                          </tr>
                        );
                      })}
                      {filteredPlayers.length === 0 && (
                        <tr>
                          <td colSpan={5} style={{ textAlign: 'center', padding: 24, opacity: 0.6 }}>
                            {loadingPlayers ? '加载中…' : '未找到匹配的玩家'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 右侧单玩家资产操控面板 */}
              <section className="admin-detail-col">
                {!selectedPlayer ? (
                  <div className="admin-empty-panel">请从左侧选择一名玩家进行管理</div>
                ) : (
                  <div className="admin-detail-card">
                    <div className="admin-detail-head">
                      <div>
                        <h3>
                          {selectedPlayer.nickname}
                          <span className="admin-detail-id">ID: {selectedPlayer.playerId}</span>
                        </h3>
                        <p className="admin-detail-meta">
                          {selectedPlayer.isOnline ? '● 当前在线（修改将实时同步到其界面）' : '○ 当前离线'} · 累计抽奖{' '}
                          {selectedPlayer.totalPulls} 次 · 已领宝箱 {selectedPlayer.claimedChests} 个
                        </p>
                      </div>
                      {!selectedPlayer.isAdmin && selectedPlayer.playerId !== authProfile.playerId && (
                        <button
                          type="button"
                          className="admin-btn-danger"
                          disabled={busy}
                          onClick={() => setDeleteTarget(selectedPlayer)}
                        >
                          删除废号
                        </button>
                      )}
                    </div>

                    <div className="admin-balance-cards">
                      <div className="admin-balance-box">
                        <span>当前游戏点数</span>
                        <strong className="is-points">{selectedPlayer.points}</strong>
                      </div>
                      <div className="admin-balance-box">
                        <span>当前抽奖积分</span>
                        <strong className="is-tokens">{selectedPlayer.gachaTokens}</strong>
                      </div>
                      <div className="admin-balance-box">
                        <span>已解锁皮肤</span>
                        <strong>{selectedPlayer.isAdmin ? '全皮特权' : `${selectedPlayer.unlockedSkins.length} 款`}</strong>
                      </div>
                    </div>

                    {/* 增减点数 / 积分 */}
                    <div className="admin-op-block">
                      <h4>增减点数 / 积分（输入正数增加、负数扣除）</h4>
                      <div className="admin-op-row">
                        <input
                          type="number"
                          className="admin-input"
                          value={pointsDeltaInput}
                          onChange={(e) => setPointsDeltaInput(e.target.value)}
                          placeholder="点数变化（如 500 或 -200）"
                        />
                        <button
                          type="button"
                          className="shop-action-btn"
                          disabled={busy || !pointsDeltaInput.trim()}
                          onClick={() => void handleAdjustPoints()}
                        >
                          应用点数
                        </button>
                      </div>
                      <div className="admin-op-row">
                        <input
                          type="number"
                          className="admin-input"
                          value={tokensDeltaInput}
                          onChange={(e) => setTokensDeltaInput(e.target.value)}
                          placeholder="积分变化（如 100 或 -58）"
                        />
                        <button
                          type="button"
                          className="shop-action-btn"
                          disabled={busy || !tokensDeltaInput.trim()}
                          onClick={() => void handleAdjustTokens()}
                        >
                          应用积分
                        </button>
                      </div>
                    </div>

                    {/* 发放 / 收回皮肤 */}
                    <div className="admin-op-block">
                      <h4>皮肤发放与收回</h4>
                      <div className="admin-op-row">
                        <select
                          className="admin-select"
                          value={selectedSkinId}
                          onChange={(e) => setSelectedSkinId(e.target.value)}
                        >
                          {grantableSkins.map((sk) => {
                            const has = selectedPlayer.unlockedSkins.includes(sk.id);
                            return (
                              <option key={sk.id} value={sk.id}>
                                [{SKIN_QUALITY_CONFIG[sk.quality].label}] {sk.roleName} · {sk.name}
                                {has ? '（已解锁）' : ''}
                              </option>
                            );
                          })}
                        </select>
                        <button
                          type="button"
                          className="shop-action-btn"
                          disabled={busy || selectedPlayer.unlockedSkins.includes(selectedSkinId)}
                          onClick={() => void handleGrantSkin()}
                        >
                          发放皮肤
                        </button>
                        <button
                          type="button"
                          className="admin-btn-danger-outline"
                          disabled={busy || !selectedPlayer.unlockedSkins.includes(selectedSkinId)}
                          onClick={() => void handleRevokeSkin()}
                        >
                          收回皮肤
                        </button>
                      </div>

                      <div className="admin-owned-skins">
                        {selectedPlayer.unlockedSkins.length === 0 ? (
                          <span className="admin-muted">
                            {selectedPlayer.isAdmin
                              ? '管理员默认拥有全皮肤（无需写入 unlocked_skins）'
                              : '暂未解锁非赛季皮肤'}
                          </span>
                        ) : (
                          selectedPlayer.unlockedSkins.map((sid) => {
                            const sk = getSkinCatalogItem(sid);
                            return (
                              <span key={sid} className="admin-skin-chip">
                                {sk ? `${sk.roleName}·${sk.name}` : sid}
                                <button
                                  type="button"
                                  title="收回该皮肤"
                                  disabled={busy}
                                  onClick={() => void handleRevokeSkin(sid)}
                                >
                                  ×
                                </button>
                              </span>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'matches' && (
            <div className="admin-matches-wrap shop-tab-panel" key="matches">
              <div className="admin-matches-toolbar">
                <div className="shop-filter-row" style={{ marginBottom: 0 }}>
                  {(['all', 'match', 'bp'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`shop-filter-chip ${statsMode === m ? 'is-active' : ''}`}
                      onClick={() => setStatsMode(m)}
                    >
                      {m === 'all' ? '全部模式' : m === 'match' ? '比赛模式' : '纯 BP 模式'}
                    </button>
                  ))}
                </div>
                <div className="admin-matches-filters">
                  <select
                    className="admin-select"
                    value={matchPlayerDropdown}
                    onChange={(e) => setMatchPlayerDropdown(e.target.value)}
                  >
                    <option value="">全部玩家（下拉筛选）</option>
                    {matchPlayerOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <input
                    className="admin-input"
                    value={matchPlayerSearch}
                    onChange={(e) => setMatchPlayerSearch(e.target.value)}
                    placeholder="按玩家 ID / 昵称搜索…"
                  />
                  <button
                    type="button"
                    className="shop-close-btn"
                    disabled={loadingStats}
                    onClick={() => void loadStats()}
                  >
                    {loadingStats ? '加载中…' : '刷新'}
                  </button>
                </div>
              </div>

              <div className="admin-matches-summary">
                当前数据源：{statsData?.source === 'supabase' ? 'Supabase 云端' : '本地战绩'} · 匹配到{' '}
                <strong>{filteredMatches.length}</strong> 场对局（全服共 {statsData?.totalMatches ?? 0} 场）
              </div>

              <div className="admin-match-list">
                {filteredMatches.map((m) => (
                  <article className="admin-match-card" key={m.id}>
                    <div className="admin-match-head">
                      <span className="shop-quality-badge">
                        {m.mode === 'match' ? '比赛模式' : m.mode === 'bp' ? '纯 BP' : '娱乐模式'}
                      </span>
                      <span>房间 {m.bpRoomId ?? m.roomCode}</span>
                      <span>{formatTime(m.createdAt)}</span>
                      <span>{m.totalRounds} 回合</span>
                      <span className="admin-match-winner">
                        胜者：{m.winnerName ?? '流局'}
                        {m.winnerRoleName ? `（${m.winnerRoleName}）` : ''}
                      </span>
                    </div>
                    <div className="admin-match-players">
                      {m.players.map((p, idx) => {
                        const hit =
                          (matchPlayerDropdown &&
                            ((p.playerId ?? '').toLowerCase() === matchPlayerDropdown.toLowerCase() ||
                              p.playerName.toLowerCase() === matchPlayerDropdown.toLowerCase())) ||
                          (matchPlayerSearch.trim() &&
                            ((p.playerId ?? '').toLowerCase().includes(matchPlayerSearch.trim().toLowerCase()) ||
                              p.playerName.toLowerCase().includes(matchPlayerSearch.trim().toLowerCase())));
                        return (
                          <span
                            key={`${m.id}-${idx}`}
                            className={`admin-mp-pill ${p.isWinner ? 'is-win' : ''} ${hit ? 'is-highlight' : ''}`}
                          >
                            <strong>{p.playerName}</strong>
                            {p.playerId && p.playerId !== p.playerName && <em>({p.playerId})</em>}
                            <span> · {p.roleName}</span>
                            <span className={p.scoreDelta > 0 ? 'is-plus' : p.scoreDelta < 0 ? 'is-minus' : ''}>
                              {' '}
                              {p.scoreDelta > 0 ? `+${p.scoreDelta}` : p.scoreDelta}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </article>
                ))}
                {filteredMatches.length === 0 && (
                  <div className="admin-empty-panel">
                    {loadingStats ? '正在拉取全服战绩…' : '没有符合筛选条件的对局记录'}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 全员发福利二次确认弹窗 */}
        {welfareOpen && (
          <div className="admin-submodal-backdrop" onClick={() => setWelfareOpen(false)}>
            <div className="admin-submodal" onClick={(e) => e.stopPropagation()}>
              <h3>✦ 全员发福利</h3>
              <p>将为全服所有已注册玩家（共 {players.length} 人）统一增加游戏点数，在线玩家会立即实时到账。</p>
              <input
                type="number"
                className="admin-input"
                autoFocus
                min={1}
                value={welfarePointsInput}
                onChange={(e) => setWelfarePointsInput(e.target.value)}
                placeholder="输入发放点数（如 500）"
              />
              <div className="admin-submodal-actions">
                <button type="button" className="shop-close-btn" disabled={busy} onClick={() => setWelfareOpen(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="shop-action-btn"
                  disabled={busy || !welfarePointsInput.trim()}
                  onClick={() => void handleGrantAllWelfare()}
                >
                  {busy ? '发放中…' : '确认全员发放'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 删除废号二次确认弹窗 */}
        {deleteTarget && (
          <div className="admin-submodal-backdrop" onClick={() => setDeleteTarget(null)}>
            <div className="admin-submodal is-danger" onClick={(e) => e.stopPropagation()}>
              <h3>⚠ 确认删除废号</h3>
              <p>
                即将永久删除账号 <strong>{deleteTarget.playerId}</strong>（昵称：{deleteTarget.nickname}）。
                此操作不可恢复{deleteTarget.isOnline ? '，该玩家当前在线，删除后将立即被踢下线' : ''}。
              </p>
              <div className="admin-submodal-actions">
                <button type="button" className="shop-close-btn" disabled={busy} onClick={() => setDeleteTarget(null)}>
                  取消
                </button>
                <button
                  type="button"
                  className="admin-btn-danger"
                  disabled={busy}
                  onClick={() => void handleConfirmDelete()}
                >
                  {busy ? '删除中…' : '确认永久删除'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
