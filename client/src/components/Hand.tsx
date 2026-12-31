// 手牌一横排：按点数排序、全部正立，牌多时自动加大叠压保证一排装得下；点选上浮。
// FLIP 重排：牌 id 序列变化（出牌移除/摸牌/整理换位）时量新旧位置，反转变换再平滑归零；
// 只依赖 id 序列，选牌不测量；外层 .hand-slot 跑 FLIP、内层跑飞入、牌面跑选中上浮，三层互不干扰。
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { isJoker, type Card as CardT } from '@gdys/shared';
import Card from './Card';

/** 单个手牌槽位：稳定引用回调，点击某张牌时仅重渲染该张牌，避免整手 15+ 张牌一起重渲染 */
const HandCardSlot = memo(function HandCardSlot({
  card,
  selected,
  isDim,
  wildMarked,
  tagLabel,
  canInteract,
  isFresh,
  isFogBlocked,
  enteredIdx,
  interactiveToggle,
  interactivePointerDown,
  onSlotClick,
  onSlotPointerDown,
  registerSlot,
}: {
  card: CardT;
  selected: boolean;
  isDim: boolean;
  wildMarked: boolean;
  tagLabel?: string;
  canInteract: boolean;
  isFresh: boolean;
  isFogBlocked: boolean;
  enteredIdx: number | undefined;
  interactiveToggle: boolean;
  interactivePointerDown: boolean;
  onSlotClick: (id: number) => void;
  onSlotPointerDown: (id: number, ev: ReactPointerEvent<HTMLButtonElement>) => void;
  registerSlot: (id: number, el: HTMLDivElement | null) => void;
}) {
  const handleRef = useCallback(
    (el: HTMLDivElement | null) => {
      registerSlot(card.id, el);
    },
    [card.id, registerSlot],
  );
  const handleClick = useCallback(() => {
    onSlotClick(card.id);
  }, [card.id, onSlotClick]);
  const handlePointerDown = useCallback(
    (ev: ReactPointerEvent<HTMLButtonElement>) => {
      onSlotPointerDown(card.id, ev);
    },
    [card.id, onSlotPointerDown],
  );

  return (
    <div
      data-hand-card-id={canInteract ? card.id : undefined}
      className={`hand-slot hand-slot-flip${isFresh ? ' hand-slot-fresh' : ''}${isDim ? ' hand-slot-given' : ''}${isFogBlocked ? ' card-fog-blocked' : ''}`}
      ref={handleRef}
    >
      {/* 内层跑入场动画，与叠压布局互不干扰 */}
      <div
        className={`hand-slot-inner${enteredIdx !== undefined ? ' hand-enter' : ''}`}
        style={enteredIdx !== undefined ? { animationDelay: `${Math.min(enteredIdx, 5) * 0.06}s` } : undefined}
      >
        <Card
          card={card}
          selected={selected}
          dimmed={isDim}
          wildMarked={wildMarked}
          tagLabel={tagLabel}
          disabled={!canInteract}
          onClick={canInteract && interactiveToggle ? handleClick : undefined}
          onPointerDown={canInteract && interactivePointerDown ? handlePointerDown : undefined}
        />
      </div>
    </div>
  );
});

function sortHand(cards: readonly CardT[]): CardT[] {
  return [...cards].sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (isJoker(a) !== isJoker(b)) return isJoker(a) ? 1 : -1;
    return a.suit - b.suit;
  });
}

