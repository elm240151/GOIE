// 战绩页：按房间聚合整场总分（外层只看每人总分），点开查看每局「用将 + 得分」矩阵明细；支持单条删除与一键清空。
import { Fragment, useEffect, useState } from 'react';
import { getRole, type SessionRecord } from '@gdys/shared';
import { useStore } from '../store';
import { STR } from '../strings';
import { getRoleSkinId, useSkins } from '../skins';
import { FENG_YE_CI_ROLE_ID, FENG_YE_CI_SKIN_ID } from '../skinConfigs/doggieFengYeCi';
import { MU_YUN_YAO_ROLE_ID, MU_YUN_YAO_SKIN_ID } from '../skinConfigs/juyuanMuYunYao';
import { YIN_LIN_DU_ROLE_ID, YIN_LIN_DU_SKIN_ID } from '../skinConfigs/fishyYinLinDu';
import { useWushuangSerial, WushuangPlayerIdentity } from '../components/WushuangShowcase';
import { MuYunYaoPlayerIdentity } from '../components/MuYunYaoShowcase';
import { YinLinDuPlayerIdentity } from '../components/YinLinDuShowcase';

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
  const authProfile = useStore((s) => s.authProfile);
  const sessions = useStore((s) => s.sessions);
  const playerName = useStore((s) => s.playerName);
  const skins = useSkins();
  const myWushuangSerial = useWushuangSerial();
  const myHasFengYeCi = getRoleSkinId(FENG_YE_CI_ROLE_ID, skins) === FENG_YE_CI_SKIN_ID;
  const myHasMuYunYao = getRoleSkinId(MU_YUN_YAO_ROLE_ID, skins) === MU_YUN_YAO_SKIN_ID;
  const myHasYinLinDu = getRoleSkinId(YIN_LIN_DU_ROLE_ID, skins) === YIN_LIN_DU_SKIN_ID;
  const fetchScores = useStore((s) => s.fetchScores);
  const deleteSession = useStore((s) => s.deleteSession);
  const clearSessions = useStore((s) => s.clearSessions);
  const setScreen = useStore((s) => s.setScreen);
  const [active, setActive] = useState<SessionRecord | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    void fetchScores();
  }, [fetchScores]);

  useEffect(() => {
    if (!confirmId) return;
    const t = window.setTimeout(() => setConfirmId(null), 5000);
    return () => window.clearTimeout(t);
  }, [confirmId]);

  useEffect(() => {
    if (!confirmClear) return;
    const t = window.setTimeout(() => setConfirmClear(false), 5000);
    return () => window.clearTimeout(t);
  }, [confirmClear]);

  const handleDeleteOne = async (id: string) => {
    if (deletingId === id) return;
    if (confirmId !== id) {
      setConfirmId(id);
      return;
    }
    setConfirmId(null);
    setDeletingId(id);
    if (active?.id === id) setActive(null);
    try {
      await deleteSession(id);
    } finally {
      setDeletingId((cur) => (cur === id ? null : cur));
    }
  };

  const handleClearAll = async () => {
    if (clearing) return;
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    setClearing(true);
    setActive(null);
    try {
      await clearSessions();
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="screen scoreboard-page">
      <div className="scoreboard">
        <header className="room-banner sb-banner">
          <div className="room-banner-row">
            <button type="button" className="banner-back" onClick={() => setScreen('lobby')}>
              ← {STR.scoreboard.back}
            </button>
            <h1 className="sb-title">
              {STR.scoreboard.title}
              {authProfile && (
                <span className={`stats-source-pill ${authProfile.isAdmin ? 'is-admin-scope' : 'is-self-scope'}`} style={{ marginLeft: 10 }}>
                  {authProfile.isAdmin ? '全服档案' : `个人档案 · ${authProfile.playerId}`}
                </span>
              )}
            </h1>
            <div className="sb-banner-right">
              <span className="sb-total">
                {sessions ? STR.scoreboard.totalMatches.replace('{n}', String(sessions.length)) : STR.common.loading}
              </span>
              {authProfile?.isAdmin && sessions && sessions.length > 0 && (
                <button
                  type="button"
                  className={`sb-clear-btn ${confirmClear ? 'is-confirm' : ''}`}
                  disabled={clearing}
                  onClick={() => void handleClearAll()}
                >
                  {confirmClear ? STR.scoreboard.clearAllConfirm : STR.scoreboard.clearAll}
                </button>
              )}
            </div>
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
              const confirming = confirmId === s.id;
              return (
                <li key={s.id} className="sb-session-item">
                  <div
                    role="button"
                    tabIndex={0}
                    className="sb-record sb-session-card"
                    onClick={() => setActive(s)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActive(s);
                      }
                    }}
                  >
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
                      <div className="sb-head-actions">
                        <span className="sb-detail-link">{STR.scoreboard.viewDetail} →</span>
                        <button
                          type="button"
                          className={`sb-del-btn ${confirming ? 'is-confirm' : ''}`}
                          disabled={deletingId === s.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteOne(s.id);
                          }}
                        >
                          {confirming ? STR.scoreboard.deleteConfirm : STR.scoreboard.deleteOne}
                        </button>
                      </div>
                    </div>
                    <div className="sb-players">
                      {s.players.map((p) => {
                        const isMeName = !!playerName && p.name === playerName;
                        const playedDoggie =
                          isMeName &&
                          myHasFengYeCi &&
                          s.rounds.some((r) => r.players.some((rp) => rp.id === p.id && rp.roleId === FENG_YE_CI_ROLE_ID));
                        const playedJuYuan =
                          isMeName &&
                          myHasMuYunYao &&
                          s.rounds.some((r) => r.players.some((rp) => rp.id === p.id && rp.roleId === MU_YUN_YAO_ROLE_ID));
                        const playedFishy =
                          isMeName &&
                          myHasYinLinDu &&
                          s.rounds.some((r) => r.players.some((rp) => rp.id === p.id && rp.roleId === YIN_LIN_DU_ROLE_ID));
                        return (
                          <span
                            key={p.id}
                            className={`sb-player ${p.totalScore > 0 ? 'sb-player-win' : ''} ${isMeName ? 'sb-player-me' : ''}`}
                          >
                            <span className="sb-player-name">
                              {playedDoggie ? (
                                <WushuangPlayerIdentity name={p.name} serial={myWushuangSerial} compact />
                              ) : playedJuYuan ? (
                                <MuYunYaoPlayerIdentity name={p.name} compact />
                              ) : playedFishy ? (
                                <YinLinDuPlayerIdentity name={p.name} compact />
                              ) : (
                                p.name
                              )}
                            </span>
                            <em className={p.totalScore > 0 ? 'is-plus' : p.totalScore < 0 ? 'is-minus' : ''}>
                              {formatScore(p.totalScore)}
                            </em>
                          </span>
                        );
                      })}
                    </div>
                  </div>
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
              <div className="sb-modal-actions">
                <button
                  type="button"
                  className={`sb-del-btn ${confirmId === active.id ? 'is-confirm' : ''}`}
                  disabled={deletingId === active.id}
                  onClick={() => void handleDeleteOne(active.id)}
                >
                  {confirmId === active.id ? STR.scoreboard.deleteConfirm : STR.scoreboard.deleteOne}
                </button>
                <button type="button" className="sb-modal-close" onClick={() => setActive(null)}>
                  {STR.scoreboard.closeDetail}
                </button>
              </div>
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
