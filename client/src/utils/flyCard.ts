/**
 * 零依赖 WAAPI + FLIP 跨容器飞牌工具。
 * 完全复用 s4 自有的 .deck-back 牌背与真实卡牌样式，不引入第三方动画库。
 */

/** 与 CSS --ease-silk 对齐的高初速临界阻尼曲线 */
const EASE_SILK = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** 实体摸牌落地柔和减速曲线（前段轻快起势、末段自然阻尼归位） */
const EASE_TABLETOP_LAND = 'cubic-bezier(0.18, 0.92, 0.28, 1)';

/** 可统一微调的实体飞牌手感参数（供后续调速/调弧度） */
export const CARD_FLIGHT_PARAMS = {
  drawDurationMs: 360,
  drawStaggerMs: 55,
  drawArcLiftPx: 30,
  revealFlipFlyMs: 250,
  revealArcLiftPx: 28,
} as const;

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof Element === 'undefined') return true;
  if (typeof Element.prototype.animate !== 'function') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
}

export interface FlyBackOptions {
  count?: number;
  delayStep?: number;
  maxDelay?: number;
  duration?: number;
  initialDelay?: number;
  isMe?: boolean;
}

/**
 * 卡背飞行（摸牌：中央牌堆 -> 自己手牌 / 对手座位）。
 * 复用 `.deck-back` 视觉体系，以抛物微倾弧线飞向目标并缩小淡出。
 */
export function flyBack(fromRect: DOMRect, toRect: DOMRect, options: FlyBackOptions = {}): void {
  if (prefersReducedMotion()) return;
  if (fromRect.width === 0 || fromRect.height === 0 || toRect.width === 0 || toRect.height === 0) return;

  const {
    count = 1,
    delayStep = CARD_FLIGHT_PARAMS.drawStaggerMs,
    maxDelay = 560,
    duration = CARD_FLIGHT_PARAMS.drawDurationMs,
    initialDelay = 0,
    isMe = false,
  } = options;

  const actualCount = Math.min(Math.max(1, count), 15);
  const w = Math.max(24, fromRect.width || 34);
  const h = Math.max(36, fromRect.height || 50);
  const startLeft = fromRect.left + (fromRect.width - w) / 2;
  const startTop = fromRect.top + (fromRect.height - h) / 2;
  const dx = toRect.left + toRect.width / 2 - (startLeft + w / 2);
  const dy = toRect.top + toRect.height / 2 - (startTop + h / 2);
  const endScale = isMe ? 0.88 : 0.56;
  const lift = CARD_FLIGHT_PARAMS.drawArcLiftPx;

  for (let i = 0; i < actualCount; i++) {
    const el = document.createElement('span');
    el.className = 'deck-back fly-card-back';
    el.setAttribute('aria-hidden', 'true');
    el.style.left = `${startLeft}px`;
    el.style.top = `${startTop}px`;
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    document.body.appendChild(el);

    const delay = initialDelay + Math.min(i * delayStep, maxDelay);
    // 轻微错开多张牌的落点扇角，连点/批量摸牌更像手抓出牌弧线
    const fanSign = i % 2 === 0 ? -1 : 1;
    const peakRot = (isMe ? -9 : -11) + fanSign * Math.min(i, 3) * 1.4;
    const anim = el.animate(
      [
        { transform: 'translate(0px, -2px) rotate(0deg) scale(1.02)', opacity: 0.96, offset: 0 },
        {
          transform: `translate(${dx * 0.28}px, ${dy * 0.24 - lift * 0.88}px) rotate(${peakRot}deg) scale(1.03)`,
          opacity: 1,
          offset: 0.28,
        },
        {
          transform: `translate(${dx * 0.62}px, ${dy * 0.58 - lift}px) rotate(${peakRot * 0.55}deg) scale(0.96)`,
          opacity: 1,
          offset: 0.58,
        },
        {
          transform: `translate(${dx * 0.9}px, ${dy * 0.9 - 6}px) rotate(${peakRot * 0.16}deg) scale(${endScale + 0.05})`,
          opacity: 0.92,
          offset: 0.86,
        },
        { transform: `translate(${dx}px, ${dy}px) rotate(0deg) scale(${endScale})`, opacity: 0, offset: 1 },
      ],
      {
        duration,
        delay,
        easing: EASE_TABLETOP_LAND,
        fill: 'both',
      },
    );
    anim.onfinish = anim.oncancel = () => el.remove();
  }
}

