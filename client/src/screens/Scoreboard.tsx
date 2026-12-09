// 战绩页：服务端落盘的每局记录（鎏金顶栏 + 对局卡片）。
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
        <header className="room-hero sb-hero">
          <button type="button" className="btn room-hero-back" onClick={() => setScreen('lobby')}>
            ← {STR.scoreboard.back}
          </button>
          <h1 className="sb-title">🏆 {STR.scoreboard.title}</h1>
          <span className="sb-total-pill">
            {records ? STR.scoreboard.totalMatches.replace('{n}', String(records.length)) : STR.common.loading}
          </span>
        </header>

        {records === null ? (
          <p className="sb-empty">{STR.common.loading}</p>
        ) : records.length === 0 ? (
          <div className="sb-empty-card">
            <span className="sb-empty-icon" aria-hidden="true">🃏</span>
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
                    <span className="sb-time">
                      {STR.scoreboard.timeFormat
                        .replace('{m}', String(d.getMonth() + 1))
                        .replace('{d}', String(d.getDate()))
                        .replace('{h}', String(d.getHours()).padStart(2, '0'))
                        .replace('{min}', String(d.getMinutes()).padStart(2, '0'))}
                    </span>
                    <span className="sb-room">{STR.scoreboard.room} {r.roomId}</span>
                    <span className={winner ? 'sb-winner' : 'sb-draw'}>
                      {winner ? `👑 ${winner.name}` : STR.scoreboard.draw}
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
