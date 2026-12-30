// 海棠（Fishy）珍品传说皮肤《银鳞渡》局内动态写意水墨桌布与 Canvas 2D 双技能 + 大牌特效层。
// 严格 pointer-events: none；分层花青淡墨（source-over）+ 泥银珠白高光，在宣纸月白画卷中央依然清晰通透；
// 连续触发技能或大牌特效时自动清理旧定时器与 Canvas 实例，零残影叠加。
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store';

export type YinLinDuVfxKind =
  | 'hui-you'
  | 'yin-ni'
  | 'leap'
  | 'river-ribbon'
  | 'bomb'
  | 'grand-bomb';

export interface YinLinDuVfxPayload {
  id: number;
  kind: YinLinDuVfxKind;
  actorId: string;
  /** 触发该特效时（或切换后）的倒序标志：
   * - hui-you: 切换后的 orderReversed（true = 逆流转倒序，false = 顺流回正序）
   * - leap / river-ribbon: 打出该手牌时的 orderReversed（先判后切） */
  reversed?: boolean;
  /** leap 专用：对子双鱼比翼跃波 */
  isPair?: boolean;
}

interface Props {
  /** 是否展示《银鳞渡》写意水墨动态桌布氛围 */
  showTableAmbient: boolean;
  /** 当前全局是否处于【洄游】倒序状态 */
  orderReversed: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface ActiveEffect {
  t: number;
  dur: number;
  render: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}

function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function easeInCubic(t: number): number {
  const x = clamp01(t);
  return x * x * x;
}

function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;
}

interface TableRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function defaultTableRect(w: number, h: number): TableRect {
  return {
    left: Math.round(w * 0.04),
    top: Math.round(h * 0.22),
    width: Math.max(120, Math.round(w * 0.92)),
    height: Math.max(120, Math.round(h * 0.5)),
  };
}

function measureTableRect(w: number, h: number, container?: HTMLElement | null): TableRect {
  const el = document.querySelector<HTMLElement>('.game-table');
  if (el) {
    const r = el.getBoundingClientRect();
    if (r.width > 40 && r.height > 40) {
      const cr = container ? container.getBoundingClientRect() : null;
      return {
        left: cr ? r.left - cr.left : r.left,
        top: cr ? r.top - cr.top : r.top,
        width: r.width,
        height: r.height,
      };
    }
  }
  return defaultTableRect(w, h);
}

function tableRectToAnchor(tr: TableRect): { x: number; y: number; w: number; h: number } {
  return {
    x: tr.left + tr.width * 0.5,
    y: tr.top + tr.height * 0.5,
    w: Math.min(520, tr.width * 0.72),
    h: Math.min(180, tr.height * 0.48),
  };
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function getRecastAnchor(actorId: string, myId: string, w: number, h: number): Point {
  if (actorId === myId) {
    const el =
      document.querySelector<HTMLElement>('.hand') ??
      document.querySelector<HTMLElement>('.game-bottom');
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 20 && r.height > 20) {
        return { x: r.left + r.width / 2, y: r.top + r.height * 0.48 };
      }
    }
    return { x: w * 0.5, y: h * 0.84 };
  }
  const seatEl = document.querySelector<HTMLElement>(
    `[data-seat-id="${actorId}"] .seat-avatar, [data-seat-id="${actorId}"]`,
  );
  if (seatEl) {
    const r = seatEl.getBoundingClientRect();
    if (r.width > 8 && r.height > 8) {
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
  }
  return { x: w * 0.5, y: h * 0.36 };
}

/* ═══════════════════════════════════════════════════════════════════════════
   离屏精灵缓存（一次性预绘高频粒子，每帧仅 drawImage，零每帧渐变分配，大幅提升帧率）
   ═══════════════════════════════════════════════════════════════════════════ */

interface SpriteBank {
  auraInk: HTMLCanvasElement;
  auraCore: HTMLCanvasElement;
  star: HTMLCanvasElement;
  petal: HTMLCanvasElement;
  scale: HTMLCanvasElement;
  inkDrop: HTMLCanvasElement;
}

let cachedSprites: SpriteBank | null = null;

function createOffscreen(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d');
  if (c) paint(c);
  return cv;
}

function getSprites(): SpriteBank | null {
  if (typeof document === 'undefined') return null;
  if (cachedSprites) return cachedSprites;

  const auraInk = createOffscreen(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#5a88a3');
    g.addColorStop(0.45, '#9ec4d8');
    g.addColorStop(1, 'rgba(90, 136, 163, 0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });

  const auraCore = createOffscreen(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.48, '#a7cde0');
    g.addColorStop(1, 'rgba(159, 197, 218, 0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });

  const star = createOffscreen(64, 64, (c) => {
    c.translate(32, 32);
    const trace = (rad: number) => {
      const inner = rad * 0.22;
      c.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const d = i % 2 === 0 ? rad : inner;
        if (i === 0) c.moveTo(Math.cos(a) * d, Math.sin(a) * d);
        else c.lineTo(Math.cos(a) * d, Math.sin(a) * d);
      }
      c.closePath();
    };
    const hg = c.createRadialGradient(0, 0, 1, 0, 0, 24);
    hg.addColorStop(0, 'rgba(68, 112, 138, 0.44)');
    hg.addColorStop(1, 'rgba(68, 112, 138, 0)');
    c.fillStyle = hg;
    c.beginPath();
    c.arc(0, 0, 24, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = 'rgba(95, 140, 166, 0.64)';
    trace(28);
    c.fill();

    c.fillStyle = '#ffffff';
    trace(21);
    c.fill();
  });

  const petal = createOffscreen(48, 48, (c) => {
    c.translate(24, 24);
    const sz = 14;
    const g = c.createRadialGradient(-sz * 0.2, 0, 0.8, 0, 0, sz * 1.4);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.55, '#c6e2f0');
    g.addColorStop(1, 'rgba(98, 152, 182, 0.12)');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, -sz * 1.25);
    c.bezierCurveTo(sz * 0.92, -sz * 0.5, sz * 0.85, sz * 0.65, 0, sz * 1.15);
    c.bezierCurveTo(-sz * 0.85, sz * 0.65, -sz * 0.92, -sz * 0.5, 0, -sz * 1.25);
    c.fill();
  });

  const scale = createOffscreen(40, 48, (c) => {
    c.translate(20, 24);
    const sz = 14;
    c.globalAlpha = 0.52;
    c.fillStyle = '#3f6e8a';
    c.beginPath();
    c.moveTo(0, -sz * 1.38);
    c.quadraticCurveTo(sz * 1.02, -sz * 0.18, 0, sz * 1.24);
    c.quadraticCurveTo(-sz * 1.02, -sz * 0.18, 0, -sz * 1.38);
    c.closePath();
    c.fill();

    c.globalAlpha = 0.94;
    const g = c.createLinearGradient(0, -sz, 0, sz);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.55, '#dcebf4');
    g.addColorStop(1, '#79a4bd');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, -sz * 1.15);
    c.quadraticCurveTo(sz * 0.82, -sz * 0.15, 0, sz * 1.02);
    c.quadraticCurveTo(-sz * 0.82, -sz * 0.15, 0, -sz * 1.15);
    c.closePath();
    c.fill();
  });

  const inkDrop = createOffscreen(32, 40, (c) => {
    c.translate(16, 20);
    c.fillStyle = 'rgba(72, 118, 144, 0.64)';
    c.beginPath();
    c.ellipse(0, 0, 10, 14.5, 0, 0, Math.PI * 2);
    c.fill();
  });

  cachedSprites = { auraInk, auraCore, star, petal, scale, inkDrop };
  return cachedSprites;
}

interface CtxGradientBank {
  fishTail: CanvasGradient;
  fishBody: CanvasGradient;
  totemWing: CanvasGradient;
}

const ctxGradients = new WeakMap<CanvasRenderingContext2D, CtxGradientBank>();

function getCtxGradients(ctx: CanvasRenderingContext2D): CtxGradientBank {
  let bank = ctxGradients.get(ctx);
  if (bank) return bank;

  const fishTail = ctx.createLinearGradient(-12, 0, -45, 0);
  fishTail.addColorStop(0, 'rgba(132, 174, 198, 0.88)');
  fishTail.addColorStop(0.5, 'rgba(210, 232, 244, 0.66)');
  fishTail.addColorStop(1, 'rgba(244, 250, 254, 0.08)');

  const fishBody = ctx.createLinearGradient(20, -6, -16, 6);
  fishBody.addColorStop(0, '#f5fafd');
  fishBody.addColorStop(0.38, '#cde2ee');
  fishBody.addColorStop(0.78, '#7ca4bc');
  fishBody.addColorStop(1, '#4f7c98');

  const totemWing = ctx.createRadialGradient(0, -6, 12, 0, 0, 96);
  totemWing.addColorStop(0, '#f4fafe');
  totemWing.addColorStop(0.55, '#bdd7e6');
  totemWing.addColorStop(1, '#79a2ba');

  bank = { fishTail, fishBody, totemWing };
  ctxGradients.set(ctx, bank);
  return bank;
}

/* ═══════════════════════════════════════════════════════════════════════════
   与写意水墨画卷同源的绘制原语（花青淡墨 source-over 衬底 + 泥银珠白提亮）
   ═══════════════════════════════════════════════════════════════════════════ */

function drawSilverAura(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  alpha: number,
  _tint = '#9fc5da',
): void {
  if (alpha <= 0.005 || r <= 1) return;
  const sp = getSprites();
  if (!sp) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha * 0.34);
  const d1 = r * 2.24;
  ctx.drawImage(sp.auraInk, x - d1 * 0.5, y - d1 * 0.5, d1, d1);

  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = clamp01(alpha * 0.42);
  const d2 = r * 1.44;
  ctx.drawImage(sp.auraCore, x - d2 * 0.5, y - d2 * 0.5, d2, d2);
  ctx.restore();
}