/**
 * 局内摸牌直发飞行（由 store 事件触发，避免 React 批处理吞掉连续/多人同时摸牌）。
 */
export function flyDrawCards(
  playerId: string,
  count: number,
  isMe: boolean,
  isMystic = false,
  initialDelay = 0,
): void {
  if (prefersReducedMotion()) return;
  const deckEl = document.querySelector('[data-deck-anchor]');
  if (!deckEl) return;
  const deckRect = deckEl.getBoundingClientRect();
  if (deckRect.width === 0 || deckRect.height === 0) return;

  let toRect: DOMRect | null = null;
  if (isMe) {
    const handEl = document.querySelector('[data-hand-anchor]');
    if (handEl) {
      const hr = handEl.getBoundingClientRect();
      if (hr.width > 0 && hr.height > 0) {
        toRect = new DOMRect(hr.left + hr.width / 2 - 28, hr.top + 8, 56, 78);
      }
    }
  } else {
    const safeId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(playerId)
        : playerId.replace(/"/g, '\\"');
    const handAnchor = document.querySelector(`[data-seat-hand="${safeId}"]`) ?? document.querySelector(`[data-seat-id="${safeId}"]`);
    if (handAnchor) {
      const sr = handAnchor.getBoundingClientRect();
      if (sr.width > 0 && sr.height > 0) toRect = sr;
    }
  }
  if (!toRect) return;

  flyBack(deckRect, toRect, {
    count: isMystic ? 1 : Math.max(1, count),
    initialDelay,
    isMe,
    delayStep: CARD_FLIGHT_PARAMS.drawStaggerMs,
    maxDelay: 560,
    duration: CARD_FLIGHT_PARAMS.drawDurationMs,
  });
}

export interface FlyElementOptions {
  delay?: number;
  duration?: number;
  startScale?: number;
  rotate?: number;
}

/**
 * 跨容器 FLIP 飞入（出牌落桌、公开弃牌飞入暂存条等）。
 * 将已排版的元素克隆到 body 顶层执行飞行，到达前 55ms 由真实 DOM 淡入交接。
 */
export function flyElementFrom(el: HTMLElement, fromRect: DOMRect, options: FlyElementOptions = {}): boolean {
  if (prefersReducedMotion()) return false;
  const toRect = el.getBoundingClientRect();
  if (toRect.width === 0 || toRect.height === 0) return false;

  const {
    delay = 0,
    duration = 300,
    startScale = 0.78,
    rotate = -5,
  } = options;

  const clone = el.cloneNode(true) as HTMLElement;
  clone.classList.add('fly-card-ghost');
  clone.setAttribute('aria-hidden', 'true');
  clone.style.animation = 'none';
  clone.style.position = 'fixed';
  clone.style.left = `${toRect.left}px`;
  clone.style.top = `${toRect.top}px`;
  clone.style.width = `${toRect.width}px`;
  clone.style.height = `${toRect.height}px`;
  clone.style.zIndex = '130';
  clone.style.pointerEvents = 'none';
  clone.style.margin = '0';
  document.body.appendChild(clone);

  const dx = fromRect.left + fromRect.width / 2 - (toRect.left + toRect.width / 2);
  const dy = fromRect.top + fromRect.height / 2 - (toRect.top + toRect.height / 2);

  const anim = clone.animate(
    [
      {
        transform: `translate(${dx}px, ${dy}px) rotate(${rotate}deg) scale(${startScale})`,
        opacity: 0.9,
      },
      {
        transform: `translate(${dx * 0.32}px, ${dy * 0.32 - 10}px) rotate(${rotate * 0.25}deg) scale(${startScale + (1 - startScale) * 0.68})`,
        opacity: 1,
        offset: 0.5,
      },
      {
        transform: 'none',
        opacity: 1,
      },
    ],
    {
      duration,
      delay,
      easing: EASE_SILK,
      fill: 'both',
    },
  );
  anim.onfinish = anim.oncancel = () => clone.remove();

  // 取消原有 CSS 入场动画，防止飞到落点后再二次抖跳
  el.style.animation = 'none';
  el.animate(
    [{ opacity: 0 }, { opacity: 1 }],
    {
      delay: delay + Math.max(0, duration - 50),
      duration: 55,
      fill: 'backwards',
    },
  );

  return true;
}

/**
 * 实体桌面翻牌飞行：从中央牌堆顶（[data-deck-anchor]）飞出一张卡背落入翻牌展示槽位，
 * 落位瞬间由目标槽位接手做 3D 翻转亮面，还原线下「从牌堆顶揭一张牌摊在桌上」的物理感。
 */
export function flyDeckTopToRevealSlot(targetEl: HTMLElement): boolean {
  if (prefersReducedMotion()) return false;
  const deckEl = document.querySelector<HTMLElement>('[data-deck-anchor]');
  if (!deckEl) return false;
  const fromRect = deckEl.getBoundingClientRect();
  const toRect = targetEl.getBoundingClientRect();
  if (fromRect.width === 0 || fromRect.height === 0 || toRect.width === 0 || toRect.height === 0) {
    return false;
  }

  const cardBack = document.createElement('div');
  cardBack.className = 'deck-back fly-card-back';
  cardBack.setAttribute('aria-hidden', 'true');
  cardBack.style.position = 'fixed';
  cardBack.style.left = `${fromRect.left}px`;
  cardBack.style.top = `${fromRect.top}px`;
  cardBack.style.width = `${fromRect.width}px`;
  cardBack.style.height = `${fromRect.height}px`;
  cardBack.style.zIndex = '135';
  cardBack.style.pointerEvents = 'none';
  cardBack.style.margin = '0';
  document.body.appendChild(cardBack);

  const dx = toRect.left + toRect.width / 2 - (fromRect.left + fromRect.width / 2);
  const dy = toRect.top + toRect.height / 2 - (fromRect.top + fromRect.height / 2);
  const scaleX = toRect.width / fromRect.width;
  const scaleY = toRect.height / fromRect.height;

  const flyDur = CARD_FLIGHT_PARAMS.revealFlipFlyMs;
  const lift = CARD_FLIGHT_PARAMS.revealArcLiftPx;
  const anim = cardBack.animate(
    [
      { transform: 'translate(0px, 2px) scale(0.95) rotate(0deg)', opacity: 1, offset: 0 },
      {
        transform: `translate(${dx * 0.34}px, ${dy * 0.28 - lift}px) scale(${(1 + scaleX) * 0.54}, ${(1 + scaleY) * 0.54}) rotate(-8deg)`,
        opacity: 1,
        offset: 0.36,
      },
      {
        transform: `translate(${dx * 0.78}px, ${dy * 0.76 - lift * 0.35}px) scale(${scaleX * 1.03}, ${scaleY * 1.03}) rotate(-2deg)`,
        opacity: 1,
        offset: 0.78,
      },
      { transform: `translate(${dx}px, ${dy}px) scale(${scaleX}, ${scaleY}) rotate(0deg)`, opacity: 1, offset: 1 },
    ],
    {
      duration: flyDur,
      easing: EASE_TABLETOP_LAND,
      fill: 'forwards',
    },
  );
  anim.onfinish = anim.oncancel = () => cardBack.remove();

  // 目标槽位在飞牌抵达瞬间才显现，无缝衔接 3D 翻开动画
  targetEl.animate(
    [{ opacity: 0 }, { opacity: 0, offset: 0.94 }, { opacity: 1 }],
    {
      duration: flyDur,
      fill: 'backwards',
    },
  );

  return true;
}

/**
 * 批量跨容器 FLIP 飞入：先一次性读完所有目标元素的 getBoundingClientRect，再统一写 DOM，
 * 避免循环内「读几何→写 DOM→读几何」触发强制同步重排（Layout Thrashing）。
 */
export function flyElementsFrom(
  els: readonly HTMLElement[],
  fromRect: DOMRect,
  options: Omit<FlyElementOptions, 'delay'> & { baseDelay?: number; staggerMs?: number } = {},
): void {
  if (els.length === 0 || prefersReducedMotion()) return;
  const {
    baseDelay = 0,
    staggerMs = 26,
    duration = 300,
    startScale = 0.78,
    rotate = -5,
  } = options;

  // 1. 统一读阶段（零写操作）
  const measured: { el: HTMLElement; toRect: DOMRect; index: number }[] = [];
  for (let i = 0; i < els.length; i++) {
    const el = els[i]!;
    const toRect = el.getBoundingClientRect();
    if (toRect.width > 0 && toRect.height > 0) {
      measured.push({ el, toRect, index: i });
    }
  }
  if (measured.length === 0) return;

  // 2. 统一写阶段（使用 DocumentFragment 一次挂入 body）
  const frag = document.createDocumentFragment();
  const tasks: { clone: HTMLElement; el: HTMLElement; dx: number; dy: number; delay: number }[] = [];
  const fromCx = fromRect.left + fromRect.width / 2;
  const fromCy = fromRect.top + fromRect.height / 2;

  for (const { el, toRect, index } of measured) {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.classList.add('fly-card-ghost');
    clone.setAttribute('aria-hidden', 'true');
    clone.style.animation = 'none';
    clone.style.position = 'fixed';
    clone.style.left = `${toRect.left}px`;
    clone.style.top = `${toRect.top}px`;
    clone.style.width = `${toRect.width}px`;
    clone.style.height = `${toRect.height}px`;
    clone.style.zIndex = '130';
    clone.style.pointerEvents = 'none';
    clone.style.margin = '0';
    frag.appendChild(clone);

    const dx = fromCx - (toRect.left + toRect.width / 2);
    const dy = fromCy - (toRect.top + toRect.height / 2);
    tasks.push({ clone, el, dx, dy, delay: baseDelay + index * staggerMs });
  }
  document.body.appendChild(frag);

  for (const { clone, el, dx, dy, delay } of tasks) {
    const anim = clone.animate(
      [
        {
          transform: `translate(${dx}px, ${dy}px) rotate(${rotate}deg) scale(${startScale})`,
          opacity: 0.9,
        },
        {
          transform: `translate(${dx * 0.32}px, ${dy * 0.32 - 10}px) rotate(${rotate * 0.25}deg) scale(${startScale + (1 - startScale) * 0.68})`,
          opacity: 1,
          offset: 0.5,
        },
        {
          transform: 'none',
          opacity: 1,
        },
      ],
      {
        duration,
        delay,
        easing: EASE_SILK,
        fill: 'both',
      },
    );
    anim.onfinish = anim.oncancel = () => clone.remove();

    el.style.animation = 'none';
    el.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      {
        delay: delay + Math.max(0, duration - 50),
        duration: 55,
        fill: 'backwards',
      },
    );
  }
}

