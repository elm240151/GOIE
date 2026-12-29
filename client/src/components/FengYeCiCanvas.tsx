// 修勾《枫夜辞》局内全屏轻量化 Canvas 2D 环境氛围 + 四套双形态专属技能特效层。
// 严格 pointer-events: none，零浮字、零 Three.js；切形态或连续触发时自动清理全部旧定时器与粒子实例。
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type FengYeCiForm } from '../skinConfigs/doggieFengYeCi';
import { useStore } from '../store';

type AmbientVars = CSSProperties & Record<`--${string}`, string>;

// 纯 CSS GPU 合成层环境微粒参数（零背景 Canvas 循环、零 Skia 回读，彻底根除局内偶发卡顿/白屏）
const AMBIENT_STARS = [
  { left: 6, dur: 6.8, delay: -1.2, h: 32, kind: 'streak' as const },
  { left: 14, dur: 8.4, delay: -4.1, h: 24, kind: 'star' as const },
  { left: 22, dur: 7.2, delay: -2.6, h: 38, kind: 'streak' as const },
  { left: 31, dur: 9.1, delay: -6.3, h: 22, kind: 'dot' as const },
  { left: 39, dur: 6.4, delay: -0.9, h: 30, kind: 'streak' as const },
  { left: 48, dur: 8.8, delay: -5.4, h: 26, kind: 'star' as const },
  { left: 57, dur: 7.5, delay: -3.2, h: 36, kind: 'streak' as const },
  { left: 66, dur: 9.4, delay: -7.1, h: 20, kind: 'dot' as const },
  { left: 74, dur: 6.9, delay: -1.8, h: 34, kind: 'streak' as const },
  { left: 82, dur: 8.2, delay: -4.8, h: 24, kind: 'star' as const },
  { left: 90, dur: 7.1, delay: -2.1, h: 30, kind: 'streak' as const },
  { left: 18, dur: 10.2, delay: -8.2, h: 18, kind: 'dot' as const },
  { left: 44, dur: 9.8, delay: -6.7, h: 18, kind: 'dot' as const },
  { left: 62, dur: 8.6, delay: -3.9, h: 24, kind: 'star' as const },
  { left: 86, dur: 9.5, delay: -5.5, h: 20, kind: 'dot' as const },
];

const AMBIENT_MAPLES = [
  { left: 6, dur: 13.5, delay: -2.4, sc: 0.96, drift: '13vw', dark: false },
  { left: 20, dur: 16.0, delay: -8.2, sc: 0.80, drift: '16vw', dark: true },
  { left: 35, dur: 14.2, delay: -5.1, sc: 1.12, drift: '12vw', dark: false },
  { left: 52, dur: 17.4, delay: -11.6, sc: 0.86, drift: '15vw', dark: true },
  { left: 68, dur: 13.8, delay: -3.7, sc: 1.04, drift: '14vw', dark: false },
  { left: 82, dur: 15.6, delay: -9.4, sc: 0.84, drift: '11vw', dark: true },
  { left: 12, dur: 18.2, delay: -13.1, sc: 0.92, drift: '17vw', dark: false },
  { left: 75, dur: 16.8, delay: -6.8, sc: 1.00, drift: '13vw', dark: true },
];

const AMBIENT_EMBERS = [
  { left: 10, dur: 9.6, delay: -2.1, sz: 4 },
  { left: 24, dur: 11.4, delay: -6.8, sz: 3 },
  { left: 38, dur: 8.8, delay: -4.2, sz: 4.5 },
  { left: 54, dur: 10.6, delay: -7.5, sz: 3.5 },
  { left: 67, dur: 9.2, delay: -1.6, sz: 4 },
  { left: 79, dur: 12.0, delay: -9.1, sz: 3 },
  { left: 91, dur: 10.2, delay: -5.3, sz: 3.5 },
  { left: 46, dur: 11.8, delay: -8.4, sz: 3 },
];

interface Props {
  /** 是否由当前牌桌展示《枫夜辞》双形态桌布氛围（本人装备或本人切入对应桌布时为 true） */
  showTableAmbient: boolean;
  /** 当前牌桌主形态（用于环境粒子与寒潭反光） */
  tableForm: FengYeCiForm;
}

const MAPLE_BEZIER =
  'M 0,12 C 0.5,8 0.7,4.5 1.1,2.2 C 4,4.6 8.4,5.8 11.4,4.6 C 8.4,2.8 6.8,1 6,-0.4 C 10.6,-0.7 15.2,-3.2 17.5,-6.4 C 13.4,-6 9.8,-5 7.2,-3.8 C 10,-8.4 11.8,-13.6 11.4,-18 C 8.2,-14.8 5.6,-11.2 3.8,-8.4 C 3.6,-14.2 2.1,-20 0,-23.5 C -2.1,-20 -3.6,-14.2 -3.8,-8.4 C -5.6,-11.2 -8.2,-14.8 -11.4,-18 C -11.8,-13.6 -10,-8.4 -7.2,-3.8 C -9.8,-5 -13.4,-6 -17.5,-6.4 C -15.2,-3.2 -10.6,-0.7 -6,-0.4 C -6.8,1 -8.4,2.8 -11.4,4.6 C -8.4,5.8 -4,4.6 -1.1,2.2 C -0.7,4.5 -0.5,8 0,12 Z';

interface Point {
  x: number;
  y: number;
}

interface ActiveEffect {
  start: number;
  dur: number;
  draw: (ctx: CanvasRenderingContext2D, p: number, age: number, w: number, h: number) => void;
}

interface FxParticle {
  kind: 'smoke' | 'stardust' | 'star4' | 'ice' | 'spark' | 'rain-thread' | 'ash' | 'maple';
  x: number;
  y: number;
  vx: number;
  vy: number;
  ax?: number;
  ay?: number;
  size: number;
  rot?: number;
  vr?: number;
  tilt?: number;
  vtilt?: number;
  tiltY?: number;
  vtiltY?: number;
  life: number;
  age: number;
  drag?: number;
  maxAlpha?: number;
  grow?: number;
  inner?: string;
  outer?: string;
  composite?: GlobalCompositeOperation;
  core?: string;
  glow?: string;
  tail?: number;
  len?: number;
  color?: string;
  tone?: 'frost' | 'dark';
  burning?: boolean;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}
