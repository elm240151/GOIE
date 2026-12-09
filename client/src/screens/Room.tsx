// 房间页：鎏金顶栏 + 横排紧凑座位卡 + 角色画廊（搜索/仅看可选）+ 悬浮底栏。
import { useMemo, useState } from 'react';
import { listRoles } from '@gdys/shared';
import { useStore } from '../store';
import { STR } from '../strings';
import RoleCard from '../components/RoleCard';

export default function Room() {
  const room = useStore((s) => s.room);
  const myId = useStore((s) => s.myId);
  const selectRole = useStore((s) => s.selectRole);
  const setReady = useStore((s) => s.setReady);
  const startGame = useStore((s) => s.startGame);
  const leaveRoom = useStore((s) => s.leaveRoom);
  const addBot = useStore((s) => s.addBot);
  const removeBot = useStore((s) => s.removeBot);
  const setDevDraw = useStore((s) => s.setDevDraw);
  const toast = useStore((s) => s.toast);
  const [roleQuery, setRoleQuery] = useState('');
  const [onlyAvail, setOnlyAvail] = useState(false);

  const roles = listRoles();
  const q = roleQuery.trim().toLowerCase();
  const takenMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of room?.players ?? []) {
      if (p.roleId) m.set(p.roleId, p.name);
    }
    return m;
  }, [room?.players]);

  const me = room?.players.find((p) => p.id === myId);

  const filteredRoles = useMemo(() => {
    return roles.filter((def) => {
      if (onlyAvail && takenMap.has(def.id) && me?.roleId !== def.id) return false;
      if (!q) return true;
      return (
        def.name.toLowerCase().includes(q) ||
        def.skills.some((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
      );
    });
  }, [roles, q, onlyAvail, takenMap, me?.roleId]);

  if (!room) return null;
  // 人机白板自动准备、免选角色
  const allReady = room.players.length >= 2 && room.players.every((p) => p.ready && (p.roleId || p.isBot));

  const copyCode = () => {
    void navigator.clipboard.writeText(room.code).then(() => toast('info', STR.room.copied));
  };

  let startHint = '';
  if (me?.isHost) {
    if (room.players.length < 2) startHint = STR.room.startHint.tooFew;
    else if (!allReady) startHint = STR.room.startHint.notAllReady;
  } else {
    startHint = STR.room.startHint.notHost;
  }

  return (
    <div className="screen room-page">
      <div className="room">
        <header className="room-hero">
          <button type="button" className="btn room-hero-back" onClick={leaveRoom}>
            ← {STR.room.leave}
          </button>
          <button type="button" className="room-code" onClick={copyCode} title={STR.room.copy}>
            <span className="room-code-label">{STR.room.codeLabel}</span>
            <span className="room-code-num">{room.code}</span>
            <span className="room-copy-tip">{STR.room.copy}</span>
          </button>
          <span className="room-phase">
            {STR.room.seatsTitle.replace('{n}', String(room.players.length))}
            {room.phase === 'lobby' ? ` · ${STR.room.waitHost}` : ''}
          </span>
        </header>

        <section className="room-seats-grid">
          {room.players.map((p) => {
            const roleName = p.isBot ? STR.room.bot : roles.find((r) => r.id === p.roleId)?.name ?? STR.room.noRole;
            const hasRole = p.isBot || !!p.roleId;
            return (
              <div key={p.id} className={`room-seat-card ${p.id === myId ? 'room-seat-me' : ''} ${p.ready ? 'room-seat-is-ready' : ''}`}>
                <div className="room-seat-top">
                  <span className="room-seat-avatar" aria-hidden="true">
                    {p.name.slice(0, 1)}
                  </span>
                  <div className="room-seat-id">
                    <div className="room-seat-name">
                      <span className="room-seat-name-text">{p.name}</span>
                      {p.isHost && <em className="tag tag-gold">{STR.room.host}</em>}
                      {p.id === myId && <em className="tag">{STR.room.you}</em>}
                      {p.isBot && <em className="tag room-tag-bot">{STR.room.botTag}</em>}
                    </div>
                    <div className={`room-seat-role ${hasRole ? 'room-seat-role-picked' : ''}`}>{roleName}</div>
                  </div>
                </div>
                <div className="room-seat-foot">
                  <span className={`room-ready-pill ${p.ready ? 'ready-on' : ''}`}>
                    {p.ready ? `✓ ${STR.room.readyState}` : STR.room.notReadyState}
                  </span>
                  {!p.connected && <em className="tag tag-danger">{STR.room.offlineBadge}</em>}
                  {me?.isHost && room.phase === 'lobby' && p.isBot && (
                    <button type="button" className="btn btn-ghost room-seat-remove" onClick={() => void removeBot(p.id)}>
                      {STR.room.removeBot}
                    </button>
                  )}
                  {p.isDev && (
                    <label className="dev-draw-switch" title={STR.room.devDrawHint}>
                      <input
                        type="checkbox"
                        checked={p.devDraw}
                        onChange={(e) => void setDevDraw(e.target.checked)}
                      />
                      <span className="dev-draw-label">{STR.room.devDraw}</span>
                    </label>
                  )}
                </div>
              </div>
            );
          })}
          {me?.isHost && room.phase === 'lobby' && room.players.length < 6 && (
            <button type="button" className="room-add-bot-card" onClick={() => void addBot()}>
              <span className="room-add-bot-plus">+</span>
              <span>{STR.room.addBot}</span>
            </button>
          )}
        </section>

        <section className="room-roles">
          <div className="room-roles-head">
            <h2>
              {STR.room.selectRole}
              <span className="room-role-count">
                {q || onlyAvail
                  ? STR.room.roleMatchCount.replace('{n}', String(filteredRoles.length)).replace('{total}', String(roles.length))
                  : STR.room.roleCount.replace('{n}', String(roles.length))}
              </span>
            </h2>
            <div className="room-roles-tools">
              <div className="role-filter-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={!onlyAvail}
                  className={`role-filter-tab ${!onlyAvail ? 'is-active' : ''}`}
                  onClick={() => setOnlyAvail(false)}
                >
                  {STR.room.roleFilterAll}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={onlyAvail}
                  className={`role-filter-tab ${onlyAvail ? 'is-active' : ''}`}
                  onClick={() => setOnlyAvail(true)}
                >
                  {STR.room.roleFilterAvail}
                </button>
              </div>
              <div className="role-search">
                <input
                  type="text"
                  value={roleQuery}
                  onChange={(e) => setRoleQuery(e.target.value)}
                  placeholder={STR.room.roleSearchPlaceholder}
                  aria-label={STR.room.roleSearchPlaceholder}
                />
                {roleQuery && (
                  <button
                    type="button"
                    className="role-search-clear"
                    aria-label={STR.room.roleSearchClear}
                    onClick={() => setRoleQuery('')}
                  >
                    ×
                  </button>
                )}
              </div>
            </div>
          </div>
          {filteredRoles.length === 0 ? (
            <p className="role-empty">{STR.room.roleEmpty}</p>
          ) : (
            <div className="role-grid">
              {filteredRoles.map((def) => (
                <RoleCard
                  key={def.id}
                  def={def}
                  takenBy={takenMap.get(def.id) ?? null}
                  mine={me?.roleId === def.id}
                  disabled={room.phase !== 'lobby'}
                  onSelect={() => void selectRole(def.id)}
                />
              ))}
            </div>
          )}
        </section>

        <footer className="room-actions">
          <button
            type="button"
            className={`btn btn-big ${me?.ready ? 'btn-secondary' : 'btn-primary'}`}
            disabled={!me?.roleId}
            onClick={() => void setReady(!me?.ready)}
          >
            {!me?.roleId ? STR.room.needRoleFirst : me?.ready ? STR.room.cancelReady : STR.room.ready}
          </button>
          {me?.isHost && (
            <button
              type="button"
              className="btn btn-gold btn-big"
              disabled={room.players.length < 2 || !allReady}
              onClick={() => void startGame()}
            >
              {startHint || STR.room.canStart}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
