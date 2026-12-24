// 本回合出牌记录：按时间序展示本回合内每一手牌（谁出的 + 牌型徽章），
// 回合结束统一进弃牌堆时清空；最新一手金框高亮并自动滚入视野。
// 两种形态共用同一数据：横条（移动端牌桌顶部）与侧条（≥1000px 桌面端右侧竖排）。
import { memo, useEffect, useRef } from 'react';
import { useStore } from '../store';
import { STR } from '../strings';
import ComboBadge from './ComboBadge';

interface Props {
  /** 'strip' = 移动端顶部横条；'side' = 桌面端右侧竖条 */
  variant?: 'strip' | 'side';
}

function RoundHistory({ variant = 'strip' }: Props) {
  const log = useStore((s) => s.roundPlayLog);
  const skillLog = useStore((s) => s.skillLog);
  const players = useStore((s) => s.snap?.players);
  const tableRankNote = useStore((s) => s.snap?.tableRankNote);
  const table = useStore((s) => s.snap?.table);
  const ref = useRef<HTMLDivElement>(null);
  const side = variant === 'side';

  // 新一手出现 → 滚到最新（横条滚到最右、侧条滚到底）
  useEffect(() => {
    const el = ref.current;
    if (!el || log.length === 0) return;
    if (side) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
  }, [log.length, side]);

  return (
    <div className={`round-history ${side ? 'round-history-side' : ''}`} ref={ref} title={STR.game.roundHistoryTitle}>
      {side && <div className="round-history-head">{STR.game.roundHistoryHeader}</div>}
      {log.length === 0 && <span className="round-history-empty">{STR.game.roundHistoryEmpty}</span>}
      {log.map((entry, i) => {
        const name = players?.find((p) => p.id === entry.playerId)?.name ?? STR.game.opponentFallback;
        const latest = i === log.length - 1;
        // 答疑改点：最新一手按改点后的桌面快照展示（金色高亮），与中央暂存区口径一致
        const retagged = latest && !!tableRankNote;
        return (
          <div
            key={`${entry.playerId}-${i}-${entry.combo.cards[0]?.id ?? 'empty'}`}
            className={`round-history-item ${latest ? 'round-history-latest' : ''}`}
          >
            <span className="round-history-name">{name}</span>
            <ComboBadge combo={retagged && table ? table : entry.combo} small retagged={retagged} />
          </div>
        );
      })}
      {side && skillLog.length > 0 && (
        <div className="round-history-skills">
          <div className="round-history-head">战局技能日志</div>
          {skillLog.slice(-6).map((item) => (
            <div key={item.id} className="skill-log-entry" title={item.formatted}>
              <strong className="skill-log-actor">{item.actor}</strong>
              <span className="skill-log-verb">发动</span>
              <strong className="skill-log-skill">【{item.skill}】</strong>
              {item.target && <span className="skill-log-target">（对 {item.target}）</span>}
              <span className="skill-log-effect">：{item.effect}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default memo(RoundHistory);
