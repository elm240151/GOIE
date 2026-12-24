// 公开判定/展示牌面板：先以牌背排开，支持「点牌堆顶逐张翻牌」或「自动逐张翻开」双模式；
// store 清空时先播 0.4s 淡出再卸载。
import { memo, useEffect, useState } from 'react';
import type { Card as CardT } from '@gdys/shared';
import { useStore } from '../store';
import { STR } from '../strings';
import Card from './Card';

interface Props {
  revealed: { cards: CardT[]; purpose: string } | null;
}

export const REVEAL_INITIAL_DELAY_MS = 450;
export const REVEAL_STEP_MS = 850;
export const REVEAL_HOLD_MS = 2800;

function RevealPanel({ revealed }: Props) {
  const revealMode = useStore((s) => s.revealMode);
  const flippedCount = useStore((s) => s.revealFlippedCount);
  const flipNextRevealed = useStore((s) => s.flipNextRevealed);
  const flipAllRevealed = useStore((s) => s.flipAllRevealed);
  const toggleRevealMode = useStore((s) => s.toggleRevealMode);

  // last：退场期间继续渲染的内容；closing：淡出中
  const [last, setLast] = useState(revealed);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (revealed && revealed.cards.length > 0) {
      setLast(revealed);
      setClosing(false);
      return;
    }
    if (!last) return;
    setClosing(true);
    const t = setTimeout(() => {
      setLast(null);
      setClosing(false);
    }, 420);
    return () => clearTimeout(t);
  }, [revealed]);

  const totalShown = Math.min(last?.cards.length ?? 0, 12);
  // 退场淡出时保留全部亮面，防止淡出瞬间闪回牌背
  const displayFlipped = closing ? totalShown : Math.min(flippedCount, totalShown);

  // 自动翻牌模式：先停顿 450ms 让玩家看到牌背，随后每 850ms 翻开下一张
  useEffect(() => {
    if (revealMode !== 'auto') return;
    if (!last || closing || totalShown === 0) return;
    if (flippedCount >= totalShown) return;
    const wait = flippedCount === 0 ? REVEAL_INITIAL_DELAY_MS : REVEAL_STEP_MS;
    const t = setTimeout(() => {
      flipNextRevealed();
    }, wait);
    return () => clearTimeout(t);
  }, [revealMode, last, closing, totalShown, flippedCount, flipNextRevealed]);

  if (!last || last.cards.length === 0) return null;
  const visibleCards = last.cards.slice(0, 12);
  const inProgress = displayFlipped < totalShown;
  const remaining = Math.max(0, totalShown - displayFlipped);

  return (
    <div className={`reveal-panel ${closing ? 'reveal-closing' : ''}${revealMode === 'manual' && inProgress ? ' reveal-panel-manual' : ''}`}>
      <div className="reveal-head">
        <span className="reveal-label">
          {STR.game.revealPanel.replace('{purpose}', last.purpose)}
          <em className="reveal-progress">
            {inProgress
              ? revealMode === 'manual'
                ? ` · ${STR.game.revealManualHint
                    .replace('{done}', String(displayFlipped))
                    .replace('{total}', String(totalShown))}`
                : ` · 翻牌中 ${displayFlipped}/${totalShown}`
              : ` · 共 ${last.cards.length} 张`}
          </em>
          {last.cards.length > 12 && (
            <em className="reveal-more">{STR.game.revealedMore.replace('{n}', String(last.cards.length))}</em>
          )}
        </span>
        <span className="reveal-controls">
          {revealMode === 'manual' && remaining > 1 && (
            <button
              type="button"
              className="btn btn-ghost btn-small reveal-ctrl-btn"
              onClick={flipAllRevealed}
            >
              {STR.game.revealFlipAll}
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-small reveal-ctrl-btn"
            title={STR.game.revealModeHint}
            onClick={toggleRevealMode}
          >
            {revealMode === 'manual' ? `👆 ${STR.game.revealModeManual}` : `▶ ${STR.game.revealModeAuto}`}
          </button>
        </span>
      </div>
      <div className="reveal-cards">
        {visibleCards.map((c, i) => {
          const isOpen = i < displayFlipped;
          const isLatest = i === displayFlipped - 1;
          const isNextManual = revealMode === 'manual' && !closing && i === displayFlipped;
          return (
            <div
              key={c.id}
              className={`reveal-slot ${isOpen ? 'is-open' : 'is-facedown'}${isLatest ? ' is-latest' : ''}${isNextManual ? ' is-next-manual' : ''}`}
              role={isNextManual ? 'button' : undefined}
              tabIndex={isNextManual ? 0 : undefined}
              title={isNextManual ? STR.game.revealManualHint.replace('{done}', String(displayFlipped)).replace('{total}', String(totalShown)) : undefined}
              onClick={isNextManual ? flipNextRevealed : undefined}
              onKeyDown={
                isNextManual
                  ? (ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {
                        ev.preventDefault();
                        flipNextRevealed();
                      }
                    }
                  : undefined
              }
            >
              <div className="reveal-card-3d">
                <div className="reveal-card-face reveal-card-back" aria-hidden={isOpen}>
                  <span className="reveal-back-mark">{isNextManual ? '👆' : '?'}</span>
                </div>
                <div className="reveal-card-face reveal-card-front" aria-hidden={!isOpen}>
                  <Card card={c} />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default memo(RevealPanel);