function drawSilkRibbon(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  maxWidth: number,
  alpha: number,
  opts?: { shadowColor?: string; bodyColor?: string; coreColor?: string },
): void {
  if (points.length < 3 || alpha <= 0.008) return;
  const {
    shadowColor = 'rgba(48, 84, 108, 0.38)',
    bodyColor = 'rgba(148, 188, 210, 0.62)',
    coreColor = '#ffffff',
  } = opts ?? {};

  const left: Point[] = [];
  const right: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const pPrev = points[Math.max(0, i - 1)]!;
    const pNext = points[Math.min(points.length - 1, i + 1)]!;
    const dx = pNext.x - pPrev.x;
    const dy = pNext.y - pPrev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const u = i / (points.length - 1);
    const w = Math.sin(u * Math.PI) * maxWidth * 0.5;
    left.push({ x: p.x + nx * w, y: p.y + ny * w });
    right.push({ x: p.x - nx * w, y: p.y - ny * w });
  }

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha * 0.55);
  ctx.fillStyle = shadowColor;
  ctx.beginPath();
  ctx.moveTo(left[0]!.x, left[0]!.y + 2.2);
  for (let i = 1; i < left.length; i++) ctx.lineTo(left[i]!.x, left[i]!.y + 2.2);
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i]!.x, right[i]!.y + 2.2);
  ctx.closePath();
  ctx.fill();

  ctx.globalAlpha = clamp01(alpha * 0.72);
  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.moveTo(left[0]!.x, left[0]!.y);
  for (let i = 1; i < left.length; i++) ctx.lineTo(left[i]!.x, left[i]!.y);
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i]!.x, right[i]!.y);
  ctx.closePath();
  ctx.fill();

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha * 0.88);
  ctx.strokeStyle = coreColor;
  ctx.lineWidth = Math.max(1.1, maxWidth * 0.13);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i]!.x, points[i]!.y);
  ctx.stroke();
  ctx.restore();
}

function drawSilverScale(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  rot: number,
  flipPhase: number,
  alpha: number,
  isInkDrop = false,
): void {
  if (alpha <= 0.01) return;
  const sp = getSprites();
  if (!sp) return;
  const sx = Math.max(0.22, Math.abs(Math.cos(flipPhase)));
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(sx, 1);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha);
  if (isInkDrop) {
    const w = size * 2.4;
    const h = size * 3.0;
    ctx.drawImage(sp.inkDrop, -w * 0.5, -h * 0.5, w, h);
  } else {
    const w = size * 2.86;
    const h = size * 3.42;
    ctx.drawImage(sp.scale, -w * 0.5, -h * 0.5, w, h);
  }
  ctx.restore();
}

function drawSilverStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  alpha: number,
  rot = 0,
): void {
  if (alpha <= 0.01 || r <= 0.5) return;
  const sp = getSprites();
  if (!sp) return;
  const d = r * 2.46;
  ctx.save();
  ctx.translate(x, y);
  if (rot !== 0) ctx.rotate(rot);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha);
  ctx.drawImage(sp.star, -d * 0.5, -d * 0.5, d, d);
  ctx.restore();
}

function drawSilverButterfly(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  scale: number,
  flapPhase: number,
  alpha: number,
): void {
  if (alpha <= 0.01) return;
  const wingSquash = 0.34 + 0.66 * Math.abs(Math.cos(flapPhase));
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  const drawWings = (mode: 'ink' | 'silver') => {
    ctx.save();
    ctx.scale(1, wingSquash);
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.bezierCurveTo(-12, -20, -28, -14, -22, 0);
    ctx.bezierCurveTo(-18, 6, -8, 6, -2, 2);
    ctx.bezierCurveTo(-14, 7, -15, 19, -5, 18);
    ctx.bezierCurveTo(0, 17, 0, 8, 0, 4);
    ctx.bezierCurveTo(0, 8, 0, 17, 5, 18);
    ctx.bezierCurveTo(15, 19, 14, 7, 2, 2);
    ctx.bezierCurveTo(8, 6, 18, 6, 22, 0);
    ctx.bezierCurveTo(28, -14, 12, -20, 0, -2);
    ctx.closePath();

    if (mode === 'ink') {
      ctx.fillStyle = 'rgba(132, 172, 196, 0.46)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(54, 90, 114, 0.62)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(244, 250, 255, 0.62)';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.15;
      ctx.stroke();
    }
    ctx.restore();
  };

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha * 0.86);
  ctx.translate(0, 1.8);
  drawWings('ink');
  ctx.translate(0, -1.8);

  ctx.globalAlpha = clamp01(alpha * 0.92);
  drawWings('silver');

  ctx.strokeStyle = 'rgba(64, 102, 126, 0.72)';
  ctx.lineWidth = 1.25;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, -7);
  ctx.lineTo(0, 8);
  ctx.moveTo(0, -7);
  ctx.quadraticCurveTo(-4, -13, -7, -13);
  ctx.moveTo(0, -7);
  ctx.quadraticCurveTo(4, -13, 7, -13);
  ctx.stroke();
  ctx.restore();
}

function drawGracefulSilverFish(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  scale: number,
  opts?: { alpha?: number; phase?: number; subtle?: boolean },
): void {
  const { alpha = 1, phase = 0, subtle = false } = opts ?? {};
  if (alpha <= 0.006) return;

  const w1 = Math.sin(phase) * 3.2;
  const w2 = Math.sin(phase - 0.95) * 6.8;
  const w3 = Math.sin(phase - 1.85) * 11.5;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  const traceVeilTail = () => {
    ctx.beginPath();
    ctx.moveTo(-14, w2 * 0.35);
    ctx.bezierCurveTo(-24, -12 + w2 * 0.6, -38, -16 + w3 * 0.9, -44, -6 + w3);
    ctx.quadraticCurveTo(-34, -2 + w3 * 0.8, -32, 0 + w3 * 0.65);
    ctx.quadraticCurveTo(-34, 2 + w3 * 0.8, -44, 6 + w3);
    ctx.bezierCurveTo(-38, 16 + w3 * 0.9, -24, 12 + w2 * 0.6, -14, w2 * 0.35);
    ctx.closePath();
  };

  const traceBody = () => {
    ctx.beginPath();
    ctx.moveTo(20, 0);
    ctx.bezierCurveTo(12, -8.2 + w1 * 0.25, -4, -7.2 + w1 * 0.6, -16, w2 * 0.35);
    ctx.bezierCurveTo(-4, 7.2 + w1 * 0.6, 12, 8.2 + w1 * 0.25, 20, 0);
    ctx.closePath();
  };

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha * (subtle ? 0.28 : 0.44));
  ctx.fillStyle = '#38627d';
  ctx.translate(0, 2.8);
  traceVeilTail();
  ctx.fill();
  traceBody();
  ctx.fill();
  ctx.translate(0, -2.8);

  ctx.globalAlpha = clamp01(alpha * (subtle ? 0.42 : 0.72));
  if (subtle) {
    ctx.fillStyle = 'rgba(176, 208, 226, 0.66)';
  } else {
    ctx.fillStyle = getCtxGradients(ctx).fishTail;
  }
  traceVeilTail();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(5, -4.5);
  ctx.bezierCurveTo(-2, -16 + w1 * 0.4, -13, -15 + w2 * 0.3, -10, -5);
  ctx.closePath();
  ctx.moveTo(5, 4.5);
  ctx.bezierCurveTo(-2, 16 + w1 * 0.4, -13, 15 + w2 * 0.3, -10, 5);
  ctx.closePath();
  ctx.fill();

  ctx.globalAlpha = clamp01(alpha * (subtle ? 0.56 : 0.92));
  if (subtle) {
    ctx.fillStyle = '#bdd9e9';
  } else {
    ctx.fillStyle = getCtxGradients(ctx).fishBody;
  }
  traceBody();
  ctx.fill();

  ctx.globalAlpha = clamp01(alpha * (subtle ? 0.52 : 0.94));
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(16, 0);
  ctx.quadraticCurveTo(2, -1.2 + w1 * 0.45, -14, w2 * 0.35);
  ctx.stroke();

  ctx.globalAlpha = clamp01(alpha * (subtle ? 0.32 : 0.68));
  ctx.strokeStyle = '#eef7fc';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  ctx.moveTo(-15, w2 * 0.35);
  ctx.quadraticCurveTo(-28, -8 + w3 * 0.7, -40, -5 + w3 * 0.95);
  ctx.moveTo(-15, w2 * 0.35);
  ctx.quadraticCurveTo(-28, 8 + w3 * 0.7, -40, 5 + w3 * 0.95);
  ctx.stroke();

  if (!subtle) {
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp01(alpha * 0.72);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(11.5, -0.8, 1.15, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawFiligreeWaterArray(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rotation: number,
  alpha: number,
): void {
  if (alpha <= 0.006 || radius <= 2) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha * 0.46);
  ctx.strokeStyle = '#3d6983';
  ctx.lineWidth = 6.5;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalAlpha = clamp01(alpha * 0.94);
  ctx.strokeStyle = '#f8fcff';
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();

  const petals = 16;
  const tracePetals = () => {
    ctx.beginPath();
    for (let i = 0; i < petals; i++) {
      const a0 = (i / petals) * Math.PI * 2;
      const a1 = ((i + 0.5) / petals) * Math.PI * 2;
      const a2 = ((i + 1) / petals) * Math.PI * 2;
      const rIn = radius * 0.78;
      const rOut = radius * 0.95;
      if (i === 0) ctx.moveTo(Math.cos(a0) * rIn, Math.sin(a0) * rIn);
      ctx.quadraticCurveTo(Math.cos(a1) * rOut, Math.sin(a1) * rOut, Math.cos(a2) * rIn, Math.sin(a2) * rIn);
    }
    ctx.closePath();
  };

  ctx.globalAlpha = clamp01(alpha * 0.52);
  ctx.strokeStyle = '#4a7894';
  ctx.lineWidth = 2.8;
  tracePetals();
  ctx.stroke();

  ctx.globalAlpha = clamp01(alpha * 0.92);
  ctx.strokeStyle = '#f4fbff';
  ctx.lineWidth = 1.25;
  tracePetals();
  ctx.stroke();

  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.globalAlpha = clamp01(alpha * 0.55);
  ctx.strokeStyle = '#5685a0';
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.6, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    drawSilverStar(ctx, Math.cos(a) * radius * 0.88, Math.sin(a) * radius * 0.88, i % 2 === 0 ? 7.5 : 4.5, alpha * 0.92, a);
  }
  ctx.restore();
}

