// 战绩页：按房间聚合整场总分（外层只看每人总分），点开查看每局「用将 + 得分」矩阵明细（Google M3 极光玻璃风格）。
import { Fragment, useEffect, useState } from 'react';
import { getRole, type SessionRecord } from '@gdys/shared';
import { useStore } from '../store';
import { STR } from '../strings';

/** 去掉「第X席 」前缀，让表格用将名更紧凑清晰 */
function compactRoleName(roleId: string): string {
  if (!roleId) return STR.room.bot;
  const name = getRole(roleId)?.name ?? roleId;
  return name.replace(/^第.{1,2}席\s*/, '').trim() || name;
}

function formatScore(score: number): string {
  return score > 0 ? `+${score}` : String(score);
}

export default function Scoreboard() {
  const sessions = useStore((s) => s.sessions);
  const playerName = useStore((s) => s.playerName);
  const fetchScores = useStore((s) => s.fetchScores);
  const setScreen = useStore((s) => s.setScreen);
  const [active, setActive] = useState<SessionRecord | null>(null);

  useEffect(() => {
    void fetchScores();
  }, [fetchScores]);

  return (
    <div className="screen scoreboard-page">
      <div className="scoreboard">
        <header className="room-banner sb-banner">
          <div className="room-banner-row">
            <button type="button" className="banner-back" onClick={() => setScreen('lobby')}>
              ← {STR.scoreboard.back}
            </button>
            <h1 className="sb-title">{STR.scoreboard.title}</h1>
            <span className="sb-total">
              {sessions ? STR.scoreboard.totalMatches.replace('{n}', String(sessions.length)) : STR.common.loading}
            </span>
          </div>
        </header>

        {sessions === null ? (
          <p className="sb-empty">{STR.common.loading}</p>
        ) : sessions.length === 0 ? (
          <div className="sb-empty-card">
            <p>{STR.scoreboard.empty}</p>
          </div>
        ) : (
          <ul className="sb-list">
            {sessions.map((s) => {
              const d = new Date(s.updatedAt);
              const isMatch = s.mode === 'match';
              return (
                <li key={s.id} className="sb-session-item">
                  <button type="button" className="sb-record sb-session-card" onClick={() => setActive(s)}>
                    <div className="sb-head">
                      <div className="sb-meta">
                        <span className={`sb-mode-tag ${isMatch ? 'is-match' : 'is-casual'}`}>
                          {isMatch ? STR.scoreboard.modeMatch : STR.scoreboard.modeCasual}
                        </span>
                        <span className="sb-time">
                          {STR.scoreboard.timeFormat
                            .replace('{m}', String(d.getMonth() + 1))
                            .replace('{d}', String(d.getDate()))
                            .replace('{h}', String(d.getHours()).padStart(2, '0'))
                            .replace('{min}', String(d.getMinutes()).padStart(2, '0'))}
                        </span>
                        <span className="sb-dot" aria-hidden="true">·</span>
                        <span className="sb-room">{STR.scoreboard.room} {s.roomCode}</span>
                        <span className="sb-dot" aria-hidden="true">·</span>
                        <span className="sb-rounds-count">
                          {STR.scoreboard.roundCount.replace('{n}', String(s.rounds.length))}
                        </span>
                      </div>
                      <span className="sb-detail-link">{STR.scoreboard.viewDetail} →</span>
                    </div>
                    <div className="sb-players">
                      {s.players.map((p) => {
                        const isMeName = !!playerName && p.name === playerName;
                        return (
                          <span
                            key={p.id}
                            className={`sb-player ${p.totalScore > 0 ? 'sb-player-win' : ''} ${isMeName ? 'sb-player-me' : ''}`}
                          >
                            <span className="sb-player-name">{p.name}</span>
                            <em className={p.totalScore > 0 ? 'is-plus' : p.totalScore < 0 ? 'is-minus' : ''}>
                              {formatScore(p.totalScore)}
                            </em>
                          </span>
                        );
                      })}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* 详情弹窗：每局每人「用将 + 得分」矩阵 + 末行总积分 */}
      {active && (
        <div className="sb-modal-backdrop" role="dialog" aria-modal="true" onClick={() => setActive(null)}>
          <div className="sb-modal" onClick={(e) => e.stopPropagation()}>
            <header className="sb-modal-head">
              <div className="sb-modal-title-wrap">
                <span className={`sb-mode-tag ${active.mode === 'match' ? 'is-match' : 'is-casual'}`}>
                  {active.mode === 'match' ? STR.scoreboard.modeMatch : STR.scoreboard.modeCasual}
                </span>
                <h2>
                  {STR.scoreboard.room} {active.roomCode} ·{' '}
                  {STR.scoreboard.roundCount.replace('{n}', String(active.rounds.length))}
                </h2>
              </div>
              <button type="button" className="sb-modal-close" onClick={() => setActive(null)}>
                {STR.scoreboard.closeDetail}
              </button>
            </header>

            <div className="sb-matrix-wrap">
              <table className="sb-matrix">
                <thead>
                  <tr>
                    <th className="sb-col-round">{STR.scoreboard.roundCol}</th>
                    {active.players.map((p) => (
                      <Fragment key={p.id}>
                        <th>
                          {p.name}
                          {STR.scoreboard.roleColSuffix}
                        </th>
                        <th className="sb-col-score">
                          {p.name}
                          {STR.scoreboard.scoreColSuffix}
                        </th>
                      </Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {active.rounds.map((r) => (
                    <tr key={r.round}>
                      <td className="sb-col-round">{r.round}</td>
                      {active.players.map((p) => {
                        const rp = r.players.find((x) => x.id === p.id);
                        const score = rp?.score ?? 0;
                        const isWin = r.winnerId === p.id;
                        return (
                          <Fragment key={p.id}>
                            <td className={`sb-cell-role ${isWin ? 'is-win' : ''}`}>
                              {rp ? compactRoleName(rp.roleId) : '—'}
                            </td>
                            <td
                              className={`sb-col-score ${score > 0 ? 'is-plus' : score < 0 ? 'is-minus' : ''}`}
                            >
                              {rp ? formatScore(score) : '0'}
                            </td>
                          </Fragment>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="sb-col-round">{STR.scoreboard.totalScoreRow}</td>
                    {active.players.map((p) => (
                      <Fragment key={p.id}>
                        <td />
                        <td
                          className={`sb-col-score sb-total-cell ${p.totalScore > 0 ? 'is-plus' : p.totalScore < 0 ? 'is-minus' : ''}`}
                        >
                          {formatScore(p.totalScore)}
                        </td>
                      </Fragment>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
