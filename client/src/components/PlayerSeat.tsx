// 座位：头像+名字、手牌数/上限、角色名、起牌标、询问中、诅咒两级标、掉线标、
// 回合高亮+倒计时、过牌气泡；title 展示上/下家方位（倒序互换）；
// 可点击（onView）弹角色技能查看（「别人的技能也能看到」）。
import { memo, useEffect, useMemo, useState } from 'react';
import { cardColor, cardLabel, getRole, type GameSnapshot } from '@gdys/shared';
import { handLimitLabel, useStore } from '../store';
import { resolvePlayerSkinId, useSkins } from '../skins';
import { STR } from '../strings';
import RoleAvatar from './RoleAvatar';
import Card from './Card';
import StatusBadges from './StatusBadges';
import { isFengYeCiSkin, type FengYeCiForm } from '../skinConfigs/doggieFengYeCi';
import { isMuYunYaoSkin } from '../skinConfigs/juyuanMuYunYao';
import { isYinLinDuSkin } from '../skinConfigs/fishyYinLinDu';
import { getSeasonSkinById } from '../skinConfigs/seasonSkins';
import { DunhuangTokenBadge } from './DunhuangFxPrimitives';
import { dunhuangAccentStyle } from './DunhuangSkinLayer';
import { useWushuangSerial, WushuangPlayerIdentity } from './WushuangShowcase';
import { MuYunYaoPlayerIdentity } from './MuYunYaoShowcase';
import { YinLinDuPlayerIdentity } from './YinLinDuShowcase';

interface Props {
  player: GameSnapshot['players'][number];
  isMe: boolean;
  /** 剩余秒数（仅轮到该座位时显示） */
  turnLeft?: number | null;
  /** 回合截止时间戳（ms）：由座位内部倒计时组件局部更新，避免整桌重渲染 */
  turnDeadline?: number;
  /** 点击座位查看该玩家的角色技能（缺省不可点） */
  onView?: () => void;
  /** 公主【大风】/党委【博学】拖拽分牌：这个座位可以接牌（高亮虚线圈） */
  giveTarget?: boolean;
  /** 拖拽中当前悬停在这个座位上 */
  giveOver?: boolean;
  /** 拖拽分牌已分配给该座位的张数（显示 +N 徽章） */
  giveCount?: number;
  /** 技能选目标/座位分牌：直接点座位即可选择或 +1 */
  pickTarget?: boolean;
  /** 选目标提示文字（如「点击选择」「点座位 +1」） */
  pickHint?: string;
  /** 直接点选该座位作为技能目标 */
  onPickTarget?: () => void;
  /** 分配数量模式（星劫水题/秋小姐共舞）当前分给该座位的张数 */
  allocCount?: number;
  /** 分配数量模式减少一张 */
  onAllocMinus?: () => void;
  /** 点「睡眠之家」徽章：明置区，所有人都能看（修普诺斯） */
  onSleepHouseView?: () => void;
}

