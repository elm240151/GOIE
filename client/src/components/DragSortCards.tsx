// 拖动排序（嘟嘟可【星枢】开局排序）：按住一张牌往左右拖，松手即定顺序。
// 只用 pointer 事件（手机/触屏/鼠标同一套），拖动期间给一个跟手的浮层卡面。
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Card as CardT } from '@gdys/shared';
import { STR } from '../strings';
import Card from './Card';

interface Props {
  /** 待排序的牌（初始顺序 = 引擎给的顺序） */
  cards: readonly CardT[];
  /** 当前顺序（牌 id 数组；index 0 = 最先摸到） */
  order: number[];
  onChange: (order: number[]) => void;
  /** 暗置：连持有者也不知道是哪张牌，只拖牌背（嘟嘟可星枢：2026-12-09 用户要求「顺序和点数都不应该能看到」） */
  faceDown?: boolean;
}

export default function DragSortCards({ cards, order, onChange, faceDown }: Props) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const [dragId, setDragId] = useState<number | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const orderRef = useRef(order);
  orderRef.current = order;

  useEffect(() => {
    if (dragId === null) return;
    const onMove = (ev: PointerEvent) => {
      setGhost({ x: ev.clientX, y: ev.clientY });
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-drag-idx]') as HTMLElement | null;
      if (!el) return;
      const target = Number(el.dataset.dragIdx);
      const from = orderRef.current.indexOf(dragId);
      if (from < 0 || !Number.isFinite(target) || target === from) return;
      const next = [...orderRef.current];
      next.splice(from, 1);
      next.splice(Math.max(0, Math.min(next.length, target)), 0, dragId);
      onChange(next);
    };
    const onUp = () => {
      setDragId(null);
      setGhost(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [dragId, onChange]);

  const onDown = (ev: ReactPointerEvent<HTMLElement>, id: number) => {
    ev.preventDefault();
    setDragId(id);
    setGhost({ x: ev.clientX, y: ev.clientY });
  };

  const ghostCard = dragId === null ? null : byId.get(dragId);

  return (
    <div className="dragsort">
      <div className="dragsort-row">
        {order.map((id, idx) => {
          const c = byId.get(id);
          if (!c) return null;
          return (
            <div
              key={id}
              className={`dragsort-item${dragId === id ? ' is-dragging' : ''}`}
              data-drag-idx={idx}
              onPointerDown={(ev) => onDown(ev, id)}
            >
              <span className="dragsort-idx">
                {idx === 0 ? `1 ${STR.game.dragSortFirst}` : idx === order.length - 1 ? `${idx + 1} ${STR.game.dragSortLast}` : idx + 1}
              </span>
              <Card card={c} faceDown={faceDown} />
            </div>
          );
        })}
      </div>
      <p className="dragsort-hint">
        {faceDown ? '牌面不可见——按住牌背左右拖动调整摸牌顺序：第 1 张最先摸到' : '按住牌左右拖动调整顺序：第 1 张最先摸到'}
      </p>
      {ghost && ghostCard && (
        <div className="dragsort-ghost" style={{ left: ghost.x, top: ghost.y }}>
          <Card card={ghostCard} faceDown={faceDown} />
        </div>
      )}
    </div>
  );
}
