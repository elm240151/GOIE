// 公开判定/展示牌面板（实体桌面零剧透重构）：
// - 从牌堆顶翻牌（source='deck'）时绝不预先排开未翻牌背，也绝不显示总张数（0/5 等）；
// - 玩家每点一次中央牌堆顶（或自动模式下每 850ms），从牌堆顶飞出一张实体牌背并 3D 翻开亮面；
// - 手牌/暗牌展示（source='hand'）直接亮面展示；store 清空时先播 0.4s 淡出再卸载。
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Card as CardT } from '@gdys/shared';
import { isLocalPlayerRevealer, useStore } from '../store';
import { STR } from '../strings';
import { flyDeckTopToRevealSlot } from '../utils/flyCard';
import Card from './Card';

export interface RevealedStream {
  cards: CardT[];
  purpose: string;
  source: 'deck' | 'hand';
  actorId?: string;
  actorName?: string;
  cardOwners?: { playerId: string; playerName: string; badge?: string }[];
}

interface Props {
  revealed: RevealedStream | null;
}

export const REVEAL_INITIAL_DELAY_MS = 450;
export const REVEAL_STEP_MS = 850;
export const REVEAL_HOLD_MS = 2800;

function RevealPanel({ revealed }: Props) {
  const myId = useStore((s) => s.myId);
  const players = useStore((s) => s.snap?.players);
  const revealMode = useStore((s) => s.revealMode);
  const flippedCount = useStore((s) => s.revealFlippedCount);
  const flipNextRevealed = useStore((s) => s.flipNextRevealed);
  const flipAllRevealed = useStore((s) => s.flipAllRevealed);
  const toggleRevealMode = useStore((s) => s.toggleRevealMode);

  // last：退场期间继续渲染的内容；closing：淡出中
  const [last, setLast] = useState<RevealedStream | null>(revealed);
  const [closing, setClosing] = useState(false);
  const slotRefs = useRef(new Map<number, HTMLDivElement>());
  const prevFlippedRef = useRef(0);
  const prevStreamKeyRef = useRef('');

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
      prevFlippedRef.current = 0;
      prevStreamKeyRef.current = '';
    }, 420);
    return () => clearTimeout(t);
  }, [revealed]);

  const total = last?.cards.length ?? 0;
  const isDeckSource = last?.source === 'deck';
  const isMyReveal = isLocalPlayerRevealer(last, myId, players);
  const effectiveManual = revealMode === 'manual' && isMyReveal;
  // 退场淡出或手牌直接亮牌时展示全部；牌堆翻牌模式严格只渲染「已经翻出来」的牌，零总数剧透！
  const displayFlipped = closing || !isDeckSource ? total : Math.min(flippedCount, total);
  const inProgress = isDeckSource && !closing && displayFlipped < total;

  // 自动翻牌模式（或本次翻牌归属其他玩家时）：自动按节奏从牌堆顶一张张翻牌（同样零总数剧透）
  useEffect(() => {
    if (effectiveManual) return;
    if (!last || !isDeckSource || closing || total === 0) return;
    if (flippedCount >= total) return;
    const wait = flippedCount === 0 ? REVEAL_INITIAL_DELAY_MS : REVEAL_STEP_MS;
    const t = setTimeout(() => {
      flipNextRevealed();
    }, wait);
    return () => clearTimeout(t);
  }, [effectiveManual, last, isDeckSource, closing, total, flippedCount, flipNextRevealed]);

  // 每翻出一张新牌：触发从中央牌堆顶飞落到该槽位的 WAAPI 实体卡背飞行动画
  const streamKey = last ? `${last.source}|${last.purpose}|${last.cards[0]?.id ?? ''}` : '';
  useLayoutEffect(() => {
    if (!last || !isDeckSource || closing) {
      prevFlippedRef.current = displayFlipped;
      prevStreamKeyRef.current = streamKey;
      return;
    }
    const prevCount = prevStreamKeyRef.current === streamKey ? prevFlippedRef.current : 0;
    prevStreamKeyRef.current = streamKey;
    prevFlippedRef.current = displayFlipped;
    if (displayFlipped <= prevCount) return;

    // 逐张点击（+1）或快进（+N）均从牌堆顶飞到新翻出的槽位
    for (let i = prevCount; i < displayFlipped; i++) {
      const card = last.cards[i];
      if (!card) continue;
      const el = slotRefs.current.get(card.id);
      if (el) flyDeckTopToRevealSlot(el);
    }
  }, [last, isDeckSource, closing, displayFlipped, streamKey]);

  if (!last || last.cards.length === 0) return null;
  const flippedCards = last.cards.slice(0, displayFlipped);

  let statusText: string;
  if (!isDeckSource || !inProgress) {
    statusText = ` · ${STR.game.revealDoneCount.replace('{n}', String(last.cards.length))}`;
  } else if (effectiveManual) {
    statusText =
      displayFlipped === 0
        ? ` · ${STR.game.revealManualPrompt}`
        : ` · ${STR.game.revealManualContinue.replace('{done}', String(displayFlipped))}`;
  } else {
    statusText =
      displayFlipped === 0
        ? ` · ${!isMyReveal && last.actorName ? `${last.actorName} 翻牌中…` : '翻牌中…'}`
        : ` · ${STR.game.revealAutoFlipping.replace('{done}', String(displayFlipped))}`;
  }

  return (
    <div
      className={`reveal-panel ${closing ? 'reveal-closing' : ''}${isDeckSource && inProgress && effectiveManual ? ' reveal-panel-manual' : ''}`}
    >
      <div className="reveal-head">
        <span className="reveal-label">
          {STR.game.revealPanel.replace('{purpose}', last.purpose)}
          <em className="reveal-progress">{statusText}</em>
        </span>
        {isDeckSource && (
          <span className="reveal-controls">
            {inProgress && (
              <button
                type="button"
                className="btn btn-ghost btn-small reveal-ctrl-btn"
                onClick={flipAllRevealed}
              >
                {STR.game.revealSkip}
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
        )}
      </div>

      {flippedCards.length > 0 ? (
        <div className="reveal-cards">
          {flippedCards.map((c, i) => {
            const isLatest = i === flippedCards.length - 1;
            const owner = last.cardOwners?.[i];
            return (
              <div
                key={c.id}
                ref={(el) => {
                  if (el) slotRefs.current.set(c.id, el);
                  else slotRefs.current.delete(c.id);
                }}
                className={`reveal-slot is-open${isDeckSource ? ' is-deck-dealt' : ''}${isLatest ? ' is-latest' : ''}`}
              >
                {owner && (
                  <span className="reveal-owner-tag">
                    {owner.playerName}
                    {owner.badge && <em>{owner.badge}</em>}
                  </span>
                )}
                <div className="reveal-card-3d">
                  <div className="reveal-card-face reveal-card-back" aria-hidden="true">
                    <span className="reveal-back-mark">✦</span>
                  </div>
                  <div className="reveal-card-face reveal-card-front">
                    <Card card={c} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        isDeckSource &&
        effectiveManual && (
          <button
            type="button"
            className="reveal-empty-cue"
            onClick={flipNextRevealed}
          >
            👆 {STR.game.revealManualPrompt}
          </button>
        )
      )}
    </div>
  );
}

export default memo(RevealPanel);