export interface FlyOutOptions {
  delay?: number;
  duration?: number;
}

/**
 * 克隆元素并聚拢飞向目标矩形后缩小淡出（回合结束清桌收牌）。
 */
export function flyOutGhost(el: HTMLElement, toRect: DOMRect, options: FlyOutOptions = {}): void {
  if (prefersReducedMotion()) return;
  const fromRect = el.getBoundingClientRect();
  if (fromRect.width === 0 || fromRect.height === 0) return;

  const { delay = 0, duration = 260 } = options;
  const clone = el.cloneNode(true) as HTMLElement;
  clone.classList.add('fly-card-ghost');
  clone.setAttribute('aria-hidden', 'true');
  clone.style.animation = 'none';
  clone.style.position = 'fixed';
  clone.style.left = `${fromRect.left}px`;
  clone.style.top = `${fromRect.top}px`;
  clone.style.width = `${fromRect.width}px`;
  clone.style.height = `${fromRect.height}px`;
  clone.style.zIndex = '125';
  clone.style.pointerEvents = 'none';
  clone.style.margin = '0';
  document.body.appendChild(clone);

  const dx = toRect.left + toRect.width / 2 - (fromRect.left + fromRect.width / 2);
  const dy = toRect.top + toRect.height / 2 - (fromRect.top + fromRect.height / 2);

  const anim = clone.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.45)`, opacity: 0 },
    ],
    {
      duration,
      delay,
      easing: 'cubic-bezier(.4, 0, .2, 1)',
      fill: 'both',
    },
  );
  anim.onfinish = anim.oncancel = () => clone.remove();
}

/**
 * 在 round:ended 清空桌面之前瞬间调用：将中央暂存区卡牌聚拢扫向弃牌堆/牌堆锚点。
 */
export function sweepTableCards(): void {
  if (prefersReducedMotion()) return;
  const target =
    document.querySelector('[data-discard-anchor]') ??
    document.querySelector('[data-deck-anchor]');
  if (!target) return;
  const targetRect = target.getBoundingClientRect();
  if (targetRect.width === 0 || targetRect.height === 0) return;

  const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-table-pile] .card')).slice(0, 12);
  cards.forEach((el, i) => {
    flyOutGhost(el, targetRect, { delay: i * 18, duration: 250 });
  });
}

export interface DealTarget {
  rect: DOMRect;
  count: number;
  isMe?: boolean;
}

/**
 * 开局利落轮转发牌（按真实手牌张数依次轮转分发，零额外等待）。
 */
export function flyOpeningDeal(deckRect: DOMRect, targets: readonly DealTarget[]): void {
  if (prefersReducedMotion()) return;
  if (deckRect.width === 0 || deckRect.height === 0 || targets.length === 0) return;

  const w = Math.max(32, Math.min(54, deckRect.width || 44));
  const h = Math.max(46, Math.min(76, deckRect.height || 62));
  const startLeft = deckRect.left + (deckRect.width - w) / 2;
  const startTop = deckRect.top + (deckRect.height - h) / 2;
  const maxRounds = Math.min(12, Math.max(0, ...targets.map((t) => t.count)));
  const maxTotal = 36;
  let idx = 0;

  for (let r = 0; r < maxRounds; r++) {
    for (let t = 0; t < targets.length; t++) {
      const target = targets[t];
      if (!target || r >= target.count) continue;
      if (idx >= maxTotal) return;
      const toRect = target.rect;
      if (toRect.width === 0 || toRect.height === 0) continue;

      const el = document.createElement('span');
      el.className = 'deck-back fly-card-back';
      el.setAttribute('aria-hidden', 'true');
      el.style.left = `${startLeft}px`;
      el.style.top = `${startTop}px`;
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      document.body.appendChild(el);

      const dx = toRect.left + toRect.width / 2 - (startLeft + w / 2);
      const dy = toRect.top + toRect.height / 2 - (startTop + h / 2);
      const endScale = target.isMe ? 0.82 : 0.55;
      const delay = idx * 38;
      idx++;

      const anim = el.animate(
        [
          { transform: 'translate(0px, 0px) rotate(-6deg) scale(0.95)', opacity: 0 },
          { transform: 'translate(0px, -4px) rotate(-6deg) scale(1)', opacity: 0.96, offset: 0.1 },
          {
            transform: `translate(${dx * 0.52}px, ${dy * 0.52 - 18}px) rotate(-11deg) scale(0.9)`,
            opacity: 1,
            offset: 0.52,
          },
          { transform: `translate(${dx}px, ${dy}px) rotate(3deg) scale(${endScale})`, opacity: 0 },
        ],
        {
          duration: 300,
          delay,
          easing: EASE_SILK,
          fill: 'both',
        },
      );
      anim.onfinish = anim.oncancel = () => el.remove();
    }
  }
}
