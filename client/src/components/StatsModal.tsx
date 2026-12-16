// 首页「历史战绩与角色统计」入口弹窗：支持全部/仅比赛筛选、角色BP榜、玩家榜、近期战报与 Excel CSV 导出。
import { useEffect, useMemo, useState } from 'react';
import { bpFactionLabel, type StatsModeFilter, type StatsSummaryAck } from '@gdys/shared';
import { useStore } from '../store';

interface Props {
  open: boolean;
  onClose: () => void;
}

type StatsTab = 'roles' | 'players' | 'matches';

const FACTION_LABEL: Record<string, string> = {
  top8: '前八席',
  teachers: '教谕院',
  stars: '群星署',
  unknown: '—',
};

function csvCell(v: string | number | boolean | null | undefined): string {
  const s = v == null ? '' : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCsv(filename: string, headers: string[], rows: (string | number | boolean | null | undefined)[][]): void {
  const lines = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function StatsModal({ open, onClose }: Props) {
  const fetchStatsSummary = useStore((s) => s.fetchStatsSummary);
  const [mode, setMode] = useState<StatsModeFilter>('all');
  const [tab, setTab] = useState<StatsTab>('roles');
  const [data, setData] = useState<StatsSummaryAck | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void fetchStatsSummary(mode).then((res) => {
      if (cancelled) return;
      setData(res);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open, mode, fetchStatsSummary]);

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

  if (!open) return null;

  const exportRoleCsv = () => {
    if (!data) return;
    const tag = filterTag(mode);
    downloadCsv(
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
    downloadCsv(
      `干瞪眼_对战明细_${tag}.csv`,
      ['时间', '房间号', '模式', '总回合', '时长(秒)', '胜者', '胜者角色', '对局Players明细', '比赛Ban位明细'],
      data.recentMatches.map((m) => [
        formatTime(m.createdAt),
        m.roomCode,
        modeTag(m.mode),
        m.totalRounds,
        m.durationSeconds,
        m.winnerName ?? '流局',
        m.winnerRoleName ?? '—',
        m.players
          .map((p) => `${p.playerName}(${p.roleName}${p.pickOrder ? `#${p.pickOrder}` : ''}:${p.scoreDelta >= 0 ? `+${p.scoreDelta}` : p.scoreDelta})`)
          .join(' | '),
        m.bans.map((b) => `#${b.banOrder} ${b.roleName}(${b.bannedByName})`).join(' | '),
      ]),
    );
  };

  return (
    <div className="sb-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="sb-modal stats-modal" onClick={(e) => e.stopPropagation()}>
        <header className="sb-modal-head stats-modal-head">
          <div className="sb-modal-title-wrap">
            <h2>历史战绩与角色统计</h2>
            <span className={`stats-source-pill ${data?.source === 'supabase' ? 'is-cloud' : 'is-local'}`}>
              {data?.source === 'supabase' ? 'Supabase 云端' : '本地战绩'}
            </span>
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
                        {p.totalScore > 0 ? `+${p.totalScore}` : p.totalScore}
                      </td>
                      <td>{p.favoriteRoleName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : data.recentMatches.length === 0 ? (
            <p className="sb-empty">暂无近期对局战报</p>
          ) : (
            <ul className="stats-match-list">
              {data.recentMatches.map((m) => (
                <li key={m.id} className="stats-match-card">
                  <div className="stats-match-head">
                    <span
                      className={`sb-mode-tag ${
                        m.mode === 'match' ? 'is-match' : m.mode === 'bp' ? 'is-bp' : 'is-casual'
                      }`}
                    >
                      {modeTag(m.mode)}
                    </span>
                    <span className="sb-time">{formatTime(m.createdAt)}</span>
                    <span className="sb-room">房间 {m.roomCode}</span>
                    {m.durationSeconds > 0 && <span className="stats-meta-dim">{m.durationSeconds}s · {m.totalRounds} 轮</span>}
                    <span className="stats-match-winner">
                      胜者：{m.winnerName ?? '流局'}
                      {m.winnerRoleName ? `（${m.winnerRoleName}）` : ''}
                    </span>
                  </div>
                  <div className="stats-match-players">
                    {m.players.map((p, idx) => (
                      <span key={`${m.id}-p-${idx}`} className={`stats-player-pill ${p.isWinner ? 'is-win' : ''}`}>
                        {p.pickOrder ? `#${p.pickOrder} ` : ''}
                        {p.playerName} · {p.roleName}
                        <em>{p.scoreDelta > 0 ? `+${p.scoreDelta}` : p.scoreDelta}</em>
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
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
