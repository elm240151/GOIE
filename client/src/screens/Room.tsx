// 房间页：帝国战略选将台——深漆木页眉与准备进度条 + 席位条 + 左头像网格（席位筛选/搜索/随机选将）+ 右立绘战略档案卡。
import { useEffect, useMemo, useRef, useState } from 'react';
import { listRoles, type RoleDef } from '@gdys/shared';
import { useStore } from '../store';
import { STR } from '../strings';
import RoleAvatar from '../components/RoleAvatar';

type RoleFilter = 'all' | 'seated' | 'other' | 'avail';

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
  const [filter, setFilter] = useState<RoleFilter>('all');
  const [rollingId, setRollingId] = useState<string | null>(null);
  const rollTimer = useRef<number | null>(null);
  const tileRefs = useRef(new Map<string, HTMLButtonElement | null>());

  const roles = listRoles();
  const me = room?.players.find((p) => p.id === myId);
  const [inspectId, setInspectId] = useState<string>(() => me?.roleId || roles[0]?.id || '');

  useEffect(() => {
    if (me?.roleId && !rollingId) setInspectId(me.roleId);
  }, [me?.roleId, rollingId]);

  useEffect(() => {
    return () => {
      if (rollTimer.current != null) window.clearTimeout(rollTimer.current);
    };
  }, []);

  const q = roleQuery.trim().toLowerCase();
  const takenMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of room?.players ?? []) {
      if (p.roleId) m.set(p.roleId, p.name);
    }
    return m;
  }, [room?.players]);

  const filteredRoles = useMemo(() => {
    return roles.filter((def) => {
      if (filter === 'seated' && def.seatOrder === undefined) return false;
      if (filter === 'other' && def.seatOrder !== undefined) return false;
      if (filter === 'avail' && takenMap.has(def.id) && me?.roleId !== def.id) return false;
      if (!q) return true;
      return (
        def.name.toLowerCase().includes(q) ||
        def.skills.some((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
      );
    });
  }, [roles, q, filter, takenMap, me?.roleId]);

  if (!room) return null;

  const inspectedRole = roles.find((r) => r.id === (rollingId ?? inspectId)) ?? filteredRoles[0] ?? roles[0] ?? null;
  const inspectedTakenBy = inspectedRole ? (takenMap.get(inspectedRole.id) ?? null) : null;
  const inspectedIsMine = !!inspectedRole && me?.roleId === inspectedRole.id;
  const inspectedTakenByOther = inspectedTakenBy !== null && !inspectedIsMine;

  const readyCount = room.players.filter((p) => p.ready && (p.roleId || p.isBot)).length;
  const totalPlayers = room.players.length;
  const readyPct = totalPlayers > 0 ? Math.round((readyCount / totalPlayers) * 100) : 0;
  const allReady = totalPlayers >= 2 && readyCount === totalPlayers;

  const copyCode = () => {
    void navigator.clipboard.writeText(room.code).then(() => toast('info', STR.room.copied));
  };

  let startHint = '';
  if (me?.isHost) {
    if (totalPlayers < 2) startHint = STR.room.startHint.tooFew;
    else if (!allReady) startHint = STR.room.startHint.notAllReady;
  } else {
    startHint = STR.room.startHint.notHost;
  }

  const handleTileClick = (roleId: string) => {
    if (rollingId) return;
    setInspectId(roleId);
    const taken = takenMap.get(roleId);
    if (room.phase === 'lobby' && (!taken || me?.roleId === roleId)) {
      if (me?.roleId !== roleId) void selectRole(roleId);
    }
  };

  /** 一键随机选将：在可选角色中快速滚动高亮 9 步后落定并选中 */
  const handleRandomPick = () => {
    if (rollingId || room.phase !== 'lobby') return;
    const pool = (filteredRoles.length > 0 ? filteredRoles : roles).filter(
      (def) => !takenMap.has(def.id) || def.id === me?.roleId,
    );
    const candidates = pool.length > 1 ? pool.filter((d) => d.id !== me?.roleId) : pool;
    if (candidates.length === 0) return;

    const finalRole = candidates[Math.floor(Math.random() * candidates.length)]!;
    const steps = Math.min(9, Math.max(4, candidates.length));
    let step = 0;

    const tick = () => {
      step++;
      if (step >= steps) {
        setRollingId(null);
        setInspectId(finalRole.id);
        tileRefs.current.get(finalRole.id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        void selectRole(finalRole.id);
        return;
      }
      const next = candidates[Math.floor(Math.random() * candidates.length)]!;
      setRollingId(next.id);
      const delay = 45 + step * 14;
      rollTimer.current = window.setTimeout(tick, delay);
    };
    tick();
  };

  const skillTypeOf = (def: RoleDef, skillId: string, locked?: boolean): { label: string; cls: string } => {
    if (locked) return { label: STR.room.skillTypeLocked, cls: 'is-locked' };
    if (def.skillActions?.some((a) => a.skillId === skillId)) {
      return { label: STR.room.skillTypeActive, cls: 'is-active' };
    }
    return { label: STR.room.skillTypeTrigger, cls: 'is-trigger' };
  };

  return (
    <div className="screen room-page">
      <div className="room-layout">
        {/* 深漆木帝国页眉 + 房间准备进度条 */}
        <header className="room-banner">
          <div className="room-banner-row">
            <button type="button" className="banner-back" onClick={leaveRoom}>
              ← {STR.room.leave}
            </button>

            <button type="button" className="room-code-plaque" onClick={copyCode} title={STR.room.copy}>
              <span className="room-code-label">{STR.room.codeLabel}</span>
              <span className="room-code-num">{room.code}</span>
              <span className="room-copy-tip">{STR.room.copy}</span>
            </button>

            <div className="room-progress-box">
              <div className="room-progress-meta">
                <span>{STR.room.seatsTitle.replace('{n}', String(totalPlayers))}</span>
                <span className={allReady ? 'is-all-ready' : ''}>
                  {STR.room.readyProgress.replace('{done}', String(readyCount)).replace('{total}', String(totalPlayers))}
                </span>
              </div>
              <div className="room-progress-track">
                <div
                  className={`room-progress-fill ${allReady ? 'is-all-ready' : ''}`}
                  style={{ width: `${readyPct}%` }}
                />
              </div>
            </div>
          </div>
        </header>

        {/* 席位横排条 */}
        <section className="room-seats-strip">
          {room.players.map((p) => {
            const pRole = p.roleId ? roles.find((r) => r.id === p.roleId) : null;
            const roleName = p.isBot ? STR.room.bot : pRole?.name ?? STR.room.noRole;
            return (
              <div
                key={p.id}
                className={`seat-pill ${p.id === myId ? 'is-me' : ''} ${p.ready ? 'is-ready' : ''}`}
                onClick={() => {
                  if (pRole) setInspectId(pRole.id);
                }}
              >
                {pRole ? (
                  <RoleAvatar role={pRole} size="sm" />
                ) : (
                  <div className="seat-pill-blank" aria-hidden="true">
                    {p.name.slice(0, 1)}
                  </div>
                )}
                <div className="seat-pill-info">
                  <div className="seat-pill-name-row">
                    <span className="seat-pill-name">{p.name}</span>
                    {p.isHost && <em className="seat-badge seat-badge-host">{STR.room.host}</em>}
                    {p.id === myId && <em className="seat-badge">{STR.room.you}</em>}
                    {p.isBot && <em className="seat-badge">{STR.room.botTag}</em>}
                  </div>
                  <div className="seat-pill-sub">
                    <span className={`seat-pill-role ${pRole || p.isBot ? 'has-role' : ''}`}>{roleName}</span>
                    <span className={`seat-pill-ready ${p.ready ? 'is-on' : ''}`}>
                      {p.ready ? STR.room.readyState : STR.room.notReadyState}
                    </span>
                  </div>
                </div>
                {!p.connected && <em className="seat-badge seat-badge-danger">{STR.room.offlineBadge}</em>}
                {me?.isHost && room.phase === 'lobby' && p.isBot && (
                  <button
                    type="button"
                    className="seat-pill-remove"
                    title={STR.room.removeBot}
                    onClick={(e) => {
                      e.stopPropagation();
                      void removeBot(p.id);
                    }}
                  >
                    ×
                  </button>
                )}
                {p.isDev && (
                  <label
                    className="dev-draw-switch"
                    title={STR.room.devDrawHint}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={p.devDraw}
                      onChange={(e) => void setDevDraw(e.target.checked)}
                    />
                    <span className="dev-draw-label">{STR.room.devDraw}</span>
                  </label>
                )}
              </div>
            );
          })}
          {me?.isHost && room.phase === 'lobby' && totalPlayers < 6 && (
            <button type="button" className="seat-add-bot" onClick={() => void addBot()}>
              + {STR.room.addBot}
            </button>
          )}
        </section>

        {/* 主体选将台：左紧凑头像网格 + 右帝国角色立绘档案卡 */}
        <div className="roster-split">
          <section className="roster-left">
            <div className="roster-toolbar">
              <div className="roster-toolbar-left">
                <h2>{STR.room.selectRole}</h2>
                <span className="roster-count">
                  {q || filter !== 'all'
                    ? STR.room.roleMatchCount.replace('{n}', String(filteredRoles.length)).replace('{total}', String(roles.length))
                    : STR.room.roleCount.replace('{n}', String(roles.length))}
                </span>
              </div>
              <div className="roster-toolbar-right">
                <button
                  type="button"
                  className={`roster-random-btn ${rollingId ? 'is-rolling' : ''}`}
                  disabled={room.phase !== 'lobby' || !!rollingId}
                  onClick={handleRandomPick}
                >
                  {rollingId ? STR.room.randomRolling : me?.roleId ? STR.room.randomChange : STR.room.randomPick}
                </button>
                <div className="roster-search">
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
                      className="roster-search-clear"
                      aria-label={STR.room.roleSearchClear}
                      onClick={() => setRoleQuery('')}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="roster-filter-bar" role="tablist">
              {(
                [
                  ['all', STR.room.roleFilterAll],
                  ['seated', STR.room.roleFilterSeated],
                  ['other', STR.room.roleFilterOther],
                  ['avail', STR.room.roleFilterAvail],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={filter === key}
                  className={`roster-filter-chip ${filter === key ? 'is-active' : ''}`}
                  onClick={() => setFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            {filteredRoles.length === 0 ? (
              <p className="roster-empty">{STR.room.roleEmpty}</p>
            ) : (
              <div className="roster-grid">
                {filteredRoles.map((def) => {
                  const takenBy = takenMap.get(def.id) ?? null;
                  const mine = me?.roleId === def.id;
                  const takenOther = takenBy !== null && !mine;
                  const inspecting = inspectedRole?.id === def.id;
                  const isRolling = rollingId === def.id;
                  return (
                    <button
                      key={def.id}
                      ref={(el) => {
                        tileRefs.current.set(def.id, el);
                      }}
                      type="button"
                      className={`roster-tile ${mine ? 'is-mine' : ''} ${takenOther ? 'is-taken' : ''} ${inspecting ? 'is-inspecting' : ''} ${isRolling ? 'is-rolling' : ''}`}
                      onClick={() => handleTileClick(def.id)}
                    >
                      <RoleAvatar role={def} size="md" />
                      <span className="roster-tile-name">{def.name}</span>
                      {mine && <span className="roster-tile-tag is-mine">{STR.room.roleYours}</span>}
                      {takenOther && <span className="roster-tile-tag is-taken">{takenBy}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <aside className="roster-detail">
            {inspectedRole ? (
              <>
                <div className="detail-banner">
                  <div className="detail-banner-meta">
                    <span className="detail-seat-tag">
                      {inspectedRole.seatOrder !== undefined
                        ? STR.room.roleSeatBadge.replace('{n}', String(inspectedRole.seatOrder))
                        : STR.room.roleMemberBadge}
                    </span>
                    <span className={`detail-state ${inspectedIsMine ? 'is-mine' : inspectedTakenByOther ? 'is-taken' : 'is-avail'}`}>
                      {inspectedIsMine
                        ? STR.room.roleYours
                        : inspectedTakenByOther
                          ? STR.room.roleTaken.replace('{name}', inspectedTakenBy!)
                          : STR.room.roleAvail}
                    </span>
                  </div>
                  <div className="detail-portrait-wrap">
                    <RoleAvatar role={inspectedRole} size="lg" />
                    <h3 className="detail-name">{inspectedRole.name}</h3>
                  </div>
                </div>

                <div className="detail-skills">
                  {inspectedRole.skills.map((s) => {
                    const kind = skillTypeOf(inspectedRole, s.id, s.locked);
                    return (
                      <div key={s.id} className="detail-skill-item">
                        <div className="detail-skill-head">
                          <span className="detail-skill-name">【{s.name}】</span>
                          <em className={`detail-skill-type ${kind.cls}`}>{kind.label}</em>
                        </div>
                        <p className="detail-skill-desc">{s.description}</p>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="detail-empty">{STR.room.rolePickHint}</p>
            )}

            <div className="detail-actions">
              {inspectedRole && !inspectedIsMine && !inspectedTakenByOther && room.phase === 'lobby' && (
                <button
                  type="button"
                  className="btn detail-pick-btn"
                  onClick={() => void selectRole(inspectedRole.id)}
                >
                  {STR.room.roleSelectBtn}
                </button>
              )}
              <div className="detail-actions-row">
                <button
                  type="button"
                  className={`btn detail-ready-btn ${me?.ready ? 'is-cancel' : ''}`}
                  disabled={!me?.roleId}
                  onClick={() => void setReady(!me?.ready)}
                >
                  {!me?.roleId ? STR.room.needRoleFirst : me?.ready ? STR.room.cancelReady : STR.room.ready}
                </button>
                {me?.isHost && (
                  <button
                    type="button"
                    className="btn detail-start-btn"
                    disabled={totalPlayers < 2 || !allReady}
                    onClick={() => void startGame()}
                  >
                    {startHint || STR.room.canStart}
                  </button>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