function PlayerSeat({
  player,
  isMe,
  turnLeft,
  turnDeadline = 0,
  onView,
  giveTarget,
  giveOver,
  giveCount,
  pickTarget,
  pickHint,
  onPickTarget,
  allocCount,
  onAllocMinus,
  onSleepHouseView,
}: Props) {
  const snap = useStore((s) => s.snap);
  const passedAt = useStore((s) => s.passedAt);
  const myId = useStore((s) => s.myId);
  const revealed = useStore((s) => s.revealed);
  const revealFlippedCount = useStore((s) => s.revealFlippedCount);
  const curseActiveIds = useStore((s) => s.curseActiveIds);
  const seatContestCard = useMemo(() => {
    if (!revealed?.cardOwners?.length) return null;
    const limit = revealed.source === 'deck' ? revealFlippedCount : revealed.cards.length;
    const idx = revealed.cardOwners.findIndex((o, i) => i < limit && o.playerId === player.id);
    if (idx < 0 || !revealed.cards[idx]) return null;
    return { card: revealed.cards[idx]!, owner: revealed.cardOwners[idx]! };
  }, [revealed, revealFlippedCount, player.id]);
  const isTurn = snap?.turnPlayerId === player.id && snap?.phase === 'playing';
  const role = getRole(player.roleId);
  // 人机标记与已同步皮肤（快照不含此字段，从房态读取）
  const roomPlayers = useStore((s) => s.room?.players);
  const roomPlayer = roomPlayers?.find((p) => p.id === player.id);
  const isBot = roomPlayer?.isBot ?? false;
  const skins = useSkins();
  const myWushuangSerial = useWushuangSerial();
  const doggieForm = useStore((s) => s.doggieForms[player.id]);
  const resolvedSkinId = role
    ? resolvePlayerSkinId(role.id, { isMe, isBot, remoteSkinId: roomPlayer?.roleSkinId }, skins)
    : undefined;
  const seasonSkin = !player.believer ? getSeasonSkinById(resolvedSkinId) : undefined;
  const isFyc = !player.believer && isFengYeCiSkin(role?.id, resolvedSkinId);
  const fycForm: FengYeCiForm = doggieForm ?? roomPlayer?.roleSkinForm ?? 'A';
  const fycSerial = isMe ? myWushuangSerial : (roomPlayer?.roleSkinSerial ?? 'No.001');
  const isMyy = !player.believer && isMuYunYaoSkin(role?.id, resolvedSkinId);
  const myyJinShengActive = isMyy && !player.eliminated && player.handCount >= 7;
  const isYld = !player.believer && isYinLinDuSkin(role?.id, resolvedSkinId);
  const yldReversed = Boolean(isYld && snap?.orderReversed);

  // 过牌气泡两阶段：入场弹起 → 2.2s 淡出 → 2.6s 卸载
  const passedTs = passedAt[player.id];
  const [passedPhase, setPassedPhase] = useState<'in' | 'out' | 'gone'>('gone');
  useEffect(() => {
    // 条目被清掉（该玩家出牌/状态重置）→ 立即收起，否则气泡会一直挂着
    if (!passedTs) {
      setPassedPhase('gone');
      return;
    }
    setPassedPhase('in');
    const t1 = setTimeout(() => setPassedPhase('out'), 2200);
    const t2 = setTimeout(() => setPassedPhase('gone'), 2600);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [passedTs]);

  // 摸牌反馈：手牌数 pop + 牌背堆微弹 0.8s
  const drawnTs = useStore((s) => s.drawnAt[player.id]);
  const [drawnPop, setDrawnPop] = useState(false);
  useEffect(() => {
    if (!drawnTs) return;
    setDrawnPop(true);
    const t = setTimeout(() => setDrawnPop(false), 800);
    return () => clearTimeout(t);
  }, [drawnTs]);

  // 出牌反馈：刚打出牌的座位短暂微光+轻推 480ms
  const tablePlayerId = useStore((s) => s.tablePlayerId);
  const lastPlayAt = useStore((s) => s.lastPlayAt);
  const [playPulse, setPlayPulse] = useState(false);
  useEffect(() => {
    if (tablePlayerId !== player.id || !lastPlayAt) return;
    setPlayPulse(true);
    const t = setTimeout(() => setPlayPulse(false), 480);
    return () => clearTimeout(t);
  }, [tablePlayerId, lastPlayAt, player.id]);

  // 淘汰：座位抖动 + 红闪 1.2s（随后常驻灰态）
  const eliminatedTs = useStore((s) => s.eliminatedAt[player.id]);
  const [elimPop, setElimPop] = useState(false);
  useEffect(() => {
    if (!eliminatedTs) return;
    setElimPop(true);
    const t = setTimeout(() => setElimPop(false), 1200);
    return () => clearTimeout(t);
  }, [eliminatedTs]);

  // 技能发动者与受击/指向目标的短促脉冲反馈（无需读长文字即可一眼看清谁对谁发动了技能）
  const skillActorTs = useStore((s) => s.skillActorAt[player.id]);
  const [actorPulse, setActorPulse] = useState(false);
  useEffect(() => {
    if (!skillActorTs) return;
    setActorPulse(true);
    const t = setTimeout(() => setActorPulse(false), 680);
    return () => clearTimeout(t);
  }, [skillActorTs]);

  const skillHit = useStore((s) => s.skillHitAt[player.id]);
  const [hitTone, setHitTone] = useState<'harm' | 'buff' | null>(null);
  useEffect(() => {
    if (!skillHit) return;
    setHitTone(skillHit.tone);
    const t = setTimeout(() => setHitTone(null), 780);
    return () => clearTimeout(t);
  }, [skillHit?.at, skillHit?.tone]);

  // 尖叫（苗条）扣置：点击徽章显示悬浮提示（类型 + 张数，牌面不可见），2.5s 自隐
  const [heldTip, setHeldTip] = useState(false);
  useEffect(() => {
    if (!heldTip) return;
    const t = setTimeout(() => setHeldTip(false), 2500);
    return () => clearTimeout(t);
  }, [heldTip]);

  // 方位（按当前存活顺位 ±1 计上家/下家，倒序互换；2 人局互为上下家，其余「对面」）
  const seatRel = useMemo<'prev' | 'next' | 'both' | 'across' | null>(() => {
    if (!snap || isMe || player.eliminated) return null;
    const alive = snap.players.filter((p) => !p.eliminated);
    if (alive.length < 2) return null;
    if (alive.length === 2) return 'both';
    const mi = alive.findIndex((p) => p.id === myId);
    const pi = alive.findIndex((p) => p.id === player.id);
    if (mi < 0 || pi < 0) return null;
    const d = (pi - mi + alive.length) % alive.length;
    if (d === 1) return snap.orderReversed ? 'prev' : 'next';
    if (d === alive.length - 1) return snap.orderReversed ? 'next' : 'prev';
    return 'across';
  }, [snap, isMe, myId, player.id, player.eliminated]);

  const directionTitle =
    seatRel === 'both'
      ? STR.game.seatAdjacent
      : seatRel === 'next'
        ? STR.game.seatNext
        : seatRel === 'prev'
          ? STR.game.seatPrev
          : seatRel === 'across'
            ? STR.game.seatAcross
            : undefined;

  const isLeader = snap?.roundLeaderId === player.id && snap?.phase === 'playing' && !player.eliminated;
  const isAsked =
    snap?.pendingAsk?.playerId === player.id || (snap?.pendingAsk?.voters?.includes(player.id) ?? false);
  const petrifyAnim = useStore((s) => s.petrifyAnim[player.id]);
  const isPetrified =
    !player.eliminated &&
    ((snap?.petrifiedIds?.includes(player.id) ?? false) ||
      (snap?.petrifiedDetails?.some((d) => d.playerId === player.id) ?? false));
  const isJianxi = !player.eliminated && (snap?.roundBannedIds?.includes(player.id) ?? false);
  const dunhuangStatusMaskSkin = useMemo(() => {
    const findEquipped = (roleId: string, skinId: string) => {
      const target = snap?.players.find((p) => p.roleId === roleId);
      if (!target) return undefined;
      const rp = roomPlayers?.find((x) => x.id === target.id);
      const eq = resolvePlayerSkinId(
        roleId,
        { isMe: target.id === myId, isBot: rp?.isBot ?? false, remoteSkinId: rp?.roleSkinId },
        skins,
      );
      return eq === skinId ? getSeasonSkinById(skinId) : undefined;
    };
    if (isPetrified) return findEquipped('conquer', 'dunhuang-s3-qingshifu');
    if (isJianxi) return findEquipped('bao-guo', 'dunhuang-s5-baixiangsong');
    return undefined;
  }, [isPetrified, isJianxi, snap?.players, roomPlayers, myId, skins]);
  const dunhuangTokenStacks = useMemo(() => {
    if (!seasonSkin || player.eliminated) return null;
    if (player.roleId === 'ms-qiu') {
      const m = (player.roleState as { marks?: number } | undefined)?.marks;
      return typeof m === 'number' ? m : 0;
    }
    if (player.roleId === 'qm-hou') {
      return snap?.zhuoMarks?.find((m) => m.playerId === player.id)?.cards.length ?? 0;
    }
    return null;
  }, [seasonSkin, player.eliminated, player.roleId, player.roleState, player.id, snap?.zhuoMarks]);
  const isAsleep = !player.eliminated && (snap?.asleepIds?.includes(player.id) ?? false);
  const curseDetail = !player.eliminated ? snap?.curseDetails?.find((d) => d.playerId === player.id) : undefined;
  const curseActive =
    !player.eliminated && (curseDetail ? !curseDetail.pending : curseActiveIds.includes(player.id));
  const isRestrictTarget = !player.eliminated && snap?.tableResponderRestrict === player.id;
  const isSkillsLost =
    !player.eliminated &&
    ((snap?.skillsLostIds?.includes(player.id) ?? false) ||
      (snap?.skillsLostDetails?.some((d) => d.playerId === player.id) ?? false));
  const isBpProtected = !player.eliminated && (snap?.bpProtectedIds.includes(player.id) ?? false);
  const title = giveTarget
    ? STR.game.giveTargetTitle.replace('{name}', player.name)
    : pickTarget
      ? `${pickHint ?? STR.game.askSeatPickHint}：${player.name}`
      : onView
        ? [directionTitle, STR.game.viewSkills].filter(Boolean).join('｜')
        : directionTitle;

  const handleClick = () => {
    if (pickTarget && onPickTarget) {
      onPickTarget();
      return;
    }
    onView?.();
  };

  const isBelieverControlling = isTurn && player.believer?.ownerId === myId;
  return (
    <div
      className={`seat ${isFyc ? `is-fyc-seat is-fyc-form-${fycForm}` : ''} ${isMyy ? `is-myy-seat${myyJinShengActive ? ' is-myy-jinsheng' : ''}` : ''} ${isYld ? `is-yld-seat${yldReversed ? ' is-yld-reversed' : ''}` : ''} ${isTurn ? 'seat-turn' : ''} ${isBelieverControlling ? 'seat-believer-controlling' : ''} ${isMe ? 'seat-me' : ''} ${player.eliminated ? 'seat-eliminated' : ''} ${elimPop ? 'seat-shake' : ''} ${playPulse ? 'seat-played-pulse' : ''} ${actorPulse ? 'seat-skill-actor' : ''} ${hitTone ? `seat-skill-hit-${hitTone}` : ''} ${isPetrified ? 'seat-petrified' : ''} ${petrifyAnim?.phase === 'enter' ? 'vfx-petrify-enter' : ''} ${petrifyAnim?.phase === 'shatter' ? 'vfx-petrify-shatter' : ''} ${isAsleep ? 'seat-asleep' : ''} ${curseActive ? 'seat-cursed-active' : ''} ${isRestrictTarget ? 'seat-restrict-target' : ''} ${isSkillsLost ? 'seat-skills-lost' : ''} ${isBpProtected ? 'seat-bp-aura' : ''} ${onView || pickTarget ? 'seat-clickable' : ''} ${isMe && isAsked ? 'seat-ask-glow' : ''} ${giveTarget ? 'seat-give-target' : ''} ${giveOver ? 'seat-give-over' : ''} ${pickTarget ? 'seat-pick-target' : ''}`}
      // 拖拽分牌的落点标记（只有可接牌的座位才带，普通对局不会误命中）
      data-give-seat={giveTarget ? player.id : undefined}
      data-seat-id={player.id}
      title={title}
      onClick={handleClick}
    >
      {(isPetrified || petrifyAnim?.phase === 'shatter') && (
        <svg className="petrify-overlay" viewBox="0 0 160 90" preserveAspectRatio="none" aria-hidden="true">
          <path d="M18 0 L28 24 L14 48 L32 70 L20 90" />
          <path d="M142 0 L128 22 L144 46 L124 72 L138 90" />
          <path d="M56 0 L68 18 L92 14 L106 0" />
          <path d="M44 90 L64 72 L96 76 L114 90" />
          <circle cx="14" cy="14" r="5" />
          <circle cx="146" cy="14" r="5" />
          <circle cx="14" cy="76" r="5" />
          <circle cx="146" cy="76" r="5" />
        </svg>
      )}
      {dunhuangStatusMaskSkin?.maskPatternSvg && (
        <div
          className="dh-seat-mask-overlay"
          style={dunhuangAccentStyle(dunhuangStatusMaskSkin.accentColor)}
          aria-hidden="true"
          dangerouslySetInnerHTML={{ __html: dunhuangStatusMaskSkin.maskPatternSvg }}
        />
      )}
      {isAsleep && (
        <span className="sleep-zzz" aria-hidden="true">
          Zzz
        </span>
      )}
      <div
        className={`seat-avatar${player.believer ? ` seat-avatar-oriole is-${player.believer.kind}` : ''}${!player.believer && role ? ' seat-avatar-has-role' : ''}`}
      >
        {player.believer ? (
          player.eliminated ? (
            '✕'
          ) : (
            <svg viewBox="0 0 36 36" className="oriole-avatar-svg" aria-hidden="true">
              <circle cx="18" cy="18" r="16" className="oriole-halo" />
              <path
                className="oriole-wing-back"
                d="M17 17 C12 10, 6 9, 3 12 C7 14, 11 17, 15 20 Z"
              />
              <path
                className="oriole-body"
                d="M10 24 C14 23, 18 19, 22 15 C24 13, 27 12, 30 13 C28 15, 26 16, 25 18 C23 22, 18 25, 11 26 C9 26, 8 25, 10 24 Z"
              />
              <path
                className="oriole-wing-front"
                d="M17 18 C14 11, 9 7, 5 7 C9 11, 13 15, 18 19 Z"
              />
              <path className="oriole-beak" d="M29.5 13 L33 13.8 L29.2 15 Z" />
              <circle cx="26.5" cy="13.8" r="1" fill="#1f1815" />
            </svg>
          )
        ) : role ? (
          <>
            <RoleAvatar
              role={role}
              size="sm"
              skinId={resolvedSkinId}
              fengYeCiForm={isFyc ? fycForm : undefined}
              muYunYaoBreakout={isMyy}
              jinShengActive={myyJinShengActive}
              yinLinDuBreakout={isYld}
              orderReversed={yldReversed}
              className="seat-role-avatar"
            />
            {player.eliminated && (
              <span className="seat-avatar-elim-mark" aria-hidden="true">
                ✕
              </span>
            )}
          </>
        ) : player.eliminated ? (
          '✕'
        ) : (
          player.name.slice(0, 1)
        )}
        {isTurn && (turnDeadline > 0 || (turnLeft !== null && turnLeft !== undefined)) && (
          <SeatCountdown deadline={turnDeadline} fallback={turnLeft ?? null} />
        )}
      </div>
      <div className="seat-name">
        {isFyc ? (
          <WushuangPlayerIdentity name={player.name} serial={fycSerial} compact />
        ) : isMyy ? (
          <MuYunYaoPlayerIdentity name={player.name} compact />
        ) : isYld ? (
          <YinLinDuPlayerIdentity name={player.name} compact />
        ) : (
          player.name
        )}
        {isMe && <em className="seat-you">{STR.room.you}</em>}
        {isBot && <em className="seat-bot">{STR.room.botTag}</em>}
        {seatRel === 'prev' && <em className="seat-rel seat-rel-prev">上家</em>}
        {seatRel === 'next' && <em className="seat-rel seat-rel-next">下家</em>}
      </div>
      {isFyc && isTurn && turnDeadline > 0 && (
        <FycTurnProgressBar deadline={turnDeadline} form={fycForm} />
      )}
      {(isMyy || isYld) && isTurn && turnDeadline > 0 && (
        <MyyTurnProgressBar deadline={turnDeadline} />
      )}
      <div className="seat-meta">
        {player.believer ? (
          <span className={`seat-believer-tag ${player.believer.kind === 'native' ? 'is-native' : 'is-parasitic'}`}>
            {player.believer.kind === 'native' ? `原生信徒 · 下限${player.believer.minHand ?? 3}` : '寄生信徒 · 互透'}
          </span>
        ) : (
          <span className="seat-role">{role?.name ?? (isBot ? STR.room.bot : STR.game.seatRoleUnknown)}</span>
        )}
        <span className={`seat-handcount ${drawnPop ? 'seat-handcount-pop' : ''}`}>
          {player.handCount >= 0 ? `×${player.handCount}/${handLimitLabel(player.roleId)}` : `×${STR.game.handUnknown}`}
        </span>
        {isLeader && <span className="seat-leader">{STR.game.seatLeader}</span>}
        {isBelieverControlling && <span className="seat-controlling-pill">操控中</span>}
        {isAsked && <span className="seat-asking">{STR.game.seatAsking}</span>}
        {player.eliminated && <span className="seat-offline">{STR.game.eliminated}</span>}
        {!player.connected && !player.eliminated && <span className="seat-offline">{STR.room.offlineBadge}</span>}
      </div>
      {snap && (
        <div className="seat-badges-zone">
          <StatusBadges
            player={player}
            snap={snap}
            curseActiveIds={curseActiveIds}
            onSleepHouseView={onSleepHouseView}
            onToggleHeldTip={() => setHeldTip((v) => !v)}
          />
          {seasonSkin && dunhuangTokenStacks !== null && (
            <div className="dh-seat-token-wrap">
              <DunhuangTokenBadge
                accentColor={seasonSkin.accentColor}
                fxParticleSvg={seasonSkin.fxParticleSvg}
                tokenName={seasonSkin.defaultTokenName ?? '印'}
                stacks={dunhuangTokenStacks}
              />
            </div>
          )}
        </div>
      )}
      {giveTarget && (
        <div className="seat-give-hint">
          {giveCount && giveCount > 0 ? `+${giveCount} · ${STR.game.giveDropHint}` : STR.game.giveDropHint}
        </div>
      )}
      {pickTarget && !giveTarget && (
        <div className="seat-pick-pill">
          <span>{pickHint ?? STR.game.askSeatPickHint}</span>
          {allocCount !== undefined && allocCount > 0 && (
            <span className="seat-alloc-badge">
              +{allocCount}
              {onAllocMinus && (
                <button
                  type="button"
                  className="seat-alloc-minus"
                  aria-label={STR.game.distributeMinus}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    onAllocMinus();
                  }}
                >
                  −
                </button>
              )}
            </span>
          )}
        </div>
      )}
      {/* 牌背堆：直观显示手牌张数（最多叠 8 张，其余看 ×N；辛歼神秘手牌数 -1 不显示）。
          开发者账号（Elm / 挂哥）或公开手牌角色（星劫【自信】）快照里带全手牌 → 直接摊开牌面 */}
      {!player.eliminated && !isMe && player.hand ? (
        <div
          className="seat-hand-chips"
          title={(snap?.phase === 'finished'
            ? `终局摊牌：${player.name} 剩余 ${player.hand.length} 张`
            : (getRole(player.roleId)?.publicHand ? STR.game.publicHandTitle : STR.game.devHandTitle)
                .replace('{name}', player.name)
                .replace('{n}', String(player.hand.length)))}
        >
          {snap?.phase === 'playing' &&
            (player.believer?.ownerId === myId ||
              player.believer?.hostId === myId ||
              snap.players.some((b) => b.believer?.kind === 'parasitic' && b.believer.ownerId === myId && b.believer.hostId === player.id)) && (
              <span className="seat-vision-tag">互透</span>
            )}
          {player.hand.map((c) => (
            <span key={c.id} className={`seat-hand-chip ${c.suit === 1 || c.suit === 3 ? 'is-red' : ''}`}>
              {cardLabel(c)}
            </span>
          ))}
        </div>
      ) : (
        !player.eliminated &&
        player.handCount > 0 && (() => {
          const visibleCount = Math.min(player.handCount, 20);
          return (
            <div
              className={`seat-cards ${drawnPop ? 'seat-cards-pop' : ''} ${player.handCount <= 2 ? 'seat-cards-low' : ''}`}
              data-seat-hand={player.id}
              style={{ '--cards': visibleCount } as React.CSSProperties}
              title={STR.game.seatHandTitle.replace('{name}', player.name).replace('{n}', String(player.handCount))}
            >
              {Array.from({ length: visibleCount }, (_, i) => (
                <span
                  key={i}
                  className="seat-cardback"
                  style={{ '--off': i - (visibleCount - 1) / 2 } as React.CSSProperties}
                />
              ))}
              <em className="seat-cards-badge">{player.handCount}</em>
            </div>
          );
        })()
      )}
      <div className="seat-bubble">
        {seatContestCard && (
          <div className="seat-contest-card" title={`${seatContestCard.owner.playerName} 的${revealed?.purpose ?? '翻牌'}`}>
            <Card card={seatContestCard.card} />
            {seatContestCard.owner.badge && (
              <em className="contest-card-badge">{seatContestCard.owner.badge}</em>
            )}
          </div>
        )}
        {passedPhase !== 'gone' && (
          <span className={`seat-passed ${passedPhase === 'out' ? 'seat-passed-out' : ''}`}>{STR.game.passed}</span>
        )}
        {heldTip && (
          <span className="seat-held-tip">
            <b>{STR.game.heldTipTitle.replace('{name}', player.name)}</b>
            {player.heldGroups.map((g, i) => (
              <em key={i}>
                {STR.game.heldGroupLine
                  .replace(
                    '{kind}',
                    g.kind === 'fanwen'
                      ? STR.game.heldFanwen
                      : g.kind === 'zhuohen'
                        ? STR.game.heldZhuohen
                        : g.kind === 'chuanyin'
                          ? STR.game.heldChuanyin
                          : STR.game.heldJianjiaoji
                  )
                  .replace('{n}', String(g.count))}
              </em>
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

/** 座位局部倒计时：仅每秒变化时更新自身，不触发外层 GameTable 重渲染 */
function SeatCountdown({ deadline, fallback }: { deadline: number; fallback: number | null }) {
  const calc = () => (deadline > 0 ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : fallback);
  const [left, setLeft] = useState<number | null>(calc);
  useEffect(() => {
    setLeft(calc());
    if (deadline <= 0) return;
    const t = setInterval(() => {
      const next = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setLeft((prev) => (prev === next ? prev : next));
    }, 500);
    return () => clearInterval(t);
  }, [deadline, fallback]);
  if (left === null) return null;
  return <span className={`seat-countdown ${left <= 5 ? 'seat-countdown-urgent' : ''}`}>{left}s</span>;
}

/** 《枫夜辞》座位局部双形态回合倒计时流光条（A 幽蓝冰白 / B 暗红霜金） */
function FycTurnProgressBar({ deadline, form }: { deadline: number; form: FengYeCiForm }) {
  const [pct, setPct] = useState(100);
  useEffect(() => {
    const totalMs = Math.max(5000, deadline - Date.now());
    const update = () => {
      const left = Math.max(0, deadline - Date.now());
      setPct(Math.max(0, Math.min(100, (left / totalMs) * 100)));
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [deadline]);
  return (
    <div className="fyc-seat-timer-bar" aria-hidden="true">
      <div className={`fyc-seat-timer-fill is-form-${form}`} style={{ width: `${pct.toFixed(1)}%` }} />
    </div>
  );
}

/** 《牧云谣》座位局部回合倒计时细锐流光条（香槟金至草莓红，末端带星屑拖尾） */
function MyyTurnProgressBar({ deadline }: { deadline: number }) {
  const [pct, setPct] = useState(100);
  useEffect(() => {
    const totalMs = Math.max(5000, deadline - Date.now());
    const update = () => {
      const left = Math.max(0, deadline - Date.now());
      setPct(Math.max(0, Math.min(100, (left / totalMs) * 100)));
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [deadline]);
  return (
    <div className="fyc-seat-timer-bar" aria-hidden="true">
      <div className="seat-timer-bar" style={{ width: `${pct.toFixed(1)}%`, height: '100%', borderRadius: '999px' }} />
    </div>
  );
}

export default memo(PlayerSeat);
