// 公开判定/展示牌面板：先以牌背排开，再逐张 3D 翻转亮面（每张 0.75s），带仪式感进度提示；
// store 清空时先播 0.4s 淡出再卸载。
import { useEffect, useRef, useState } from 'react';
import type { Card as CardT } from '@gdys/shared';
import { STR } from '../strings';
import Card from './Card';

interface Props {
  revealed: { cards: CardT[]; purpose: string } | null;
}

export const REVEAL_INITIAL_DELAY_MS = 450;
export const REVEAL_STEP_MS = 850;
export const REVEAL_HOLD_MS = 2800;

export default function RevealPanel({ revealed }: Props) {
  // last：退场期间继续渲染的内容；closing：淡出中
  const [last, setLast] = useState(revealed);
  const [closing, setClosing] = useState(false);
  // flippedCount：当前已翻开亮面的张数（从 0 开始逐张递增）
  const [flippedCount, setFlippedCount] = useState(0);
  const streamKeyRef = useRef<string>('');

  useEffect(() => {
    if (revealed && revealed.cards.length > 0) {
      const nextKey = `${revealed.purpose}|${revealed.cards[0]?.id ?? ''}`;
      const isNewStream = nextKey !== streamKeyRef.current;
      streamKeyRef.current = nextKey;
      setLast(revealed);
      setClosing(false);
      if (isNewStream) {
        setFlippedCount(0);
      }
      return;
    }
    if (!last) return;
    setClosing(true);
    const t = setTimeout(() => {
      setLast(null);
      setClosing(false);
      setFlippedCount(0);
      streamKeyRef.current = '';
    }, 420);
    return () => clearTimeout(t);
  }, [revealed]);

  const totalShown = Math.min(last?.cards.length ?? 0, 12);

  // 逐张翻牌推进：先停顿 320ms 让玩家看到牌背，随后每 750ms 翻开下一张
  useEffect(() => {
    if (!last || closing || totalShown === 0) return;
    if (flippedCount >= totalShown) return;
    const wait = flippedCount === 0 ? REVEAL_INITIAL_DELAY_MS : REVEAL_STEP_MS;
    const t = setTimeout(() => {
      setFlippedCount((c) => Math.min(totalShown, c + 1));
    }, wait);
    return () => clearTimeout(t);
  }, [last, closing, totalShown, flippedCount]);

  if (!last || last.cards.length === 0) return null;
  const visibleCards = last.cards.slice(0, 12);
  const inProgress = flippedCount < totalShown;

  return (
    <div className={`reveal-panel ${closing ? 'reveal-closing' : ''}`}>
      <span className="reveal-label">
        {STR.game.revealPanel.replace('{purpose}', last.purpose)}
        <em className="reveal-progress">
          {inProgress ? ` · 翻牌中 ${flippedCount}/${totalShown}` : ` · 共 ${last.cards.length} 张`}
        </em>
        {last.cards.length > 12 && (
          <em className="reveal-more">{STR.game.revealedMore.replace('{n}', String(last.cards.length))}</em>
        )}
      </span>
      <div className="reveal-cards">
        {visibleCards.map((c, i) => {
          const isOpen = i < flippedCount;
          const isLatest = i === flippedCount - 1;
          return (
            <div key={c.id} className={`reveal-slot ${isOpen ? 'is-open' : 'is-facedown'}${isLatest ? ' is-latest' : ''}`}>
              <div className="reveal-card-3d">
                <div className="reveal-card-face reveal-card-back" aria-hidden={isOpen}>
                  <span className="reveal-back-mark">?</span>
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