interface Props {
  cards: readonly CardT[];
  selectedIds: number[];
  onToggle?: (cardId: number) => void;
  /** 自定义显示顺序（cardId 数组，来自手牌整理）；缺省按点数排序 */
  order?: number[] | null;
  /** 新摸入本手的牌 id（入场动画：从上方飞入） */
  enteredIds?: readonly number[];
  /** 刚摸进来还没打出去的牌 id（高亮描边，一局内直到打出/换走） */
  freshIds?: readonly number[];
  /** 按下某张牌就开始拖拽（公主【大风】拖牌到座位） */
  onCardPointerDown?: (cardId: number, ev: ReactPointerEvent<HTMLButtonElement>) => void;
  /** 已经拖给别人的牌（变暗、不能再拖） */
  givenIds?: readonly number[];
  /** 技能选牌中不符合条件的牌（变暗、不可点/不可拖） */
  disabledIds?: readonly number[];
  /** 拖拽分牌模式（公主【大风】拖牌到座位：容器加 class 禁滚动并关闭滑动多选） */
  giveMode?: boolean;
  /** 是否允许在手牌区横向滑动批量选牌（默认 !giveMode；单选提交/整理换位/拖牌给座位时为 false） */
  swipeSelect?: boolean;
  /** 本次最多可选张数（滑动批量选牌达到上限即停止，不传表示无上限） */
  maxSelect?: number;
  /** 技能标记为「视作王」的牌 id（兰登伯爵【进步】♦） */
  wildIds?: readonly number[];
  /** 迷雾禁令下被禁出的牌 id（叠加雾化半透明 + 禁用斜纹角标） */
  fogBlockedIds?: readonly number[];
  /** 牌 id → 附加技能角标（如狄唙【德育】虚拟贴牌去向） */
  cardTags?: Record<number, string>;
}

