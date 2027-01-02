// 统一状态徽章组件：对手座位（PlayerSeat）与底部自己状态栏（my-bar）共用，
// 严格按快照来源元数据区分不同技能（不共用同一 CSS 类、不硬编码其他技能名）。
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { cardColor, cardLabel, type GameSnapshot, type SnapshotPlayer } from '@gdys/shared';
import { STR } from '../strings';

interface Props {
  player: SnapshotPlayer;
  snap: GameSnapshot;
  curseActiveIds?: readonly string[];
  /** 是否显示可交互的睡眠之家 / 扣置牌点击入口（仅对手座位传） */
  onSleepHouseView?: () => void;
  onToggleHeldTip?: () => void;
  /** 点击自己状态栏里的大祖/小祖角色牌条时触发对应主动技（自判 / 同花换牌） */
  onBoardZoneClick?: (zone: string) => void;
  /** 仅自己视角（my-bar）时隐藏部分已有独立展示的标记（如星枢/饼在 my-bar 已有专属区） */
  isSelfBar?: boolean;
}

function StatusBadges({
  player,
  snap,
  curseActiveIds = [],
  onSleepHouseView,
  onToggleHeldTip,
  onBoardZoneClick,
  isSelfBar = false,
}: Props) {
  if (player.eliminated) return null;

  // 1. 石化（优先使用带剩余轮数与来源技能名的 petrifiedDetails）
  const petrifyDetail = snap.petrifiedDetails?.find((d) => d.playerId === player.id);
  const isPetrified = !!petrifyDetail || (snap.petrifiedIds?.includes(player.id) ?? false);

  // 2. 诅咒 / 休学（优先使用 curseDetails）
  const curseDetail = snap.curseDetails?.find((d) => d.playerId === player.id);
  const legacyCurseActive = curseActiveIds.includes(player.id);
  const legacyCursePending = !legacyCurseActive && snap.cursedPlayerIds.includes(player.id);

  // 3. 仅禁出（锁喉 / 滚出去 / 黑肘 / 自禁）
  const playOnlyDetail = snap.playOnlyBanDetails?.find((d) => d.playerId === player.id);
  const legacyPlayOnlyBan = snap.roundPlayOnlyBannedIds?.includes(player.id) ?? false;

  // 4. 单轮失技
  const skillDisableDetail = snap.roundSkillsDisabledDetails?.find((d) => d.playerId === player.id);
  const legacySkillDisabled = snap.roundSkillsDisabledIds?.includes(player.id) ?? false;

  // 5. 永久失技
  const skillsLostDetail = snap.skillsLostDetails?.find((d) => d.playerId === player.id);
  const isSkillsLost = !!skillsLostDetail || (snap.skillsLostIds?.includes(player.id) ?? false);

  // 6. 灼 / 角色牌上的牌（按 zone 物理隔离：大祖【阻滞】与小祖【阻止】独立显示） / 烟雾 / 学员 / 古董警告 / 楼兰 / 抽你限制
  const zhuoCount = snap.zhuoMarks?.find((m) => m.playerId === player.id)?.cards.length ?? 0;
  const boardZones = (snap.boardCards ?? []).filter((b) => b.playerId === player.id && b.cards.length > 0);
  const smokeCards = snap.smokeMarks?.find((e) => e.playerId === player.id)?.cards;
  const student = snap.directorStudents?.find((s) => s.playerId === player.id);
  const loulanCursed =
    player.roleId === 'princess' && ((player.roleState as { cursed?: boolean } | undefined)?.cursed ?? false);
  const zoudu = snap.zouduStates?.find((z) => z.playerId === player.id);
  const duMarks =
    player.roleId === 'zoudu-patrick' ? ((player.roleState as { duMarks?: number } | undefined)?.duMarks ?? 0) : 0;

  let warnCount = 0;
  let yellowCardCount = 0;
  for (const p of snap.players) {
    if (p.roleId === 'antique') {
      const w = (p.roleState as { warnings?: Record<string, number> } | undefined)?.warnings?.[player.id] ?? 0;
      if (w > warnCount) warnCount = w;
    }
    if (p.roleId === 'gang-dan') {
      const y = (p.roleState as { yellowCards?: Record<string, number> } | undefined)?.yellowCards?.[player.id] ?? 0;
      if (y > yellowCardCount) yellowCardCount = y;
    }
  }

  const sleepCards = snap.sleepHouses?.find((h) => h.playerId === player.id)?.cards.length ?? 0;
  const starPivotCount = snap.starPivots?.find((p) => p.playerId === player.id)?.count ?? 0;
  const marksCount = (player.roleState as { marks?: number } | undefined)?.marks ?? 0;
  const marksRole = player.roleId === 'ms-qiu' || player.roleId === 'jing-zai' ? player.roleId : null;

  // 高对比度状态气泡：PC 悬停即显、移动端点击即显（Portal 挂 body 防裁剪）
  const [popover, setPopover] = useState<{ text: string; x: number; y: number; pinned: boolean } | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!popover?.pinned) return;
    const close = () => setPopover(null);
    const t = setTimeout(close, 3600);
    window.addEventListener('pointerdown', close);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', close);
    };
  }, [popover?.pinned, popover?.text]);

  useEffect(() => () => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
  }, []);

  const showTipFor = useCallback((el: HTMLElement | null, pinned: boolean) => {
    if (!el) return;
    const tip = el.getAttribute('title');
    if (!tip) return;
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    const r = el.getBoundingClientRect();
    const x = Math.min(Math.max(110, r.left + r.width / 2), (typeof window !== 'undefined' ? window.innerWidth : 400) - 110);
    const y = Math.max(44, r.top - 8);
    setPopover((prev) => (pinned && prev?.pinned && prev.text === tip ? null : { text: tip, x, y, pinned }));
  }, []);

  const onMouseOver = useCallback(
    (ev: ReactMouseEvent<HTMLSpanElement>) => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.status-badge, .seat-pancake, .seat-starpivot, .seat-marks');
      if (target) showTipFor(target, false);
    },
    [showTipFor],
  );

  const onMouseOut = useCallback(() => {
    setPopover((prev) => (prev && !prev.pinned ? null : prev));
  }, []);

  const onClick = useCallback(
    (ev: ReactMouseEvent<HTMLSpanElement>) => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
        '.status-badge:not(.is-clickable), .seat-pancake, .seat-starpivot, .seat-marks',
      );
      if (!target) return;
      ev.stopPropagation();
      showTipFor(target, true);
    },
    [showTipFor],
  );

  return (
    <span
      className="status-badges-group"
      onMouseOver={onMouseOver}
      onMouseOut={onMouseOut}
      onClick={onClick}
    >
      {isPetrified && (
        <span
          className="status-badge status-petrify"
          title={STR.game.petrifyTitle
            .replace('{skill}', petrifyDetail?.sourceSkillName ?? '石化')
            .replace('{n}', String(petrifyDetail?.roundsLeft ?? '?'))}
        >
          {STR.game.petrifyBadge.replace('{n}', String(petrifyDetail?.roundsLeft ?? '?'))}
        </span>
      )}

      {(snap.asleepIds?.includes(player.id) ?? false) && (
        <span className="status-badge status-sleep" title={STR.game.sleepTitle}>
          {STR.game.sleepBadge} 睡眠
        </span>
      )}

      {curseDetail ? (
        <span
          className={`status-badge status-curse${curseDetail.pending ? ' status-curse-pending' : ''}`}
          title={(curseDetail.pending ? STR.game.cursePendingTitle : STR.game.curseActiveTitle).replace(
            '{skill}',
            curseDetail.skillName
          )}
        >
          {curseDetail.badgeLabel}
        </span>
      ) : (
        <>
          {legacyCurseActive && (
            <span
              className="status-badge status-curse"
              title={STR.game.curseActiveTitle.replace('{skill}', '红楼梦')}
            >
              {STR.game.curseBadge}
            </span>
          )}
          {legacyCursePending && (
            <span
              className="status-badge status-curse status-curse-pending"
              title={STR.game.cursePendingTitle.replace('{skill}', '红楼梦')}
            >
              {STR.game.curseBadge}
            </span>
          )}
        </>
      )}

      {snap.roundBannedIds.includes(player.id) && (
        <span className="status-badge status-standban" title={STR.game.jianxiTitle}>
          🧍 {STR.game.jianxiBadge}
        </span>
      )}

      {(playOnlyDetail || legacyPlayOnlyBan) && (
        <span
          className="status-badge status-playban"
          title={STR.game.playOnlyBanTitle.replace('{skill}', playOnlyDetail?.skillName ?? '禁出')}
        >
          {STR.game.playOnlyBanBadge.replace('{skill}', playOnlyDetail?.badgeLabel ?? '禁出')}
        </span>
      )}

      {snap.tableResponderRestrict === player.id && (
        <span className="status-badge status-restrict" title={STR.game.restrictTitle}>
          {STR.game.restrictBadge}
        </span>
      )}

      {(skillDisableDetail || legacySkillDisabled) && (
        <span
          className="status-badge status-skillseal"
          title={STR.game.skillsDisabledTitle.replace('{skill}', skillDisableDetail?.skillName ?? '失技')}
        >
          {STR.game.skillsDisabledBadge}
        </span>
      )}

      {(snap.sealedSkillIds?.includes(player.id) ?? false) && (
        <span className="status-badge status-sealed" title={STR.game.sealedSkillTitle}>
          {STR.game.sealedSkillBadge}
        </span>
      )}

      {isSkillsLost && (
        <span
          className="status-badge status-skillslost"
          title={STR.game.skillsLostTitle.replace('{skill}', skillsLostDetail?.skillName ?? '失技')}
        >
          {STR.game.skillsLostBadge}
        </span>
      )}

      {snap.bpProtectedIds.includes(player.id) && (
        <span className="status-badge status-bp" title={STR.game.bpTitle}>
          🛡️ {STR.game.bpBadge}
        </span>
      )}

      {snap.shuYaoId === player.id && (
        <span className="status-badge status-shuyao" title={STR.game.shuYaoTitle}>
          🪷 {STR.game.shuYaoBadge}
        </span>
      )}

      {snap.babyIds.includes(player.id) && (
        <span className="status-badge status-baby" title={STR.game.babyTitle}>
          💗 {STR.game.babyBadge}
        </span>
      )}

      {snap.secretaryId === player.id && (
        <span className="status-badge status-secretary" title={STR.game.secretaryTitle}>
          {STR.game.secretaryBadge}
        </span>
      )}

      {player.roleId === 'shen-nv' && (() => {
        const idn = (player.roleState as { identity?: 'queen' | 'king' | null } | undefined)?.identity;
        if (!idn) return null;
        return (
          <span
            className="status-badge status-secretary"
            title={idn === 'queen' ? '【金玉良言】身份：女王（女性）' : '【金玉良言】身份：男王（男性）'}
          >
            {idn === 'queen' ? '👑 女王' : '👑 男王'}
          </span>
        );
      })()}

      {student && (
        <span
          className={`status-badge ${student.honorary ? 'status-student-honor' : 'status-student'}`}
          title={student.honorary ? STR.game.honoraryStudentTitle : STR.game.studentTitle}
        >
          {student.honorary ? STR.game.honoraryStudentBadge : STR.game.studentBadge}
        </span>
      )}

      {zhuoCount > 0 && (
        <span className="status-badge status-zhuo" title={STR.game.zhuoTitle}>
          {STR.game.zhuoBadge.replace('{n}', String(zhuoCount))}
        </span>
      )}

      {boardZones.map((entry) => {
        const isDaZu = entry.zone === 'da-zu';
        const isXiaoZu = entry.zone === 'xiao-zu';
        const clickable =
          isSelfBar &&
          !!onBoardZoneClick &&
          ((isDaZu && player.roleId === 'da-zu') || (isXiaoZu && player.roleId === 'xiao-zu'));
        const prefix = isDaZu ? `🧱 阻滞 ${entry.cards.length}/6` : isXiaoZu ? `🛡️ 阻止 ${entry.cards.length}` : `🧱 ${entry.cards.length}`;
        const tip = isDaZu
          ? `${clickable ? '点击随时自判 · ' : ''}大祖【阻滞】牌（${entry.cards.length}/6）：${entry.cards.map((c) => cardLabel(c)).join(' ')}`
          : isXiaoZu
            ? `${clickable ? '点击同花换牌 · ' : ''}小祖【阻止】牌（${entry.cards.length} 张）：${entry.cards.map((c) => cardLabel(c)).join(' ')}`
            : `角色牌上的牌（${entry.cards.length} 张）：${entry.cards.map((c) => cardLabel(c)).join(' ')}`;
        return (
          <span
            key={entry.zone}
            className={`status-badge status-board-cards ${isDaZu ? 'zone-da-zu' : isXiaoZu ? 'zone-xiao-zu' : ''}${clickable ? ' is-clickable' : ''}`}
            title={tip}
            onClick={clickable ? () => onBoardZoneClick(entry.zone) : undefined}
          >
            <span className="board-cards-prefix">{prefix}</span>
            <span className="board-cards-list">
              {entry.cards.map((c) => (
                <span key={c.id} className={`board-card-chip ${cardColor(c) === 'red' ? 'is-red' : ''}`}>
                  {cardLabel(c)}
                </span>
              ))}
            </span>
          </span>
        );
      })}

      {smokeCards && smokeCards.length > 0 && (
        <span className="status-badge status-smoke" title={STR.game.smokeMarkTitle}>
          💨 {STR.game.smokeMarkBadge.replace(
            '{colors}',
            smokeCards.map((c) => (cardColor(c) === 'red' ? '红' : '黑')).join('')
          )}
        </span>
      )}

      {warnCount > 0 && (
        <span
          className={`status-badge status-warn${warnCount >= 2 ? ' status-warn-danger' : ''}`}
          title={STR.game.warnTitle}
        >
          {STR.game.warnBadge.replace('{n}', String(warnCount))}
        </span>
      )}

      {yellowCardCount > 0 && (
        <span
          className={`status-badge status-yellow-card${yellowCardCount >= 2 ? ' status-red-card' : ''}`}
          title="【染红】黄牌警告：累积两张黄牌即红牌罚下（踢出游戏）"
        >
          {yellowCardCount >= 2 ? '🟥 红牌' : `🟨 黄牌×${yellowCardCount}`}
        </span>
      )}

      {loulanCursed && (
        <span className="status-badge status-loulan" title={STR.game.loulanTitle}>
          {STR.game.loulanBadge} 诅咒
        </span>
      )}

      {isSelfBar && snap.gengZiDdzActive && (
        <span
          className="status-badge status-wild"
          title="【拙算】当前手牌为全场最多且本回合尚未出牌：本手启用完整斗地主规则（王不当百搭、4 张起炸、豁免留 2，支持光三/三带一/三带二/飞机/四带二/王炸）"
        >
          🃏 斗地主
        </span>
      )}

      {duMarks > 0 && (
        <span
          className="status-badge status-du-marks"
          title={`【只身】拥有 ${duMarks} 个「独」标记（每次至少出 2 张；≥3 永久进入走读；非走读时可用【无名】作王并博弈）`}
        >
          🕶️ 独×{duMarks}
        </span>
      )}

      {player.roleId === 'lao-liu' && (() => {
        const heMarks = (player.roleState as { heMarks?: number } | undefined)?.heMarks ?? 0;
        if (heMarks <= 0) return null;
        return (
          <span
            className="status-badge status-du-marks"
            title={`【怪气】「调和」标记 ×${heMarks}（回合结束时可弃置 6 个标记获得下一回合牌权）`}
          >
            ☯ 调和×{heMarks}
          </span>
        );
      })()}

      {(snap.deYuMarks ?? [])
        .filter((m) => m.targetId === player.id)
        .map((m) => {
          const ownerName = snap.players.find((p) => p.id === m.ownerId)?.name ?? '狄唙';
          return (
            <span
              key={`deyu-${m.ownerId}-${m.card.id}`}
              className="status-badge status-board-zone"
              title={`【德育】${ownerName} 将 ${cardLabel(m.card)} 虚拟正置在面前：打出同花色牌时获得此牌，${ownerName} 摸牌（实体牌仍在对方手牌中）`}
            >
              📌 德育 {cardLabel(m.card)}
            </span>
          );
        })}

      {zoudu && (zoudu.active || zoudu.pending) && (
        <span
          className={`status-badge status-zoudu${zoudu.active ? '' : ' status-zoudu-pending'}`}
          title={
            zoudu.active
              ? `【走读】响应手牌与技能均在最末位；完成响应后可选弃 1 并令被响应者摸 1（不可此法胜），且响应后立刻结束本轮（${zoudu.permanent ? '常驻/直至解除' : `剩余 ${zoudu.roundsLeft} 回合`}）`
              : '【走读】下回合起进入走读状态'
          }
        >
          {zoudu.active ? (zoudu.permanent ? '🚶 走读' : `🚶 走读×${zoudu.roundsLeft}`) : '⏳ 下轮走读'}
        </span>
      )}

      {!isSelfBar && player.pancakeCount > 0 && (
        <span className="seat-pancake" title={STR.game.pancakeTitle}>
          {STR.game.pancakeBadge.replace('{n}', String(player.pancakeCount))}
        </span>
      )}

      {!isSelfBar && sleepCards > 0 && (
        <span
          className="seat-sleep-house seat-sleep-house-click"
          title={STR.game.sleepHouseTitle}
          onClick={(ev) => {
            if (!onSleepHouseView) return;
            ev.stopPropagation();
            onSleepHouseView();
          }}
        >
          {STR.game.sleepHouseBadge.replace('{n}', String(sleepCards))}
        </span>
      )}

      {!isSelfBar && starPivotCount > 0 && (
        <span className="seat-starpivot" title={STR.game.starPivotTitle}>
          {STR.game.starPivotBadge.replace('{n}', String(starPivotCount))}
        </span>
      )}

      {!isSelfBar && player.heldCount > 0 && (
        <span
          className="seat-held"
          title={STR.game.heldBadge}
          onClick={(ev) => {
            if (!onToggleHeldTip) return;
            ev.stopPropagation();
            onToggleHeldTip();
          }}
        >
          🪧×{player.heldCount}
        </span>
      )}

      {!isSelfBar && marksRole && (
        <span className="seat-marks" title={marksRole === 'ms-qiu' ? STR.game.marksTitle : STR.game.jingTitle}>
          {(marksRole === 'ms-qiu' ? STR.game.marksBadge : STR.game.jingBadge).replace('{n}', String(marksCount))}
        </span>
      )}
      {popover &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="status-popover"
            role="tooltip"
            style={{ left: `${popover.x}px`, top: `${popover.y}px` }}
          >
            {popover.text}
          </div>,
          document.body,
        )}
    </span>
  );
}

export default memo(StatusBadges);
