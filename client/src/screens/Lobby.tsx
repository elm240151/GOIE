// 大厅：大零壹帝国军事战略部门指导纲要——帝国羊皮战略档案卷封面。
import { useState } from 'react';
import { listRoles } from '@gdys/shared';
import { useStore } from '../store';
import { STR } from '../strings';

/** 帝国战略部星盾纹章（纯几何矢量） */
function EmpireCrest() {
  return (
    <svg className="empire-crest" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path
        d="M24 4L41 11V24.5C41 34.4 33.7 41.7 24 45C14.3 41.7 7 34.4 7 24.5V11L24 4Z"
        stroke="#d8b366"
        strokeWidth="1.6"
        fill="rgba(216,179,102,0.08)"
      />
      <path
        d="M24 9L36 14V24.2C36 31.4 30.8 36.8 24 39.4C17.2 36.8 12 31.4 12 24.2V14L24 9Z"
        stroke="rgba(216,179,102,0.45)"
        strokeWidth="1"
      />
      <path
        d="M24 14.5L26.4 20.6L33 21L27.9 25.1L29.5 31.5L24 27.9L18.5 31.5L20.1 25.1L15 21L21.6 20.6L24 14.5Z"
        fill="#d8b366"
      />
    </svg>
  );
}

export default function Lobby() {
  const connected = useStore((s) => s.connected);
  const playerName = useStore((s) => s.playerName);
  const createRoom = useStore((s) => s.createRoom);
  const joinRoom = useStore((s) => s.joinRoom);
  const setScreen = useStore((s) => s.setScreen);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const roleCount = listRoles().length;
  const setName = (name: string) => useStore.setState({ playerName: name.slice(0, 12) });
  const canJoin = /^\d{6}$/.test(code) && playerName.trim().length > 0;

  const doCreate = async () => {
    setBusy(true);
    await createRoom();
    setBusy(false);
  };
  const doJoin = async () => {
    if (!canJoin) return;
    setBusy(true);
    await joinRoom(code);
    setBusy(false);
  };

  return (
    <div className="screen lobby">
      <main className="dossier-cover">
        {/* 深胡桃漆木档案眉带 */}
        <header className="dossier-banner">
          <div className="dossier-banner-top">
            <span className="dossier-dept">{STR.lobby.empireHeader}</span>
            <span className={`dossier-conn ${connected ? 'is-on' : 'is-off'}`}>
              <span className="dossier-conn-dot" aria-hidden="true" />
              {connected ? STR.lobby.online : STR.lobby.offline}
            </span>
          </div>
          <div className="dossier-banner-main">
            <EmpireCrest />
            <div className="dossier-title-block">
              <h1 className="dossier-title">{STR.lobby.title}</h1>
            </div>
            <span className="dossier-seal" aria-hidden="true">{STR.lobby.seal}</span>
          </div>
        </header>

        {/* 暖羊皮纸操作主体 */}
        <section className="dossier-body">
          <label className="dossier-field">
            <span>{STR.lobby.nameLabel}</span>
            <input
              value={playerName}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !busy && connected && playerName.trim()) {
                  if (canJoin) void doJoin();
                  else void doCreate();
                }
              }}
              placeholder={STR.lobby.namePlaceholder}
              maxLength={12}
            />
          </label>

          <button
            className="btn dossier-primary-btn"
            disabled={busy || !connected || !playerName.trim()}
            onClick={doCreate}
          >
            {STR.lobby.create}
          </button>

          <div className="dossier-sep">
            <span>{STR.lobby.orJoin}</span>
          </div>

          <div className="dossier-join-row">
            <input
              className="dossier-code-input"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !busy && connected && canJoin) void doJoin();
              }}
              placeholder={STR.lobby.codePlaceholder}
              inputMode="numeric"
            />
            <button
              className="btn dossier-join-btn"
              disabled={busy || !connected || !canJoin}
              onClick={doJoin}
            >
              {STR.lobby.join}
            </button>
          </div>
        </section>

        {/* 底部档案索引栏 */}
        <footer className="dossier-foot">
          <span className="dossier-roster-stat">
            {STR.lobby.rosterStat.replace('{n}', String(roleCount))}
          </span>
          <button
            type="button"
            className="dossier-scores-btn"
            disabled={busy || !connected}
            onClick={() => setScreen('scoreboard')}
          >
            {STR.lobby.scores} →
          </button>
        </footer>
      </main>
    </div>
  );
}