function Hand({ cards, selectedIds, onToggle, order, enteredIds, freshIds, onCardPointerDown, givenIds, disabledIds, giveMode, swipeSelect, maxSelect, wildIds, fogBlockedIds, cardTags }: Props) {
  const sorted = useMemo(
    () =>
      order
        ? order
            .map((id) => cards.find((c) => c.id === id))
            .filter((c): c is CardT => c !== undefined)
        : sortHand(cards),
    [cards, order],
  );
  // 入场顺序错开（多张同时摸入时逐张飞入，封顶 6 张）
  const enteredIndex = useMemo(() => {
    const m = new Map<number, number>();
    (enteredIds ?? []).forEach((id, i) => m.set(id, i));
    return m;
  }, [enteredIds]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const freshSet = useMemo(() => new Set(freshIds ?? []), [freshIds]);
  const givenSet = useMemo(() => new Set(givenIds ?? []), [givenIds]);
  const disabledSet = useMemo(() => new Set(disabledIds ?? []), [disabledIds]);
  const wildSet = useMemo(() => new Set(wildIds ?? []), [wildIds]);
  const fogBlockedSet = useMemo(() => new Set(fogBlockedIds ?? []), [fogBlockedIds]);

  // FLIP：记录各槽位位置，id 序列变化时反转变换再归零（减弱动效偏好下跳过）
  const slotRefs = useRef(new Map<number, HTMLDivElement>());
  const prevRects = useRef<Map<number, DOMRect> | null>(null);
  const idsKey = sorted.map((c) => c.id).join(',');
  useLayoutEffect(() => {
    const rects = new Map<number, DOMRect>();
    for (const [id, el] of slotRefs.current) rects.set(id, el.getBoundingClientRect());
    const prev = prevRects.current;
    prevRects.current = rects;
    if (!prev) return; // 首次挂载只记录位置
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const moves: { el: HTMLDivElement; dx: number; dy: number }[] = [];
    for (const [id, r] of rects) {
      const p = prev.get(id);
      if (p && (p.left !== r.left || p.top !== r.top)) {
        const dx = p.left - r.left;
        const dy = p.top - r.top;
        if (dx !== 0 || dy !== 0) moves.push({ el: slotRefs.current.get(id)!, dx, dy });
      }
    }
    if (moves.length === 0) return;
    // 反转：瞬间回到旧位置（无过渡），下一帧再归零播放过渡
    for (const m of moves) {
      m.el.style.transition = 'none';
      m.el.style.transform = `translate(${m.dx}px, ${m.dy}px)`;
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        for (const m of moves) {
          m.el.style.transition = '';
          m.el.style.transform = '';
        }
      });
    });
  }, [idsKey]);

  // 从底部手牌区任意位置（牌面或空白处）按下并滑动，即可连续批量选牌/取消：
  // - 用 latestRef 避免 selectedIds 变化时重建监听导致中途断流；
  // - 绑定到 .game-bottom 祖先（兜底 .hand），从左右/上下空白处滑进牌面也能直接选上；
  // - 禁止浏览器原生文字选择与拖拽，防止鼠标拖选时高亮牌面数字花色。
  const allowSwipeSelect = swipeSelect ?? !giveMode;
  const handRef = useRef<HTMLDivElement | null>(null);
  const [isSwiping, setIsSwiping] = useState(false);
  const suppressClickUntil = useRef(0);
  const latestRef = useRef({ sorted, selectedIds, onToggle, disabledSet, givenSet, allowSwipeSelect, maxSelect });
  latestRef.current = { sorted, selectedIds, onToggle, disabledSet, givenSet, allowSwipeSelect, maxSelect };

  useEffect(() => {
    const handEl = handRef.current;
    if (!handEl) return;
    const host = (handEl.closest('.game-bottom') as HTMLElement | null) ?? handEl;
    let activeCleanup: (() => void) | null = null;

    const onPointerDown = (ev: PointerEvent) => {
      const { sorted: curSorted, selectedIds: curSelected, onToggle: curToggle, disabledSet: curDisabled, givenSet: curGiven, allowSwipeSelect: curSwipeSelect } = latestRef.current;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      if (!curToggle || !curSwipeSelect) return;

      const targetEl = ev.target as Element | null;
      // 不拦截非扑克牌控件（出牌/过/整理按钮、开关、输入框、询问面板）
      if (targetEl?.closest('button:not(.card), input, label, select, textarea, .ask-panel, .ask-dock')) return;

      const slotEl = targetEl?.closest?.('[data-hand-card-id]') as HTMLElement | null;
      const startCardId = slotEl?.dataset.handCardId ? Number(slotEl.dataset.handCardId) : null;
      const startIdx = startCardId !== null ? curSorted.findIndex((c) => c.id === startCardId) : -1;
      const startedOnCard = startIdx >= 0;

      if (ev.pointerType === 'mouse') {
        ev.preventDefault();
      }

      activeCleanup?.();
      const startX = ev.clientX;
      const startY = ev.clientY;
      const wantSelected = startedOnCard ? !curSelected.includes(startCardId!) : true;
      const localSelected = new Set(curSelected);
      let lastIdx = startIdx;
      let swiping = false;
      let holdTimer: ReturnType<typeof setTimeout> | null = null;

      const applyTarget = (cid: number) => {
        const st = latestRef.current;
        if (!st.onToggle || st.disabledSet.has(cid) || st.givenSet.has(cid)) return;
        if (localSelected.has(cid) === wantSelected) return;
        if (wantSelected && st.maxSelect !== undefined && localSelected.size >= st.maxSelect) return;
        if (wantSelected) localSelected.add(cid);
        else localSelected.delete(cid);
        st.onToggle(cid);
      };

      const enterSwipe = (withHaptic: boolean) => {
        if (swiping) return;
        swiping = true;
        setIsSwiping(true);
        if (withHaptic && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(10);
          } catch {
            // 忽略不支持震动的环境
          }
        }
        if (startedOnCard && startCardId !== null) applyTarget(startCardId);
      };

      // 在 pointerdown 时一次性缓存手牌容器与各槽位矩形，避免 pointermove 期间每帧触发布局测量
      let cachedHandRect: DOMRect | null = null;
      let cachedSlots: { idx: number; left: number; right: number; center: number }[] | null = null;
      const ensureRectCache = () => {
        if (cachedHandRect && cachedSlots) return;
        cachedHandRect = handEl.getBoundingClientRect();
        const curList = latestRef.current.sorted;
        const list: { idx: number; left: number; right: number; center: number }[] = [];
        for (let i = 0; i < curList.length; i++) {
          const cid = curList[i]!.id;
          if (curDisabled.has(cid) || curGiven.has(cid)) continue;
          const node = slotRefs.current.get(cid);
          if (!node) continue;
          const rect = node.getBoundingClientRect();
          list.push({ idx: i, left: rect.left, right: rect.right, center: (rect.left + rect.right) / 2 });
        }
        cachedSlots = list;
      };

      const hitIndexAt = (x: number, y: number): number => {
        ensureRectCache();
        if (!cachedHandRect || !cachedSlots) return -1;
        if (y >= cachedHandRect.top - 90 && y <= cachedHandRect.bottom + 90) {
          let bestIdx = -1;
          let bestDist = Infinity;
          for (let i = 0; i < cachedSlots.length; i++) {
            const s = cachedSlots[i]!;
            if (x >= s.left && x <= s.right) {
              bestIdx = s.idx; // 叠压牌以后方（最上层）为准
              bestDist = 0;
            } else if (bestDist > 0) {
              const d = Math.abs(x - s.center);
              if (d < bestDist) {
                bestDist = d;
                bestIdx = s.idx;
              }
            }
          }
          return bestIdx;
        }
        return -1;
      };

      const onMove = (e: PointerEvent) => {
        const dx = Math.abs(e.clientX - startX);
        const dy = Math.abs(e.clientY - startY);
        const up = startY - e.clientY;
        if (!swiping) {
          if (startedOnCard) {
            // 向上或斜向上拖动 → 立即让出给外层 drag-to-play（与 startCardDrag 互斥判定）
            if (up > 12 && up >= dx * 0.9) {
              cleanup();
              return;
            }
            if (dx >= 14 && dx > dy * 1.35) {
              enterSwipe(false);
            } else {
              return;
            }
          } else {
            // 从空白处起步：滑到任何一张牌立即进入拖选并选中
            const el = document.elementFromPoint(e.clientX, e.clientY) as Element | null;
            const rawId = (el?.closest('[data-hand-card-id]') as HTMLElement | null)?.dataset.handCardId;
            if (!rawId) return;
            const curList = latestRef.current.sorted;
            const idx = curList.findIndex((c) => c.id === Number(rawId));
            if (idx < 0) return;
            enterSwipe(false);
            applyTarget(curList[idx]!.id);
            lastIdx = idx;
            return;
          }
        }
        const hitIdx = hitIndexAt(e.clientX, e.clientY);
        if (hitIdx < 0) return;
        const curList = latestRef.current.sorted;
        if (lastIdx < 0) {
          applyTarget(curList[hitIdx]!.id);
        } else {
          const lo = Math.min(lastIdx, hitIdx);
          const hi = Math.max(lastIdx, hitIdx);
          for (let i = lo; i <= hi; i++) applyTarget(curList[i]!.id);
        }
        lastIdx = hitIdx;
      };

      const cleanup = () => {
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        setIsSwiping(false);
        activeCleanup = null;
      };

      const onUp = () => {
        const didSwipe = swiping;
        cleanup();
        if (didSwipe) suppressClickUntil.current = Date.now() + 300;
      };

      const onCancel = () => cleanup();

      activeCleanup = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    };

    host.addEventListener('pointerdown', onPointerDown);
    return () => {
      host.removeEventListener('pointerdown', onPointerDown);
      activeCleanup?.();
    };
  }, []);

  const onCardPointerDownRef = useRef(onCardPointerDown);
  onCardPointerDownRef.current = onCardPointerDown;

  const registerSlot = useCallback((id: number, el: HTMLDivElement | null) => {
    if (el) slotRefs.current.set(id, el);
    else slotRefs.current.delete(id);
  }, []);

  const handleSlotClick = useCallback((id: number) => {
    if (Date.now() < suppressClickUntil.current) return;
    latestRef.current.onToggle?.(id);
  }, []);

  const handleSlotPointerDown = useCallback((id: number, ev: ReactPointerEvent<HTMLButtonElement>) => {
    onCardPointerDownRef.current?.(id, ev);
  }, []);

  return (
    <div
      ref={handRef}
      className={`hand${giveMode ? ' hand-give' : ''}${isSwiping ? ' hand-swiping' : ''}`}
      onDragStart={(ev) => ev.preventDefault()}
      onContextMenu={(ev) => ev.preventDefault()}
    >
      {sorted.map((c) => {
        const enteredIdx = enteredIndex.get(c.id);
        const isDim = givenSet.has(c.id) || disabledSet.has(c.id);
        const isFogBlocked = fogBlockedSet.has(c.id);
        const canInteract = !disabledSet.has(c.id) && !givenSet.has(c.id);
        return (
          <HandCardSlot
            key={c.id}
            card={c}
            selected={selectedSet.has(c.id)}
            isDim={isDim}
            wildMarked={wildSet.has(c.id)}
            tagLabel={cardTags?.[c.id]}
            canInteract={canInteract}
            isFresh={freshSet.has(c.id)}
            isFogBlocked={isFogBlocked}
            enteredIdx={enteredIdx}
            interactiveToggle={!!onToggle}
            interactivePointerDown={!!onCardPointerDown}
            onSlotClick={handleSlotClick}
            onSlotPointerDown={handleSlotPointerDown}
            registerSlot={registerSlot}
          />
        );
      })}
    </div>
  );
}

export default memo(Hand);
