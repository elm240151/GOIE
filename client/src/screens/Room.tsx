// 房间页：帝国选将台——Google M3 顶栏与准备进度条 + 3列席位网格 + 左 4 列头像网格（前八席/教谕院/群星署筛选 + 形态折叠）+ 右立绘详情与形态切换。
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { getRoleMeta, getRoleOriginId, hasSkinOwnership, listRoles, type RoleDef } from '@gdys/shared';
import { useStore } from '../store';
import { STR } from '../strings';
import RoleAvatar, { preloadRoleAvatars } from '../components/RoleAvatar';
import HolographicSkinCard from '../components/HolographicSkinCard';
import { MuYunYaoHoloCard, MuYunYaoPlayerIdentity, SheepLimitedTierBadge } from '../components/MuYunYaoShowcase';
import { isMuYunYaoSkin } from '../skinConfigs/juyuanMuYunYao';
import {
  PreciousSilverTierBadge,
  YinLinDuEntranceBanner,
  YinLinDuHoloCard,
  YinLinDuPlayerIdentity,
} from '../components/YinLinDuShowcase';
import { isYinLinDuSkin } from '../skinConfigs/fishyYinLinDu';
import { getSeasonSkinById } from '../skinConfigs/seasonSkins';
import {
  FengYeCiEntranceBanner,
  useWushuangSerial,
  WushuangPlayerIdentity,
} from '../components/WushuangShowcase';
import { FENG_YE_CI_CONFIG, isFengYeCiSkin, type FengYeCiForm } from '../skinConfigs/doggieFengYeCi';
import { useSlidingThumb } from '../hooks/useSlidingThumb';
import { getRoleSkinDef, getRoleSkinId, listRoleSkins, resolvePlayerSkinId, setRoleSkin, useSkins } from '../skins';

type RoleFilter = 'all' | 'top8' | 'teachers' | 'stars' | 'avail';

// FMVP 静态收藏闪卡四角/边缘微钻星芒（严格避开中心面部，无鼠标 3D 视差）
const FMVP_FOIL_SPARKLES = [
  { x: 14, y: 16, s: 11, d: 0.0 },
  { x: 82, y: 14, s: 13, d: 0.8 },
  { x: 88, y: 46, s: 9, d: 1.7 },
  { x: 12, y: 66, s: 10, d: 2.2 },
  { x: 84, y: 84, s: 12, d: 1.1 },
  { x: 24, y: 88, s: 10, d: 2.8 },
] as const;

