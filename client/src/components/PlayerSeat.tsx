// 座位：头像+名字、手牌数/上限、角色名、起牌标、询问中、诅咒两级标、掉线标、
// 回合高亮+倒计时、过牌气泡；title 展示上/下家方位（倒序互换）；
// 可点击（onView）弹角色技能查看（「别人的技能也能看到」）。
import { useEffect, useMemo, useState } from 'react';
import { getRole, cardColor, cardLabel, type GameSnapshot } from '@gdys/shared';
import { handLimitOf, useStore } from '../store';
import { STR } from '../strings';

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

export default function PlayerSeat({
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
  const curseActiveIds = useStore((s) => s.curseActiveIds);
  const isTurn = snap?.turnPlayerId === player.id && snap?.phase === 'playing';
  const role = getRole(player.roleId);
  // 人机标记（房态里有 isBot；快照不含此字段）
  const isBot = useStore((s) => s.room?.players.find((p) => p.id === player.id)?.isBot ?? false);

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

  // 淘汰：座位抖动 + 红闪 1.2s（随后常驻灰态）
  const eliminatedTs = useStore((s) => s.eliminatedAt[player.id]);
  const [elimPop, setElimPop] = useState(false);
  useEffect(() => {
    if (!eliminatedTs) return;
    setElimPop(true);
    const t = setTimeout(() => setElimPop(false), 1200);
    return () => clearTimeout(t);
  }, [eliminatedTs]);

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
  // 诅咒两级标：本回合生效实标、下一轮生效半透明（基线区分逻辑见 store.applySnapshot）
  const curseActive = !player.eliminated && curseActiveIds.includes(player.id);
  const cursePending =
    !player.eliminated && !curseActive && (snap?.cursedPlayerIds.includes(player.id) ?? false);
  // 「秋」标记（秋小姐【翩跹】）/「Jing」标记（静仔【懵懂】）：roleState 里带 marks，给所有人看
  const marksCount = (player.roleState as { marks?: number } | undefined)?.marks ?? 0;
  const marksRole = player.roleId === 'ms-qiu' || player.roleId === 'jing-zai' ? player.roleId : null;
  // 公主【楼兰】干尸的诅咒：始终最后一个接牌（和地坛诅咒不是一回事，单独一枚徽章）
  const loulanCursed =
    player.roleId === 'princess' &&
    !player.eliminated &&
    ((player.roleState as { cursed?: boolean } | undefined)?.cursed ?? false);
  // 古董【滚出去】警告次数：扫描场上古董角色的 warnings 记录
  const warnCount = useMemo(() => {
    if (!snap || player.eliminated) return 0;
    let total = 0;
    for (const p of snap.players) {
      if (p.roleId === 'antique') {
        const w = (p.roleState as { warnings?: Record<string, number> } | undefined)?.warnings?.[player.id] ?? 0;
        if (w > total) total = w;
      }
    }
    return total;
  }, [snap, player.id, player.eliminated]);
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

  return (
    <div
      className={`seat ${isTurn ? 'seat-turn' : ''} ${isMe ? 'seat-me' : ''} ${player.eliminated ? 'seat-eliminated' : ''} ${elimPop ? 'seat-shake' : ''} ${onView || pickTarget ? 'seat-clickable' : ''} ${isMe && isAsked ? 'seat-ask-glow' : ''} ${giveTarget ? 'seat-give-target' : ''} ${giveOver ? 'seat-give-over' : ''} ${pickTarget ? 'seat-pick-target' : ''}`}
      // 拖拽分牌的落点标记（只有可接牌的座位才带，普通对局不会误命中）
      data-give-seat={giveTarget ? player.id : undefined}
      data-seat-id={player.id}
      title={title}
      onClick={handleClick}
    >
      <div className="seat-avatar">
        {player.eliminated ? '✕' : player.name.slice(0, 1)}
        {isTurn && (turnDeadline > 0 || (turnLeft !== null && turnLeft !== undefined)) && (
          <SeatCountdown deadline={turnDeadline} fallback={turnLeft ?? null} />
        )}
      </div>
      <div className="seat-name">
        {player.name}
        {isMe && <em className="seat-you">{STR.room.you}</em>}
        {isBot && <em className="seat-bot">{STR.room.botTag}</em>}
        {seatRel === 'prev' && <em className="seat-rel seat-rel-prev">上家</em>}
        {seatRel === 'next' && <em className="seat-rel seat-rel-next">下家</em>}
      </div>
      <div className="seat-meta">
        <span className="seat-role">{role?.name ?? (isBot ? STR.room.bot : STR.game.seatRoleUnknown)}</span>
        <span className={`seat-handcount ${drawnPop ? 'seat-handcount-pop' : ''}`}>
          {player.handCount >= 0 ? `×${player.handCount}/${handLimitOf(player.roleId)}` : `×${STR.game.handUnknown}`}
        </span>
        {isLeader && <span className="seat-leader">{STR.game.seatLeader}</span>}
        {isAsked && <span className="seat-asking">{STR.game.seatAsking}</span>}
        {curseActive && (
          <span className="seat-curse" title={STR.game.curseActiveTitle}>
            {STR.game.curseBadge}
          </span>
        )}
        {cursePending && (
          <span className="seat-curse seat-curse-pending" title={STR.game.cursePendingTitle}>
            {STR.game.curseBadge}
          </span>
        )}
        {!player.eliminated && (snap?.roundBannedIds.includes(player.id) ?? false) && (
          <span className="seat-curse seat-jianxi" title={STR.game.jianxiTitle}>
            {STR.game.jianxiBadge}
          </span>
        )}
        {!player.eliminated && (snap?.sealedSkillIds?.includes(player.id) ?? false) && (
          <span className="seat-curse seat-jianxi" title="屿昕【两面】封锁该学生技能中">
            🔒 封技
          </span>
        )}
        {!player.eliminated && (() => {
          const z = snap?.zhuoMarks?.find((m) => m.playerId === player.id)?.cards.length ?? 0;
          return z > 0 ? (
            <span className="seat-bp" title="裸阳【灼痕】「灼」标记数">
              ☀️ 灼×{z}
            </span>
          ) : null;
        })()}
        {!player.eliminated && (snap?.babyIds.includes(player.id) ?? false) && (
          <span className="seat-baby" title={STR.game.babyTitle}>
            {STR.game.babyBadge}
          </span>
        )}
        {!player.eliminated && (snap?.bpProtectedIds.includes(player.id) ?? false) && (
          <span className="seat-bp" title={STR.game.bpTitle}>
            {STR.game.bpBadge}
          </span>
        )}
        {!player.eliminated && snap?.shuYaoId === player.id && (
          <span className="seat-bp" title={STR.game.shuYaoTitle}>
            {STR.game.shuYaoBadge}
          </span>
        )}
        {!player.eliminated && snap?.secretaryId === player.id && (
          <span className="seat-bp" title="脚滑男【务国】国务卿：摸牌时脚滑男摸 1 张，出牌时脚滑男弃 1 张">
            🎖️ 国务卿
          </span>
        )}
        {!player.eliminated && (() => {
          const stu = snap?.directorStudents?.find((s) => s.playerId === player.id);
          if (!stu) return null;
          return (
            <span
              className="seat-bp"
              title={stu.honorary ? '荣誉学员：响应时永远必出且视作房导打出' : '房导学员：下次能响应时必出且视作房导打出'}
            >
              {stu.honorary ? '🏆 荣誉学员' : '🎓 学员'}
            </span>
          );
        })()}
        {!player.eliminated && (() => {
          const marks = snap?.smokeMarks?.find((e) => e.playerId === player.id)?.cards;
          if (!marks || marks.length === 0) return null;
          const colors = marks.map((c) => (cardColor(c) === 'red' ? '红' : '黑')).join('');
          return (
            <span className="seat-warn" title={STR.game.smokeMarkTitle}>
              {STR.game.smokeMarkBadge.replace('{colors}', colors)}
            </span>
          );
        })()}
        {!player.eliminated && (snap?.roundPlayOnlyBannedIds?.includes(player.id) ?? false) && (
          <span className="seat-curse seat-playban" title={STR.game.playOnlyBanTitle}>
            {STR.game.playOnlyBanBadge}
          </span>
        )}
        {!player.eliminated && (snap?.roundSkillsDisabledIds?.includes(player.id) ?? false) && (
          <span className="seat-skillban" title={STR.game.skillsDisabledTitle}>
            {STR.game.skillsDisabledBadge}
          </span>
        )}
        {!player.eliminated && warnCount > 0 && (
          <span className={`seat-warn${warnCount >= 2 ? ' seat-warn-danger' : ''}`} title={STR.game.warnTitle}>
            {STR.game.warnBadge.replace('{n}', String(warnCount))}
          </span>
        )}
        {player.pancakeCount > 0 && (
          <span className="seat-pancake" title={STR.game.pancakeTitle}>
            {STR.game.pancakeBadge.replace('{n}', String(player.pancakeCount))}
          </span>
        )}
        {loulanCursed && (
          <span className="seat-loulan" title={STR.game.loulanTitle}>
            {STR.game.loulanBadge}
          </span>
        )}
        {!player.eliminated && (snap?.petrifiedIds?.includes(player.id) ?? false) && (
          <span className="seat-petrify" title={STR.game.petrifyTitle}>
            {STR.game.petrifyBadge}
          </span>
        )}
        {!player.eliminated && (snap?.asleepIds?.includes(player.id) ?? false) && (
          <span className="seat-sleep" title={STR.game.sleepTitle}>
            {STR.game.sleepBadge}
          </span>
        )}
        {!player.eliminated &&
          (snap?.sleepHouses?.find((h) => h.playerId === player.id)?.cards.length ?? 0) > 0 && (
            <span
              className="seat-sleep-house seat-sleep-house-click"
              title={STR.game.sleepHouseTitle}
              onClick={(ev) => {
                ev.stopPropagation();
                onSleepHouseView?.();
              }}
            >
              {STR.game.sleepHouseBadge.replace(
                '{n}',
                String(snap?.sleepHouses?.find((h) => h.playerId === player.id)?.cards.length ?? 0),
              )}
            </span>
          )}
        {!player.eliminated && (snap?.starPivots?.find((p) => p.playerId === player.id)?.count ?? 0) > 0 && (
          <span className="seat-starpivot" title={STR.game.starPivotTitle}>
            {STR.game.starPivotBadge.replace(
              '{n}',
              String(snap?.starPivots?.find((p) => p.playerId === player.id)?.count ?? 0),
            )}
          </span>
        )}
        {!player.eliminated && player.heldCount > 0 && (
          <span
            className="seat-held"
            title={STR.game.heldBadge}
            onClick={(ev) => {
              ev.stopPropagation();
              setHeldTip((v) => !v);
            }}
          >
            🪧×{player.heldCount}
          </span>
        )}
        {!player.eliminated && marksRole && (
          <span className="seat-marks" title={marksRole === 'ms-qiu' ? STR.game.marksTitle : STR.game.jingTitle}>
            {(marksRole === 'ms-qiu' ? STR.game.marksBadge : STR.game.jingBadge).replace(
              '{n}',
              String(marksCount),
            )}
          </span>
        )}
        {player.eliminated && <span className="seat-offline">{STR.game.eliminated}</span>}
        {!player.connected && !player.eliminated && <span className="seat-offline">{STR.room.offlineBadge}</span>}
      </div>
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
          {player.hand.map((c) => (
            <span key={c.id} className={`seat-hand-chip ${c.suit === 1 || c.suit === 3 ? 'is-red' : ''}`}>
              {cardLabel(c)}
            </span>
          ))}
        </div>
      ) : (
        !player.eliminated &&
        player.handCount > 0 && (
          <div
            className={`seat-cards ${drawnPop ? 'seat-cards-pop' : ''}`}
            title={STR.game.seatHandTitle.replace('{name}', player.name).replace('{n}', String(player.handCount))}
          >
            {Array.from({ length: Math.min(player.handCount, 8) }, (_, i) => (
              <span key={i} className="seat-cardback" />
            ))}
          </div>
        )
      )}
      <div className="seat-bubble">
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