function drawSilverCrownTotem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  alpha: number,
  isGrand: boolean,
  spin = 0,
): void {
  if (alpha <= 0.006 || size <= 2) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  const s = size / 100;
  ctx.scale(s, s);

  drawSilverAura(ctx, 0, 0, isGrand ? 142 : 114, alpha * (isGrand ? 0.92 : 0.72), '#a7cce0');

  const traceButterfly = () => {
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.bezierCurveTo(-24, -70, -96, -66, -90, -16);
    ctx.bezierCurveTo(-86, 14, -44, 24, -16, 10);
    ctx.bezierCurveTo(-50, 22, -62, 58, -30, 68);
    ctx.bezierCurveTo(-14, 74, -4, 48, 0, 28);
    ctx.bezierCurveTo(4, 48, 14, 74, 30, 68);
    ctx.bezierCurveTo(62, 58, 50, 22, 16, 10);
    ctx.bezierCurveTo(44, 24, 86, 14, 90, -16);
    ctx.bezierCurveTo(96, -66, 24, -70, 0, -14);
    ctx.closePath();
  };

  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha * 0.54);
  ctx.translate(0, 3);
  traceButterfly();
  ctx.fillStyle = '#3a657f';
  ctx.fill();
  ctx.strokeStyle = '#2d556e';
  ctx.lineWidth = 7.5;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.translate(0, -3);

  ctx.globalAlpha = clamp01(alpha * (isGrand ? 0.52 : 0.42));
  ctx.fillStyle = getCtxGradients(ctx).totemWing;
  traceButterfly();
  ctx.fill();

  ctx.globalAlpha = clamp01(alpha * 0.96);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = isGrand ? 2.8 : 2.3;
  traceButterfly();
  ctx.stroke();

  ctx.globalAlpha = clamp01(alpha * 0.72);
  ctx.strokeStyle = '#3f6c86';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.ellipse(-46, -20, 22, 11, -0.32, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(46, -20, 22, 11, 0.32, 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalAlpha = clamp01(alpha * 0.92);
  ctx.strokeStyle = '#f8fcff';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.ellipse(-46, -20, 22, 11, -0.32, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(46, -20, 22, 11, 0.32, 0, Math.PI * 2);
  ctx.stroke();

  if (isGrand) {
    ctx.globalAlpha = clamp01(alpha * 0.62);
    ctx.strokeStyle = '#3f6d88';
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.arc(0, 4, 82, -Math.PI * 0.82, -Math.PI * 0.18);
    ctx.stroke();

    ctx.globalAlpha = clamp01(alpha * 0.95);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 4, 82, -Math.PI * 0.82, -Math.PI * 0.18);
    ctx.stroke();

    for (const deg of [-135, -112, -90, -68, -45]) {
      const rad = (deg * Math.PI) / 180;
      const fx = Math.cos(rad) * 86;
      const fy = 4 + Math.sin(rad) * 86;
      drawSilverStar(ctx, fx, fy, deg === -90 ? 13 : 8.5, alpha * 0.95, rad);
    }

    for (let i = -5; i <= 5; i++) {
      const a = Math.PI * 0.5 + i * 0.12;
      ctx.strokeStyle = 'rgba(64, 106, 132, 0.55)';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 44, Math.sin(a) * 44 + 8);
      ctx.lineTo(Math.cos(a) * 58, Math.sin(a) * 58 + 14);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 0.95;
      ctx.stroke();
    }
  }

  ctx.globalAlpha = clamp01(alpha * 0.62);
  ctx.strokeStyle = '#3d6983';
  ctx.lineWidth = isGrand ? 4.4 : 3.4;
  ctx.beginPath();
  ctx.arc(0, 2, 27, 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalAlpha = clamp01(alpha * 0.96);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = isGrand ? 1.8 : 1.4;
  ctx.beginPath();
  ctx.arc(0, 2, 27, 0, Math.PI * 2);
  ctx.stroke();

  drawGracefulSilverFish(ctx, -2, -16, 0.12, 0.62, { alpha: alpha * 0.96, phase: spin * 16 });
  drawGracefulSilverFish(ctx, 2, 20, Math.PI + 0.12, 0.62, { alpha: alpha * 0.96, phase: spin * 16 + Math.PI });
  drawSilverStar(ctx, 0, 2, isGrand ? 20 : 14, alpha, spin * 2);
  ctx.restore();
}

function drawInkPetal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  rot: number,
  phase: number,
  alpha: number,
): void {
  if (alpha <= 0.01) return;
  const sp = getSprites();
  if (!sp) return;
  const d = size * 3.4;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(1, 0.48 + 0.52 * Math.abs(Math.cos(phase)));
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = clamp01(alpha * 0.55);
  ctx.drawImage(sp.petal, -d * 0.5, -d * 0.5, d, d);
  ctx.restore();
}

let activeShakeAnims: Animation[] = [];

/**
 * 纯 GPU 合成线程震屏（Web Animations API）：
 * 零 offsetWidth 强制重排，不碰 .screen.game 整屏 DOM 树（避免首帧整页光栅化卡顿与 fixed 定位偏移），
 * 同步震动牌桌中央（.game-table）+ 写意画卷底幕（.yld-bg-scene）+ 对手座位排，保留清脆打击感。
 */
