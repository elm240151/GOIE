// 战绩页：帝国战略档案风——深漆木页眉 + 羊皮纸战绩纪要。
import { useEffect } from 'react';
import { useStore } from '../store';
import { STR } from '../strings';

export default function Scoreboard() {
  const records = useStore((s) => s.records);
  const playerName = useStore((s) => s.playerName);
  const fetchScores = useStore((s) => s.fetchScores);
  const setScreen = useStore((s) => s.setScreen);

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
              {records ? STR.scoreboard.totalMatches.replace('{n}', String(records.length)) : STR.common.loading}
            </span>
          </div>
        </header>

        {records === null ? (
          <p className="sb-empty">{STR.common.loading}</p>
        ) : records.length === 0 ? (
          <div className="sb-empty-card">
            <p>{STR.scoreboard.empty}</p>
          </div>
        ) : (
          <ul className="sb-list">
            {records.map((r, i) => {
              const winner = r.players.find((p) => p.id === r.winnerId);
              const d = new Date(r.at);
              return (
                <li key={i} className={`sb-record ${winner ? 'sb-record-win' : 'sb-record-draw'}`}>
                  <div className="sb-head">
                    <div className="sb-meta">
                      <span className="sb-time">
                        {STR.scoreboard.timeFormat
                          .replace('{m}', String(d.getMonth() + 1))
                          .replace('{d}', String(d.getDate()))
                          .replace('{h}', String(d.getHours()).padStart(2, '0'))
                          .replace('{min}', String(d.getMinutes()).padStart(2, '0'))}
                      </span>
                      <span className="sb-dot" aria-hidden="true">·</span>
                      <span className="sb-room">{STR.scoreboard.room} {r.roomId}</span>
                    </div>
                    <span className={winner ? 'sb-winner' : 'sb-draw'}>
                      {winner ? (
                        <>
                          <em className="sb-win-seal">胜</em>
                          <span>{winner.name}</span>
                        </>
                      ) : (
                        STR.scoreboard.draw
                      )}
                    </span>
                  </div>
                  <div className="sb-players">
                    {r.players.map((p) => {
                      const isWin = p.id === r.winnerId;
                      const isMeName = !!playerName && p.name === playerName;
                      return (
                        <span
                          key={p.id}
                          className={`sb-player ${isWin ? 'sb-player-win' : ''} ${isMeName ? 'sb-player-me' : ''}`}
                        >
                          <span className="sb-player-name">{p.name}</span>
                          <em className={p.score > 0 ? 'is-plus' : p.score < 0 ? 'is-minus' : ''}>
                            {p.score > 0 ? `+${p.score}` : p.score}
                          </em>
                        </span>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