function easeOutQuint(t: number): number {
  return 1 - Math.pow(1 - t, 5);
}
function easeInExpo(t: number): number {
  return t <= 0 ? 0 : Math.pow(2, 10 * t - 10);
}
function quadPt(p0: Point, p1: Point, p2: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}
function cubicPt(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

function getActorAnchor(actorId: string, myId: string, w: number, h: number): Point {
  if (actorId === myId) {
    const el = document.querySelector<HTMLElement>('.my-bar-avatar-btn, .my-bar-avatar');
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 8 && r.height > 8) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
    return { x: w * 0.25, y: h * 0.84 };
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
  return { x: w * 0.5, y: h * 0.16 };
}

function getTablePileAnchor(w: number, h: number): { center: Point; cardPts: Point[] } {
  const tableEl = document.querySelector<HTMLElement>('.game-table');
  const tr = tableEl?.getBoundingClientRect();
  const fallbackCenter: Point =
    tr && tr.width > 40 && tr.height > 40
      ? { x: tr.left + tr.width * 0.5, y: tr.top + tr.height * 0.54 }
      : { x: w * 0.5, y: h * 0.48 };

  // 只测量静止外框 .table-pile-item-latest（绝不读取正在 WAAPI 飞牌位移中的 .table-card-deal，避免锚点飞到右下角/手牌区）
  const latestItem = document.querySelector<HTMLElement>('[data-table-pile="1"] .table-pile-item-latest');
  const pile = latestItem ?? document.querySelector<HTMLElement>('[data-table-pile="1"]');
  if (!pile) {
    return {
      center: fallbackCenter,
      cardPts: [
        { x: fallbackCenter.x - 26, y: fallbackCenter.y },
        { x: fallbackCenter.x + 26, y: fallbackCenter.y },
      ],
    };
  }
  const r = pile.getBoundingClientRect();
  if (r.width < 12 || r.height < 12) {
    return {
      center: fallbackCenter,
      cardPts: [
        { x: fallbackCenter.x - 26, y: fallbackCenter.y },
        { x: fallbackCenter.x + 26, y: fallbackCenter.y },
      ],
    };
  }
  // 将落点钳制在 .game-table 安全可视中心区内
  const minX = tr && tr.width > 160 ? tr.left + tr.width * 0.18 : w * 0.24;
  const maxX = tr && tr.width > 160 ? tr.right - tr.width * 0.18 : w * 0.76;
  const minY = tr && tr.height > 120 ? tr.top + tr.height * 0.22 : h * 0.26;
  const maxY = tr && tr.height > 120 ? tr.bottom - tr.height * 0.18 : h * 0.68;
  const center: Point = {
    x: Math.max(minX, Math.min(maxX, r.left + r.width / 2)),
    y: Math.max(minY, Math.min(maxY, r.top + r.height * 0.44)),
  };
  const cardCount = Math.max(1, Math.min(4, pile.querySelectorAll('.card').length || 2));
  const step = 28;
  const cardPts: Point[] = Array.from({ length: cardCount }, (_, idx) => ({
    x: center.x + (idx - (cardCount - 1) / 2) * step,
    y: center.y,
  }));
  return { center, cardPts };
}

export default function FengYeCiCanvas({ showTableAmbient, tableForm }: Props) {
  const myId = useStore((s) => s.myId);
  const vfxEvent = useStore((s) => s.fengYeCiVfx);
  const clearFengYeCiVfx = useStore((s) => s.clearFengYeCiVfx);

  const vfxRef = useRef<HTMLCanvasElement | null>(null);
  const vfxSizeRef = useRef<{ w: number; h: number }>({ w: 1280, h: 720 });

  const [spotlightState, setSpotlightState] = useState<'idle' | 'active' | 'releasing'>('idle');
  const [pondGlint, setPondGlint] = useState(false);
  const [vfxActive, setVfxActive] = useState(false);
  const [morphFlash, setMorphFlash] = useState<{ id: number; to: FengYeCiForm } | null>(null);
  const prevFormRef = useRef<FengYeCiForm>(tableForm);

  const activeEffectsRef = useRef<ActiveEffect[]>([]);
  const particlesRef = useRef<FxParticle[]>([]);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const vfxRafRef = useRef<number | null>(null);
  const lastVfxTsRef = useRef<number>(0);
  const maplePathRef = useRef<Path2D | null>(null);

  const getMaplePath = () => {
    if (!maplePathRef.current && typeof Path2D !== 'undefined') {
      maplePathRef.current = new Path2D(MAPLE_BEZIER);
    }
    return maplePathRef.current;
  };

  // 切形态时叠加一次克制柔光过渡
  useEffect(() => {
    if (prevFormRef.current === tableForm) return;
    prevFormRef.current = tableForm;
    if (!showTableAmbient) return;
    const id = Date.now();
    setMorphFlash({ id, to: tableForm });
    const t = setTimeout(() => {
      setMorphFlash((cur) => (cur?.id === id ? null : cur));
    }, 1080);
    return () => clearTimeout(t);
  }, [tableForm, showTableAmbient]);

  // ── 共享绘元（与预览定稿完全同源） ──
  const drawFrostedMaple = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    scale: number,
    rot: number,
    tiltX: number,
    tone: 'frost' | 'dark',
    alpha: number,
    burning = false,
    tiltY?: number,
  ) => {
    const path = getMaplePath();
    if (!path || alpha <= 0.01) return;
    const sx = 0.34 + 0.66 * Math.abs(Math.cos(tiltX));
    const sy = 0.28 + 0.72 * Math.abs(Math.cos(tiltY ?? tiltX * 0.73 + 1.1));
    const flipSign = Math.cos(tiltX) < 0 ? -1 : 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(scale * sx * flipSign, scale * sy);

    const g = ctx.createLinearGradient(0, -23, 0, 12);
    if (burning) {
      g.addColorStop(0, '#fff4dc');
      g.addColorStop(0.28, '#f0a656');
      g.addColorStop(0.65, '#c42c34');
      g.addColorStop(1, '#4c0f14');
    } else if (tone === 'frost') {
      g.addColorStop(0, '#dc5b52');
      g.addColorStop(0.45, '#a82832');
      g.addColorStop(1, '#481218');
    } else {
      g.addColorStop(0, '#c2343c');
      g.addColorStop(0.5, '#861c24');
      g.addColorStop(1, '#360d12');
    }
    ctx.fillStyle = g;
    ctx.fill(path);
    ctx.strokeStyle = burning ? 'rgba(255, 244, 212, 0.90)' : 'rgba(248, 224, 198, 0.44)';
    ctx.lineWidth = burning ? 1.15 : 0.7;
    ctx.stroke(path);
    ctx.restore();
  };

  const drawSmokeWisp = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    inner: string,
    outer: string,
    alpha: number,
    composite: GlobalCompositeOperation = 'source-over',
  ) => {
    if (alpha <= 0.01 || r <= 0.5) return;
    ctx.save();
    ctx.globalCompositeOperation = composite;
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, inner);
    g.addColorStop(0.45, outer);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const drawCrispStar4 = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    rot: number,
    coreColor: string,
    glowColor: string,
    alpha: number,
    stretchX = 1,
  ) => {
    if (alpha <= 0.01 || r <= 0.5) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);

    const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.85);
    halo.addColorStop(0, glowColor);
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.85, 0, Math.PI * 2);
    ctx.fill();

    const rx = r * stretchX;
    const w = r * 0.095;
    ctx.fillStyle = coreColor;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(w * 0.45, -w * 0.45, rx, 0);
    ctx.quadraticCurveTo(w * 0.45, w * 0.45, 0, r);
    ctx.quadraticCurveTo(-w * 0.45, w * 0.45, -rx, 0);
    ctx.quadraticCurveTo(-w * 0.45, -w * 0.45, 0, -r);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const drawIceShard = (ctx: CanvasRenderingContext2D, x: number, y: number, size: number, rot: number, alpha: number) => {
    if (alpha <= 0.01 || size <= 0.6) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    const g = ctx.createLinearGradient(-size, 0, size, 0);
    g.addColorStop(0, 'rgba(116, 194, 240, 0.25)');
    g.addColorStop(0.5, 'rgba(218, 244, 255, 0.92)');
    g.addColorStop(1, '#ffffff');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(size * 1.35, 0);
    ctx.lineTo(0, size * 0.36);
    ctx.lineTo(-size * 0.95, 0);
    ctx.lineTo(0, -size * 0.32);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const drawRestrainedFlare = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rx: number,
    ry: number,
    coreColor: string,
    tintColor: string,
    alpha: number,
    rot = 0,
  ) => {
    if (alpha <= 0.01 || rx <= 1 || ry <= 0.5) return;
    // 用 1D 线性渐变 + 两端尖削梭形光带绘制横向耀斑，彻底避开极端非等比 ctx.scale(1, 0.01) + radialGradient 引发的 Skia GPU 瓦片直角裁切 bug
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    if (rot) ctx.rotate(rot);

    const gOuter = ctx.createLinearGradient(-rx, 0, rx, 0);
    gOuter.addColorStop(0, 'rgba(0,0,0,0)');
    gOuter.addColorStop(0.28, tintColor);
    gOuter.addColorStop(0.5, coreColor);
    gOuter.addColorStop(0.72, tintColor);
    gOuter.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gOuter;
    ctx.beginPath();
    ctx.moveTo(-rx, 0);
    ctx.quadraticCurveTo(0, -ry, rx, 0);
    ctx.quadraticCurveTo(0, ry, -rx, 0);
    ctx.closePath();
    ctx.fill();

    const rx2 = rx * 0.78;
    const ry2 = Math.max(1.2, ry * 0.34);
    const gInner = ctx.createLinearGradient(-rx2, 0, rx2, 0);
    gInner.addColorStop(0, 'rgba(0,0,0,0)');
    gInner.addColorStop(0.32, coreColor);
    gInner.addColorStop(0.5, '#ffffff');
    gInner.addColorStop(0.68, coreColor);
    gInner.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gInner;
    ctx.beginPath();
    ctx.moveTo(-rx2, 0);
    ctx.quadraticCurveTo(0, -ry2, rx2, 0);
    ctx.quadraticCurveTo(0, ry2, -rx2, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const drawRazorSlashArc = (
    ctx: CanvasRenderingContext2D,
    pts: Point[],
    maxWidth: number,
    outerColor: string,
    edgeColor: string,
    alpha: number,
    whiteCore = '#ffffff',
  ) => {
    if (pts.length < 3 || alpha <= 0.01) return;
    const n = pts.length;
    const glowOuter: Point[] = [];
    const glowInner: Point[] = [];
    const outerSide: Point[] = [];
    const innerSide: Point[] = [];
    const coreOuter: Point[] = [];
    const coreInner: Point[] = [];

    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const prev = pts[Math.max(0, i - 1)]!;
      const next = pts[Math.min(n - 1, i + 1)]!;
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const blade = Math.sin(Math.pow(u, 0.76) * Math.PI);
      const wBack = maxWidth * blade;
      const wFront = maxWidth * 0.26 * blade;
      const wGlow = maxWidth * 1.85 * blade;
      const wCore = Math.max(1.1, maxWidth * 0.22) * blade;
      const pt = pts[i]!;
      glowOuter.push({ x: pt.x + nx * (wGlow * 0.52), y: pt.y + ny * (wGlow * 0.52) });
      glowInner.push({ x: pt.x - nx * wGlow, y: pt.y - ny * wGlow });
      outerSide.push({ x: pt.x + nx * wFront, y: pt.y + ny * wFront });
      innerSide.push({ x: pt.x - nx * wBack, y: pt.y - ny * wBack });
      coreOuter.push({ x: pt.x + nx * wCore, y: pt.y + ny * wCore });
      coreInner.push({ x: pt.x - nx * (wCore * 0.75), y: pt.y - ny * (wCore * 0.75) });
    }

    const p0 = pts[0]!;
    const p1 = pts[n - 1]!;
    ctx.save();
    // 兼顾暗夜(A)与明媚晴秋(B)双底色：外层使用正常叠加保证亮底高对比，内芯叠加明亮光晕
    ctx.globalCompositeOperation = 'source-over';

    ctx.globalAlpha = alpha * 0.44;
    const gHalo = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
    gHalo.addColorStop(0, 'rgba(0,0,0,0)');
    gHalo.addColorStop(0.28, outerColor);
    gHalo.addColorStop(0.76, outerColor);
    gHalo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gHalo;
    ctx.beginPath();
    ctx.moveTo(glowOuter[0]!.x, glowOuter[0]!.y);
    for (let i = 1; i < n; i++) ctx.lineTo(glowOuter[i]!.x, glowOuter[i]!.y);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(glowInner[i]!.x, glowInner[i]!.y);
    ctx.closePath();
    ctx.fill();

    ctx.globalAlpha = alpha * 0.90;
    const gBack = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
    gBack.addColorStop(0, 'rgba(0,0,0,0)');
    gBack.addColorStop(0.24, outerColor);
    gBack.addColorStop(0.78, edgeColor);
    gBack.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gBack;
    ctx.beginPath();
    ctx.moveTo(outerSide[0]!.x, outerSide[0]!.y);
    for (let i = 1; i < n; i++) ctx.lineTo(outerSide[i]!.x, outerSide[i]!.y);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(innerSide[i]!.x, innerSide[i]!.y);
    ctx.closePath();
    ctx.fill();

    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    const gCore = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
    gCore.addColorStop(0, 'rgba(0,0,0,0)');
    gCore.addColorStop(0.22, edgeColor);
    gCore.addColorStop(0.68, whiteCore);
    gCore.addColorStop(0.9, '#ffffff');
    gCore.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gCore;
    ctx.beginPath();
    ctx.moveTo(coreOuter[0]!.x, coreOuter[0]!.y);
    for (let i = 1; i < n; i++) ctx.lineTo(coreOuter[i]!.x, coreOuter[i]!.y);
    for (let i = n - 1; i >= 0; i--) ctx.lineTo(coreInner[i]!.x, coreInner[i]!.y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const drawWaterRipple = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rx: number,
    ry: number,
    glowColor: string,
    alpha: number,
    lineWidth = 1.6,
    coreColor = '#ffffff',
  ) => {
    if (alpha <= 0.01 || rx <= 2 || ry <= 0.5) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(x, y);
    // 用双层无 shadowBlur 轻描边替代昂贵的 Skia 离屏高斯模糊，彻底消除 GPU 丢帧白闪
    ctx.globalAlpha = alpha * 0.34;
    ctx.strokeStyle = glowColor;
    ctx.lineWidth = lineWidth * 4.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalAlpha = alpha * 0.68;
    ctx.lineWidth = lineWidth * 2.0;
    ctx.stroke();

    ctx.globalAlpha = alpha * 0.96;
    ctx.strokeStyle = coreColor;
    ctx.lineWidth = Math.max(0.85, lineWidth * 0.75);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };

  const drawGroundResidue = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rx: number,
    ry: number,
    isA: boolean,
    alpha: number,
  ) => {
    if (alpha <= 0.01 || rx <= 1 || ry <= 1) return;
    // 无 scale 变换的椭圆柔光叠层，彻底消除非等比缩放径向渐变在 Windows Chromium 下的瓦片直角瑕疵
    ctx.save();
    ctx.globalCompositeOperation = isA ? 'lighter' : 'source-over';
    const layers = isA
      ? [
          { f: 1.0, c: 'rgba(42, 118, 186, 0.08)' },
          { f: 0.66, c: 'rgba(78, 174, 236, 0.16)' },
          { f: 0.34, c: 'rgba(220, 248, 255, 0.22)' },
        ]
      : [
          { f: 1.0, c: 'rgba(184, 52, 46, 0.08)' },
          { f: 0.64, c: 'rgba(218, 86, 56, 0.14)' },
          { f: 0.34, c: 'rgba(255, 224, 162, 0.20)' },
        ];
    for (const l of layers) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = l.c;
      ctx.beginPath();
      ctx.ellipse(x, y, rx * l.f, ry * l.f, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  const drawSpinningFrostStar = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rot: number,
    scale: number,
    alpha: number,
  ) => {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(scale, scale);

    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 26);
    g.addColorStop(0, 'rgba(230, 248, 255, 0.92)');
    g.addColorStop(0.35, 'rgba(116, 198, 246, 0.44)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#edf8ff';
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const b = a + Math.PI / 4;
      const ox = Math.cos(a) * 19;
      const oy = Math.sin(a) * 19;
      const ix = Math.cos(b) * 5.2;
      const iy = Math.sin(b) * 5.2;
      if (i === 0) ctx.moveTo(ox, oy);
      else ctx.lineTo(ox, oy);
      ctx.lineTo(ix, iy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const drawEmberBlade = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    scale: number,
    alpha: number,
  ) => {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);

    const gGlow = ctx.createRadialGradient(-4, 0, 0, -4, 0, 28);
    gGlow.addColorStop(0, 'rgba(233, 196, 106, 0.65)');
    gGlow.addColorStop(0.45, 'rgba(158, 42, 43, 0.42)');
    gGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gGlow;
    ctx.beginPath();
    ctx.arc(-4, 0, 28, 0, Math.PI * 2);
    ctx.fill();

    const bladeGrad = ctx.createLinearGradient(-22, 0, 24, 0);
    bladeGrad.addColorStop(0, '#2a0c0c');
    bladeGrad.addColorStop(0.48, '#9e2a2b');
    bladeGrad.addColorStop(0.84, '#e9c46a');
    bladeGrad.addColorStop(1, '#fff6dc');
    ctx.fillStyle = bladeGrad;
    ctx.beginPath();
    ctx.moveTo(25, 0);
    ctx.lineTo(4, 7.5);
    ctx.lineTo(-22, 2.2);
    ctx.lineTo(-14, 0);
    ctx.lineTo(-22, -2.2);
    ctx.lineTo(4, -7.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const drawCrackOverlay = (ctx: CanvasRenderingContext2D, cx: number, cy: number, alpha: number) => {
    if (alpha <= 0.01) return;
    const branches: [number, number][][] = [
      [[-46, 26], [-18, 8], [12, -6], [48, -28]],
      [[-18, 8], [-28, -24], [-10, -40]],
      [[12, -6], [26, 22], [44, 34]],
      [[0, 0], [-36, 4], [-56, -12]],
    ];
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const b of branches) {
      ctx.strokeStyle = 'rgba(184, 34, 38, 0.88)';
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      b.forEach(([bx, by], idx) => (idx === 0 ? ctx.moveTo(bx, by) : ctx.lineTo(bx, by)));
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 240, 198, 0.96)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
    ctx.restore();
  };

  // ── 1. 稳定尺寸的单张技能/大牌特效画布（DPR=1，仅在 mount / resize 初始化，绝不反复销毁重建 GPU 纹理） ──
  useEffect(() => {
    const canvas = vfxRef.current;
    if (!canvas) return;
    const syncSize = () => {
      const w = Math.max(10, window.innerWidth);
      const h = Math.max(10, window.innerHeight);
      vfxSizeRef.current = { w, h };
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    syncSize();
    window.addEventListener('resize', syncSize);
    return () => {
      window.removeEventListener('resize', syncSize);
    };
  }, []);

  // ── 2. 专属技能（答疑 / 狂吠）与双形态大牌特效（严格定时清理与粒子回收） ──
  useEffect(() => {
    if (!vfxEvent) return;
    const canvas = vfxRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const clearAll = () => {
      for (const id of timersRef.current) clearTimeout(id);
      timersRef.current.clear();
      activeEffectsRef.current.length = 0;
      particlesRef.current.length = 0;
      if (vfxRafRef.current !== null) {
        cancelAnimationFrame(vfxRafRef.current);
        vfxRafRef.current = null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      setSpotlightState('idle');
      setPondGlint(false);
      setVfxActive(false);
    };

    clearAll();
    setVfxActive(true);

    // 每次触发特效直接读取画布实时 CSS 盒尺寸，确保画布像素与视口坐标 1:1 严格对齐（彻底根除缩放/resize 后特效偏移到右下角）
    const cRect = canvas.getBoundingClientRect();
    const vfxW = Math.max(10, Math.round(cRect.width || window.innerWidth));
    const vfxH = Math.max(10, Math.round(cRect.height || window.innerHeight));
    vfxSizeRef.current = { w: vfxW, h: vfxH };
    if (canvas.width !== vfxW || canvas.height !== vfxH) {
      canvas.width = vfxW;
      canvas.height = vfxH;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    const schedule = (fn: () => void, ms: number) => {
      const id = setTimeout(() => {
        timersRef.current.delete(id);
        fn();
      }, ms);
      timersRef.current.add(id);
    };

    const triggerPileShake = () => {
      const pile = document.querySelector<HTMLElement>('[data-table-pile="1"]');
      if (!pile) return;
      pile.classList.remove('fyc-pile-shake');
      void pile.offsetWidth;
      pile.classList.add('fyc-pile-shake');
      schedule(() => pile.classList.remove('fyc-pile-shake'), 220);
    };

    const pulseLatestCards = (cls: string, holdMs = 520) => {
      const cards = document.querySelectorAll<HTMLElement>(
        '[data-table-pile="1"] .table-pile-item-latest .table-pile-cards > *',
      );
      cards.forEach((el) => {
        el.classList.remove('fyc-card-lock-a', 'fyc-card-lock-b', 'fyc-card-crush-a', 'fyc-card-crush-b');
        void el.offsetWidth;
        el.classList.add(cls);
      });
      schedule(() => {
        cards.forEach((el) => el.classList.remove(cls));
      }, holdMs);
    };

    const ensureLoop = () => {
      if (vfxRafRef.current !== null) return;
      lastVfxTsRef.current = performance.now();
      const tick = (now: number) => {
        // rAF 回调传入的 vsync 时间戳可能早于帧中调用的 performance.now()，必须钳制为非负，避免首帧出现负 dt / 负 age 导致 ellipse 抛异常中断循环
        const dt = Math.max(0, Math.min(0.05, (now - lastVfxTsRef.current) / 1000));
        lastVfxTsRef.current = now;
        const w = vfxW;
        const h = vfxH;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const effects = activeEffectsRef.current;
        for (let i = effects.length - 1; i >= 0; i--) {
          const fx = effects[i]!;
          if (now < fx.start) fx.start = now;
          const age = Math.max(0, now - fx.start);
          if (age >= fx.dur) {
            effects.splice(i, 1);
            continue;
          }
          const progress = Math.max(0, Math.min(1, age / fx.dur));
          ctx.save();
          try {
            fx.draw(ctx, progress, age, w, h);
          } catch {
            // 兜底保护：单次绘制异常不得中断 rAF 循环导致画面定格
          } finally {
            ctx.restore();
          }
        }

        const particles = particlesRef.current;
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i]!;
          p.age += dt;
          if (p.age >= p.life) {
            particles.splice(i, 1);
            continue;
          }
          const t = Math.max(0, Math.min(1, p.age / p.life));
          p.vx = p.vx * Math.pow(p.drag ?? 0.94, dt * 60) + (p.ax ?? 0) * dt;
          p.vy = p.vy * Math.pow(p.drag ?? 0.94, dt * 60) + (p.ay ?? 0) * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.rot = (p.rot ?? 0) + (p.vr ?? 0) * dt;
          p.tilt = (p.tilt ?? 0) + (p.vtilt ?? 0) * dt;
          if (p.tiltY !== undefined) p.tiltY += p.vtiltY ?? 2.4 * dt;

          const alpha = Math.max(0, Math.min(1, t / 0.14)) * Math.pow(Math.max(0, 1 - t), 1.45) * (p.maxAlpha ?? 0.92);
          if (p.kind === 'smoke') {
            drawSmokeWisp(ctx, p.x, p.y, p.size * (1 + t * (p.grow ?? 0.6)), p.inner!, p.outer!, alpha, p.composite);
          } else if (p.kind === 'stardust') {
            drawSmokeWisp(ctx, p.x, p.y, p.size * (1 - t * 0.35), p.core!, p.glow!, alpha, 'lighter');
          } else if (p.kind === 'star4') {
            drawCrispStar4(ctx, p.x, p.y, p.size * (1 - t * 0.2), p.rot ?? 0, p.core!, p.glow!, alpha);
          } else if (p.kind === 'ice') {
            drawIceShard(ctx, p.x, p.y, p.size * (1 - t * 0.3), p.rot ?? 0, alpha);
          } else if (p.kind === 'spark') {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = alpha;
            const tail = p.tail ?? 0.048;
            const g = ctx.createLinearGradient(p.x - p.vx * tail, p.y - p.vy * tail, p.x, p.y);
            g.addColorStop(0, 'rgba(0,0,0,0)');
            g.addColorStop(0.55, p.glow!);
            g.addColorStop(1, p.core!);
            ctx.strokeStyle = g;
            ctx.lineWidth = p.size;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(p.x - p.vx * tail, p.y - p.vy * tail);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
            ctx.restore();
          } else if (p.kind === 'rain-thread') {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = alpha;
            const len = p.len ?? 36;
            const g = ctx.createLinearGradient(p.x, p.y - len, p.x, p.y);
            g.addColorStop(0, 'rgba(116, 198, 246, 0)');
            g.addColorStop(0.7, 'rgba(176, 228, 255, 0.62)');
            g.addColorStop(1, '#ffffff');
            ctx.strokeStyle = g;
            ctx.lineWidth = p.size;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(p.x, p.y - len);
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
            ctx.restore();
          } else if (p.kind === 'ash') {
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot ?? 0);
            ctx.fillStyle = p.color ?? '#221210';
            ctx.fillRect(-p.size, -p.size * 0.5, p.size * 2, p.size);
            ctx.restore();
          } else if (p.kind === 'maple') {
            drawFrostedMaple(ctx, p.x, p.y, p.size, p.rot ?? 0, p.tilt ?? 0, p.tone ?? 'frost', alpha, !!p.burning, p.tiltY);
          }
        }

        if (effects.length > 0 || particles.length > 0) {
          vfxRafRef.current = requestAnimationFrame(tick);
        } else {
          ctx.clearRect(0, 0, w, h);
          vfxRafRef.current = null;
          setVfxActive(false);
        }
      };
      vfxRafRef.current = requestAnimationFrame(tick);
    };

    const spawn = (p: FxParticle) => {
      particlesRef.current.push(p);
      ensureLoop();
    };

    const vw = vfxW;
    const vh = vfxH;
    const rawFrom = getActorAnchor(vfxEvent.actorId, myId, vw, vh);
    const rawPile = getTablePileAnchor(vw, vh);
    const from: Point = { x: rawFrom.x - cRect.left, y: rawFrom.y - cRect.top };
    const to: Point = { x: rawPile.center.x - cRect.left, y: rawPile.center.y - cRect.top };
    const cardPts: Point[] = rawPile.cardPts.map((pt) => ({ x: pt.x - cRect.left, y: pt.y - cRect.top }));

    // 聚光暗角与寒潭水面反光（常规大牌仅触发寒潭泛光，炸弹/王炸与专属技能额外开启聚光压暗）
    const useSpot = vfxEvent.skill !== 'big-play' || vfxEvent.intensity === 'epic';
    if (useSpot) setSpotlightState('active');
    setPondGlint(true);
    const holdSpot =
      vfxEvent.skill === 'kuang-fei'
        ? 1080
        : vfxEvent.skill === 'big-play'
          ? vfxEvent.intensity === 'epic'
            ? 940
            : 680
          : 900;
    if (useSpot) schedule(() => setSpotlightState('releasing'), holdSpot);
    schedule(() => {
      setSpotlightState('idle');
      setPondGlint(false);
    }, holdSpot + 420);

    if (vfxEvent.skill === 'da-yi' && vfxEvent.form === 'A') {
      // ── 1. [答疑 · 形态 A] 宿命星轨（按起终点连线法向内弧，绝不甩偏到屏幕边角） ──
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = -dy / dist;
      const ny = dx / dist;
      const bend = Math.min(72, dist * 0.22) * (from.x <= to.x ? -1 : 1);
      const ctrl1 = { x: from.x + dx * 0.34 + nx * bend, y: from.y + dy * 0.34 + ny * bend };
      const ctrl2 = { x: from.x + dx * 0.72 + nx * bend * 0.75, y: from.y + dy * 0.72 + ny * bend * 0.75 };
      let lastSand = 0;

      activeEffectsRef.current.push({
        start: performance.now(),
        dur: 1620,
        draw(c, _p, age) {
          if (age < 460) {
            const rp = Math.min(1, age / 440);
            const rEx = easeOutCubic(rp);
            const rAlpha = Math.pow(1 - rp, 1.3);
            drawWaterRipple(c, from.x, from.y, 32 + rEx * 54, 18 + rEx * 32, 'rgba(78, 178, 242, 0.92)', rAlpha, 1.5, '#ffffff');
            drawWaterRipple(c, from.x, from.y, 24 + rEx * 34, 14 + rEx * 20, 'rgba(130, 214, 255, 0.72)', rAlpha * 0.8, 1.1, '#eef9ff');
          }
          if (age >= 30 && age < 640) {
            const headT = easeOutQuint(Math.min(1, (age - 30) / 310));
            const tailT = easeInExpo(Math.max(0, (age - 170) / 450));
            if (headT > tailT + 0.02) {
              const pts: Point[] = [];
              for (let i = 0; i <= 26; i++) {
                pts.push(cubicPt(from, ctrl1, ctrl2, to, Math.max(0, Math.min(1, tailT + ((headT - tailT) * i) / 26))));
              }
              const arcFade = age < 360 ? 1 : Math.pow(1 - (age - 360) / 280, 1.4);
              drawRazorSlashArc(c, pts, 3.8, 'rgba(64, 168, 240, 0.76)', 'rgba(176, 232, 255, 0.95)', arcFade * 0.92, '#ffffff');
              if (age < 350 && age - lastSand > 14) {
                lastSand = age;
                const tip = pts[pts.length - 1]!;
                for (let k = 0; k < 3; k++) {
                  spawn({
                    kind: 'stardust',
                    x: tip.x + (Math.random() - 0.5) * 20,
                    y: tip.y + (Math.random() - 0.5) * 18,
                    vx: (Math.random() - 0.5) * 32,
                    vy: -12 + Math.random() * 24,
                    size: 1.8 + Math.random() * 2.5,
                    core: '#ffffff',
                    glow: 'rgba(104, 198, 252, 0.80)',
                    life: 0.48 + Math.random() * 0.28,
                    age: 0,
                    drag: 0.95,
                    maxAlpha: 0.92,
                  });
                }
              }
            }
          }
          if (age >= 240) {
            const op = Math.min(1, (age - 240) / 1340);
            const enter = easeOutQuint(Math.min(1, op / 0.14));
            const exit = op < 0.52 ? 1 : Math.pow(1 - (op - 0.52) / 0.48, 1.45);
            const alpha = enter * exit;
            const rotCW = op * Math.PI * 1.15;
            const rotCCW = -op * Math.PI * 0.95;

            const drawRing = (rx: number, ry: number, tilt: number, spin: number, segs: number, lw: number) => {
              c.save();
              c.globalCompositeOperation = 'lighter';
              c.translate(to.x, to.y + 4);
              c.rotate(tilt);
              const s = 0.84 + 0.16 * enter;
              const erx = rx * s;
              const ery = ry * s;
              const step = (Math.PI * 2) / segs;
              for (let k = 0; k < segs; k++) {
                const a0 = spin + k * step + 0.08;
                const a1 = spin + (k + 1) * step - 0.16;
                c.beginPath();
                c.ellipse(0, 0, erx, ery, 0, a0, a1);
                c.strokeStyle = `rgba(74, 178, 244, ${(0.56 * alpha).toFixed(3)})`;
                c.lineWidth = lw * 3;
                c.stroke();
                c.strokeStyle = `rgba(255, 255, 255, ${(0.95 * alpha).toFixed(3)})`;
                c.lineWidth = lw;
                c.stroke();
              }
              drawCrispStar4(c, Math.cos(spin * 1.35) * erx, Math.sin(spin * 1.35) * ery, 10 * alpha, 0, '#ffffff', 'rgba(116, 208, 255, 0.82)', alpha, 1.5);
              c.restore();
            };
            drawRing(142, 44, -0.18, rotCW, 4, 1.25);
            drawRing(116, 36, 0.2, rotCCW, 6, 1.05);
          }
          if (age >= 320 && age < 1460) {
            cardPts.forEach((pt, idx) => {
              const delayRp = (age - 320 - idx * 50) / 560;
              if (delayRp > 0 && delayRp < 1) {
                const ex = easeOutQuint(delayRp);
                drawWaterRipple(c, pt.x, pt.y + 18, 16 + ex * 62, 7 + ex * 22, 'rgba(78, 184, 246, 0.88)', Math.pow(1 - delayRp, 1.35), 1.45, '#ffffff');
              }
            });
            if (age >= 470) {
              const gp = Math.min(1, (age - 470) / 860);
              drawGroundResidue(c, to.x, to.y + 18, 140, 44, true, Math.pow(1 - gp, 1.55));
            }
            if (age >= 470 && age < 900) {
              const sp = (age - 470) / 430;
              const sFlash = Math.sin(Math.pow(sp, 0.65) * Math.PI);
              cardPts.forEach((pt) => {
                drawRestrainedFlare(c, pt.x, pt.y - 6, 92 + sp * 56, 5 + sFlash * 6, '#ffffff', 'rgba(78, 178, 246, 0.78)', sFlash * 0.96);
                drawCrispStar4(c, pt.x, pt.y - 6, 24 + sFlash * 12, 0, '#ffffff', 'rgba(124, 214, 255, 0.84)', sFlash, 2.8);
              });
            }
          }
        },
      });
      ensureLoop();

      for (let i = 0; i < 18; i++) {
        schedule(() => {
          spawn({
            kind: 'rain-thread',
            x: to.x - 108 + Math.random() * 216,
            y: to.y - 96 - Math.random() * 44,
            vx: 0,
            vy: 330 + Math.random() * 160,
            size: 1.15 + Math.random() * 0.55,
            len: 36 + Math.random() * 24,
            life: 0.36 + Math.random() * 0.18,
            age: 0,
            drag: 0.99,
            maxAlpha: 0.9,
          });
        }, 240 + i * 20);
      }
      schedule(() => pulseLatestCards('fyc-card-lock-a', 520), 470);
    } else if (vfxEvent.skill === 'da-yi' && vfxEvent.form === 'B') {
      // ── 2. [答疑 · 形态 B] 霜天枫卷（收束在目标牌组附近，精准掠过目标牌） ──
      const vortexOrigin = { x: to.x - 112, y: to.y + 42 };
      for (let i = 0; i < 10; i++) {
        schedule(() => {
          const ang = Math.random() * Math.PI * 2;
          spawn({
            kind: 'smoke',
            x: vortexOrigin.x + Math.cos(ang) * 20,
            y: vortexOrigin.y + Math.sin(ang) * 14,
            vx: 30 + Math.random() * 38,
            vy: -16 + (Math.random() - 0.5) * 28,
            size: 28 + Math.random() * 24,
            grow: 0.78,
            inner: i % 3 === 0 ? 'rgba(220, 214, 210, 0.20)' : 'rgba(34, 16, 20, 0.56)',
            outer: 'rgba(22, 12, 16, 0.24)',
            life: 0.58 + Math.random() * 0.26,
            age: 0,
            drag: 0.94,
            maxAlpha: 0.86,
          });
        }, i * 16);
      }

      activeEffectsRef.current.push({
        start: performance.now(),
        dur: 1520,
        draw(c, _p, age) {
          if (age < 260) {
            const vp = Math.min(1, age / 230);
            const vFade = Math.sin(vp * Math.PI);
            c.save();
            c.globalCompositeOperation = 'lighter';
            c.translate(vortexOrigin.x, vortexOrigin.y);
            c.rotate(-vp * 3.4);
            c.strokeStyle = `rgba(228, 224, 216, ${(0.56 * vFade).toFixed(3)})`;
            c.lineWidth = 1.5;
            c.beginPath();
            c.arc(0, 0, 18 + vp * 28, 0, Math.PI * 1.4);
            c.stroke();
            c.strokeStyle = `rgba(214, 54, 58, ${(0.68 * vFade).toFixed(3)})`;
            c.beginPath();
            c.arc(0, 0, 10 + vp * 20, Math.PI * 0.55, Math.PI * 1.9);
            c.stroke();
            c.restore();
          }
          if (age >= 200 && age < 740) {
            const blades = [
              { delay: 0, oy: 10, lift: 32, w: 8.6, out: 'rgba(218, 44, 52, 0.90)', edge: 'rgba(248, 198, 108, 0.96)' },
              { delay: 42, oy: -22, lift: -18, w: 6.2, out: 'rgba(196, 36, 46, 0.84)', edge: 'rgba(255, 222, 146, 0.96)' },
              { delay: 84, oy: 32, lift: 42, w: 5.0, out: 'rgba(226, 62, 54, 0.80)', edge: 'rgba(255, 212, 128, 0.94)' },
            ];
            for (const b of blades) {
              const localAge = age - 200 - b.delay;
              if (localAge < 0 || localAge > 430) continue;
              const sp = localAge / 430;
              const headT = easeOutQuint(Math.min(1, sp * 1.55));
              const tailT = easeInExpo(Math.max(0, (sp - 0.14) / 0.86));
              const fade = Math.pow(1 - sp, 1.32);
              if (headT <= tailT + 0.02) continue;
              const s0 = { x: to.x - 148, y: to.y + 54 + b.oy };
              const sc = { x: to.x, y: to.y + b.oy - b.lift };
              const s1 = { x: to.x + 154, y: to.y - 54 + b.oy };
              const pts: Point[] = [];
              for (let i = 0; i <= 24; i++) {
                pts.push(quadPt(s0, sc, s1, Math.max(0, Math.min(1, tailT + ((headT - tailT) * i) / 24))));
              }
              drawRazorSlashArc(c, pts, b.w, b.out, b.edge, fade, '#fff4e0');
            }
          }
          if (age >= 400) {
            const gp = Math.min(1, (age - 400) / 860);
            drawGroundResidue(c, to.x, to.y + 18, 142, 44, false, Math.pow(1 - gp, 1.5));
            if (age < 860) {
              const bp = (age - 400) / 460;
              const flash = Math.sin(Math.pow(bp, 0.65) * Math.PI);
              const ringFade = Math.pow(1 - bp, 1.4);
              cardPts.forEach((pt) => {
                drawRestrainedFlare(c, pt.x, pt.y - 6, 86 + bp * 48, 7 + flash * 6, '#fff4e0', 'rgba(218, 48, 52, 0.78)', flash * 0.95, -0.26);
                drawWaterRipple(c, pt.x, pt.y - 6, 18 + easeOutQuint(bp) * 42, 18 + easeOutQuint(bp) * 42, 'rgba(233, 196, 106, 0.85)', ringFade * 0.85, 1.35, '#fff4e0');
              });
            }
          }
        },
      });
      ensureLoop();

      schedule(() => {
        for (let i = 0; i < 11; i++) {
          spawn({
            kind: 'maple',
            x: vortexOrigin.x + (Math.random() - 0.5) * 38,
            y: vortexOrigin.y + (Math.random() - 0.5) * 42,
            vx: 440 + Math.random() * 230,
            vy: -155 - Math.random() * 82,
            ax: -68,
            ay: 42,
            size: 0.72 + Math.random() * 0.42,
            rot: Math.random() * Math.PI * 2,
            vr: (Math.random() - 0.5) * 8.2,
            tilt: Math.random() * Math.PI * 2,
            vtilt: 5.6,
            tiltY: Math.random() * Math.PI * 2,
            vtiltY: 4.1,
            tone: i % 2 === 0 ? 'frost' : 'dark',
            burning: i < 4,
            life: 0.88 + Math.random() * 0.36,
            age: 0,
            drag: 0.93,
            maxAlpha: 0.95,
          });
        }
        for (let i = 0; i < 30; i++) {
          spawn({
            kind: 'spark',
            x: vortexOrigin.x + Math.random() * 140,
            y: vortexOrigin.y - Math.random() * 68,
            vx: 310 + Math.random() * 290,
            vy: -115 - Math.random() * 115,
            size: 1.5 + Math.random() * 1.1,
            tail: 0.052,
            core: '#fff4e0',
            glow: 'rgba(244, 152, 74, 0.94)',
            life: 0.54 + Math.random() * 0.36,
            age: 0,
            drag: 0.92,
          });
        }
      }, 205);
      schedule(() => pulseLatestCards('fyc-card-lock-b', 520), 410);
    } else if (vfxEvent.skill === 'kuang-fei' && vfxEvent.form === 'A') {
      // ── 3. [狂吠 · 切入形态 A] 永夜坠星 ──
      const hoverPt = { x: to.x, y: to.y - 108 };
      const arcCtrl = { x: (from.x + hoverPt.x) / 2 - 54, y: (from.y + hoverPt.y) / 2 + 12 };
      let lastTrail = 0;

      activeEffectsRef.current.push({
        start: performance.now(),
        dur: 1680,
        draw(c, _p, age) {
          if (age < 110) {
            const cp = age / 110;
            const r = 46 * (1 - easeOutCubic(cp)) + 8;
            drawWaterRipple(c, from.x, from.y, r, r * 0.65, 'rgba(78, 178, 246, 0.92)', 1 - cp * 0.2, 1.5, '#ffffff');
          }
          if (age >= 100 && age < 495) {
            let cur: Point;
            let spinSpeed = 20;
            let starScale = 1.05;
            if (age < 310) {
              const t = easeOutQuint((age - 100) / 210);
              cur = quadPt(from, arcCtrl, hoverPt, t);
              const tailT = Math.max(0, t - 0.58);
              const pts: Point[] = [];
              for (let i = 0; i <= 22; i++) pts.push(quadPt(from, arcCtrl, hoverPt, tailT + ((t - tailT) * i) / 22));
              drawRazorSlashArc(c, pts, 7.6, 'rgba(56, 158, 238, 0.88)', 'rgba(168, 232, 255, 0.96)', 0.96, '#ffffff');
            } else if (age < 410) {
              cur = hoverPt;
              spinSpeed = 36;
              const hp = (age - 310) / 100;
              const shrink = 1 - easeInExpo(hp);
              starScale = 1.28 - hp * 0.36;
              drawWaterRipple(c, hoverPt.x, hoverPt.y, 10 + shrink * 54, 10 + shrink * 54, 'rgba(92, 194, 255, 0.95)', 0.35 + hp * 0.65, 1.8, '#ffffff');
              drawCrispStar4(c, hoverPt.x, hoverPt.y, 18 + hp * 24, hp * 0.5, '#ffffff', 'rgba(116, 212, 255, 0.92)', 0.98, 1.8);
            } else {
              const dt = easeInExpo((age - 410) / 75);
              cur = { x: to.x, y: hoverPt.y + (to.y - hoverPt.y) * dt };
              const vPts: Point[] = [];
              for (let i = 0; i <= 14; i++) vPts.push({ x: to.x, y: hoverPt.y + ((cur.y - hoverPt.y) * i) / 14 });
              drawRazorSlashArc(c, vPts, 9.5, 'rgba(64, 174, 248, 0.92)', 'rgba(196, 240, 255, 0.98)', 1, '#ffffff');
              starScale = 1.32;
            }
            drawSpinningFrostStar(c, cur.x, cur.y, (age * spinSpeed) / 1000, starScale, 1);

            if (age - lastTrail > 16 && age < 480) {
              lastTrail = age;
              spawn({
                kind: 'ice',
                x: cur.x + (Math.random() - 0.5) * 18,
                y: cur.y + (Math.random() - 0.5) * 18,
                vx: (Math.random() - 0.5) * 65,
                vy: (Math.random() - 0.5) * 44,
                size: 4.5 + Math.random() * 5.2,
                rot: Math.random() * Math.PI * 2,
                vr: (Math.random() - 0.5) * 10,
                life: 0.38 + Math.random() * 0.24,
                age: 0,
                drag: 0.93,
              });
            }
          }
          if (age >= 485 && age < 530) {
            drawRestrainedFlare(c, to.x, to.y, 210, 22, '#ffffff', 'rgba(92, 194, 255, 0.94)', 1);
            drawCrispStar4(c, to.x, to.y, 76, 0, '#ffffff', 'rgba(130, 218, 255, 0.95)', 1, 2.2);
          }
          if (age >= 525) {
            const ip = Math.min(1, (age - 525) / 1120);
            const ex = easeOutQuint(ip);
            const fade = Math.pow(1 - ip, 1.42);
            const starFlash = Math.pow(1 - Math.min(1, ip / 0.38), 1.75);
            drawGroundResidue(c, to.x, to.y + 14, 195, 66, true, Math.pow(1 - ip, 1.35));
            drawWaterRipple(c, to.x, to.y + 14, 34 + ex * 238, 12 + ex * 78, 'rgba(64, 178, 250, 0.96)', fade, 2.1, '#ffffff');
            drawWaterRipple(c, to.x, to.y + 14, 20 + ex * 168, 8 + ex * 56, 'rgba(112, 208, 255, 0.84)', fade * 0.9, 1.5, '#eefaff');
            if (ip < 0.44) {
              const mp = ip / 0.44;
              drawWaterRipple(c, to.x, to.y + 6, 44 + easeOutQuint(mp) * 168, 18 + easeOutQuint(mp) * 60, 'rgba(148, 224, 255, 0.96)', Math.pow(1 - mp, 1.45), 2.8 * (1 - mp) + 0.8, '#ffffff');
            }
            if (starFlash > 0.02) {
              drawRestrainedFlare(c, to.x, to.y, 205 + ex * 125, 10 + starFlash * 14, '#ffffff', 'rgba(72, 178, 248, 0.86)', starFlash);
              drawCrispStar4(c, to.x, to.y, 72 * starFlash + 14, 0, '#ffffff', 'rgba(130, 216, 255, 0.88)', starFlash, 2.15);
            }
          }
        },
      });
      ensureLoop();

      schedule(() => {
        triggerPileShake();
        pulseLatestCards('fyc-card-crush-a', 520);
        for (let i = 0; i < 24; i++) {
          const ang = (Math.PI * 2 * i) / 24 + (Math.random() - 0.5) * 0.14;
          const spd = 215 + Math.random() * 195;
          spawn({
            kind: 'ice',
            x: to.x + Math.cos(ang) * 20,
            y: to.y + Math.sin(ang) * 8,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd * 0.44 - 24,
            ay: 68,
            size: 5.5 + Math.random() * 5.2,
            rot: ang,
            vr: (Math.random() - 0.5) * 9,
            life: 0.58 + Math.random() * 0.3,
            age: 0,
            drag: 0.9,
          });
        }
        for (let i = 0; i < 22; i++) {
          schedule(() => {
            spawn({
              kind: 'rain-thread',
              x: to.x - 185 + Math.random() * 370,
              y: to.y - 120 - Math.random() * 68,
              vx: 0,
              vy: 350 + Math.random() * 190,
              size: 1.15 + Math.random() * 0.65,
              len: 42 + Math.random() * 32,
              life: 0.44 + Math.random() * 0.24,
              age: 0,
              drag: 0.99,
              maxAlpha: 0.92,
            });
          }, i * 18);
        }
      }, 530);
    } else if (vfxEvent.skill === 'big-play' && vfxEvent.form === 'A') {
      // ── [出大牌 · 形态 A] 星潮碎月（常规）/ 永夜星陨（炸弹·王炸史诗） ──
      const isEpic = vfxEvent.intensity === 'epic';
      const now0 = performance.now();
      const dur = isEpic ? 1480 : 1120;

      if (isEpic) {
        triggerPileShake();
        pulseLatestCards('fyc-card-crush-a', 520);
      } else {
        pulseLatestCards('fyc-card-lock-a', 460);
      }

      activeEffectsRef.current.push({
        start: now0,
        dur,
        draw: (c, p) => {
          const expand = easeOutQuint(Math.max(0, Math.min(1, p * 1.35)));
          const fade = Math.max(0, 1 - Math.max(0, p - 0.25) / 0.75);

          drawGroundResidue(c, to.x, to.y + 8, isEpic ? 240 : 170, isEpic ? 92 : 66, true, fade * (isEpic ? 0.85 : 0.62));

          const rippleCount = isEpic ? 3 : 2;
          for (let k = 0; k < rippleCount; k++) {
            const rp = Math.max(0, Math.min(1, (p - k * 0.08) * 1.45));
            if (rp <= 0) continue;
            const rEase = easeOutCubic(rp);
            const rx = (isEpic ? 62 : 48) + rEase * (isEpic ? 230 - k * 34 : 155 - k * 28);
            const ry = rx * 0.38;
            drawWaterRipple(
              c,
              to.x,
              to.y + 10,
              rx,
              ry,
              k === 0 ? 'rgba(130, 214, 255, 0.94)' : 'rgba(78, 168, 222, 0.78)',
              (1 - rp) * (isEpic ? 0.95 : 0.76),
              k === 0 ? 2.4 : 1.5,
              '#ffffff',
            );
          }

          if (expand > 0.01) {
            c.save();
            c.globalCompositeOperation = 'lighter';
            c.translate(to.x, to.y);
            c.globalAlpha = fade * (isEpic ? 0.9 : 0.74);
            c.rotate(p * 1.6);
            c.strokeStyle = 'rgba(148, 224, 255, 0.86)';
            c.lineWidth = isEpic ? 1.8 : 1.35;
            c.setLineDash([42, 14, 10, 12]);
            c.beginPath();
            c.ellipse(0, 0, (isEpic ? 158 : 116) * expand, (isEpic ? 60 : 44) * expand, 0, 0, Math.PI * 2);
            c.stroke();
            if (isEpic) {
              c.rotate(-p * 3.1);
              c.strokeStyle = 'rgba(232, 248, 255, 0.92)';
              c.lineWidth = 1.2;
              c.setLineDash([24, 10]);
              c.beginPath();
              c.ellipse(0, 0, 104 * expand, 40 * expand, 0, 0, Math.PI * 2);
              c.stroke();
            }
            c.restore();
          }

          if (p < 0.62) {
            const fp = p / 0.62;
            const fa = Math.sin(fp * Math.PI);
            drawCrispStar4(
              c,
              to.x,
              to.y - 2,
              (isEpic ? 62 : 42) * (0.65 + 0.55 * easeOutCubic(fp)),
              0,
              '#ffffff',
              'rgba(104, 198, 252, 0.94)',
              fa * (isEpic ? 0.98 : 0.82),
              isEpic ? 4.4 : 3.2,
            );
            drawRestrainedFlare(
              c,
              to.x,
              to.y - 2,
              (isEpic ? 240 : 155) * easeOutCubic(fp),
              isEpic ? 18 : 12,
              '#ffffff',
              'rgba(78, 168, 222, 0.78)',
              fa * 0.72,
            );
          }
        },
      });

      const iceCount = isEpic ? 24 : 14;
      for (let i = 0; i < iceCount; i++) {
        const ang = (Math.PI * 2 * i) / iceCount + (Math.random() - 0.5) * 0.25;
        const spd = (isEpic ? 185 : 125) + Math.random() * (isEpic ? 230 : 140);
        spawn({
          kind: i % 3 === 0 ? 'star4' : 'ice',
          x: to.x,
          y: to.y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd * 0.48 - (isEpic ? 44 : 24),
          ay: 26,
          size: (isEpic ? 7.5 : 5.4) + Math.random() * 5.2,
          rot: ang,
          vr: (Math.random() - 0.5) * 6.5,
          core: '#ffffff',
          glow: 'rgba(116, 204, 252, 0.92)',
          life: (isEpic ? 0.85 : 0.64) + Math.random() * 0.34,
          age: 0,
          drag: 0.9,
        });
      }
      const rainCount = isEpic ? 18 : 10;
      for (let i = 0; i < rainCount; i++) {
        spawn({
          kind: 'rain-thread',
          x: to.x + (Math.random() - 0.5) * (isEpic ? 340 : 230),
          y: to.y - 120 - Math.random() * 140,
          vx: 0,
          vy: 380 + Math.random() * 240,
          size: isEpic ? 1.45 : 1.1,
          len: (isEpic ? 52 : 34) + Math.random() * 28,
          life: 0.62 + Math.random() * 0.28,
          age: 0,
          drag: 0.99,
          maxAlpha: isEpic ? 0.92 : 0.76,
        });
      }
      ensureLoop();
    } else if (vfxEvent.skill === 'big-play' && vfxEvent.form === 'B') {
      // ── [出大牌 · 形态 B] 霜风掠枫（常规）/ 绯枫焚秋（炸弹·王炸史诗） ──
      const isEpic = vfxEvent.intensity === 'epic';
      const now0 = performance.now();
      const dur = isEpic ? 1500 : 1140;

      if (isEpic) {
        triggerPileShake();
        pulseLatestCards('fyc-card-crush-b', 520);
      } else {
        pulseLatestCards('fyc-card-lock-b', 460);
      }

      const spanX = isEpic ? 220 : 152;
      const spanY = isEpic ? 92 : 66;
      const buildArc = (flip: number, p: number) => {
        const head = easeOutQuint(Math.min(1, p * 2.1));
        const tail = Math.max(0, head - 0.72);
        const pts: Point[] = [];
        for (let i = 0; i <= 20; i++) {
          const u = tail + (head - tail) * (i / 20);
          pts.push(
            quadPt(
              { x: to.x + spanX * flip, y: to.y + spanY * 0.78 },
              { x: to.x - spanX * 0.08 * flip, y: to.y - spanY * 0.95 },
              { x: to.x - spanX * flip, y: to.y - spanY * 0.55 },
              u,
            ),
          );
        }
        return pts;
      };

      activeEffectsRef.current.push({
        start: now0,
        dur,
        draw: (c, p) => {
          const fade = Math.max(0, 1 - Math.max(0, p - 0.24) / 0.76);
          drawGroundResidue(c, to.x, to.y + 8, isEpic ? 245 : 175, isEpic ? 94 : 68, false, fade * (isEpic ? 0.88 : 0.64));

          if (p < 0.7) {
            const sp = p / 0.7;
            const alpha = Math.sin(sp * Math.PI) * (isEpic ? 1 : 0.88);
            drawRazorSlashArc(c, buildArc(1, sp), isEpic ? 26 : 16, '#c42c34', '#f2b866', alpha, '#fff6e0');
            if (isEpic) {
              drawRazorSlashArc(c, buildArc(-1, Math.min(1, sp * 1.08)), 22, '#9e2a2b', '#e9c46a', alpha * 0.92, '#ffffff');
            }
          }

          if (isEpic && p > 0.08 && p < 0.78) {
            const cp = (p - 0.08) / 0.7;
            drawCrackOverlay(c, to.x, to.y + 6, Math.sin(cp * Math.PI) * 0.92);
          }

          const rp = Math.max(0, Math.min(1, p * 1.45));
          drawWaterRipple(
            c,
            to.x,
            to.y + 10,
            (isEpic ? 58 : 44) + easeOutCubic(rp) * (isEpic ? 215 : 145),
            ((isEpic ? 58 : 44) + easeOutCubic(rp) * (isEpic ? 215 : 145)) * 0.37,
            'rgba(233, 196, 106, 0.88)',
            (1 - rp) * (isEpic ? 0.88 : 0.68),
            isEpic ? 2.2 : 1.5,
            '#fff4dc',
          );

          if (p < 0.56) {
            const fp = p / 0.56;
            drawRestrainedFlare(
              c,
              to.x,
              to.y,
              (isEpic ? 210 : 138) * easeOutCubic(fp),
              isEpic ? 20 : 12,
              '#fff4dc',
              'rgba(214, 52, 54, 0.82)',
              Math.sin(fp * Math.PI) * 0.76,
              -0.28,
            );
          }
        },
      });

      const leafCount = isEpic ? 18 : 10;
      for (let i = 0; i < leafCount; i++) {
        const ang = (Math.PI * 2 * i) / leafCount + (Math.random() - 0.5) * 0.32;
        const spd = (isEpic ? 195 : 135) + Math.random() * (isEpic ? 225 : 145);
        spawn({
          kind: 'maple',
          x: to.x + Math.cos(ang) * 14,
          y: to.y + Math.sin(ang) * 8,
          vx: Math.cos(ang) * spd - 36,
          vy: Math.sin(ang) * spd * 0.5 - 38,
          ax: -10,
          ay: 34,
          size: (isEpic ? 0.78 : 0.64) + Math.random() * 0.4,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 7.2,
          tilt: Math.random() * Math.PI * 2,
          vtilt: 5.2,
          tiltY: Math.random() * Math.PI * 2,
          vtiltY: 3.6,
          tone: i % 3 === 0 ? 'frost' : 'dark',
          burning: isEpic ? i < 10 : i < 4,
          life: (isEpic ? 1.05 : 0.82) + Math.random() * 0.42,
          age: 0,
          drag: 0.9,
          maxAlpha: 0.94,
        });
      }
      const sparkCount = isEpic ? 34 : 18;
      for (let i = 0; i < sparkCount; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (isEpic ? 185 : 125) + Math.random() * (isEpic ? 280 : 175);
        spawn({
          kind: 'spark',
          x: to.x,
          y: to.y,
          vx: Math.cos(ang) * spd - 24,
          vy: Math.sin(ang) * spd * 0.52 - 44,
          ay: -14,
          size: (isEpic ? 1.65 : 1.25) + Math.random() * 1.15,
          tail: 0.052,
          core: '#fff4e0',
          glow: 'rgba(246, 148, 68, 0.95)',
          life: (isEpic ? 0.64 : 0.48) + Math.random() * 0.34,
          age: 0,
          drag: 0.89,
        });
      }
      ensureLoop();
    } else {
      // ── 4. [狂吠 · 切入形态 B] 霜天风斩 ──
      const p0 = { x: from.x, y: from.y + 18 };
      const c1 = { x: from.x - 116, y: (from.y + to.y) / 2 + 48 };
      const c2 = { x: to.x + 96, y: to.y + 56 };
      const impact = { x: to.x, y: to.y + 4 };
      const slashStart = { x: to.x + 214, y: to.y + 84 };
      const slashCtrl = { x: to.x + 32, y: to.y - 72 };
      const slashEnd = { x: to.x - 212, y: to.y - 74 };
      let lastTrail = 0;

      activeEffectsRef.current.push({
        start: performance.now(),
        dur: 1720,
        draw(c, _p, age) {
          if (age < 105) {
            const cp = age / 105;
            drawSmokeWisp(c, p0.x, p0.y, 44 * (1 - cp * 0.55), 'rgba(255, 240, 200, 0.52)', 'rgba(214, 46, 52, 0.42)', 1 - cp * 0.2, 'lighter');
          }
          if (age >= 100 && age < 1300) {
            const headT = age < 335 ? easeOutQuint((age - 100) / 235) : 1;
            const scarFade = age < 380 ? 1 : Math.pow(1 - (age - 380) / 920, 1.48);
            if (headT > 0.03 && scarFade > 0.01) {
              const scarPts: Point[] = [];
              for (let i = 0; i <= 26; i++) scarPts.push(cubicPt(p0, c1, c2, impact, (headT * i) / 26));
              drawRazorSlashArc(c, scarPts, 5.4 * scarFade + 1.4, 'rgba(216, 40, 48, 0.84)', 'rgba(248, 198, 108, 0.92)', scarFade * 0.92, '#fff4e0');
            }
            if (age < 340) {
              const tailT = Math.max(0, headT - 0.5);
              const pts: Point[] = [];
              for (let i = 0; i <= 20; i++) pts.push(cubicPt(p0, c1, c2, impact, tailT + ((headT - tailT) * i) / 20));
              drawRazorSlashArc(c, pts, 9.2, 'rgba(218, 42, 50, 0.92)', 'rgba(252, 204, 118, 0.98)', 1, '#fff4e0');
              const cur = pts[pts.length - 1]!;
              const prev = pts[pts.length - 2]!;
              const ang = Math.atan2(cur.y - prev.y, cur.x - prev.x);
              drawEmberBlade(c, cur.x, cur.y, ang, 1.05 + headT * 0.3, 1);

              if (age - lastTrail > 16) {
                lastTrail = age;
                spawn({
                  kind: 'spark',
                  x: cur.x + (Math.random() - 0.5) * 14,
                  y: cur.y + (Math.random() - 0.5) * 14,
                  vx: -Math.cos(ang) * (95 + Math.random() * 125) + (Math.random() - 0.5) * 75,
                  vy: -Math.sin(ang) * (70 + Math.random() * 90) - 32,
                  size: 1.5 + Math.random() * 1.1,
                  tail: 0.048,
                  core: '#fff4e0',
                  glow: 'rgba(248, 162, 74, 0.94)',
                  life: 0.44 + Math.random() * 0.26,
                  age: 0,
                  drag: 0.92,
                });
              }
            }
          }
          if (age >= 335 && age < 380) {
            drawCrackOverlay(c, to.x, to.y, 1);
            drawRestrainedFlare(c, to.x, to.y, 215, 22, '#fff4e0', 'rgba(218, 44, 50, 0.92)', 1, 0.34);
          } else if (age >= 380 && age < 560) {
            drawCrackOverlay(c, to.x, to.y, Math.pow(1 - (age - 380) / 180, 1.4));
          }
          if (age >= 380) {
            const gp = Math.min(1, (age - 380) / 1020);
            drawGroundResidue(c, to.x, to.y + 16, 198, 66, false, Math.pow(1 - gp, 1.4));
            if (age < 1040) {
              const sp = (age - 380) / 660;
              const headT = easeOutQuint(Math.min(1, sp * 2.2));
              const tailT = easeInExpo(Math.max(0, (sp - 0.14) / 0.86));
              const slashFade = Math.pow(1 - sp, 1.32);
              if (headT > tailT + 0.02) {
                const pts: Point[] = [];
                for (let i = 0; i <= 28; i++) {
                  pts.push(quadPt(slashStart, slashCtrl, slashEnd, Math.max(0, Math.min(1, tailT + ((headT - tailT) * i) / 28))));
                }
                drawRazorSlashArc(c, pts, 24 * slashFade + 3.5, 'rgba(216, 32, 42, 0.96)', 'rgba(255, 206, 118, 0.98)', slashFade, '#fff4e0');
                const subPts = pts.map((pt) => ({ x: pt.x + 8, y: pt.y + 14 }));
                drawRazorSlashArc(c, subPts, 7.5 * slashFade + 1.2, 'rgba(186, 28, 38, 0.78)', 'rgba(255, 226, 152, 0.92)', slashFade * 0.82, '#ffffff');
              }
              if (sp < 0.48) {
                const flash = Math.pow(1 - sp / 0.48, 1.7);
                drawRestrainedFlare(c, to.x, to.y, 215 + sp * 125, 12 + flash * 14, '#fff4e0', 'rgba(218, 42, 48, 0.85)', flash, 0.34);
                drawWaterRipple(c, to.x, to.y + 14, 38 + easeOutQuint(sp) * 210, 14 + easeOutQuint(sp) * 68, 'rgba(218, 46, 52, 0.88)', flash * 0.88, 1.8, '#fff4e0');
              }
            }
          }
        },
      });
      ensureLoop();

      schedule(() => {
        for (let i = 0; i < 18; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 110 + Math.random() * 195;
          spawn({
            kind: 'ash',
            x: to.x + (Math.random() - 0.5) * 72,
            y: to.y + (Math.random() - 0.5) * 48,
            vx: Math.cos(ang) * spd - 45,
            vy: Math.sin(ang) * spd * 0.55 - 38,
            ay: -14,
            size: 2.6 + Math.random() * 3.4,
            rot: Math.random() * 6,
            vr: (Math.random() - 0.5) * 9,
            color: i % 3 === 0 ? 'rgba(196, 42, 48, 0.90)' : 'rgba(28, 16, 18, 0.92)',
            life: 0.58 + Math.random() * 0.34,
            age: 0,
            drag: 0.91,
          });
        }
      }, 335);

      schedule(() => {
        triggerPileShake();
        pulseLatestCards('fyc-card-crush-b', 520);
        for (let i = 0; i < 14; i++) {
          const ang = (Math.PI * 2 * i) / 14 + (Math.random() - 0.5) * 0.32;
          const spd = 210 + Math.random() * 240;
          spawn({
            kind: 'maple',
            x: to.x + Math.cos(ang) * 16,
            y: to.y + Math.sin(ang) * 8,
            vx: Math.cos(ang) * spd - 52,
            vy: Math.sin(ang) * spd * 0.5 - 46,
            ax: -12,
            ay: 38,
            size: 0.76 + Math.random() * 0.42,
            rot: Math.random() * Math.PI * 2,
            vr: (Math.random() - 0.5) * 7.6,
            tilt: Math.random() * Math.PI * 2,
            vtilt: 5.4,
            tiltY: Math.random() * Math.PI * 2,
            vtiltY: 3.8,
            tone: i % 3 === 0 ? 'frost' : 'dark',
            burning: i < 8,
            life: 1.08 + Math.random() * 0.48,
            age: 0,
            drag: 0.89,
            maxAlpha: 0.96,
          });
        }
        for (let i = 0; i < 34; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 195 + Math.random() * 310;
          spawn({
            kind: 'spark',
            x: to.x,
            y: to.y,
            vx: Math.cos(ang) * spd - 36,
            vy: Math.sin(ang) * spd * 0.52 - 52,
            ay: -16,
            size: 1.6 + Math.random() * 1.3,
            tail: 0.055,
            core: '#fff4e0',
            glow: 'rgba(246, 148, 68, 0.96)',
            life: 0.62 + Math.random() * 0.4,
            age: 0,
            drag: 0.88,
          });
        }
      }, 380);
    }

    const curVfxId = vfxEvent.id;
    const clearDelay =
      vfxEvent.skill === 'big-play' ? (vfxEvent.intensity === 'epic' ? 1560 : 1220) : 1820;
    schedule(() => {
      clearFengYeCiVfx(curVfxId);
    }, clearDelay);

    return () => {
      clearAll();
    };
  }, [vfxEvent, myId, clearFengYeCiVfx]);

  const overlayPortal = (
    <>
      <div
        className={`fyc-spotlight-dim${spotlightState === 'active' ? ' is-active' : spotlightState === 'releasing' ? ' is-releasing' : ''}`}
        aria-hidden="true"
      />

      {morphFlash && (
        <div
          key={morphFlash.id}
          className={`fyc-morph-veil ${morphFlash.to === 'B' ? 'flash-to-b' : 'flash-to-a'}`}
          aria-hidden="true"
        />
      )}

      <canvas
        ref={vfxRef}
        className={`fyc-vfx-canvas${vfxActive ? ' is-active' : ''}`}
        aria-hidden="true"
      />
    </>
  );

  return (
    <>
      {showTableAmbient && (
        <div className={`fyc-table-ambient-layer is-form-${tableForm}${pondGlint ? ' is-pond-glint' : ''}`} aria-hidden="true">
          {/* 双实绘底图常驻预解码、仅用 GPU opacity 淡入淡出切换，彻底消除切形态时的图片重解码白闪 */}
          <div className="fyc-bg-scene is-a" />
          <div className="fyc-bg-scene is-b" />
          {tableForm === 'A' ? (
            <div className="fyc-css-stars">
              {AMBIENT_STARS.map((st, idx) => (
                <span
                  key={idx}
                  className={`fyc-css-star is-${st.kind}`}
                  style={
                    {
                      left: `${st.left}%`,
                      height: `${st.h}px`,
                      animationDuration: `${st.dur}s`,
                      animationDelay: `${st.delay}s`,
                    } as AmbientVars
                  }
                />
              ))}
            </div>
          ) : (
            <>
              <div className="fyc-silk-weave" />
              {/* 中式高定织锦桌布内框与四角回纹 + 中央同心出牌区暗纹（赋予水墨秋枫实绘以真实牌桌桌布感） */}
              <svg className="fyc-playmat-frame" viewBox="0 0 1600 900" preserveAspectRatio="none" aria-hidden="true">
                <rect x="20" y="18" width="1560" height="864" rx="14" fill="none" stroke="#9e7b56" strokeOpacity="0.34" strokeWidth="1.2" />
                <rect x="28" y="26" width="1544" height="848" rx="10" fill="none" stroke="#c49a62" strokeOpacity="0.26" strokeWidth="0.8" />
                {/* 四角极简中式回纹角饰 */}
                <g fill="none" stroke="#9a724a" strokeOpacity="0.44" strokeWidth="1.15" strokeLinecap="square">
                  <path d="M 36,68 L 36,36 L 68,36 M 44,58 L 44,44 L 58,44" />
                  <path d="M 1564,68 L 1564,36 L 1532,36 M 1556,58 L 1556,44 L 1542,44" />
                  <path d="M 36,832 L 36,864 L 68,864 M 44,842 L 44,856 L 58,856" />
                  <path d="M 1564,832 L 1564,864 L 1532,864 M 1556,842 L 1556,856 L 1542,856" />
                </g>
              </svg>
              <svg className="fyc-playmat-medallion" viewBox="0 0 600 600" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
                <g fill="none" stroke="#a67c52" strokeLinecap="round">
                  <circle cx="300" cy="300" r="218" strokeOpacity="0.18" strokeWidth="1.05" strokeDasharray="36 12 8 12" />
                  <circle cx="300" cy="300" r="196" strokeOpacity="0.13" strokeWidth="0.85" />
                  <circle cx="300" cy="300" r="154" strokeOpacity="0.10" strokeWidth="0.75" strokeDasharray="18 10" />
                  <path d="M 300,72 L 300,90 M 300,510 L 300,528 M 72,300 L 90,300 M 510,300 L 528,300" strokeOpacity="0.26" strokeWidth="1.1" />
                </g>
                <g fill="#b86446" fillOpacity="0.22">
                  <polygon points="300,94 304,100 300,106 296,100" />
                  <polygon points="300,494 304,500 300,506 296,500" />
                  <polygon points="94,300 100,296 106,300 100,304" />
                  <polygon points="494,300 500,296 506,300 500,304" />
                </g>
              </svg>
              <div className="fyc-css-maples">
                {AMBIENT_MAPLES.map((lf, idx) => (
                  <span
                    key={idx}
                    className="fyc-css-maple"
                    style={
                      {
                        left: `${lf.left}%`,
                        '--drift': lf.drift,
                        '--sc': String(lf.sc),
                        animationDuration: `${lf.dur}s`,
                        animationDelay: `${lf.delay}s`,
                      } as AmbientVars
                    }
                  >
                    <svg viewBox="-20 -26 40 42" width="46" height="46">
                      <path
                        d={MAPLE_BEZIER}
                        fill={lf.dark ? '#bc4438' : '#d27c44'}
                        stroke="rgba(102, 46, 34, 0.38)"
                        strokeWidth="0.65"
                      />
                      {/* 极细中式淡墨叶脉 */}
                      <path
                        d="M 0,10 L 0,-18 M 0,-2 L 10,-12 M 0,-2 L -10,-12 M 0,1 L 12,-4 M 0,1 L -12,-4"
                        fill="none"
                        stroke="rgba(255, 244, 224, 0.46)"
                        strokeWidth="0.55"
                        strokeLinecap="round"
                      />
                    </svg>
                  </span>
                ))}
              </div>
              <div className="fyc-css-embers">
                {AMBIENT_EMBERS.map((em, idx) => (
                  <span
                    key={idx}
                    className="fyc-css-ember"
                    style={{
                      left: `${em.left}%`,
                      width: `${em.sz}px`,
                      height: `${em.sz}px`,
                      animationDuration: `${em.dur}s`,
                      animationDelay: `${em.delay}s`,
                    }}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {typeof document !== 'undefined' ? createPortal(overlayPortal, document.body) : overlayPortal}
    </>
  );
}