function triggerBoardShake(kind: 'soft' | 'bomb'): () => void {
  for (const anim of activeShakeAnims) {
    try {
      anim.cancel();
    } catch {
      /* ignore */
    }
  }
  activeShakeAnims = [];

  const duration = kind === 'bomb' ? 460 : 340;
  const targets: { el: HTMLElement | null; amp: number }[] = [
    { el: document.querySelector<HTMLElement>('.game-table'), amp: 1 },
    { el: document.querySelector<HTMLElement>('.yld-bg-scene'), amp: 0.72 },
    { el: document.querySelector<HTMLElement>('.game-opponents'), amp: 0.5 },
  ];

  const baseFrames =
    kind === 'bomb'
      ? [
          { x: 0, y: 0, o: 0 },
          { x: -4.6, y: 2.8, o: 0.16 },
          { x: 4.0, y: -2.6, o: 0.34 },
          { x: -2.5, y: 1.7, o: 0.54 },
          { x: 1.4, y: -0.9, o: 0.76 },
          { x: 0, y: 0, o: 1 },
        ]
      : [
          { x: 0, y: 0, o: 0 },
          { x: -2.5, y: 1.6, o: 0.22 },
          { x: 2.2, y: -1.6, o: 0.48 },
          { x: -1.1, y: 0.9, o: 0.74 },
          { x: 0, y: 0, o: 1 },
        ];

  const started: Animation[] = [];
  for (const { el, amp } of targets) {
    if (!el || typeof el.animate !== 'function') continue;
    const keyframes: Keyframe[] = baseFrames.map((f) => ({
      transform: `translate3d(${(f.x * amp).toFixed(2)}px, ${(f.y * amp).toFixed(2)}px, 0)`,
      offset: f.o,
    }));
    const anim = el.animate(keyframes, {
      duration,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
    started.push(anim);
  }
  activeShakeAnims = started;

  return () => {
    for (const anim of started) {
      try {
        anim.cancel();
      } catch {
        /* ignore */
      }
    }
    if (activeShakeAnims === started) activeShakeAnims = [];
  };
}

export default function YinLinDuCanvas({ showTableAmbient, orderReversed }: Props) {
  const myId = useStore((s) => s.myId);
  const vfx = useStore((s) => s.yinLinDuVfx);
  const clearVfx = useStore((s) => s.clearYinLinDuVfx);

  const ambientLayerRef = useRef<HTMLDivElement | null>(null);
  const ambientCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const vfxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const spotlightRef = useRef<HTMLDivElement | null>(null);
  const reversedRef = useRef(orderReversed);
  reversedRef.current = orderReversed;

  // 缓存几何尺寸（由 ResizeObserver + window resize 维护，避免出牌帧与 rAF 内读取布局引发卡顿）
  const ambientSizeRef = useRef({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  });
  const vfxSizeRef = useRef({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
    dpr: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.25) : 1,
  });
  const tableRectRef = useRef<TableRect>(
    defaultTableRect(
      typeof window !== 'undefined' ? window.innerWidth : 1280,
      typeof window !== 'undefined' ? window.innerHeight : 720,
    ),
  );
  const vfxActiveRef = useRef(false);

  const setSpotlightMode = (mode: 'off' | 'active' | 'releasing') => {
    const el = spotlightRef.current;
    if (!el) return;
    el.classList.toggle('is-active', mode === 'active');
    el.classList.toggle('is-releasing', mode === 'releasing');
  };

  /* ── 0. 挂载即预热离屏精灵 + 预分配常驻 VFX 画布 + 异步监听可见牌桌矩形（零出牌首帧卡顿） ── */
  useEffect(() => {
    getSprites();

    const syncVfxCanvasSize = () => {
      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      vfxSizeRef.current = { w, h, dpr };
      const vfxCanvas = vfxCanvasRef.current;
      if (vfxCanvas) {
        const pw = Math.max(1, Math.round(w * dpr));
        const ph = Math.max(1, Math.round(h * dpr));
        if (vfxCanvas.width !== pw || vfxCanvas.height !== ph) {
          vfxCanvas.width = pw;
          vfxCanvas.height = ph;
        }
        if (!vfxActiveRef.current) {
          vfxCanvas.style.visibility = 'hidden';
        }
      }
    };

    const syncTableAndAmbient = () => {
      const layer = ambientLayerRef.current;
      const ambCanvas = ambientCanvasRef.current;
      const w = layer?.clientWidth || window.innerWidth || 1280;
      const h = layer?.clientHeight || window.innerHeight || 720;
      ambientSizeRef.current = { w, h };
      if (ambCanvas) {
        const pw = Math.max(1, Math.round(w));
        const ph = Math.max(1, Math.round(h));
        if (ambCanvas.width !== pw || ambCanvas.height !== ph) {
          ambCanvas.width = pw;
          ambCanvas.height = ph;
        }
      }
      tableRectRef.current = measureTableRect(w, h, layer);
    };

    syncVfxCanvasSize();
    syncTableAndAmbient();

    const onResize = () => {
      syncVfxCanvasSize();
      syncTableAndAmbient();
    };
    window.addEventListener('resize', onResize, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        syncTableAndAmbient();
      });
      const tableEl = document.querySelector<HTMLElement>('.game-table');
      if (tableEl) ro.observe(tableEl);
      if (ambientLayerRef.current) ro.observe(ambientLayerRef.current);
    }

    // 首帧后补测一次，确保桌面端网格排布完成后精确对齐 .game-table
    const rafMeasure = requestAnimationFrame(() => {
      syncTableAndAmbient();
    });

    return () => {
      cancelAnimationFrame(rafMeasure);
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [showTableAmbient]);

  /* ── 1. 珍品传说写意水墨动态桌布常驻氛围 + 可见牌桌区【洄游】逆流实时反馈 ── */
  useEffect(() => {
    if (!showTableAmbient) return;
    const canvas = ambientCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTs = performance.now();
    let lastDrawTs = 0;
    let prevRev = reversedRef.current;
    let flowDir = prevRev ? -1 : 1;
    let nextRippleTime = performance.now() + 1100;
    let tidePulse: { t: number; dur: number; dir: 1 | -1 } | null = null;

    const ripples: { x: number; y: number; age: number; life: number; maxR: number }[] = [];
    // 3 尾写意银鱼严格游弋在可见 .game-table 内（上/中/下三道水路），正/倒序切换时清晰可见掉头游动
    const ambientFish = [
      { x: 0.16, lane: 0.2, speed: 0.048, amp: 10, phase: 0.4, scale: 0.72, alpha: 0.4, rippleCooldown: 1.8 },
      { x: 0.78, lane: 0.52, speed: 0.036, amp: 9, phase: 2.8, scale: 0.58, alpha: 0.32, rippleCooldown: 2.8 },
      { x: 0.44, lane: 0.82, speed: 0.042, amp: 8, phase: 4.5, scale: 0.64, alpha: 0.35, rippleCooldown: 2.2 },
    ];
    const waterShimmers = Array.from({ length: 12 }, (_, i) => {
      const leftZone = i < 6;
      return {
        x: leftZone ? 0.08 + (i / 6) * 0.34 : 0.56 + ((i - 6) / 6) * 0.34,
        y: 0.18 + (i % 4) * 0.21,
        len: 22 + (i % 4) * 14,
        phase: i * 0.95,
        speed: 1.1 + (i % 3) * 0.35,
      };
    });
    const driftingPetals = Array.from({ length: 10 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      vx: 0.014 + Math.random() * 0.015,
      vy: 0.014 + Math.random() * 0.016,
      size: 3.2 + Math.random() * 3.4,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 1.0,
      phase: i * 1.1,
    }));
    const silverFlecks = Array.from({ length: 12 }, (_, i) => ({
      x: 0.05 + ((i * 0.19 + 0.07) % 0.9),
      y: i % 2 === 0 ? 0.12 + (i % 3) * 0.08 : 0.72 + (i % 3) * 0.08,
      size: 1.4 + (i % 3) * 0.7,
      phase: i * 1.2,
      speed: 1.7 + (i % 4) * 0.4,
    }));
    const ambientButterflies = [
      { x: 0.86, y: 0.76, vx: -0.014, vy: -0.006, phase: 0.6, scale: 0.42 },
      { x: 0.14, y: 0.22, vx: 0.013, vy: 0.005, phase: 2.9, scale: 0.36 },
    ];
    // 14 粒【洄游】倒序常驻冷银星尘：严格环绕可见 .game-table 四周逆时针巡游，不被顶栏/底栏/侧栏遮挡
    const rimMotes = Array.from({ length: 14 }, (_, i) => ({
      t: i / 14,
      side: i % 4,
      speed: 0.055 + (i % 5) * 0.01,
      size: 1.8 + (i % 3) * 0.7,
      phase: i * 1.1,
    }));
    // 6 道【洄游】倒序持续逆流水痕（沿可见牌桌上下边缘持续由右向左缓缓流淌）
    const revStreams = Array.from({ length: 6 }, (_, i) => ({
      u: (i / 6 + 0.08) % 1,
      yFrac: i < 3 ? 0.12 + i * 0.065 : 0.76 + (i - 3) * 0.065,
      len: 0.18 + (i % 3) * 0.06,
      speed: 0.14 + (i % 3) * 0.045,
      phase: i * 1.35,
    }));

    const spawnRipple = (tr: TableRect) => {
      const zones = [
        { x: tr.left + tr.width * (0.14 + Math.random() * 0.18), y: tr.top + tr.height * (0.2 + Math.random() * 0.6) },
        { x: tr.left + tr.width * (0.68 + Math.random() * 0.18), y: tr.top + tr.height * (0.2 + Math.random() * 0.6) },
        { x: tr.left + tr.width * (0.34 + Math.random() * 0.32), y: tr.top + tr.height * (0.16 + Math.random() * 0.16) },
      ];
      const z = zones[Math.floor(Math.random() * zones.length)]!;
      ripples.push({ x: z.x, y: z.y, age: 0, life: 4.2 + Math.random() * 2.0, maxR: 50 + Math.random() * 38 });
    };

    // 氛围桌布层采用 1× DPR + 30fps 节流 + 缓存几何尺寸（零 DOM 布局读取），柔和通透且高帧率
    const tick = (now: number) => {
      if (document.hidden) {
        lastTs = now;
        prevRev = reversedRef.current;
        rafId = requestAnimationFrame(tick);
        return;
      }
      if (now - lastDrawTs < 33) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      lastDrawTs = now;
      const dt = Math.max(0, Math.min(0.06, (now - lastTs) / 1000));
      lastTs = now;

      const { w, h } = ambientSizeRef.current;
      const tr = tableRectRef.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const isRev = reversedRef.current;
      if (isRev !== prevRev) {
        prevRev = isRev;
        // 每次【洄游】牌序正↔倒切换，立即在可见牌桌区扫过一道逆/顺流潮幕 + 水波涟漪 + 银鱼加速掉头
        tidePulse = { t: 0, dur: 0.86, dir: isRev ? -1 : 1 };
        ripples.push({
          x: tr.left + tr.width * 0.5,
          y: tr.top + tr.height * 0.5,
          age: 0,
          life: 2.1,
          maxR: Math.min(tr.width * 0.36, 210),
        });
      }

      const targetDir = isRev ? -1 : 1;
      flowDir += (targetDir - flowDir) * Math.min(1, dt * 7.2);

      let fishSurge = 1;
      if (tidePulse) {
        tidePulse.t += dt;
        if (tidePulse.t >= tidePulse.dur) {
          tidePulse = null;
        } else {
          const tk = tidePulse.t / tidePulse.dur;
          fishSurge = 1 + 2.5 * Math.sin(tk * Math.PI);
        }
      }

      // 1. 可见牌桌区水面倒影波光微澜
      ctx.save();
      ctx.lineCap = 'round';
      for (const sh of waterShimmers) {
        const wave = 0.5 + 0.5 * Math.sin(now * 0.0014 * sh.speed + sh.phase);
        const sx = tr.left + sh.x * tr.width + Math.sin(now * 0.0009 + sh.phase) * 11 * flowDir;
        const sy = tr.top + sh.y * tr.height;
        const half = sh.len * (0.65 + 0.45 * wave);
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = isRev ? 'rgba(46, 86, 128, 0.22)' : 'rgba(72, 126, 156, 0.16)';
        ctx.globalAlpha = wave * 0.58;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(sx - half, sy + 1.5);
        ctx.lineTo(sx + half, sy + 1.5);
        ctx.stroke();

        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = wave * 0.65;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(sx - half * 0.85, sy);
        ctx.lineTo(sx + half * 0.85, sy);
        ctx.stroke();
      }
      ctx.restore();

      // 2. 低频淡青银墨水波涟漪
      if (now >= nextRippleTime) {
        spawnRipple(tr);
        nextRippleTime = now + 1850 + Math.random() * 1300;
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i]!;
        rp.age += dt;
        if (rp.age >= rp.life) {
          ripples.splice(i, 1);
          continue;
        }
        const k = rp.age / rp.life;
        const r = 10 + easeOutCubic(k) * rp.maxR;
        const a = Math.sin(k * Math.PI);
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = isRev ? 'rgba(48, 88, 132, 0.34)' : 'rgba(66, 118, 148, 0.24)';
        ctx.globalAlpha = a * 0.62;
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y, r, r * 0.44, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = a * 0.48;
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.ellipse(rp.x, rp.y, r * 0.94, r * 0.41, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 3. 写意活鱼潜游（位于可见 .game-table 上/中/下水路，随正/倒序清晰掉头游弋）
      for (const f of ambientFish) {
        f.x += f.speed * fishSurge * dt * flowDir;
        if (f.x > 1.1) f.x = -0.1;
        if (f.x < -0.1) f.x = 1.1;
        const fx = tr.left + f.x * tr.width;
        const fy = tr.top + f.lane * tr.height + Math.sin(now * 0.0014 + f.phase) * f.amp;
        const dy = Math.cos(now * 0.0014 + f.phase) * f.amp * 0.0014;
        const angle = Math.atan2(dy * 24, flowDir >= 0 ? 1 : -1);

        f.rippleCooldown -= dt * fishSurge;
        if (f.rippleCooldown <= 0 && f.x > 0.06 && f.x < 0.94) {
          f.rippleCooldown = 2.6 + Math.random() * 2.0;
          ripples.push({ x: fx, y: fy, age: 0, life: 3.1, maxR: 38 });
        }

        drawGracefulSilverFish(ctx, fx, fy, angle, f.scale, {
          alpha: Math.min(0.62, f.alpha + (isRev ? 0.09 : 0) + (fishSurge > 1.2 ? 0.1 : 0)),
          phase: now * (0.0056 + (fishSurge - 1) * 0.003) + f.phase,
          subtle: true,
        });
      }

      // 4. 缓落淡青水墨花瓣
      for (const pt of driftingPetals) {
        pt.x += pt.vx * fishSurge * dt * flowDir + Math.sin(now * 0.001 + pt.phase) * 0.006 * dt;
        pt.y += pt.vy * dt;
        pt.rot += pt.vrot * dt;
        if (pt.y > 1.06) {
          pt.y = -0.05;
          pt.x = Math.random();
        }
        if (pt.x > 1.06) pt.x = -0.05;
        if (pt.x < -0.06) pt.x = 1.05;
        drawInkPetal(ctx, tr.left + pt.x * tr.width, tr.top + pt.y * tr.height, pt.size, pt.rot, now * 0.002 + pt.phase, 0.7);
      }

      // 5. 可见牌桌上下边缘洒银星屑闪烁
      for (const fl of silverFlecks) {
        const tw = 0.2 + 0.8 * Math.pow(0.5 + 0.5 * Math.sin(now * 0.0016 * fl.speed + fl.phase), 2);
        drawSilverStar(
          ctx,
          tr.left + fl.x * tr.width,
          tr.top + fl.y * tr.height,
          fl.size * (2.2 + tw * 1.4),
          tw * 0.72,
          fl.phase + now * 0.0005,
        );
      }

      // 6. 边角漫游轻盈淡银雾蝶
      for (const bf of ambientButterflies) {
        bf.x += bf.vx * dt * flowDir;
        bf.y += bf.vy * dt;
        if (bf.x < -0.08) bf.x = 1.08;
        if (bf.x > 1.08) bf.x = -0.08;
        if (bf.y < 0.08 || bf.y > 0.92) bf.vy = -bf.vy;
        const by = tr.top + bf.y * tr.height + Math.sin(now * 0.0018 + bf.phase) * 12;
        const heading = bf.vx * flowDir >= 0 ? 0.22 : -0.22;
        drawSilverButterfly(ctx, tr.left + bf.x * tr.width, by, heading, bf.scale, now * 0.009 + bf.phase, 0.54);
      }

      // 7. 【洄游】切换瞬间：可见牌桌全宽逆/顺流银潮水幕扫过 + 双层中庭波环（起牌或让路时也清晰可见）
      if (tidePulse) {
        const tk = clamp01(tidePulse.t / tidePulse.dur);
        const dir = tidePulse.dir;
        const front = easeOutCubic(tk);
        const alpha = tk < 0.16 ? tk / 0.16 : 1 - easeInCubic((tk - 0.16) / 0.84);
        const frontX = dir === -1 ? tr.left + tr.width * (1.06 - front * 1.12) : tr.left + tr.width * (-0.06 + front * 1.12);
        const bandW = Math.min(220, tr.width * 0.28);

        ctx.save();
        ctx.beginPath();
        ctx.rect(tr.left, tr.top, tr.width, tr.height);
        ctx.clip();

        // 柔和花青银辉水浪光带
        const grad = ctx.createLinearGradient(frontX - bandW * dir, 0, frontX + bandW * 0.45 * dir, 0);
        grad.addColorStop(0, 'rgba(66, 114, 158, 0)');
        grad.addColorStop(0.56, dir === -1 ? 'rgba(62, 106, 154, 0.24)' : 'rgba(92, 146, 178, 0.2)');
        grad.addColorStop(0.84, 'rgba(244, 250, 255, 0.42)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = alpha;
        ctx.fillStyle = grad;
        ctx.fillRect(Math.min(frontX - bandW, frontX + bandW) - 20, tr.top, bandW * 2.2 + 40, tr.height);

        // 三道随浪游动的花青冷银水流丝带
        for (let rIdx = 0; rIdx < 3; rIdx++) {
          const baseY = tr.top + tr.height * (0.22 + rIdx * 0.28);
          const pts: Point[] = [];
          const tailSpan = Math.min(240, tr.width * 0.34);
          for (let s = 0; s <= 14; s++) {
            const u = s / 14;
            const px = frontX - dir * u * tailSpan;
            const py = baseY + Math.sin(u * Math.PI * 2.2 + now * 0.006 + rIdx * 1.6) * 14;
            pts.push({ x: px, y: py });
          }
          drawSilkRibbon(ctx, pts, 14 - rIdx * 2, alpha * 0.72, {
            shadowColor: dir === -1 ? 'rgba(42, 78, 122, 0.34)' : 'rgba(58, 102, 130, 0.28)',
            bodyColor: dir === -1 ? 'rgba(138, 182, 224, 0.56)' : 'rgba(162, 204, 226, 0.52)',
            coreColor: '#ffffff',
          });
        }

        // 浪尖散落的细碎银星
        for (let s = 0; s < 6; s++) {
          const sy = tr.top + tr.height * (0.14 + (s / 5) * 0.72);
          const sx = frontX - dir * ((s % 3) * 26 + 10);
          drawSilverStar(ctx, sx, sy, 6 + (s % 2) * 3.5, alpha * 0.88, tk * 3 + s);
        }

        // 牌桌中央一道明晰扩开的逆/顺流水纹椭圆环
        const ringR = 36 + easeOutExpo(tk) * Math.min(tr.width * 0.34, 210);
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = dir === -1 ? 'rgba(46, 86, 132, 0.42)' : 'rgba(66, 118, 148, 0.36)';
        ctx.globalAlpha = alpha * 0.82;
        ctx.lineWidth = 4.2 * (1 - tk * 0.45);
        ctx.beginPath();
        ctx.ellipse(tr.left + tr.width * 0.5, tr.top + tr.height * 0.5, ringR, ringR * 0.48, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = alpha * 0.88;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }

      // 8. 【洄游】倒序常驻：可见 .game-table 四周花青冷银流光框 + 逆流江水纹 + 逆旋冷银星尘
      if (isRev) {
        const pad = 7;
        const bx = tr.left + pad;
        const by = tr.top + pad;
        const bw = Math.max(40, tr.width - pad * 2);
        const bh = Math.max(40, tr.height - pad * 2);
        const breath = 0.76 + 0.24 * Math.sin(now * 0.0028);

        ctx.save();
        // 持续逆流淡银水丝（右 → 左，位于牌桌上下留白带，不挡中央牌面）
        for (const st of revStreams) {
          st.u = (st.u - st.speed * dt + 1) % 1;
          const x0 = bx + st.u * bw;
          const spanPx = st.len * bw;
          const yBase = by + st.yFrac * bh;
          const fadeEdge = Math.sin(clamp01(st.u) * Math.PI);
          if (fadeEdge > 0.05) {
            const pts: Point[] = [];
            for (let k = 0; k <= 8; k++) {
              const ku = k / 8;
              pts.push({
                x: x0 + ku * spanPx,
                y: yBase + Math.sin(ku * Math.PI * 2 + now * 0.003 + st.phase) * 5.5,
              });
            }
            drawSilkRibbon(ctx, pts, 7, fadeEdge * 0.42 * breath, {
              shadowColor: 'rgba(42, 78, 120, 0.26)',
              bodyColor: 'rgba(136, 178, 218, 0.44)',
              coreColor: 'rgba(246, 251, 255, 0.88)',
            });
          }
        }

        // 外层花青墨韵柔光框
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = 'rgba(44, 82, 124, 0.34)';
        ctx.globalAlpha = breath;
        ctx.lineWidth = 6.5;
        traceRoundedRect(ctx, bx, by, bw, bh, 16);
        ctx.stroke();

        // 内层铂银冷白流光线框
        ctx.strokeStyle = 'rgba(244, 250, 255, 0.9)';
        ctx.globalAlpha = 0.82 * breath;
        ctx.lineWidth = 1.55;
        traceRoundedRect(ctx, bx, by, bw, bh, 16);
        ctx.stroke();

        // 四角精致苗银水纹折角装饰
        const cornerLen = 22;
        ctx.strokeStyle = 'rgba(54, 96, 142, 0.52)';
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        const drawCorners = () => {
          ctx.beginPath();
          // 左上
          ctx.moveTo(bx + 10, by + cornerLen);
          ctx.lineTo(bx + 10, by + 10);
          ctx.lineTo(bx + cornerLen, by + 10);
          // 右上
          ctx.moveTo(bx + bw - cornerLen, by + 10);
          ctx.lineTo(bx + bw - 10, by + 10);
          ctx.lineTo(bx + bw - 10, by + cornerLen);
          // 右下
          ctx.moveTo(bx + bw - 10, by + bh - cornerLen);
          ctx.lineTo(bx + bw - 10, by + bh - 10);
          ctx.lineTo(bx + bw - cornerLen, by + bh - 10);
          // 左下
          ctx.moveTo(bx + cornerLen, by + bh - 10);
          ctx.lineTo(bx + 10, by + bh - 10);
          ctx.lineTo(bx + 10, by + bh - cornerLen);
          ctx.stroke();
        };
        drawCorners();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.3;
        drawCorners();
        ctx.restore();

        // 14 粒冷银星尘沿可见 .game-table 边框逆时针巡游
        for (const m of rimMotes) {
          m.t = (m.t + m.speed * dt) % 1;
          const u = 1 - m.t;
          let mx = bx;
          let my = by;
          if (m.side === 0) {
            // 顶边：右 → 左
            mx = bx + u * bw;
            my = by + Math.sin(now * 0.0025 + m.phase) * 2.5;
          } else if (m.side === 1) {
            // 左边：上 → 下
            mx = bx + Math.sin(now * 0.0025 + m.phase) * 2.5;
            my = by + m.t * bh;
          } else if (m.side === 2) {
            // 底边：左 → 右
            mx = bx + m.t * bw;
            my = by + bh + Math.sin(now * 0.0025 + m.phase) * 2.5;
          } else {
            // 右边：下 → 上
            mx = bx + bw + Math.sin(now * 0.0025 + m.phase) * 2.5;
            my = by + u * bh;
          }
          const a = 0.56 + 0.34 * Math.sin(now * 0.0034 + m.phase);
          drawSilverStar(ctx, mx, my, m.size * 3.1, a, now * 0.0012 + m.phase);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [showTableAmbient]);

  /* ── 2. 双技能（【洄游】【隐匿】）+ 全套大牌（跃波/溯江/银冠惊涛/繁花银冠）Canvas 2D 特效 ── */
  useEffect(() => {
    const canvas = vfxCanvasRef.current;
    if (!canvas || !vfx) {
      vfxActiveRef.current = false;
      if (canvas) {
        const idleCtx = canvas.getContext('2d');
        if (idleCtx && canvas.width > 0 && canvas.height > 0) {
          idleCtx.setTransform(1, 0, 0, 1, 0, 0);
          idleCtx.clearRect(0, 0, canvas.width, canvas.height);
        }
        canvas.style.visibility = 'hidden';
      }
      setSpotlightMode('off');
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    vfxActiveRef.current = true;
    canvas.style.visibility = 'visible';

    const cleanups: (() => void)[] = [];
    const schedule = (fn: () => void, ms: number) => {
      const id = window.setTimeout(fn, ms);
      cleanups.push(() => window.clearTimeout(id));
    };

    const { w: w0, h: h0 } = vfxSizeRef.current;
    const center = tableRectToAnchor(tableRectRef.current);
    let effect: ActiveEffect;

    if (vfx.kind === 'hui-you') {
      const dir = vfx.reversed ? -1 : 1;
      const fishSeeds = Array.from({ length: 6 }, (_, i) => ({
        baseAngle: (i / 6) * Math.PI * 2,
        rMul: 0.72 + (i % 3) * 0.24,
        speedMul: 0.92 + (i % 2) * 0.18,
        scale: 0.76 + (i % 3) * 0.14,
        phase: i * 1.35,
      }));
      const butterflies = Array.from({ length: 4 }, (_, i) => ({
        ang: (i / 4) * Math.PI * 2 + 0.4,
        dist: 118 + (i % 2) * 44,
        scale: 0.56 + (i % 2) * 0.14,
        flapOffset: i * 1.6,
      }));
      const scales = Array.from({ length: 36 }, (_, i) => ({
        ang: (i / 36) * Math.PI * 2 + (Math.random() - 0.5) * 0.2,
        r0: 34 + Math.random() * 64,
        r1: 128 + Math.random() * 145,
        size: 2.2 + Math.random() * 3.2,
        rot: Math.random() * Math.PI * 2,
        delay: Math.random() * 0.14,
      }));
      schedule(() => cleanups.push(triggerBoardShake('soft')), 190);
      setSpotlightMode('off');

      effect = {
        t: 0,
        dur: 1.56,
        render(c, w, h) {
          const p = clamp01(this.t / this.dur);
          const cx = center.x || w * 0.5;
          const cy = center.y || h * 0.48;
          let arrAlpha = 0;
          let arrR = 54;
          if (p < 0.15) {
            const k = easeOutCubic(p / 0.15);
            arrAlpha = k * 0.78;
            arrR = 104 - k * 36;
          } else if (p < 0.58) {
            const k = easeOutExpo((p - 0.15) / 0.43);
            arrAlpha = 1;
            arrR = 68 + k * 92;
          } else {
            const k = (p - 0.58) / 0.42;
            arrAlpha = 1 - easeInCubic(k);
            arrR = 160 + k * 26;
          }

          drawSilverAura(c, cx, cy, arrR * 1.05, arrAlpha * 0.65, '#9bc2d6');
          drawFiligreeWaterArray(c, cx, cy, arrR, dir * p * Math.PI * 1.25, arrAlpha);

          if (p > 0.14) {
            const wk = clamp01((p - 0.14) / 0.68);
            const wr = 40 + easeOutExpo(wk) * 246;
            const wa = (1 - wk) * 0.88;
            c.save();
            c.globalCompositeOperation = 'source-over';
            c.strokeStyle = 'rgba(52, 88, 114, 0.44)';
            c.globalAlpha = wa;
            c.lineWidth = 6 * (1 - wk * 0.55);
            c.beginPath();
            c.ellipse(cx, cy, wr, wr * 0.62, 0, 0, Math.PI * 2);
            c.stroke();

            c.strokeStyle = '#f8fcff';
            c.globalAlpha = wa * 0.94;
            c.lineWidth = 1.75;
            c.beginPath();
            c.ellipse(cx, cy, wr, wr * 0.62, 0, 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }

          if (p > 0.1 && p < 0.92) {
            const fk = clamp01((p - 0.1) / 0.82);
            const fa = fk < 0.16 ? fk / 0.16 : fk > 0.7 ? (1 - fk) / 0.3 : 1;
            for (const f of fishSeeds) {
              const theta = f.baseAngle + dir * easeInOutSine(fk) * Math.PI * 2.1 * f.speedMul;
              const rx = (78 + easeOutCubic(fk) * 98) * f.rMul;
              const ry = rx * 0.52;
              const trailPts: Point[] = [];
              for (let s = 14; s >= 0; s--) {
                const backT = theta - dir * s * 0.055;
                const backScale = 1 - s * 0.012;
                trailPts.push({
                  x: cx + Math.cos(backT) * rx * backScale,
                  y: cy + Math.sin(backT) * ry * backScale,
                });
              }
              drawSilkRibbon(c, trailPts, 11 * f.scale, fa * 0.68);
              const head = trailPts[trailPts.length - 1]!;
              const prev = trailPts[trailPts.length - 2]!;
              drawGracefulSilverFish(c, head.x, head.y, Math.atan2(head.y - prev.y, head.x - prev.x), f.scale, {
                alpha: fa,
                phase: this.t * 14 + f.phase,
              });
            }
          }

          if (p > 0.22) {
            const bk = clamp01((p - 0.22) / 0.74);
            const ba = Math.sin(bk * Math.PI);
            for (const bf of butterflies) {
              const a = bf.ang + dir * bk * 0.9;
              const d = 28 + easeOutCubic(bk) * bf.dist;
              drawSilverButterfly(
                c,
                cx + Math.cos(a) * d,
                cy + Math.sin(a) * d * 0.62 - bk * 18,
                a + dir * Math.PI * 0.5,
                bf.scale,
                this.t * 13 + bf.flapOffset,
                ba * 0.9,
              );
            }
          }

          if (p > 0.16) {
            for (let si = 0; si < scales.length; si++) {
              const sc = scales[si]!;
              const sk = clamp01((p - 0.16 - sc.delay) / 0.72);
              if (sk <= 0) continue;
              const r = sc.r0 + easeOutCubic(sk) * (sc.r1 - sc.r0);
              const sx = cx + Math.cos(sc.ang + dir * sk * 0.55) * r;
              const sy = cy + Math.sin(sc.ang + dir * sk * 0.55) * r * 0.62;
              drawSilverScale(c, sx, sy, sc.size, sc.rot + sk * 2.2, sk * 7, Math.sin(sk * Math.PI) * 0.92, si % 4 === 1);
            }
          }
        },
      };
    } else if (vfx.kind === 'yin-ni') {
      const target = getRecastAnchor(vfx.actorId, myId, w0, h0);
      const dusts = Array.from({ length: 24 }, (_, i) => ({
        ang: (i / 24) * Math.PI * 2 + Math.random() * 0.25,
        dist: 24 + Math.random() * 58,
        size: 1.8 + Math.random() * 2.6,
        delay: Math.random() * 0.16,
      }));
      setSpotlightMode('off');

      effect = {
        t: 0,
        dur: 1.38,
        render(c) {
          const p = clamp01(this.t / this.dur);
          const cx = target.x;
          const cy = target.y;

          if (p < 0.74) {
            const rk = clamp01(p / 0.74);
            for (let ring = 0; ring < 2; ring++) {
              const k = clamp01((rk - ring * 0.15) / 0.85);
              if (k <= 0) continue;
              const rx = 18 + easeOutCubic(k) * (68 + ring * 22);
              const ry = rx * 0.42;
              const a = (1 - k) * 0.9;
              c.save();
              c.globalCompositeOperation = 'source-over';
              c.strokeStyle = 'rgba(52, 88, 114, 0.46)';
              c.globalAlpha = a;
              c.lineWidth = 4;
              c.beginPath();
              c.ellipse(cx, cy + 6, rx, ry, 0, 0, Math.PI * 2);
              c.stroke();

              c.strokeStyle = '#f8fcff';
              c.globalAlpha = a * 0.95;
              c.lineWidth = 1.45;
              c.beginPath();
              c.ellipse(cx, cy + 6, rx, ry, 0, 0, Math.PI * 2);
              c.stroke();
              c.restore();
            }
          }

          if (p > 0.13 && p < 0.68) {
            const fk = clamp01((p - 0.13) / 0.55);
            const fa = Math.sin(fk * Math.PI);
            const pts: Point[] = [];
            for (let s = 14; s >= 0; s--) {
              const tk = Math.max(0, fk - s * 0.026);
              pts.push({
                x: cx - 58 + tk * 116,
                y: cy + 10 - Math.sin(tk * Math.PI) * 38 + Math.sin(tk * Math.PI * 2) * 9,
              });
            }
            drawSilkRibbon(c, pts, 12, fa * 0.82);
            const head = pts[pts.length - 1]!;
            const prev = pts[pts.length - 2]!;
            drawGracefulSilverFish(c, head.x, head.y, Math.atan2(head.y - prev.y, head.x - prev.x), 0.78, {
              alpha: fa,
              phase: this.t * 17,
            });
          }

          for (let di = 0; di < dusts.length; di++) {
            const d = dusts[di]!;
            const dk = clamp01((p - d.delay) / 0.72);
            if (dk <= 0) continue;
            const dist = easeOutCubic(dk) * d.dist;
            drawSilverScale(
              c,
              cx + Math.cos(d.ang) * dist,
              cy + Math.sin(d.ang) * dist * 0.6 - dk * 24,
              d.size,
              d.ang + dk * 2,
              dk * 6,
              Math.sin(dk * Math.PI) * 0.9,
              di % 4 === 1,
            );
          }

          if (p > 0.36) {
            const gk = clamp01((p - 0.36) / 0.64);
            const ga = gk < 0.22 ? easeOutCubic(gk / 0.22) : 1 - easeOutCubic((gk - 0.22) / 0.78);
            drawSilverAura(c, cx, cy - 12, 54 + gk * 18, ga * 0.78, '#9ec4d8');
            drawSilverStar(c, cx, cy - 12, 24 + (1 - gk) * 8, ga * 0.92, gk * 0.5);
            drawSilverButterfly(c, cx + 18 + gk * 18, cy - 26 - gk * 18, -0.4, 0.52, this.t * 16, ga * 0.88);
          }
        },
      };
    } else if (vfx.kind === 'leap') {
      const isReversedTrigger = Boolean(vfx.reversed);
      const isPair = Boolean(vfx.isPair);
      const splashes = Array.from({ length: isPair ? 32 : 24 }, (_, i) => {
        const ang = -Math.PI * (0.12 + Math.random() * 0.76);
        return {
          vx: Math.cos(ang) * (48 + Math.random() * 88),
          vy: Math.sin(ang) * (58 + Math.random() * 72),
          size: 1.8 + Math.random() * 2.8,
          star: i % 4 === 0,
          side: isPair ? (i % 2 === 0 ? 1 : -1) : isReversedTrigger ? -1 : 1,
          start: 0.44 + Math.random() * 0.08,
        };
      });
      setSpotlightMode('off');

      effect = {
        t: 0,
        dur: 1.44,
        render(c, w, h) {
          const p = clamp01(this.t / this.dur);
          const cx = center.x || w * 0.5;
          const cy = center.y || h * 0.48;

          for (let ring = 0; ring < 2; ring++) {
            const rk = clamp01((p - ring * 0.1) / 0.86);
            if (rk <= 0) continue;
            const rx = 28 + easeOutExpo(rk) * ((isPair ? 148 : 124) + ring * 26);
            const ry = rx * 0.44;
            const ra = (1 - rk) * 0.92;
            c.save();
            c.globalCompositeOperation = 'source-over';
            c.strokeStyle = 'rgba(52, 88, 114, 0.46)';
            c.globalAlpha = ra;
            c.lineWidth = 5.5 * (1 - rk * 0.5);
            c.beginPath();
            c.ellipse(cx, cy + 12, rx, ry, 0, 0, Math.PI * 2);
            c.stroke();

            c.strokeStyle = '#f8fcff';
            c.globalAlpha = ra * 0.96;
            c.lineWidth = 1.65;
            c.beginPath();
            c.ellipse(cx, cy + 12, rx, ry, 0, 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }

          if (isReversedTrigger) {
            const ck = p < 0.18 ? easeOutCubic(p / 0.18) : p > 0.72 ? 1 - easeInCubic((p - 0.72) / 0.28) : 1;
            const ringR = (isPair ? 104 : 88) + easeOutCubic(p) * 30;
            c.save();
            c.translate(cx, cy + 8);
            c.scale(1, 0.56);
            c.rotate(-p * Math.PI * 2.1);

            c.globalCompositeOperation = 'source-over';
            c.strokeStyle = 'rgba(54, 92, 118, 0.56)';
            c.globalAlpha = ck;
            c.lineWidth = 4.6;
            c.beginPath();
            c.arc(0, 0, ringR, 0, Math.PI * 2);
            c.stroke();

            c.strokeStyle = '#f8fcff';
            c.globalAlpha = ck * 0.96;
            c.lineWidth = 1.75;
            c.setLineDash([28, 12, 8, 10]);
            c.beginPath();
            c.arc(0, 0, ringR, 0, Math.PI * 2);
            c.stroke();

            c.setLineDash([]);
            for (let i = 0; i < 8; i++) {
              const a = (i / 8) * Math.PI * 2;
              c.strokeStyle = 'rgba(54, 92, 118, 0.62)';
              c.lineWidth = 2.6;
              c.beginPath();
              c.moveTo(Math.cos(a) * (ringR - 6), Math.sin(a) * (ringR - 6));
              c.lineTo(Math.cos(a) * (ringR + 8), Math.sin(a) * (ringR + 8));
              c.stroke();
              c.strokeStyle = '#ffffff';
              c.lineWidth = 1.1;
              c.stroke();
            }
            c.restore();
          }

          const dirs = isPair ? [1, -1] : [isReversedTrigger ? -1 : 1];
          if (p > 0.05 && p < 0.66) {
            const fk = clamp01((p - 0.05) / 0.61);
            const fa = fk < 0.14 ? fk / 0.14 : fk > 0.8 ? (1 - fk) / 0.2 : 1;
            dirs.forEach((dir, idx) => {
              const spanX = isPair ? 104 : 88;
              const arcH = isPair ? (idx === 0 ? 102 : 84) : 96;
              const yShift = isPair ? (idx === 0 ? -4 : 8) : 0;
              const x0 = cx - spanX * dir;
              const x2 = cx + spanX * dir;
              const pts: Point[] = [];
              for (let s = 16; s >= 0; s--) {
                const tk = Math.max(0, fk - s * 0.022);
                pts.push({
                  x: x0 + (x2 - x0) * tk,
                  y: cy + 16 + yShift - Math.sin(tk * Math.PI) * arcH,
                });
              }
              drawSilkRibbon(c, pts, 14, fa * 0.82);
              const head = pts[pts.length - 1]!;
              const prev = pts[pts.length - 2]!;
              drawGracefulSilverFish(c, head.x, head.y, Math.atan2(head.y - prev.y, head.x - prev.x), isPair ? 0.94 : 1.04, {
                alpha: fa,
                phase: this.t * 16 + idx * 2.2,
              });
            });
          }

          if (p > 0.44) {
            const ek = clamp01((p - 0.44) / 0.52);
            for (const dir of dirs) {
              const ex = cx + (isPair ? 104 : 88) * dir;
              drawSilverAura(c, ex, cy + 14, 38 + ek * 24, (1 - ek) * 0.78, '#9ec4d8');
            }
            for (let si = 0; si < splashes.length; si++) {
              const sp = splashes[si]!;
              const sk = clamp01((p - sp.start) / 0.52);
              if (sk <= 0) continue;
              const ex = cx + (isPair ? 104 : 88) * sp.side;
              const sx = ex + sp.vx * sk * 0.76;
              const sy = cy + 14 + sp.vy * sk * 0.76 + 112 * sk * sk;
              const sa = (1 - sk) * 0.95;
              if (sp.star) drawSilverStar(c, sx, sy, sp.size * 2.4, sa, sk * 2);
              else drawSilverScale(c, sx, sy, sp.size, sk * 5, sk * 8, sa, si % 4 === 1);
            }
          }
        },
      };
    } else if (vfx.kind === 'river-ribbon') {
      const dir = vfx.reversed ? -1 : 1;
      const span = Math.max(center.w + 170, Math.min(w0 * 0.74, 520));
      const scales = Array.from({ length: 44 }, (_, i) => ({
        u: i / 44,
        yOff: (Math.random() - 0.5) * 56,
        size: 2 + Math.random() * 3.4,
        rot: Math.random() * Math.PI * 2,
        star: i % 5 === 0,
      }));
      const miniFish = [
        { delay: 0.04, yOff: -24, scale: 0.72, freq: 1.35, phase: 0.4 },
        { delay: 0.14, yOff: 20, scale: 0.78, freq: 1.15, phase: 2.2 },
        { delay: 0.25, yOff: -4, scale: 0.64, freq: 1.5, phase: 4.0 },
      ];
      setSpotlightMode('off');

      effect = {
        t: 0,
        dur: 1.52,
        render(c, w, h) {
          const p = clamp01(this.t / this.dur);
          const cx = center.x || w * 0.5;
          const cy = center.y || h * 0.48;
          const startX = cx - (span / 2) * dir;
          const endX = cx + (span / 2) * dir;

          const head = easeOutCubic(clamp01(p / 0.62));
          const tail = easeInCubic(clamp01((p - 0.22) / 0.74));
          const alpha = p < 0.12 ? p / 0.12 : p > 0.74 ? (1 - p) / 0.26 : 1;

          if (head > tail + 0.015) {
            const buildWavePts = (yBias: number, amp: number, freq: number, phaseShift: number): Point[] => {
              const arr: Point[] = [];
              const steps = 38;
              for (let i = 0; i <= steps; i++) {
                const u = tail + (head - tail) * (i / steps);
                arr.push({
                  x: startX + (endX - startX) * u,
                  y: cy + yBias + Math.sin(u * Math.PI * freq - this.t * 6.8 * dir + phaseShift) * amp,
                });
              }
              return arr;
            };

            drawSilkRibbon(c, buildWavePts(0, 20, 3.2, 0), 34, alpha * 0.88, {
              shadowColor: 'rgba(46, 80, 104, 0.42)',
              bodyColor: 'rgba(130, 174, 198, 0.66)',
              coreColor: '#ffffff',
            });
            drawSilkRibbon(c, buildWavePts(-10, 14, 3.6, 1.3), 14, alpha * 0.78, {
              shadowColor: 'rgba(54, 90, 114, 0.34)',
              bodyColor: 'rgba(166, 202, 222, 0.64)',
              coreColor: '#ffffff',
            });
            drawSilkRibbon(c, buildWavePts(12, 12, 3.0, 2.6), 10, alpha * 0.72);
          }

          for (let si = 0; si < scales.length; si++) {
            const sc = scales[si]!;
            if (sc.u > head || sc.u < tail - 0.12) continue;
            const local = clamp01((head - sc.u) / 0.36);
            const x = startX + (endX - startX) * sc.u;
            const waveY = cy + Math.sin(sc.u * Math.PI * 3.2 - this.t * 6.8 * dir) * 20;
            const y = waveY + sc.yOff + (sc.star ? -local * 24 : local * 10);
            const a = Math.sin(clamp01((sc.u - tail + 0.12) / Math.max(0.08, head - tail + 0.12)) * Math.PI) * alpha;
            if (sc.star) drawSilverStar(c, x, y, sc.size * 2.5, a * 0.9, sc.rot + this.t);
            else drawSilverScale(c, x, y, sc.size, sc.rot + this.t * 3, this.t * 7 + sc.u * 10, a * 0.92, si % 4 === 1);
          }

          for (const f of miniFish) {
            const fk = clamp01((p - f.delay) / 0.66);
            if (fk <= 0 || fk >= 1) continue;
            const fa = Math.sin(fk * Math.PI);
            const u = easeInOutSine(fk);
            const fx = startX + (endX - startX) * u;
            const fy = cy + f.yOff + Math.sin(u * Math.PI * 3.2 * f.freq + f.phase) * 20;
            const dx = (endX - startX) * 0.85;
            const dy = Math.cos(u * Math.PI * 3.2 * f.freq + f.phase) * 20 * 3.2;
            drawGracefulSilverFish(c, fx, fy, Math.atan2(dy * 0.35, dx), f.scale, {
              alpha: fa * 0.96,
              phase: this.t * 18 + f.phase,
            });
          }
        },
      };
    } else {
      const isGrand = vfx.kind === 'grand-bomb';
      setSpotlightMode('active');
      schedule(() => cleanups.push(triggerBoardShake(isGrand ? 'bomb' : 'soft')), 190);
      schedule(() => setSpotlightMode('releasing'), isGrand ? 1140 : 700);
      schedule(() => setSpotlightMode('off'), isGrand ? 1950 : 1400);

      const burstCount = isGrand ? 64 : 42;
      const shards = Array.from({ length: burstCount }, (_, i) => {
        const ang = (i / burstCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.16;
        return {
          ang,
          dist: (isGrand ? 148 : 118) + Math.random() * (isGrand ? 185 : 138),
          size: 2.2 + Math.random() * 4.0,
          rot: Math.random() * Math.PI * 2,
          star: i % 3 === 0,
          delay: Math.random() * 0.08,
        };
      });
      const butterflies = isGrand
        ? Array.from({ length: 6 }, (_, i) => ({
            ang: (i / 6) * Math.PI * 2 + 0.3,
            dist: 155 + (i % 2) * 58,
            scale: 0.64 + (i % 2) * 0.16,
            flapOffset: i * 1.3,
          }))
        : Array.from({ length: 3 }, (_, i) => ({
            ang: (i / 3) * Math.PI * 2 - 0.5,
            dist: 126,
            scale: 0.54,
            flapOffset: i * 1.8,
          }));
      const lingerRipples = Array.from({ length: 5 }, (_, i) => ({
        start: 0.44 + i * 0.12,
        maxR: 138 + i * 38,
      }));

      effect = {
        t: 0,
        dur: isGrand ? 2.02 : 1.5,
        render(c, w, h) {
          const elapsed = this.t;
          const cx = center.x || w * 0.5;
          const cy = center.y || h * 0.48;

          if (elapsed < 0.21) {
            const k = easeInCubic(elapsed / 0.19);
            const gatherR = 112 * (1 - k * 0.72);
            drawSilverAura(c, cx, cy, 48 + k * 34, k * 0.85, '#9bc2d6');
            c.save();
            c.globalCompositeOperation = 'source-over';
            c.strokeStyle = 'rgba(52, 88, 114, 0.48)';
            c.globalAlpha = k * 0.86;
            c.lineWidth = 3.6;
            c.beginPath();
            c.arc(cx, cy, gatherR, 0, Math.PI * 2);
            c.stroke();

            c.strokeStyle = '#ffffff';
            c.globalAlpha = k * 0.94;
            c.lineWidth = 1.65;
            c.beginPath();
            c.arc(cx, cy, gatherR, 0, Math.PI * 2);
            c.stroke();
            c.restore();
          }

          if (elapsed >= 0.18) {
            const bt = elapsed - 0.18;
            const totemLife = isGrand ? 1.08 : 0.78;
            if (bt < totemLife) {
              const tk = bt / totemLife;
              const scale = tk < 0.18 ? 0.36 + easeOutExpo(tk / 0.18) * 0.74 : 1.1 + (tk - 0.18) * 0.16;
              const ta = tk < 0.12 ? tk / 0.12 : 1 - easeInCubic((tk - 0.12) / 0.88);
              drawSilverCrownTotem(c, cx, cy, (isGrand ? 116 : 94) * scale, ta, isGrand, (tk - 0.18) * 0.06);
            }

            const waveCount = isGrand ? 3 : 2;
            for (let i = 0; i < waveCount; i++) {
              const wt = bt - i * 0.08;
              const wDur = isGrand ? 0.9 : 0.68;
              if (wt <= 0 || wt >= wDur) continue;
              const wk = wt / wDur;
              const rx = 28 + easeOutExpo(wk) * (isGrand ? 344 : 282);
              const ry = rx * 0.58;
              const wa = (1 - wk) * 0.94;
              c.save();
              c.globalCompositeOperation = 'source-over';
              c.strokeStyle = 'rgba(48, 84, 108, 0.44)';
              c.globalAlpha = wa;
              c.lineWidth = (11 - i * 2) * (1 - wk * 0.6);
              c.beginPath();
              c.ellipse(cx, cy + 8, rx, ry, 0, 0, Math.PI * 2);
              c.stroke();

              c.strokeStyle = i === 1 ? '#e2f1f9' : '#ffffff';
              c.globalAlpha = wa * 0.96;
              c.lineWidth = 2.2 * (1 - wk * 0.45);
              c.beginPath();
              c.ellipse(cx, cy + 8, rx, ry, 0, 0, Math.PI * 2);
              c.stroke();
              c.restore();
            }

            const bDur = isGrand ? 1.38 : 0.98;
            if (bt < bDur) {
              const bk = bt / bDur;
              const ba = bk < 0.14 ? bk / 0.14 : 1 - easeInCubic((bk - 0.14) / 0.86);
              for (const bf of butterflies) {
                const a = bf.ang + bk * 0.7;
                const r = 24 + easeOutCubic(bk) * bf.dist;
                drawSilverButterfly(
                  c,
                  cx + Math.cos(a) * r,
                  cy + Math.sin(a) * r * 0.64 - bk * 22,
                  a + Math.PI * 0.5,
                  bf.scale,
                  this.t * 14 + bf.flapOffset,
                  ba * 0.94,
                );
              }
            }

            for (let si = 0; si < shards.length; si++) {
              const sh = shards[si]!;
              const st = bt - sh.delay;
              const sDur = isGrand ? 1.15 : 0.88;
              if (st <= 0 || st >= sDur) continue;
              const sk = st / sDur;
              const r = easeOutExpo(sk) * sh.dist;
              const sx = cx + Math.cos(sh.ang) * r;
              const sy = cy + Math.sin(sh.ang) * r * 0.66 + sk * sk * 16;
              const sa = (1 - easeInCubic(sk)) * 0.95;
              if (sh.star) drawSilverStar(c, sx, sy, sh.size * 2.4, sa, sh.rot + sk * 2);
              else drawSilverScale(c, sx, sy, sh.size, sh.rot + sk * 4, sk * 9, sa, si % 4 === 1);
            }

            if (isGrand && elapsed > 0.72) {
              const lk = clamp01((elapsed - 0.72) / 1.22);
              const la = (1 - easeInCubic(lk)) * 0.72;
              drawSilverAura(c, cx, cy + 10, 175 + lk * 42, la * 0.56, '#9ec4d8');
              for (const rp of lingerRipples) {
                const rk = clamp01((elapsed - rp.start) / 1.18);
                if (rk <= 0 || rk >= 1) continue;
                const rx = 56 + easeOutCubic(rk) * rp.maxR;
                const ry = rx * 0.46;
                c.save();
                c.globalCompositeOperation = 'source-over';
                c.strokeStyle = 'rgba(62, 104, 130, 0.34)';
                c.globalAlpha = (1 - rk) * 0.75;
                c.lineWidth = 2.6;
                c.beginPath();
                c.ellipse(cx, cy + 12, rx, ry, 0, 0, Math.PI * 2);
                c.stroke();

                c.strokeStyle = '#ffffff';
                c.globalAlpha = (1 - rk) * 0.85;
                c.lineWidth = 1.15;
                c.stroke();
                c.restore();
              }
            }
          }
        },
      };
    }

    let rafId = 0;
    let lastTs = performance.now();
    const durMs = Math.ceil(effect.dur * 1000);

    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - lastTs) / 1000));
      lastTs = now;
      effect.t += dt;

      const { w, h, dpr } = vfxSizeRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      if (effect.t < effect.dur) {
        ctx.save();
        try {
          effect.render(ctx, w, h);
        } finally {
          ctx.restore();
        }
        rafId = requestAnimationFrame(tick);
      } else {
        vfxActiveRef.current = false;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        canvas.style.visibility = 'hidden';
      }
    };

    rafId = requestAnimationFrame(tick);
    schedule(() => clearVfx(vfx.id), durMs + 60);

    return () => {
      cancelAnimationFrame(rafId);
      vfxActiveRef.current = false;
      for (const fn of cleanups) fn();
      setSpotlightMode('off');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.style.visibility = 'hidden';
    };
  }, [vfx?.id, myId, clearVfx]);

  const portals =
    typeof document !== 'undefined'
      ? createPortal(
          <>
            <div ref={spotlightRef} className="yld-spotlight-dim" aria-hidden="true" />
            <canvas
              ref={vfxCanvasRef}
              className={`yld-vfx-canvas${vfx?.kind === 'hui-you' ? ' is-huiyou' : ''}`}
              aria-hidden="true"
            />
          </>,
          document.body,
        )
      : null;

  return (
    <>
      {showTableAmbient && (
        <div
          ref={ambientLayerRef}
          className={`yld-table-ambient-layer${orderReversed ? ' is-reversed' : ''}`}
          aria-hidden="true"
        >
          {/* 写意水墨苗疆实绘底幕 + 流动山岚云雾 + 呼吸天光 */}
          <div className="yld-bg-scene" />
          <div className="yld-bg-mist" />
          <div className="yld-bg-ray" />
          {/* 珍品传说动态水墨氛围 Canvas（含可见牌桌区【洄游】逆流潮幕、流光框与银鱼掉头） */}
          <canvas ref={ambientCanvasRef} className="yld-ambient-canvas" />
          {/* 【洄游】倒序常驻月暮青蓝意境幕 */}
          <div className="yld-reversed-veil" />
        </div>
      )}
      {portals}
    </>
  );
}