export default function Room() {
  const room = useStore((s) => s.room);
  const authProfile = useStore((s) => s.authProfile);
  const myId = useStore((s) => s.myId);
  const selectRole = useStore((s) => s.selectRole);
  const setRoomMode = useStore((s) => s.setRoomMode);
  const bpBan = useStore((s) => s.bpBan);
  const bpPick = useStore((s) => s.bpPick);
  const setReady = useStore((s) => s.setReady);
  const startGame = useStore((s) => s.startGame);
  const leaveRoom = useStore((s) => s.leaveRoom);
  const addBot = useStore((s) => s.addBot);
  const removeBot = useStore((s) => s.removeBot);
  const setDevDraw = useStore((s) => s.setDevDraw);
  const syncRoleSkin = useStore((s) => s.syncRoleSkin);
  const toast = useStore((s) => s.toast);

  const [roleQuery, setRoleQuery] = useState('');
  const [filter, setFilter] = useState<RoleFilter>('all');
  const [rollingId, setRollingId] = useState<string | null>(null);
  const [pickingForId, setPickingForId] = useState<string | null>(null);
  const rollTimer = useRef<number | null>(null);
  const tileRefs = useRef(new Map<string, HTMLButtonElement | null>());

  const roles = useMemo(() => listRoles(), []);
  const skins = useSkins();
  const me = room?.players.find((p) => p.id === myId);
  const [inspectId, setInspectId] = useState<string>(() => me?.roleId || roles[0]?.id || '');

  useEffect(() => {
    if (me?.roleId && !rollingId) setInspectId(me.roleId);
  }, [me?.roleId, rollingId]);

  const myEquippedSkin = me?.roleId ? (getRoleSkinId(me.roleId, skins) ?? 'default') : '';
  const myWushuangSerial = useWushuangSerial();
  const [fycPreviewForm, setFycPreviewForm] = useState<FengYeCiForm>('A');
  const doggieHasFycSkin = isFengYeCiSkin('doggie', getRoleSkinId('doggie', skins));
  useEffect(() => {
    if (!doggieHasFycSkin) return;
    const id = window.setInterval(() => {
      setFycPreviewForm((cur) => (cur === 'A' ? 'B' : 'A'));
    }, FENG_YE_CI_CONFIG.autoCycleMs);
    return () => window.clearInterval(id);
  }, [doggieHasFycSkin]);
  useEffect(() => {
    if (!me?.roleId) return;
    const fyc = isFengYeCiSkin(me.roleId, myEquippedSkin);
    syncRoleSkin(myEquippedSkin || 'default', fyc ? { serial: myWushuangSerial } : undefined);
  }, [me?.roleId, myEquippedSkin, myWushuangSerial, syncRoleSkin]);

  useEffect(() => {
    return () => {
      if (rollTimer.current != null) window.clearTimeout(rollTimer.current);
    };
  }, []);

  /** 按本体分组：每个本体携带 [本体, ...衍生形态]，选角网格里 4 列排本体、详情卡内切换形态 */
  const { baseRoles, formsByOrigin } = useMemo(() => {
    const byOrigin = new Map<string, RoleDef[]>();
    const bases: RoleDef[] = [];
    for (const r of roles) {
      const m = getRoleMeta(r.id);
      if (!m.originRoleId) {
        bases.push(r);
        byOrigin.set(r.id, [r]);
      }
    }
    for (const r of roles) {
      const m = getRoleMeta(r.id);
      if (m.originRoleId) {
        const list = byOrigin.get(m.originRoleId);
        if (list) list.push(r);
        else {
          bases.push(r);
          byOrigin.set(r.id, [r]);
        }
      }
    }
    return { baseRoles: bases, formsByOrigin: byOrigin };
  }, [roles]);

  const q = roleQuery.trim().toLowerCase();
  /** 同源互斥：本体与其所有衍生形态共享一个占位（originId → 选走者） */
  const takenOriginMap = useMemo(() => {
    const m = new Map<string, { playerId: string; name: string }>();
    for (const p of room?.players ?? []) {
      if (p.roleId) m.set(getRoleOriginId(p.roleId), { playerId: p.id, name: p.name });
    }
    return m;
  }, [room?.players]);

  const roleMatchesQuery = (def: RoleDef) =>
    !q ||
    def.name.toLowerCase().includes(q) ||
    def.skills.some((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q));

  const filteredBases = useMemo(() => {
    return baseRoles.filter((base) => {
      const meta = getRoleMeta(base.id);
      const forms = formsByOrigin.get(base.id) ?? [base];
      if (filter === 'top8' && meta.faction !== 'top8') return false;
      if (filter === 'teachers' && meta.faction !== 'teachers') return false;
      if (filter === 'stars' && meta.faction !== 'stars') return false;
      const taken = takenOriginMap.get(base.id);
      if (filter === 'avail' && taken && taken.playerId !== myId) return false;
      return forms.some(roleMatchesQuery);
    });
  }, [baseRoles, formsByOrigin, q, filter, takenOriginMap, myId]);

  const activeInspectId = rollingId ?? inspectId;
  const inspectedRole = roles.find((r) => r.id === activeInspectId) ?? filteredBases[0] ?? roles[0] ?? null;
  const inspectedMeta = inspectedRole ? getRoleMeta(inspectedRole.id) : null;
  const inspectedOriginId = inspectedRole ? (inspectedMeta?.originRoleId ?? inspectedRole.id) : null;
  const inspectedForms = inspectedOriginId ? (formsByOrigin.get(inspectedOriginId) ?? (inspectedRole ? [inspectedRole] : [])) : [];
  const inspectedBaseId = inspectedForms[0]?.id ?? inspectedRole?.id ?? '';
  const activeFormIdx = inspectedRole ? inspectedForms.findIndex((f) => f.id === inspectedRole.id) : -1;
  const safeFormIdx = activeFormIdx >= 0 ? activeFormIdx : 0;

  const carouselViewportRef = useRef<HTMLDivElement | null>(null);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [viewportW, setViewportW] = useState(374);
  const swipeRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    startTime: number;
    locked: 'h' | 'v' | null;
    dx: number;
  } | null>(null);

  useEffect(() => {
    if (inspectedForms.length > 1) {
      preloadRoleAvatars(inspectedForms.map((f) => f.id));
    }
  }, [inspectedBaseId]);

  useEffect(() => {
    swipeRef.current = null;
    setDragOffset(0);
    setIsDragging(false);
  }, [inspectedBaseId, inspectedRole?.id]);

  const {
    containerRef: formSwitchRef,
    thumbStyle: formThumbStyle,
    ready: formThumbReady,
  } = useSlidingThumb(inspectedRole?.id);

  if (!room) return null;
  const inspectedOriginTaken = inspectedOriginId ? (takenOriginMap.get(inspectedOriginId) ?? null) : null;
  const inspectedTakenBy = inspectedOriginTaken ? inspectedOriginTaken.name : null;
  const isMatch = room.mode === 'match';
  const pickingSeat =
    me?.isHost && room.phase === 'lobby' && !isMatch && pickingForId
      ? (room.players.find((p) => p.id === pickingForId && p.isBot) ?? null)
      : null;
  const targetSeatId = pickingSeat ? pickingSeat.id : myId;
  const targetSeat = pickingSeat ?? me;

  const inspectedIsMine = !!inspectedRole && targetSeat?.roleId === inspectedRole.id;
  const inspectedTakenByOther = inspectedOriginTaken !== null && inspectedOriginTaken.playerId !== targetSeatId;

  const isBp = room.phase === 'bp' && !!room.bp;
  const bp = room.bp;
  const bpActorId = bp ? (bp.order[bp.actorIndex] ?? null) : null;
  const bpActor = bpActorId ? (room.players.find((p) => p.id === bpActorId) ?? null) : null;
  const isMyBpTurn = isBp && bpActorId === myId;
  const bannedSet = new Set(bp?.bannedRoleIds ?? []);
  const myUsedOrigins = new Set((myId ? room.usedOriginsByPlayer[myId] : undefined) ?? []);

  const inspectedIsBanned = !!inspectedRole && bannedSet.has(inspectedRole.id);
  const inspectedUsedByMe = !!inspectedOriginId && myUsedOrigins.has(inspectedOriginId);

  const readyCount = room.players.filter(
    (p) => p.ready && (isMatch || p.roleId || p.isBot),
  ).length;
  const totalPlayers = room.players.length;
  const readyPct = totalPlayers > 0 ? Math.round((readyCount / totalPlayers) * 100) : 0;
  const allReady = totalPlayers >= 2 && readyCount === totalPlayers;

  const copyCode = () => {
    const done = () => toast('info', STR.room.copied);
    const fallbackCopy = () => {
      const ta = document.createElement('textarea');
      ta.value = room.code;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        if (document.execCommand('copy')) done();
      } finally {
        document.body.removeChild(ta);
      }
    };
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(room.code).then(done, fallbackCopy);
    } else {
      fallbackCopy();
    }
  };

  let startHint = '';
  if (me?.isHost) {
    if (totalPlayers < 2) startHint = STR.room.startHint.tooFew;
    else if (!allReady) startHint = STR.room.startHint.notAllReady;
  } else {
    startHint = STR.room.startHint.notHost;
  }

  const pickOrInspect = (roleId: string) => {
    if (rollingId) return;
    setInspectId(roleId);
    if (isBp) return; // BP 阶段先查看详情，再点右侧「禁用此形态 / 锁定选用」防误触
    if (isMatch) return; // 比赛模式大厅仅预览角色，BP 阶段再选
    const taken = takenOriginMap.get(getRoleOriginId(roleId));
    if (room.phase === 'lobby' && (!taken || taken.playerId === targetSeatId)) {
      if (targetSeat?.roleId !== roleId) void selectRole(roleId, pickingSeat?.id);
    }
  };

  const handleCarouselPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (inspectedForms.length <= 1 || rollingId) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    setViewportW(carouselViewportRef.current?.clientWidth || 374);
    swipeRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      locked: null,
      dx: 0,
    };
  };

  const handleCarouselPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const sw = swipeRef.current;
    if (!sw || sw.id !== e.pointerId) return;
    const rawDx = e.clientX - sw.startX;
    const rawDy = e.clientY - sw.startY;
    if (sw.locked === null) {
      if (Math.abs(rawDx) < 8 && Math.abs(rawDy) < 8) return;
      if (Math.abs(rawDx) > Math.abs(rawDy) * 1.15) {
        sw.locked = 'h';
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setIsDragging(true);
      } else {
        sw.locked = 'v';
        swipeRef.current = null;
        return;
      }
    }
    if (sw.locked === 'h') {
      const w = carouselViewportRef.current?.clientWidth || 374;
      const canGoPrev = safeFormIdx > 0;
      const canGoNext = safeFormIdx < inspectedForms.length - 1;
      const atEdge = (rawDx > 0 && !canGoPrev) || (rawDx < 0 && !canGoNext);
      const damped = atEdge ? rawDx * 0.28 : Math.max(-w, Math.min(w, rawDx));
      sw.dx = rawDx;
      setDragOffset(damped);
    }
  };

  const finishCarouselSwipe = (e: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    const sw = swipeRef.current;
    if (!sw || sw.id !== e.pointerId) return;
    const elapsed = Math.max(1, performance.now() - sw.startTime);
    const velocity = sw.dx / elapsed;
    const w = carouselViewportRef.current?.clientWidth || 374;
    if (commit && sw.locked === 'h') {
      const shouldNext = (sw.dx < -w * 0.22 || (velocity < -0.35 && sw.dx < -18)) && safeFormIdx < inspectedForms.length - 1;
      const shouldPrev = (sw.dx > w * 0.22 || (velocity > 0.35 && sw.dx > 18)) && safeFormIdx > 0;
      if (shouldNext) {
        const nextForm = inspectedForms[safeFormIdx + 1];
        if (nextForm) pickOrInspect(nextForm.id);
      } else if (shouldPrev) {
        const prevForm = inspectedForms[safeFormIdx - 1];
        if (prevForm) pickOrInspect(prevForm.id);
      }
    }
    swipeRef.current = null;
    setIsDragging(false);
    setDragOffset(0);
  };

  const visualProgress = safeFormIdx - dragOffset / Math.max(200, viewportW);

  /** 一键随机选将：在当前筛选结果下的所有可选形态（含衍生形态）中滚动高亮落定 */
  const handleRandomPick = () => {
    if (rollingId || room.phase !== 'lobby') return;
    const basePool = filteredBases.length > 0 ? filteredBases : baseRoles;
    const allForms = basePool.flatMap((b) => formsByOrigin.get(b.id) ?? [b]);
    const avail = allForms.filter((f) => {
      const taken = takenOriginMap.get(getRoleOriginId(f.id));
      return !taken || taken.playerId === targetSeatId;
    });
    const implementedAvail = avail.filter((f) => !f.unimplemented);
    const pool = implementedAvail.length > 0 ? implementedAvail : avail;
    const candidates = pool.length > 1 ? pool.filter((f) => f.id !== targetSeat?.roleId) : pool;
    if (candidates.length === 0) return;

    const finalRole = candidates[Math.floor(Math.random() * candidates.length)]!;
    const steps = Math.min(9, Math.max(4, candidates.length));
    let step = 0;

    const tick = () => {
      step++;
      if (step >= steps) {
        setRollingId(null);
        setInspectId(finalRole.id);
        const originId = getRoleMeta(finalRole.id).originRoleId ?? finalRole.id;
        tileRefs.current.get(originId)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        void selectRole(finalRole.id, pickingSeat?.id);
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

  const factionBadgeText = (def: RoleDef): string => {
    const meta = getRoleMeta(def.id);
    if (meta.faction === 'top8') {
      const origin = meta.originRoleId ? roles.find((r) => r.id === meta.originRoleId) : def;
      const seat = origin?.seatOrder;
      return seat && seat <= 8
        ? `${STR.room.factionName.top8} · ${STR.room.roleSeatBadge.replace('{n}', String(seat))}`
        : STR.room.factionName.top8;
    }
    return STR.room.factionName[meta.faction];
  };

  return (
    <div className="screen room-page">
      <FengYeCiEntranceBanner />
      <YinLinDuEntranceBanner />
      <div className="room-layout">
        {/* 顶栏 + 准备进度条 */}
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

            <div className="room-mode-pill">
              <span className={`room-mode-tag ${isMatch ? 'is-match' : 'is-casual'}`}>
                {isMatch ? STR.room.modeMatchTag : STR.room.modeCasualTag}
              </span>
              {me?.isHost && room.phase === 'lobby' && room.roundNumber === 0 && (
                <button
                  type="button"
                  className="room-mode-switch"
                  onClick={() => void setRoomMode(isMatch ? 'casual' : 'match')}
                >
                  切换为{isMatch ? STR.lobby.modeCasual : STR.lobby.modeMatch}
                </button>
              )}
            </div>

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

        {/* 席位网格（自动分行，人多不撑宽） */}
        <section className="room-seats-strip">
          {room.players.map((p) => {
            const pRole = p.roleId ? roles.find((r) => r.id === p.roleId) : null;
            const roleName = pRole ? pRole.name : p.isBot ? STR.room.bot : STR.room.noRole;
            const isPickingThis = pickingSeat?.id === p.id;
            const canPickBot = !!me?.isHost && room.phase === 'lobby' && !isMatch && p.isBot;
            return (
              <div
                key={p.id}
                className={`seat-pill ${p.id === myId ? 'is-me' : ''} ${p.ready ? 'is-ready' : ''} ${isPickingThis ? 'is-me' : ''}`}
                title={canPickBot ? '点击为该人机指定角色' : undefined}
                onClick={() => {
                  if (canPickBot) {
                    setPickingForId(isPickingThis ? null : p.id);
                  } else if (p.id === myId) {
                    setPickingForId(null);
                  }
                  if (pRole) setInspectId(pRole.id);
                }}
              >
                {pRole ? (
                  <RoleAvatar
                    role={pRole}
                    size="sm"
                    skinId={resolvePlayerSkinId(
                      pRole.id,
                      { isMe: p.id === myId, isBot: p.isBot, remoteSkinId: p.roleSkinId },
                      skins,
                    )}
                    fengYeCiPreviewForm={fycPreviewForm}
                  />
                ) : (
                  <div className="seat-pill-blank" aria-hidden="true">
                    {p.name.slice(0, 1)}
                  </div>
                )}
                <div className="seat-pill-info">
                  <div className="seat-pill-name-row">
                    {pRole &&
                    isFengYeCiSkin(
                      pRole.id,
                      resolvePlayerSkinId(
                        pRole.id,
                        { isMe: p.id === myId, isBot: p.isBot, remoteSkinId: p.roleSkinId },
                        skins,
                      ),
                    ) ? (
                      <WushuangPlayerIdentity
                        name={p.name}
                        serial={p.id === myId ? myWushuangSerial : (p.roleSkinSerial ?? 'No.001')}
                        compact
                      />
                    ) : pRole &&
                      isMuYunYaoSkin(
                        pRole.id,
                        resolvePlayerSkinId(
                          pRole.id,
                          { isMe: p.id === myId, isBot: p.isBot, remoteSkinId: p.roleSkinId },
                          skins,
                        ),
                      ) ? (
                      <MuYunYaoPlayerIdentity name={p.name} compact />
                    ) : pRole &&
                      isYinLinDuSkin(
                        pRole.id,
                        resolvePlayerSkinId(
                          pRole.id,
                          { isMe: p.id === myId, isBot: p.isBot, remoteSkinId: p.roleSkinId },
                          skins,
                        ),
                      ) ? (
                      <YinLinDuPlayerIdentity name={p.name} compact />
                    ) : (
                      <span className="seat-pill-name">{p.name}</span>
                    )}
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

        {/* 比赛模式 BP 阶段进度条 */}
        {isBp && bp && (
          <section className="bp-banner" aria-live="polite">
            <div className="bp-banner-head">
              <span className={`bp-step-badge ${bp.step === 'ban' ? 'is-ban' : 'is-pick'}`}>
                {bp.step === 'ban' ? STR.room.bpBanStage : STR.room.bpPickStage}
              </span>
              <strong className="bp-turn-prompt">
                {bp.step === 'ban'
                  ? STR.room.bpBanTurnPrompt
                      .replace('{name}', bpActor?.name ?? '')
                      .replace('{cur}', String(bp.bannedInTurn + 1))
                  : STR.room.bpPickTurnPrompt.replace('{name}', bpActor?.name ?? '')}
              </strong>
            </div>
            <div className="bp-banned-row">
              <span className="bp-banned-label">{STR.room.bpBannedLabel}：</span>
              {bp.bannedRoleIds.length === 0 ? (
                <span className="bp-banned-empty">{STR.room.bpBannedEmpty}</span>
              ) : (
                bp.bannedRoleIds.map((rid) => {
                  const r = roles.find((x) => x.id === rid);
                  return (
                    <span key={rid} className="bp-banned-chip">
                      {r?.name ?? rid}
                    </span>
                  );
                })
              )}
            </div>
          </section>
        )}

        {/* 主体选将台：左 4 列头像网格 + 右立绘详情与形态切换 */}
        <div className="roster-split">
          <section className="roster-left">
            <div className="roster-toolbar">
              <div className="roster-toolbar-left">
                <h2>{pickingSeat ? `为 ${pickingSeat.name} 选角` : STR.room.selectRole}</h2>
                {pickingSeat && (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      disabled={!pickingSeat.roleId}
                      onClick={() => void selectRole('', pickingSeat.id)}
                    >
                      设为白板
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => setPickingForId(null)}
                    >
                      切回自己
                    </button>
                  </>
                )}
                <span className="roster-count">
                  {q || filter !== 'all'
                    ? STR.room.roleMatchCount.replace('{n}', String(filteredBases.length)).replace('{total}', String(baseRoles.length))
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
                  ['top8', STR.room.roleFilterTop8],
                  ['teachers', STR.room.roleFilterTeachers],
                  ['stars', STR.room.roleFilterStars],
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

            {filteredBases.length === 0 ? (
              <p className="roster-empty">{STR.room.roleEmpty}</p>
            ) : (
              <div className="roster-grid">
                {filteredBases.map((base) => {
                  const forms = formsByOrigin.get(base.id) ?? [base];
                  const myForm = forms.find((f) => targetSeat?.roleId === f.id) ?? null;
                  const rollingForm = rollingId ? (forms.find((f) => f.id === rollingId) ?? null) : null;
                  const queryMatchForm = q ? (forms.find(roleMatchesQuery) ?? base) : base;
                  const displayRole = rollingForm ?? myForm ?? queryMatchForm;

                  const originTaken = takenOriginMap.get(base.id);
                  const allTakenByOther = !!originTaken && originTaken.playerId !== targetSeatId;
                  const takenBy = allTakenByOther ? originTaken.name : null;
                  const allFormsBanned = isBp && forms.every((f) => bannedSet.has(f.id));
                  const usedByMeGlobal = isBp && bp?.step === 'pick' && myUsedOrigins.has(base.id);
                  const inspecting = inspectedOriginId === base.id;
                  const isRolling = !!rollingForm;

                  return (
                    <button
                      key={base.id}
                      ref={(el) => {
                        tileRefs.current.set(base.id, el);
                      }}
                      type="button"
                      className={`roster-tile ${myForm ? 'is-mine' : ''} ${allTakenByOther || allFormsBanned || usedByMeGlobal ? 'is-taken' : ''} ${inspecting ? 'is-inspecting' : ''} ${isRolling ? 'is-rolling' : ''}`}
                      onClick={() => pickOrInspect(displayRole.id)}
                    >
                      {forms.length > 1 && (
                        <span className="roster-tile-forms">
                          {STR.room.formsBadge.replace('{n}', String(forms.length))}
                        </span>
                      )}
                      <RoleAvatar role={displayRole} size="md" fengYeCiPreviewForm={fycPreviewForm} />
                      <span className="roster-tile-name">{displayRole.name}</span>
                      {myForm && <span className="roster-tile-tag is-mine">{STR.room.roleYours}</span>}
                      {!myForm && allFormsBanned && (
                        <span className="roster-tile-tag is-banned">{STR.room.bpRoleBanned}</span>
                      )}
                      {!myForm && !allFormsBanned && usedByMeGlobal && (
                        <span className="roster-tile-tag is-used">{STR.room.bpGlobalUsed}</span>
                      )}
                      {!myForm && !allFormsBanned && !usedByMeGlobal && takenBy && (
                        <span className="roster-tile-tag is-taken">{takenBy}</span>
                      )}
                      {!myForm && !allFormsBanned && !usedByMeGlobal && !takenBy && displayRole.unimplemented && (
                        <span className="roster-tile-tag is-unimplemented">{STR.room.roleUnimplementedShort}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <aside className="roster-detail">
            {inspectedRole && inspectedMeta ? (
              <div className="detail-swap" key={inspectedBaseId}>
                {inspectedForms.length > 1 && (
                  <div className="detail-forms-bar">
                    <div
                      className="detail-forms-switch"
                      role="tablist"
                      aria-label={STR.room.formSwitchLabel}
                      key={`switch-${inspectedBaseId}`}
                      ref={formSwitchRef}
                    >
                      <span
                        className={`detail-form-thumb ${formThumbReady ? 'is-ready' : ''}`}
                        style={formThumbStyle}
                        aria-hidden="true"
                      />
                      {inspectedForms.map((f) => {
                        const active = f.id === inspectedRole.id;
                        const formMine = me?.roleId === f.id;
                        const formTaken = inspectedTakenByOther;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            className={`detail-form-tab ${active ? 'is-active' : ''} ${formMine ? 'is-mine' : ''} ${formTaken ? 'is-taken' : ''}`}
                            onClick={() => pickOrInspect(f.id)}
                          >
                            {f.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div
                  ref={carouselViewportRef}
                  className={`detail-carousel-viewport ${inspectedForms.length > 1 ? 'is-swipeable' : ''} ${isDragging ? 'is-dragging' : ''}`}
                  onPointerDown={handleCarouselPointerDown}
                  onPointerMove={handleCarouselPointerMove}
                  onPointerUp={(e) => finishCarouselSwipe(e, true)}
                  onPointerCancel={(e) => finishCarouselSwipe(e, false)}
                >
                  {inspectedForms.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="detail-carousel-arrow is-prev"
                        aria-label="上一形态"
                        disabled={safeFormIdx === 0 || !!rollingId}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => {
                          const prev = inspectedForms[safeFormIdx - 1];
                          if (prev) pickOrInspect(prev.id);
                        }}
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        className="detail-carousel-arrow is-next"
                        aria-label="下一形态"
                        disabled={safeFormIdx >= inspectedForms.length - 1 || !!rollingId}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => {
                          const next = inspectedForms[safeFormIdx + 1];
                          if (next) pickOrInspect(next.id);
                        }}
                      >
                        ›
                      </button>
                    </>
                  )}
                  <div
                    className="detail-carousel-track"
                    style={{
                      transform: `translate3d(calc(${-safeFormIdx * 100}% + ${dragOffset}px), 0, 0)`,
                    }}
                  >
                    {inspectedForms.map((form, idx) => {
                      const fMeta = getRoleMeta(form.id);
                      const fIsMine = targetSeat?.roleId === form.id;
                      const roleSkins = listRoleSkins(form.id);
                      const activeSkin = getRoleSkinId(form.id, skins) ?? 'default';
                      const activeSkinDef = getRoleSkinDef(form.id, activeSkin);
                      const isFmvp = activeSkinDef?.tier === 'FMVP';
                      const skinTone = activeSkinDef?.tierTone ?? 'gold';
                      const dist = Math.abs(idx - visualProgress);
                      const slideOpacity = Math.max(0.45, 1 - dist * 0.42);
                      const slideScale = Math.max(0.95, 1 - dist * 0.04);
                      return (
                        <div
                          key={`slide-${form.id}`}
                          className="detail-carousel-slide"
                          aria-hidden={idx !== safeFormIdx}
                          style={
                            inspectedForms.length > 1
                              ? { opacity: slideOpacity, transform: `scale(${slideScale})` }
                              : undefined
                          }
                        >
                          <div
                            className={`detail-banner${activeSkinDef ? ` has-skin is-tone-${skinTone}` : ''}${isFmvp ? ' skin-tier-fmvp' : ''}`}
                            data-role-skin={activeSkin}
                            data-fyc-form={isFengYeCiSkin(form.id, activeSkin) ? fycPreviewForm : undefined}
                          >
                            <div className="detail-banner-meta">
                              <div className="detail-meta-left">
                                <span className="detail-seat-tag">{factionBadgeText(form)}</span>
                                <span className={`detail-gender-tag gender-${fMeta.gender}`}>
                                  {STR.room.genderName[fMeta.gender]}
                                </span>
                                {form.unimplemented && (
                                  <span className="detail-unimplemented-tag">{STR.room.roleUnimplemented}</span>
                                )}
                              </div>
                              <span className={`detail-state ${fIsMine ? 'is-mine' : inspectedTakenByOther ? 'is-taken' : 'is-avail'}`}>
                                {fIsMine
                                  ? STR.room.roleYours
                                  : inspectedTakenByOther
                                    ? STR.room.roleTaken.replace('{name}', inspectedTakenBy!)
                                    : STR.room.roleAvail}
                              </span>
                            </div>
                            <div className="detail-portrait-wrap">
                              {isFengYeCiSkin(form.id, activeSkin) ? (
                                <div className="detail-portrait-stage is-wushuang" key={`portrait-${form.id}-${activeSkin}`}>
                                  <HolographicSkinCard
                                    compact
                                    form={fycPreviewForm}
                                    autoCycle={false}
                                    showControls
                                    selectFlash
                                    onFormChange={setFycPreviewForm}
                                  />
                                </div>
                              ) : isMuYunYaoSkin(form.id, activeSkin) ? (
                                <div className="detail-portrait-stage is-sheep-limited" key={`portrait-${form.id}-${activeSkin}`}>
                                  <MuYunYaoHoloCard compact selectFlash />
                                </div>
                              ) : isYinLinDuSkin(form.id, activeSkin) ? (
                                <div className="detail-portrait-stage is-precious-silver" key={`portrait-${form.id}-${activeSkin}`}>
                                  <YinLinDuHoloCard compact selectFlash />
                                </div>
                              ) : (
                                <div
                                  className={`detail-portrait-stage${isFmvp ? ' is-fmvp-foil' : ''}`}
                                  key={`portrait-${form.id}-${activeSkin}`}
                                >
                                  {isFmvp && (
                                    <>
                                      <span className="detail-portrait-burst" aria-hidden="true" />
                                      <span className="detail-portrait-aura" aria-hidden="true" />
                                    </>
                                  )}
                                  {isFmvp ? (
                                    <div className={`fmvp-foil-card is-tone-${skinTone}`}>
                                      <RoleAvatar role={form} size="lg" />
                                      <span className="fmvp-foil-prism" aria-hidden="true" />
                                      <span className="fmvp-foil-sheen" aria-hidden="true" />
                                      <span className="fmvp-foil-sparkles" aria-hidden="true">
                                        {FMVP_FOIL_SPARKLES.map((sp, sIdx) => (
                                          <svg
                                            key={sIdx}
                                            className="fmvp-foil-sparkle"
                                            viewBox="0 0 24 24"
                                            width={sp.s}
                                            height={sp.s}
                                            style={{
                                              left: `${sp.x}%`,
                                              top: `${sp.y}%`,
                                              animationDelay: `${sp.d}s`,
                                            }}
                                          >
                                            <path
                                              d="M12 1 L13.8 10.2 L23 12 L13.8 13.8 L12 23 L10.2 13.8 L1 12 L10.2 10.2 Z"
                                              fill="currentColor"
                                            />
                                          </svg>
                                        ))}
                                      </span>
                                      <span className="fmvp-foil-frame" aria-hidden="true" />
                                    </div>
                                  ) : (
                                    <RoleAvatar role={form} size="lg" />
                                  )}
                                  {activeSkinDef?.tier && skinTone !== 'dunhuang' && (
                                    <span
                                      className={`skin-tier-badge detail-portrait-tier is-tone-${skinTone}${isFmvp ? ' is-fmvp' : ''}`}
                                    >
                                      {isFmvp ? `✦ ${activeSkinDef.tier}` : activeSkinDef.tier}
                                    </span>
                                  )}
                                </div>
                              )}
                              <div className="detail-title-group" key={`title-${form.id}-${activeSkin}`}>
                                <h3 className="detail-name">{form.name}</h3>
                                {activeSkinDef && (
                                  <div className="detail-skin-heading">
                                    {activeSkinDef.tier &&
                                      (skinTone === 'sheep-limited' ? (
                                        <SheepLimitedTierBadge compact />
                                      ) : skinTone === 'precious-silver' ? (
                                        <PreciousSilverTierBadge compact />
                                      ) : (
                                        <span
                                          className={`skin-tier-badge is-compact is-tone-${skinTone}${isFmvp ? ' is-fmvp' : ''}`}
                                          data-season={
                                            activeSkinDef.seasonSkinId
                                              ? getSeasonSkinById(activeSkinDef.seasonSkinId)?.season
                                              : undefined
                                          }
                                        >
                                          {activeSkinDef.tier}
                                        </span>
                                      ))}
                                    <span className="detail-skin-heading-name">{activeSkinDef.name}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                            {roleSkins.length > 0 && (
                              <div className="detail-skin-bar" onPointerDown={(e) => e.stopPropagation()}>
                                <span className="detail-skin-label">{STR.room.roleSkinLabel}</span>
                                <button
                                  type="button"
                                  className={`detail-skin-chip ${activeSkin === 'default' ? 'is-active' : ''}`}
                                  aria-pressed={activeSkin === 'default'}
                                  onClick={() => setRoleSkin(form.id, 'default')}
                                >
                                  {STR.room.roleSkinDefault}
                                </button>
                                {roleSkins.map((sk) => {
                                  const owned = hasSkinOwnership(authProfile, sk.id);
                                  const active = owned && activeSkin === sk.id;
                                  const chipFmvp = sk.tier === 'FMVP';
                                  const chipTone = sk.tierTone ?? 'gold';
                                  const dhSkin = sk.seasonSkinId ? getSeasonSkinById(sk.seasonSkinId) : undefined;
                                  const dotBg = dhSkin
                                    ? `radial-gradient(circle at 32% 28%, #fffdf8 0%, ${dhSkin.accentColor} 58%, #5c3e24 100%)`
                                    : sk.preview;
                                  const chipStyle: React.CSSProperties | undefined = dhSkin
                                    ? ({
                                        '--dh-chip-accent': dhSkin.accentColor,
                                        ...(!owned ? { opacity: 0.52 } : {}),
                                      } as React.CSSProperties)
                                    : !owned
                                      ? { opacity: 0.52 }
                                      : undefined;
                                  return (
                                    <button
                                      key={sk.id}
                                      type="button"
                                      className={`detail-skin-chip is-tone-${chipTone}${active ? ' is-active' : ''}${chipFmvp ? ' is-fmvp' : ''}`}
                                      style={chipStyle}
                                      aria-pressed={active}
                                      title={owned ? sk.desc : `尚未解锁「${sk.name}」，请前往大厅皮肤商城或祈愿抽奖获取`}
                                      onClick={() => {
                                        if (!owned) {
                                          toast('info', `尚未解锁皮肤「${sk.name}」，请前往大厅「皮肤商城 & 祈愿抽奖」获取`);
                                          return;
                                        }
                                        setRoleSkin(form.id, sk.id);
                                      }}
                                    >
                                      <span className="detail-skin-dot" style={{ background: dotBg }} aria-hidden="true" />
                                      <span>{owned ? sk.name : `🔒 ${sk.name}`}</span>
                                      {sk.tier && (
                                        <em className="detail-skin-chip-tier" data-season={dhSkin?.season}>
                                          {sk.tier}
                                        </em>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <div className="detail-skills">
                            {form.skills.map((s) => {
                              const kind = skillTypeOf(form, s.id, s.locked);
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
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              <p className="detail-empty">{STR.room.rolePickHint}</p>
            )}

            <div className="detail-actions">
              {isBp && bp ? (
                inspectedRole && (
                  <div className="detail-actions-row">
                    {!isMyBpTurn ? (
                      <button type="button" className="btn detail-ready-btn" disabled>
                        {STR.room.bpWaitTurn.replace('{name}', bpActor?.name ?? '')}
                      </button>
                    ) : bp.step === 'ban' ? (
                      <button
                        type="button"
                        className="btn detail-ban-btn"
                        disabled={inspectedIsBanned}
                        onClick={() => void bpBan(inspectedRole.id)}
                      >
                        {inspectedIsBanned ? STR.room.bpRoleBanned : STR.room.bpBanBtn}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn detail-pick-btn"
                        disabled={inspectedIsBanned || inspectedTakenByOther || inspectedUsedByMe}
                        onClick={() => void bpPick(inspectedRole.id)}
                      >
                        {inspectedIsBanned
                          ? STR.room.bpRoleBanned
                          : inspectedUsedByMe
                            ? STR.room.bpGlobalUsed
                            : inspectedTakenByOther
                              ? STR.room.roleTaken.replace('{name}', inspectedTakenBy ?? '')
                              : STR.room.bpPickBtn}
                      </button>
                    )}
                  </div>
                )
              ) : (
                <>
                  {!isMatch && inspectedRole && !inspectedIsMine && !inspectedTakenByOther && room.phase === 'lobby' && (
                    <button
                      type="button"
                      className="btn detail-pick-btn"
                      onClick={() => void selectRole(inspectedRole.id, pickingSeat?.id)}
                    >
                      {pickingSeat ? `为 ${pickingSeat.name} 选用` : STR.room.roleSelectBtn}
                    </button>
                  )}
                  <div className="detail-actions-row">
                    <button
                      type="button"
                      className={`btn detail-ready-btn ${me?.ready ? 'is-cancel' : ''}`}
                      disabled={!isMatch && !me?.roleId}
                      onClick={() => void setReady(!me?.ready)}
                    >
                      {!isMatch && !me?.roleId
                        ? STR.room.needRoleFirst
                        : me?.ready
                          ? STR.room.cancelReady
                          : STR.room.ready}
                    </button>
                    {me?.isHost && (
                      <button
                        type="button"
                        className="btn detail-start-btn"
                        disabled={totalPlayers < 2 || !allReady}
                        onClick={() => void startGame()}
                      >
                        {startHint ||
                          (isMatch
                            ? STR.room.canStartBp.replace('{n}', String(room.roundNumber + 1))
                            : STR.room.canStart)}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
