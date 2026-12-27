// 巨渊（Honesty）《牧云谣》（羊年限定）局内专属桌布氛围（B3 摊开的童话书绘本）与 Canvas 2D 技能特效层。
// 严格 pointer-events: none；分层混合渲染（实体插画主体 source-over 清晰不爆白，局部外晕/星芒/棱镜扫光克制 lighter）；
// 连续触发技能时自动清理旧定时器与 Canvas 实例，防止残影叠加。
import { type CSSProperties, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { rankLabel, type CardRank } from '@gdys/shared';
import { useStore } from '../store';

type AmbientVars = CSSProperties & Record<`--${string}`, string>;

export type MuYunYaoVfxKind =
  | 'seal'
  | 'accept'
  | 'challenge-fail'
  | 'challenge-success'
  | 'jin-sheng-seal'
  | 'big-play';

export interface MuYunYaoVfxPayload {
  id: number;
  kind: MuYunYaoVfxKind;
  actorId: string;
  declaredRank?: number;
  targetIds?: string[];
  intensity?: 'normal' | 'epic';
}

interface Props {
  /** 是否展示《牧云谣》专属立体童话书牌桌氛围 */
  showTableAmbient: boolean;
  /** 【晋升】常驻激活态（巨渊手牌 ≥ 7 张）：童话结界边框 + 晴窗棱镜光束 + 3 只云朵小羊光影环桌静静巡游 */
  jinShengActive: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface Particle {
  type: 'note' | 'star' | 'shard' | 'petal' | 'page' | 'wool';
  x: number;
  y: number;
  vx: number;
  vy: number;
  ay: number;
  size: number;
  rot: number;
  vr: number;
  life: number;
  age: number;
  color: string;
  doubleNote?: boolean;
}

interface PatrolTrailDot {
  x: number;
  y: number;
  life: number;
  color: string;
}

const AMBIENT_DUSTS = [
  { left: 60, top: 16, dur: 9.4, delay: -1.2, sz: 5, prism: true },
  { left: 74, top: 24, dur: 11.2, delay: -4.6, sz: 6.5, prism: true },
  { left: 84, top: 34, dur: 8.8, delay: -2.8, sz: 4.5, prism: false },
  { left: 66, top: 44, dur: 12.2, delay: -6.8, sz: 6, prism: true },
  { left: 54, top: 28, dur: 10.6, delay: -3.5, sz: 4, prism: false },
  { left: 82, top: 62, dur: 11.6, delay: -5.4, sz: 5.5, prism: true },
];

const PRISM_COLORS = ['#f2a79e', '#e6c280', '#8dd8e2', '#b99af5', '#fdf8f2'];

function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamp01(t) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

function quadPt(p0: Point, p1: Point, p2: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  };
}

function getSeatAnchor(playerId: string, myId: string, w: number, h: number): Point {
  if (playerId === myId) {
    const el = document.querySelector<HTMLElement>('.my-bar-avatar-btn, .my-bar-avatar, .hand');
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 8 && r.height > 8) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
    return { x: w * 0.5, y: h * 0.86 };
  }
  const seatEl = document.querySelector<HTMLElement>(
    `[data-seat-id="${playerId}"] .seat-avatar, [data-seat-id="${playerId}"]`,
  );
  if (seatEl) {
    const r = seatEl.getBoundingClientRect();
    if (r.width > 8 && r.height > 8) {
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
  }
  return { x: w * 0.5, y: h * 0.16 };
}

function getTableCenter(w: number, h: number): Point {
  const latestItem = document.querySelector<HTMLElement>('[data-table-pile="1"] .table-pile-item-latest');
  const pile = latestItem ?? document.querySelector<HTMLElement>('[data-table-pile="1"]');
  const tableEl = document.querySelector<HTMLElement>('.game-table');
  const tr = tableEl?.getBoundingClientRect();
  const fallback: Point =
    tr && tr.width > 40 && tr.height > 40
      ? { x: tr.left + tr.width * 0.5, y: tr.top + tr.height * 0.52 }
      : { x: w * 0.5, y: h * 0.48 };
  if (!pile) return fallback;
  const r = pile.getBoundingClientRect();
  if (r.width < 12 || r.height < 12) return fallback;
  const minX = tr ? tr.left + tr.width * 0.18 : w * 0.24;
  const maxX = tr ? tr.right - tr.width * 0.18 : w * 0.76;
  const minY = tr ? tr.top + tr.height * 0.2 : h * 0.24;
  const maxY = tr ? tr.bottom - tr.height * 0.18 : h * 0.68;
  return {
    x: Math.max(minX, Math.min(maxX, r.left + r.width / 2)),
    y: Math.max(minY, Math.min(maxY, r.top + r.height * 0.46)),
  };
}

/** 局部克制柔光（仅在 lighter 模式下调用，绝不过曝） */
function drawSoftHalo(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  a: number,
) {
  if (r <= 0.6 || a <= 0.005) return;
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.globalAlpha = clamp01(a * 0.44);
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, '#fff9ee');
  g.addColorStop(0.4, color);
  g.addColorStop(1, 'rgba(230, 194, 128, 0)');
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

function drawStar4(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  a: number,
  rot = 0,
) {
  if (r <= 0.5 || a <= 0.01) return;
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.translate(x, y);
  c.rotate(rot);
  c.globalAlpha = clamp01(a * 0.72);
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, -r);
  c.quadraticCurveTo(r * 0.16, -r * 0.16, r, 0);
  c.quadraticCurveTo(r * 0.16, r * 0.16, 0, r);
  c.quadraticCurveTo(-r * 0.16, r * 0.16, -r, 0);
  c.quadraticCurveTo(-r * 0.16, -r * 0.16, 0, -r);
  c.fill();
  c.fillStyle = '#fffdf9';
  const ir = r * 0.45;
  c.beginPath();
  c.moveTo(0, -ir);
  c.quadraticCurveTo(ir * 0.18, -ir * 0.18, ir, 0);
  c.quadraticCurveTo(ir * 0.18, ir * 0.18, 0, ir);
  c.quadraticCurveTo(-ir * 0.18, ir * 0.18, -ir, 0);
  c.quadraticCurveTo(-ir * 0.18, -ir * 0.18, 0, -ir);
  c.fill();
  c.restore();
}

/**
 * 软糯棉花糖四足云朵小羊（定稿版）：
 * - 无硬描边毛绒体积感 + 横向圆滚滚云朵身 + 豆豆眼 + 柔焦蜜桃腮红 + 大大粉内垂耳
 * - 动作与摇铃解耦：仅 moving=true（叼牌奔跑 / 晋升边缘巡游）时摆动四足；原地摇铃/坐镇时四足稳稳站立
 */
function drawCuteCloudSheep(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  opts: {
    alpha?: number;
    facing?: 1 | -1;
    crown?: boolean;
    headButt?: number;
    bellSwing?: number;
    carryingCard?: boolean;
    surprised?: boolean;
    bellRingP?: number;
    ethereal?: boolean;
    moving?: boolean;
    legPhase?: number;
  },
) {
  const {
    alpha = 1,
    facing = 1,
    crown = false,
    headButt = 0,
    bellSwing = 0,
    carryingCard = false,
    surprised = false,
    bellRingP = 0,
    ethereal = false,
    moving = false,
    legPhase = 0,
  } = opts;
  if (alpha <= 0.01) return;

  drawSoftHalo(c, x, y, 56 * scale, ethereal ? '#fff9ef' : '#f7d9b0', alpha * (ethereal ? 0.5 : 0.34));

  c.save();
  c.globalCompositeOperation = 'source-over';
  c.translate(x, y);
  c.scale(scale * facing, scale);
  c.globalAlpha = clamp01(alpha);
  c.shadowColor = 'rgba(42, 26, 18, 0.34)';
  c.shadowBlur = 13;
  c.shadowOffsetY = 5;

  const stride = moving ? Math.sin(legPhase) : 0;
  const stepDx = moving ? stride * 4.2 : 0;
  const stepRot = moving ? stride * 0.34 : 0;

  // 1. 四足短短嫩粉色小豆豆蹄
  const legs = [
    { x: -16 + stepDx, y: 15.5, rot: stepRot, back: true },
    { x: -8 - stepDx, y: 16.5, rot: -stepRot, back: false },
    { x: 3 + stepDx, y: 16.5, rot: stepRot, back: true },
    { x: 10 - stepDx, y: 15.5, rot: -stepRot, back: false },
  ];
  for (const lg of legs) {
    c.save();
    c.translate(lg.x, lg.y);
    c.rotate(lg.rot);
    const hg = c.createRadialGradient(-0.8, -1, 0.4, 0, 1, 5.2);
    hg.addColorStop(0, lg.back ? '#f5c2cc' : '#ffd8e0');
    hg.addColorStop(0.7, lg.back ? '#dfa0ae' : '#f2a6b5');
    hg.addColorStop(1, '#cf8092');
    c.fillStyle = hg;
    c.beginPath();
    c.ellipse(0, 2, 3.4, 5.4, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  // 2. 横向圆滚滚棉花糖云朵身子
  const bodyPuffs: [number, number, number][] = [
    [-20, 3, 8.8], [-14, -6, 10], [-3, -9, 11.2], [8, -6, 10.2],
    [13, 3, 9.6], [6, 11, 10], [-6, 12, 10.5], [-16, 10, 9.2],
  ];
  const bodyG = c.createRadialGradient(-6, -8, 3, -2, 6, 26);
  bodyG.addColorStop(0, '#ffffff');
  bodyG.addColorStop(0.64, ethereal ? 'rgba(255, 251, 246, 0.95)' : '#fffbf6');
  bodyG.addColorStop(0.88, '#f5e9e2');
  bodyG.addColorStop(1, '#e5d2ca');
  c.fillStyle = bodyG;
  c.beginPath();
  for (const [px, py, pr] of bodyPuffs) {
    c.moveTo(px + pr, py);
    c.arc(px, py, pr, 0, Math.PI * 2);
  }
  c.fill();
  c.shadowBlur = 0;
  c.shadowOffsetY = 0;

  // 蓬松圆棉球小尾巴
  const tailG = c.createRadialGradient(-26, -1, 1, -25, 2, 6.5);
  tailG.addColorStop(0, '#ffffff');
  tailG.addColorStop(1, '#ecdcd4');
  c.fillStyle = tailG;
  c.beginPath();
  c.arc(-25.5, 1.5, 5.4, 0, Math.PI * 2);
  c.fill();

  // 3. 软糯云朵小羊头
  c.save();
  c.translate(14.5, -6.5);
  c.rotate(headButt * 0.38);

  // 左右大大横向舒展的毛绒垂耳 + 嫩粉耳窝
  const earLift = surprised ? -0.62 : 0.16;
  for (const dir of [-1, 1] as const) {
    c.save();
    c.translate(dir * 12.2, -1);
    c.rotate(dir * earLift);
    const eg = c.createRadialGradient(dir * 2, -2, 1, dir * 5, 2, 12);
    eg.addColorStop(0, '#ffffff');
    eg.addColorStop(0.75, '#f8efe9');
    eg.addColorStop(1, '#e4d2ca');
    c.fillStyle = eg;
    c.beginPath();
    c.moveTo(0, -3.8);
    c.bezierCurveTo(dir * 7.5, -5.8, dir * 15, -0.8, dir * 12.5, 4.8);
    c.bezierCurveTo(dir * 10, 8, dir * 3.5, 6.8, 0, 3.4);
    c.closePath();
    c.fill();
    const ig = c.createRadialGradient(dir * 5, 2, 0.8, dir * 6, 2.5, 7);
    ig.addColorStop(0, '#ffb8c4');
    ig.addColorStop(0.7, '#f79eae');
    ig.addColorStop(1, 'rgba(247, 158, 174, 0.2)');
    c.fillStyle = ig;
    c.beginPath();
    c.moveTo(dir * 1.2, 0.4);
    c.bezierCurveTo(dir * 6, -1.2, dir * 11, 0.8, dir * 9.8, 4);
    c.bezierCurveTo(dir * 7.8, 6.2, dir * 3.2, 5.2, dir * 1.2, 2.6);
    c.closePath();
    c.fill();
    c.restore();
  }

  // 蓬松头毛云团
  const headPuffs: [number, number, number][] = [
    [-10, -4, 7.2], [-7.5, -11, 7.6], [0, -13.2, 8.6], [7.5, -10.8, 7.6],
    [10.8, -4.2, 7], [9.5, 3.2, 6.5], [-9.5, 3.2, 6.5],
  ];
  const woolG = c.createRadialGradient(-3, -11, 3, 0, 1, 20);
  woolG.addColorStop(0, '#ffffff');
  woolG.addColorStop(0.66, ethereal ? 'rgba(255, 252, 248, 0.96)' : '#fffcf8');
  woolG.addColorStop(1, '#e6d4cb');
  c.fillStyle = woolG;
  c.beginPath();
  for (const [px, py, pr] of headPuffs) {
    c.moveTo(px + pr, py);
    c.arc(px, py, pr, 0, Math.PI * 2);
  }
  c.fill();

  // 软糯圆脸蛋
  const faceG = c.createRadialGradient(0, -1, 1.5, 0.5, 2.5, 12.5);
  faceG.addColorStop(0, '#fffdfb');
  faceG.addColorStop(0.7, '#fff4ee');
  faceG.addColorStop(1, '#f6ded8');
  c.fillStyle = faceG;
  c.beginPath();
  c.ellipse(0.8, 1.2, 10.6, 9.6, 0, 0, Math.PI * 2);
  c.fill();

  // 额前小刘海绒毛
  c.fillStyle = '#ffffff';
  c.beginPath();
  c.arc(-4.2, -7.2, 3.6, 0, Math.PI * 2);
  c.arc(0.8, -8.2, 4.1, 0, Math.PI * 2);
  c.arc(5.6, -7, 3.5, 0, Math.PI * 2);
  c.fill();

  // 柔焦蜜桃粉双颊腮红
  for (const [bx, by] of [[-5.4, 4.2], [7.2, 4.2]] as const) {
    const bg = c.createRadialGradient(bx, by, 0.4, bx, by, 4.6);
    bg.addColorStop(0, 'rgba(255, 146, 162, 0.65)');
    bg.addColorStop(0.65, 'rgba(255, 168, 180, 0.28)');
    bg.addColorStop(1, 'rgba(255, 168, 180, 0)');
    c.fillStyle = bg;
    c.beginPath();
    c.arc(bx, by, 4.6, 0, Math.PI * 2);
    c.fill();
  }

  // 小巧克制「豆豆眼」+ 细微白色点高光
  for (const [ex, ey] of [[-3.6, 1.4], [5.8, 1.4]] as const) {
    const er = surprised ? 2.15 : 1.75;
    c.fillStyle = '#332018';
    c.beginPath();
    c.arc(ex, ey, er, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(ex - 0.55, ey - 0.55, 0.62, 0, Math.PI * 2);
    c.fill();
  }

  // 极小巧 ω 小嘴
  c.strokeStyle = '#9c6e62';
  c.lineWidth = 1.1;
  c.lineCap = 'round';
  if (surprised) {
    c.beginPath();
    c.arc(1.2, 4.0, 1.35, 0, Math.PI * 2);
    c.stroke();
  } else {
    c.beginPath();
    c.moveTo(-0.8, 3.2);
    c.quadraticCurveTo(0.2, 4.6, 1.2, 3.4);
    c.quadraticCurveTo(2.2, 4.6, 3.2, 3.2);
    c.stroke();
  }

  // 小巧奶油金卷角（仅顶角或金冠态点缀）
  if (headButt !== 0 || crown) {
    c.lineCap = 'round';
    for (const dir of [-1, 1] as const) {
      c.strokeStyle = '#d4a352';
      c.lineWidth = 2.8;
      c.beginPath();
      c.moveTo(dir * 6, -11.5);
      c.bezierCurveTo(dir * 11, -16.8, dir * 13.5, -10.8, dir * 9.2, -9.2);
      c.stroke();
      c.strokeStyle = '#fff3d4';
      c.lineWidth = 1.2;
      c.stroke();
    }
  }

  // 迷你巴洛克小金冠
  if (crown) {
    c.save();
    c.translate(0.5, -19.5);
    c.fillStyle = '#f6d686';
    c.strokeStyle = '#a8782c';
    c.lineWidth = 1.05;
    c.beginPath();
    c.moveTo(-6, 2.2);
    c.lineTo(-7.2, -4.2);
    c.lineTo(-3, -1);
    c.lineTo(0, -7.2);
    c.lineTo(3, -1);
    c.lineTo(7.2, -4.2);
    c.lineTo(6, 2.2);
    c.closePath();
    c.fill();
    c.stroke();
    c.fillStyle = '#e56878';
    c.beginPath();
    c.arc(0, -0.8, 1.5, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  // 叼住露馅迷你红桃小牌
  if (carryingCard) {
    c.save();
    c.translate(8.5, 6.2);
    c.rotate(-0.16);
    c.fillStyle = '#fdf8f2';
    c.strokeStyle = '#d95358';
    c.lineWidth = 1.35;
    c.beginPath();
    c.roundRect(-5.5, -8, 13, 18, 2.2);
    c.fill();
    c.stroke();
    c.fillStyle = '#d95358';
    c.font = '800 9px Georgia, serif';
    c.textAlign = 'center';
    c.fillText('♥', 1, 3.2);
    c.restore();
  }
  c.restore();

  // 4. 脖颈迷你草莓红蝴蝶结 + 圆润亮金小铃铛 + 声波涟漪
  c.save();
  c.translate(10.5, 5.5);
  c.fillStyle = '#e86874';
  c.beginPath();
  c.moveTo(0, 0);
  c.quadraticCurveTo(-5.2, -3.2, -5.6, 0);
  c.quadraticCurveTo(-5.2, 3.2, 0, 0);
  c.moveTo(0, 0);
  c.quadraticCurveTo(5.2, -3.2, 5.6, 0);
  c.quadraticCurveTo(5.2, 3.2, 0, 0);
  c.fill();
  c.rotate(Math.sin(bellSwing) * 0.55);
  const bellG = c.createRadialGradient(-0.8, 3, 0.4, 0, 3.8, 4.2);
  bellG.addColorStop(0, '#fff7dc');
  bellG.addColorStop(0.55, '#f2ca74');
  bellG.addColorStop(1, '#b8832c');
  c.fillStyle = bellG;
  c.beginPath();
  c.arc(0, 3.8, 3.5, 0, Math.PI * 2);
  c.fill();
  if (bellRingP > 0 && bellRingP < 1) {
    c.strokeStyle = '#f5d996';
    c.lineWidth = 1.6;
    c.globalAlpha = (1 - bellRingP) * 0.85;
    c.beginPath();
    c.arc(0, 3.8, 6.5 + bellRingP * 24, 0, Math.PI * 2);
    c.stroke();
  }
  c.restore();

  c.restore();
}

/** 一眼认出的立体心形草莓火漆印（5 瓣翠绿萼片 + 金色草莓籽 + 鎏金声明点数 / 晋升黄金草莓锁） */
function drawStrawberryWaxSeal(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  opts: { alpha?: number; golden?: boolean; label?: string },
) {
  const { alpha = 1, golden = false, label = '' } = opts;
  if (alpha <= 0.01 || r <= 1) return;
  drawSoftHalo(c, x, y, r * 2.1, golden ? '#e6c280' : '#d95358', alpha * 0.5);

  c.save();
  c.globalCompositeOperation = 'source-over';
  c.translate(x, y);
  c.globalAlpha = clamp01(alpha);
  c.shadowColor = 'rgba(24, 14, 10, 0.58)';
  c.shadowBlur = 12;
  c.shadowOffsetY = 5;

  // 有机熔蜡圆底座
  c.beginPath();
  for (let i = 0; i <= 72; i++) {
    const ang = (i / 72) * Math.PI * 2;
    const wobble = 1 + 0.07 * Math.sin(ang * 11 + 0.4) + 0.03 * Math.cos(ang * 5);
    const px = Math.cos(ang) * r * 1.12 * wobble;
    const py = Math.sin(ang) * r * 1.12 * wobble;
    if (i === 0) c.moveTo(px, py);
    else c.lineTo(px, py);
  }
  c.closePath();
  const baseG = c.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r * 1.2);
  if (golden) {
    baseG.addColorStop(0, '#fff4d2');
    baseG.addColorStop(0.5, '#d9a64c');
    baseG.addColorStop(1, '#754b14');
  } else {
    baseG.addColorStop(0, '#c23a42');
    baseG.addColorStop(0.55, '#8a1f26');
    baseG.addColorStop(1, '#4c0e13');
  }
  c.fillStyle = baseG;
  c.fill();
  c.shadowBlur = 0;
  c.shadowOffsetY = 0;
  c.strokeStyle = golden ? '#fff6dc' : '#e6c280';
  c.lineWidth = 1.5;
  c.stroke();

  // 正中饱满立体心形草莓浮雕
  c.save();
  c.translate(0, r * 0.08);
  const sr = r * 0.9;
  c.beginPath();
  c.moveTo(0, -sr * 0.72);
  c.bezierCurveTo(sr * 0.92, -sr * 0.82, sr * 1.04, sr * 0.15, 0, sr * 0.96);
  c.bezierCurveTo(-sr * 1.04, sr * 0.15, -sr * 0.92, -sr * 0.82, 0, -sr * 0.72);
  c.closePath();
  const berryG = c.createRadialGradient(-sr * 0.28, -sr * 0.26, sr * 0.06, 0, sr * 0.1, sr * 1.05);
  if (golden) {
    berryG.addColorStop(0, '#fff9e6');
    berryG.addColorStop(0.4, '#f0c870');
    berryG.addColorStop(1, '#a36e22');
  } else {
    berryG.addColorStop(0, '#ff9aa0');
    berryG.addColorStop(0.35, '#e0444d');
    berryG.addColorStop(0.8, '#b5222b');
    berryG.addColorStop(1, '#6d1218');
  }
  c.fillStyle = berryG;
  c.fill();
  c.strokeStyle = golden ? '#fff9e6' : '#f7cf92';
  c.lineWidth = 1.3;
  c.stroke();

  // 金色草莓籽
  c.fillStyle = golden ? '#7a4d12' : '#ffe4a8';
  const seeds: [number, number][] = [
    [-0.48, -0.22], [0.48, -0.22], [-0.56, 0.12], [0.56, 0.12],
    [-0.36, 0.44], [0.36, 0.44], [0, 0.66],
  ];
  for (const [sx, sy] of seeds) {
    c.beginPath();
    c.ellipse(sx * sr, sy * sr, sr * 0.055, sr * 0.09, sx * 0.35, 0, Math.PI * 2);
    c.fill();
  }

  // 顶部 5 瓣舒展翠绿草莓萼片 + 小卷茎
  c.save();
  c.translate(0, -sr * 0.72);
  c.fillStyle = golden ? '#9ec98d' : '#58a363';
  c.strokeStyle = golden ? '#486e39' : '#26522d';
  c.lineWidth = 1.1;
  const leaves: [number, number, number, number][] = [
    [-0.78, 0.12, -0.35, -0.22],
    [-0.45, 0.32, -0.18, -0.05],
    [0, 0.38, 0, -0.08],
    [0.45, 0.32, 0.18, -0.05],
    [0.78, 0.12, 0.35, -0.22],
  ];
  for (const [tx, ty, cx, cy] of leaves) {
    c.beginPath();
    c.moveTo(0, -2);
    c.quadraticCurveTo(cx * sr, cy * sr, tx * sr, ty * sr);
    c.quadraticCurveTo(cx * sr * 0.6, (ty + 0.12) * sr, 0, 2);
    c.closePath();
    c.fill();
    c.stroke();
  }
  c.strokeStyle = '#3b7a44';
  c.lineWidth = 2;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(0, -2);
  c.quadraticCurveTo(3, -10, 7, -11);
  c.stroke();
  c.restore();

  // 晋升：双螺旋羊角金冠
  if (golden) {
    c.strokeStyle = '#6e4714';
    c.lineWidth = 3.8;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-sr * 0.45, -sr * 0.75);
    c.bezierCurveTo(-sr * 1.15, -sr * 1.45, -sr * 1.28, -sr * 0.45, -sr * 0.75, -sr * 0.25);
    c.moveTo(sr * 0.45, -sr * 0.75);
    c.bezierCurveTo(sr * 1.15, -sr * 1.45, sr * 1.28, -sr * 0.45, sr * 0.75, -sr * 0.25);
    c.stroke();
    c.strokeStyle = '#fff3cf';
    c.lineWidth = 2.1;
    c.stroke();
  }

  if (label) {
    c.fillStyle = golden ? '#4f2f0a' : '#fff9ee';
    c.shadowColor = 'rgba(40, 10, 10, 0.65)';
    c.shadowBlur = 4;
    c.font = `800 ${Math.round(sr * 0.85)}px "Georgia", serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, 0, sr * 0.06);
    c.shadowBlur = 0;
  }
  c.restore();
  c.restore();
}

function drawBookCardHD(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  a: number,
  scaleX = 1,
) {
  if (a <= 0.01) return;
  drawSoftHalo(c, x, y, Math.max(w, h) * 0.75, '#e6c280', a * 0.4);
  c.save();
  c.globalCompositeOperation = 'source-over';
  c.translate(x, y);
  c.scale(scaleX, 1);
  c.globalAlpha = clamp01(a);
  c.shadowColor = 'rgba(22, 14, 10, 0.55)';
  c.shadowBlur = 14;
  c.shadowOffsetY = 6;
  const bg = c.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
  bg.addColorStop(0, '#443026');
  bg.addColorStop(1, '#261a15');
  c.fillStyle = bg;
  c.strokeStyle = '#e6c280';
  c.lineWidth = 1.9;
  c.beginPath();
  c.roundRect(-w / 2, -h / 2, w, h, 9);
  c.fill();
  c.stroke();
  c.shadowBlur = 0;
  c.shadowOffsetY = 0;
  c.strokeStyle = 'rgba(230, 194, 128, 0.58)';
  c.lineWidth = 0.9;
  c.setLineDash([3, 3]);
  c.strokeRect(-w / 2 + 6, -h / 2 + 6, w - 12, h - 12);
  c.setLineDash([]);
  c.restore();
}

function drawQuillHD(c: CanvasRenderingContext2D, x: number, y: number, angle: number, a: number) {
  if (a <= 0.01) return;
  drawSoftHalo(c, x, y, 16, '#e6c280', a * 0.55);
  c.save();
  c.globalCompositeOperation = 'source-over';
  c.translate(x, y);
  c.rotate(angle);
  c.globalAlpha = clamp01(a);
  c.shadowColor = 'rgba(24, 16, 12, 0.45)';
  c.shadowBlur = 8;
  c.shadowOffsetY = 3;
  const fg = c.createLinearGradient(0, 0, 58, -64);
  fg.addColorStop(0, '#fdf8f2');
  fg.addColorStop(0.5, '#f2dfc0');
  fg.addColorStop(1, '#c6a8ff');
  c.fillStyle = fg;
  c.strokeStyle = '#7c5b3e';
  c.lineWidth = 1.1;
  c.beginPath();
  c.moveTo(6, -6);
  c.bezierCurveTo(10, -28, 30, -54, 62, -68);
  c.bezierCurveTo(54, -46, 48, -32, 36, -24);
  c.lineTo(39, -31);
  c.lineTo(28, -19);
  c.bezierCurveTo(20, -11, 13, -7, 6, -6);
  c.closePath();
  c.fill();
  c.stroke();
  c.strokeStyle = '#8b633c';
  c.lineWidth = 1.4;
  c.beginPath();
  c.moveTo(-2, 2);
  c.quadraticCurveTo(24, -26, 58, -64);
  c.stroke();
  c.restore();
}

function drawLaceShieldHD(c: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number, a: number) {
  if (a <= 0.01) return;
  drawSoftHalo(c, x, y, r * 1.25, '#e6c280', a * 0.35);
  c.save();
  c.globalCompositeOperation = 'source-over';
  c.translate(x, y);
  c.rotate(rot);
  c.globalAlpha = clamp01(a * 0.85);
  c.strokeStyle = '#e6c280';
  c.lineWidth = 2;
  c.beginPath();
  c.arc(0, 0, r, 0, Math.PI * 2);
  c.stroke();
  c.strokeStyle = 'rgba(253, 248, 242, 0.72)';
  c.lineWidth = 1;
  c.setLineDash([4, 4]);
  c.beginPath();
  c.arc(0, 0, r * 0.86, 0, Math.PI * 2);
  c.stroke();
  c.setLineDash([]);
  c.strokeStyle = 'rgba(230, 194, 128, 0.55)';
  c.lineWidth = 1.1;
  for (let i = 0; i < 6; i++) {
    const ang = (i * Math.PI) / 3;
    c.beginPath();
    c.moveTo(Math.cos(ang) * r, Math.sin(ang) * r);
    c.lineTo(Math.cos(ang + (2 * Math.PI) / 3) * r, Math.sin(ang + (2 * Math.PI) / 3) * r);
    c.stroke();
  }
  c.restore();
}

function drawMusicNoteHD(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  sc: number,
  rot: number,
  a: number,
  doubleNote = false,
) {
  if (a <= 0.01) return;
  c.save();
  c.globalCompositeOperation = 'source-over';
  c.translate(x, y);
  c.rotate(rot);
  c.scale(sc, sc);
  c.globalAlpha = clamp01(a);
  c.shadowColor = 'rgba(28, 18, 12, 0.45)';
  c.shadowBlur = 6;
  c.fillStyle = '#f5d996';
  c.strokeStyle = '#7c531c';
  c.lineWidth = 1.2;
  c.beginPath();
  c.ellipse(0, 0, 5.2, 3.6, -0.35, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  c.strokeStyle = '#f5d996';
  c.lineWidth = 2.1;
  c.beginPath();
  c.moveTo(4.4, 0);
  c.lineTo(4.4, -16);
  if (doubleNote) {
    c.lineTo(16, -19);
    c.lineTo(16, -3);
    c.stroke();
    c.fillStyle = '#f5d996';
    c.strokeStyle = '#7c531c';
    c.lineWidth = 1.2;
    c.beginPath();
    c.ellipse(11.6, -3, 4.8, 3.4, -0.35, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  } else {
    c.quadraticCurveTo(13, -14, 12, -6);
    c.stroke();
  }
  c.restore();
}

function drawFairyButterfly(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  sc: number,
  flap: number,
  rot: number,
  a: number,
) {
  if (a <= 0.01) return;
  c.save();
  c.globalCompositeOperation = 'source-over';
  c.translate(x, y);
  c.rotate(rot);
  c.scale(sc, sc);
  c.globalAlpha = clamp01(a);
  const wf = 0.55 + 0.45 * Math.abs(Math.sin(flap));
  c.fillStyle = 'rgba(198, 168, 255, 0.88)';
  c.strokeStyle = '#fdf8f2';
  c.lineWidth = 1;
  for (const dir of [-1, 1] as const) {
    c.save();
    c.scale(dir * wf, 1);
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(10, -14, 22, -4, 11, 4);
    c.bezierCurveTo(17, 10, 8, 16, 0, 5);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  }
  c.restore();
}

function getPerimeterPos(t: number, w: number, h: number): { x: number; y: number; facing: 1 | -1 } {
  // 严格贴合中央牌桌区 .game-table 内缘巡游，完全避开右侧竖栏、左右对手座位与底部手牌区
  const tableEl = document.querySelector<HTMLElement>('.game-table');
  const tr = tableEl?.getBoundingClientRect();
  const hasRect = Boolean(tr && tr.width > 160 && tr.height > 120);
  const padX = 28;
  const padY = 26;
  const left = hasRect ? tr!.left + padX : w * 0.16;
  const right = hasRect ? tr!.right - padX : w * 0.76;
  const top = hasRect ? tr!.top + padY : h * 0.16;
  const bottom = hasRect ? tr!.bottom - padY : h * 0.7;
  const pw = Math.max(80, right - left);
  const ph = Math.max(60, bottom - top);
  const perim = 2 * (pw + ph);
  let d = (((t % 1) + 1) % 1) * perim;
  if (d < pw) return { x: left + d, y: top, facing: 1 };
  d -= pw;
  if (d < ph) return { x: right, y: top + d, facing: -1 };
  d -= ph;
  if (d < pw) return { x: right - d, y: bottom, facing: -1 };
  d -= pw;
  return { x: left, y: bottom - d, facing: 1 };
}

export default function MuYunYaoCanvas({ showTableAmbient, jinShengActive }: Props) {
  const myId = useStore((s) => s.myId);
  const vfx = useStore((s) => s.muYunYaoVfx);
  const clearVfx = useStore((s) => s.clearMuYunYaoVfx);

  const patrolCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const vfxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  // 【晋升】童话结界常驻：3 只萌版四足云朵小羊光影沿牌桌外缘静静巡游（仅激活时运行）
  useEffect(() => {
    const canvas = patrolCanvasRef.current;
    if (!showTableAmbient || !jinShengActive || !canvas) {
      if (canvas) {
        const c = canvas.getContext('2d');
        c?.clearRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const trails: PatrolTrailDot[][] = [[], [], []];
    let patrolRaf: number | null = null;

    const render = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 与巡游轨道 100% 对齐的【晋升】童话结界暖金蕾丝框（实时贴合 .game-table 矩形，绝不越过右侧竖栏与底栏）
      const tableEl = document.querySelector<HTMLElement>('.game-table');
      const tr = tableEl?.getBoundingClientRect();
      if (tr && tr.width > 160 && tr.height > 120) {
        const breath = 0.85 + 0.15 * Math.sin(now * 0.0022);
        const fx = tr.left + 8;
        const fy = tr.top + 8;
        const fw = tr.width - 16;
        const fh = tr.height - 16;
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowColor = `rgba(230, 194, 128, ${(0.52 * breath).toFixed(2)})`;
        ctx.shadowBlur = 18;
        ctx.strokeStyle = `rgba(246, 217, 154, ${(0.76 * breath).toFixed(2)})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(fx, fy, fw, fh, 18);
        ctx.stroke();
        ctx.shadowBlur = 0;
        // 内层奶油白蕾丝虚线框
        ctx.strokeStyle = `rgba(253, 248, 242, ${(0.46 * breath).toFixed(2)})`;
        ctx.lineWidth = 1.1;
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.roundRect(fx + 5, fy + 5, fw - 10, fh - 10, 14);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        // 四角柔和星芒
        for (const [cx, cy] of [
          [fx + 14, fy + 14],
          [fx + fw - 14, fy + 14],
          [fx + 14, fy + fh - 14],
          [fx + fw - 14, fy + fh - 14],
        ] as const) {
          drawStar4(ctx, cx, cy, 7.5 * breath, '#f6d99a', 0.82 * breath, now * 0.0006);
        }
      }

      const baseT = (now * 0.000034) % 1;
      for (let i = 0; i < 3; i++) {
        const t = (baseT + i / 3) % 1;
        const pt = getPerimeterPos(t, w, h);
        const hop = Math.abs(Math.sin(now * 0.0042 + i * 2.1)) * 4.5;
        const px = pt.x;
        const py = pt.y - hop;

        const trail = trails[i]!;
        if (Math.random() < 0.24) {
          trail.push({ x: px, y: py + 5, life: 1, color: PRISM_COLORS[i % PRISM_COLORS.length]! });
          if (trail.length > 12) trail.shift();
        }
        for (let j = trail.length - 1; j >= 0; j--) {
          const tr = trail[j]!;
          tr.life -= 0.024;
          if (tr.life <= 0) {
            trail.splice(j, 1);
            continue;
          }
          drawStar4(ctx, tr.x, tr.y, 3.8 * tr.life, tr.color, tr.life * 0.72, now * 0.002);
        }

        drawCuteCloudSheep(ctx, px, py, 0.64, {
          alpha: 0.86,
          facing: pt.facing,
          crown: i === 0,
          bellSwing: now * 0.005 + i,
          moving: true,
          legPhase: now * 0.006 + i * 2,
          ethereal: true,
        });
      }

      patrolRaf = requestAnimationFrame(render);
    };

    patrolRaf = requestAnimationFrame(render);
    return () => {
      if (patrolRaf !== null) cancelAnimationFrame(patrolRaf);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [showTableAmbient, jinShengActive]);

  // 5 套技能爆发特效
  useEffect(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const canvas = vfxCanvasRef.current;
    if (!vfx || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const center = getTableCenter(w, h);
    const actorAnchor = getSeatAnchor(vfx.actorId, myId, w, h);
    const targetAnchors = (vfx.targetIds ?? []).map((tid) => getSeatAnchor(tid, myId, w, h));
    if (vfx.kind === 'challenge-fail' && targetAnchors.length === 0) {
      targetAnchors.push({ x: w * 0.5, y: h * 0.16 });
    }
    const rankText =
      typeof vfx.declaredRank === 'number' ? rankLabel(vfx.declaredRank as CardRank) : '';

    if (vfx.kind === 'jin-sheng-seal' || (vfx.kind === 'big-play' && vfx.intensity === 'epic')) {
      const gameEl = document.querySelector<HTMLElement>('.game');
      if (gameEl) {
        gameEl.classList.remove('myy-jinsheng-shake');
        void gameEl.offsetWidth;
        gameEl.classList.add('myy-jinsheng-shake');
        window.setTimeout(() => gameEl.classList.remove('myy-jinsheng-shake'), 480);
      }
    }

    const durMs =
      vfx.kind === 'jin-sheng-seal'
        ? 2050
        : vfx.kind === 'big-play'
          ? vfx.intensity === 'epic'
            ? 1720
            : 1420
          : vfx.kind === 'accept'
            ? 1900
            : 1850;

    const particles: Particle[] = [];
    let burstDone = false;

    const spawn = (type: Particle['type'], origin: Point, count: number, minS: number, maxS: number) => {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
        const spd = minS + Math.random() * (maxS - minS);
        particles.push({
          type,
          x: origin.x + (Math.random() - 0.5) * 16,
          y: origin.y + (Math.random() - 0.5) * 16,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - (type === 'note' ? 54 : 0),
          ay: type === 'petal' || type === 'shard' || type === 'page' ? 66 : type === 'note' ? -22 : 8,
          size: type === 'wool' ? 14 + Math.random() * 14 : 5 + Math.random() * 6,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 4.6,
          life: 0.78 + Math.random() * 0.65,
          age: 0,
          color: type === 'petal' ? (i % 2 === 0 ? '#d95358' : '#fdf8f2') : PRISM_COLORS[i % PRISM_COLORS.length]!,
          doubleNote: i % 2 === 0,
        });
      }
    };

    const t0 = performance.now();
    let prevTs = t0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prevTs) / 1000);
      prevTs = now;
      const elapsed = now - t0;
      const p = clamp01(elapsed / durMs);
      ctx.clearRect(0, 0, w, h);
      const fade = p < 0.82 ? 1 : 1 - (p - 0.82) / 0.18;

      // 1. 盖牌瞬间：复古书封 + 羽毛笔轻点 + 立体心形草莓火漆印 + 虹彩涟漪
      if (vfx.kind === 'seal') {
        const sc = 0.86 + 0.14 * easeOutCubic(p / 0.24);
        drawBookCardHD(ctx, center.x, center.y, 76 * sc, 108 * sc, fade * 0.96);
        if (p < 0.5) {
          const qp = clamp01(p / 0.34);
          const dip = Math.sin(qp * Math.PI);
          drawQuillHD(
            ctx,
            center.x + 38 * (1 - qp) + 3,
            center.y - 46 * (1 - qp) - dip * 10,
            -0.24 + dip * 0.34,
            (1 - clamp01((p - 0.32) / 0.18)) * 0.98,
          );
        }
        if (p >= 0.24) {
          if (!burstDone) {
            burstDone = true;
            spawn('star', center, 14, 55, 150);
          }
          const bp = clamp01((p - 0.24) / 0.76);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          for (let i = 0; i < 3; i++) {
            const rp = clamp01(bp - i * 0.07);
            ctx.globalAlpha = (1 - rp) * 0.46;
            ctx.strokeStyle = PRISM_COLORS[i]!;
            ctx.lineWidth = 2.2 - i * 0.4;
            ctx.beginPath();
            ctx.arc(center.x, center.y, 28 + easeOutCubic(rp) * (96 + i * 24), 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
          drawStrawberryWaxSeal(ctx, center.x, center.y, 27 * easeOutBack(clamp01(bp / 0.28)), {
            alpha: fade,
            label: rankText,
          });
        }
      }

      // 2. 无人质疑 · 复古钢琴华尔兹：黑白琴键依次点亮 + 盘旋流光五线谱 + 鎏金音符 + 书页翻转飞出淡紫精灵蝶
      if (vfx.kind === 'accept') {
        if (!burstDone && p >= 0.14) {
          burstDone = true;
          spawn('note', center, 12, 55, 155);
          spawn('star', center, 18, 42, 145);
        }
        const pianoFade = Math.sin(clamp01(p / 0.85) * Math.PI);
        if (pianoFade > 0.02) {
          ctx.save();
          ctx.globalCompositeOperation = 'source-over';
          ctx.translate(center.x, center.y + 68);
          ctx.globalAlpha = pianoFade * 0.92;
          const keys = 11;
          const kw = 18;
          const kh = 34;
          const startX = -(keys * kw) / 2;
          const activeKey = Math.floor(p * 14) % keys;
          for (let k = 0; k < keys; k++) {
            const kx = startX + k * kw;
            const isLit = k === activeKey || k === (activeKey + 3) % keys;
            ctx.fillStyle = isLit ? '#ffefc4' : '#fdf8f2';
            ctx.strokeStyle = '#7c5322';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(kx, isLit ? 3 : 0, kw - 2, kh, [2, 2, 4, 4]);
            ctx.fill();
            ctx.stroke();
            if (isLit) drawSoftHalo(ctx, kx + kw / 2, 18, 22, '#e6c280', pianoFade * 0.85);
          }
          for (const bk of [0, 1, 3, 4, 5, 7, 8]) {
            const kx = startX + bk * kw + kw * 0.64;
            ctx.fillStyle = '#33221a';
            ctx.strokeStyle = '#e6c280';
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.roundRect(kx, 0, kw * 0.62, kh * 0.58, [1, 1, 3, 3]);
            ctx.fill();
            ctx.stroke();
          }
          ctx.restore();
        }
        const staffA = Math.sin(p * Math.PI) * 0.78;
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        for (let l = -2; l <= 2; l++) {
          ctx.globalAlpha = staffA * (l === 0 ? 0.95 : 0.65);
          ctx.strokeStyle = l === 0 ? '#fff5d6' : '#e6c280';
          ctx.lineWidth = l === 0 ? 1.5 : 1;
          ctx.beginPath();
          for (let s = 0; s <= 32; s++) {
            const st = s / 32;
            const sx = center.x - 190 + st * 380;
            const sy = center.y + l * 6.5 + Math.sin(st * Math.PI * 2.2 - p * 5) * 24 - st * 18;
            if (s === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();
        }
        ctx.restore();

        const fp = clamp01(p / 0.52);
        const scaleX = Math.max(0.08, Math.abs(Math.cos(fp * Math.PI)));
        const lift = -Math.sin(fp * Math.PI) * 28;
        drawBookCardHD(ctx, center.x, center.y + lift, 74, 104, fade * 0.94, scaleX);
        if (p < 0.24) {
          drawStrawberryWaxSeal(ctx, center.x, center.y + lift, 24 * (1 - p / 0.24), { alpha: 1 - p / 0.24 });
        }
        if (p > 0.22) {
          const bp = clamp01((p - 0.22) / 0.72);
          const bfFade = 1 - clamp01((bp - 0.7) / 0.3);
          drawFairyButterfly(ctx, center.x - 18 - easeOutCubic(bp) * 115, center.y - 10 - easeOutCubic(bp) * 78, 1.0, elapsed * 0.022, -0.32, bfFade);
          drawFairyButterfly(ctx, center.x + 18 + easeOutCubic(bp) * 125, center.y - 14 - easeOutCubic(bp) * 62, 0.85, elapsed * 0.025 + 1.2, 0.38, bfFade);
        }
      }

      // 3. 质疑失败 ·【云朵小羊 ①】：原地稳站摇铃蓄势顶角 + 暖金星屑光弧飞向质疑者
      if (vfx.kind === 'challenge-fail') {
        drawLaceShieldHD(ctx, center.x, center.y, 54 + easeOutCubic(p / 0.35) * 16, p * 0.55, fade * 0.86);
        drawStrawberryWaxSeal(ctx, center.x, center.y, 22, { alpha: fade * 0.95, golden: true });

        const sheepIn = easeOutBack(clamp01(p / 0.24));
        let butt = 0;
        let shiftX = 0;
        if (p >= 0.26 && p < 0.38) {
          const k = easeInOutSine((p - 0.26) / 0.12);
          butt = -0.35 * k;
          shiftX = -10 * k;
        } else if (p >= 0.38 && p < 0.6) {
          const k = Math.sin(((p - 0.38) / 0.22) * Math.PI);
          butt = 1.0 * k;
          shiftX = 30 * k;
        }
        const sx = center.x - 20 + shiftX;
        const sy = center.y - 36 - Math.sin(clamp01(p / 0.28) * Math.PI) * 16;
        drawCuteCloudSheep(ctx, sx, sy, 1.2 * sheepIn, {
          alpha: fade,
          facing: 1,
          headButt: butt,
          bellSwing: elapsed * 0.022,
          bellRingP: clamp01((p - 0.16) / 0.34),
          moving: false,
        });

        if (p >= 0.42) {
          if (!burstDone) {
            burstDone = true;
            spawn('star', { x: sx + 30, y: sy - 4 }, 14, 60, 150);
          }
          const ap = clamp01((p - 0.42) / 0.42);
          const arcFade = 1 - clamp01((p - 0.78) / 0.22);
          for (const tgt of targetAnchors) {
            const ctrl: Point = {
              x: (center.x + tgt.x) * 0.5 + (tgt.x >= center.x ? 48 : -48),
              y: Math.min(center.y, tgt.y) - 72,
            };
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = arcFade * 0.68;
            ctx.lineCap = 'round';
            ctx.strokeStyle = '#e6c280';
            ctx.lineWidth = 4.2;
            ctx.beginPath();
            for (let i = 0; i <= 24; i++) {
              const t = (i / 24) * ap;
              const pt = quadPt(center, ctrl, tgt, t);
              if (i === 0) ctx.moveTo(pt.x, pt.y);
              else ctx.lineTo(pt.x, pt.y);
            }
            ctx.stroke();
            ctx.strokeStyle = '#fffdf8';
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.restore();
            const head = quadPt(center, ctrl, tgt, ap);
            drawSoftHalo(ctx, head.x, head.y, 20, '#e6c280', arcFade * 0.85);
            drawStar4(ctx, head.x, head.y, 12, '#fffdf8', arcFade, elapsed * 0.01);
            if (ap >= 0.92) {
              const hitP = clamp01((p - 0.8) / 0.2);
              drawLaceShieldHD(ctx, tgt.x, tgt.y, 26 + hitP * 30, -hitP, (1 - hitP) * 0.9);
            }
          }
        }
      }

      // 4. 质疑成功 ·【云朵小羊 ②】：火漆碎裂 + 羊毛云雾 + 四足小羊叼牌跑回手牌区
      if (vfx.kind === 'challenge-success') {
        if (p < 0.2) {
          drawStrawberryWaxSeal(ctx, center.x, center.y, 26 * (1 + p * 0.6), { alpha: 1 - p / 0.2 });
        }
        if (!burstDone && p >= 0.13) {
          burstDone = true;
          spawn('shard', center, 12, 75, 195);
          spawn('petal', center, 14, 62, 165);
          spawn('page', center, 7, 48, 138);
          spawn('wool', center, 12, 32, 102);
        }
        if (p >= 0.16) {
          const runP = clamp01((p - 0.34) / 0.58);
          const ctrl: Point = {
            x: (center.x + actorAnchor.x) * 0.5 + (actorAnchor.x >= center.x ? 64 : -64),
            y: Math.min(center.y, actorAnchor.y) - 36,
          };
          const pos =
            p < 0.34
              ? { x: center.x, y: center.y - Math.sin(((p - 0.16) / 0.18) * Math.PI) * 26 }
              : quadPt(center, ctrl, actorAnchor, easeOutCubic(runP));
          const facing: 1 | -1 = actorAnchor.x >= center.x ? 1 : -1;
          const hop = Math.abs(Math.sin(runP * Math.PI * 5)) * 13;
          drawCuteCloudSheep(ctx, pos.x, pos.y - hop, 1.18, {
            alpha: p < 0.86 ? 1 : 1 - (p - 0.86) / 0.14,
            facing,
            carryingCard: true,
            surprised: p < 0.42,
            bellSwing: elapsed * 0.024,
            moving: runP > 0,
            legPhase: runP * Math.PI * 10,
          });
          if (runP > 0.05 && runP < 0.92 && Math.random() < 0.32) {
            particles.push({
              type: 'wool',
              x: pos.x - facing * 18,
              y: pos.y + 4,
              vx: -facing * 16,
              vy: -10,
              ay: -5,
              size: 7 + Math.random() * 5,
              rot: 0,
              vr: 0,
              life: 0.36,
              age: 0,
              color: '#fdf8f2',
            });
          }
        }
      }

      // 5. 晋升不可质疑盖牌 ·【云朵小羊 ③】：双暖金丝带合拢 + 黄金草莓锁 + 金冠小羊稳站坐镇 + 棱镜横扫
      if (vfx.kind === 'jin-sheng-seal') {
        if (!burstDone && p >= 0.24) {
          burstDone = true;
          spawn('star', center, 18, 60, 175);
        }
        drawBookCardHD(ctx, center.x, center.y, 78, 110, fade * 0.96);

        const rp = easeOutCubic(clamp01(p / 0.4));
        const span = 180 * (1 - rp * 0.78);
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = fade * 0.95;
        ctx.lineCap = 'round';
        for (const dir of [-1, 1] as const) {
          ctx.strokeStyle = '#7c531c';
          ctx.lineWidth = 5.4;
          ctx.beginPath();
          ctx.moveTo(center.x + dir * (span + 56), center.y - 34);
          ctx.bezierCurveTo(center.x + dir * span * 0.65, center.y + 18, center.x + dir * 24, center.y - 14, center.x, center.y + 4);
          ctx.stroke();
          ctx.strokeStyle = '#f3d286';
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.strokeStyle = '#fff9eb';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        ctx.restore();

        drawStrawberryWaxSeal(ctx, center.x, center.y + 12, 27 * easeOutBack(clamp01(p / 0.3)), {
          alpha: fade,
          golden: true,
          label: rankText,
        });

        const dropP = easeOutBack(clamp01((p - 0.1) / 0.34));
        const sheepY = center.y - 44 - (1 - dropP) * 42;
        drawCuteCloudSheep(ctx, center.x, sheepY, 1.2, {
          alpha: fade,
          facing: 1,
          crown: true,
          bellSwing: elapsed * 0.01,
          moving: false,
        });

        if (p >= 0.2 && p <= 0.8) {
          const sp = clamp01((p - 0.2) / 0.6);
          const sweepX = center.x - 290 + easeOutCubic(sp) * 580;
          const ba = Math.sin(sp * Math.PI) * 0.44;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.translate(sweepX, center.y);
          ctx.rotate(-0.26);
          const pg = ctx.createLinearGradient(-64, 0, 64, 0);
          pg.addColorStop(0, 'rgba(247, 193, 176, 0)');
          pg.addColorStop(0.24, `rgba(247, 193, 176, ${ba * 0.78})`);
          pg.addColorStop(0.45, `rgba(255, 253, 248, ${ba * 0.9})`);
          pg.addColorStop(0.65, `rgba(158, 230, 238, ${ba * 0.78})`);
          pg.addColorStop(0.84, `rgba(198, 168, 255, ${ba * 0.68})`);
          pg.addColorStop(1, 'rgba(198, 168, 255, 0)');
          ctx.fillStyle = pg;
          ctx.fillRect(-64, -170, 128, 340);
          ctx.restore();
          drawStar4(ctx, sweepX, center.y - 36, 12, '#ffffff', ba * 1.4, sp * 3);
        }
      }

      // 6. 常规大牌演出（normal：单2/对2/顺子/连对；epic：炸弹/对王）
      // 法式童话星月蕾丝法阵 + 双色流光彩带 + 七彩棱镜涟漪 + 红白花瓣/音符/书页 + 双淡紫精灵蝶掠空
      if (vfx.kind === 'big-play') {
        const isEpic = vfx.intensity === 'epic';
        if (!burstDone && p >= 0.08) {
          burstDone = true;
          spawn('petal', center, isEpic ? 18 : 10, 68, isEpic ? 210 : 155);
          spawn('page', center, isEpic ? 8 : 5, 52, 150);
          spawn('note', center, isEpic ? 8 : 5, 48, 138);
          spawn('star', center, isEpic ? 20 : 12, 58, isEpic ? 195 : 145);
        }

        const ringR = (isEpic ? 78 : 58) + easeOutCubic(clamp01(p / 0.36)) * (isEpic ? 52 : 34);
        drawLaceShieldHD(ctx, center.x, center.y, ringR, p * 0.85, fade * (isEpic ? 0.92 : 0.78));
        if (isEpic) {
          drawLaceShieldHD(ctx, center.x, center.y, ringR * 0.68, -p * 1.2, fade * 0.76);
        }

        // 三层水晶七彩棱镜色散光环
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 3; i++) {
          const rp = clamp01(p - i * 0.06);
          ctx.globalAlpha = (1 - rp) * (isEpic ? 0.56 : 0.42);
          ctx.strokeStyle = PRISM_COLORS[i]!;
          ctx.lineWidth = (isEpic ? 2.8 : 2.1) - i * 0.4;
          ctx.beginPath();
          ctx.arc(center.x, center.y, 32 + easeOutCubic(rp) * ((isEpic ? 168 : 126) + i * 26), 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();

        // 香槟金与草莓蔷薇双色流光彩带弧
        const arcP = clamp01(p / 0.72);
        const arcFade = Math.sin(arcP * Math.PI) * (isEpic ? 0.9 : 0.76);
        if (arcFade > 0.02) {
          ctx.save();
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = arcFade;
          ctx.lineCap = 'round';
          const spanX = isEpic ? 220 : 165;
          ctx.strokeStyle = '#e6c280';
          ctx.lineWidth = isEpic ? 3.4 : 2.6;
          ctx.beginPath();
          ctx.moveTo(center.x - spanX, center.y + 38);
          ctx.bezierCurveTo(center.x - spanX * 0.35, center.y - 64, center.x + spanX * 0.35, center.y + 52, center.x + spanX, center.y - 34);
          ctx.stroke();
          ctx.strokeStyle = '#e87882';
          ctx.lineWidth = isEpic ? 2.4 : 1.8;
          ctx.beginPath();
          ctx.moveTo(center.x + spanX, center.y + 32);
          ctx.bezierCurveTo(center.x + spanX * 0.35, center.y - 54, center.x - spanX * 0.35, center.y + 46, center.x - spanX, center.y - 28);
          ctx.stroke();
          ctx.restore();
        }

        // 双淡紫发光精灵蝶自牌面振翅掠空
        const bp = clamp01((p - 0.1) / 0.82);
        if (bp > 0) {
          const bfFade = 1 - clamp01((bp - 0.72) / 0.28);
          const dist = isEpic ? 165 : 125;
          drawFairyButterfly(ctx, center.x - 16 - easeOutCubic(bp) * dist, center.y - 8 - easeOutCubic(bp) * 78, isEpic ? 1.15 : 0.95, elapsed * 0.024, -0.34, bfFade);
          drawFairyButterfly(ctx, center.x + 16 + easeOutCubic(bp) * dist, center.y - 12 - easeOutCubic(bp) * 66, isEpic ? 1.0 : 0.85, elapsed * 0.026 + 1.1, 0.36, bfFade);
        }

        // 史诗大牌（炸弹/对王）：全宽水晶棱镜虹彩横扫
        if (isEpic && p >= 0.12 && p <= 0.78) {
          const sp = clamp01((p - 0.12) / 0.66);
          const sweepX = center.x - 310 + easeOutCubic(sp) * 620;
          const ba = Math.sin(sp * Math.PI) * 0.44;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.translate(sweepX, center.y);
          ctx.rotate(-0.24);
          const pg = ctx.createLinearGradient(-68, 0, 68, 0);
          pg.addColorStop(0, 'rgba(247, 193, 176, 0)');
          pg.addColorStop(0.24, `rgba(247, 193, 176, ${ba * 0.78})`);
          pg.addColorStop(0.45, `rgba(255, 253, 248, ${ba * 0.9})`);
          pg.addColorStop(0.65, `rgba(158, 230, 238, ${ba * 0.78})`);
          pg.addColorStop(0.84, `rgba(198, 168, 255, ${ba * 0.68})`);
          pg.addColorStop(1, 'rgba(198, 168, 255, 0)');
          ctx.fillStyle = pg;
          ctx.fillRect(-68, -175, 136, 350);
          ctx.restore();
          drawStar4(ctx, sweepX, center.y - 34, 13, '#ffffff', ba * 1.4, sp * 3);
        }
      }

      // 粒子更新与绘制
      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i]!;
        pt.age += dt;
        if (pt.age >= pt.life) {
          particles.splice(i, 1);
          continue;
        }
        pt.vy += pt.ay * dt;
        pt.vx *= 0.96;
        pt.vy *= 0.96;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.rot += pt.vr * dt;
        const lp = 1 - pt.age / pt.life;

        if (pt.type === 'note') {
          drawMusicNoteHD(ctx, pt.x, pt.y, 1.0, Math.sin(pt.age * 5) * 0.2, lp, pt.doubleNote);
        } else if (pt.type === 'star') {
          drawStar4(ctx, pt.x, pt.y, pt.size * 1.05, pt.color, lp, pt.rot);
        } else if (pt.type === 'shard') {
          ctx.save();
          ctx.globalCompositeOperation = 'source-over';
          ctx.translate(pt.x, pt.y);
          ctx.rotate(pt.rot);
          ctx.globalAlpha = lp * 0.92;
          ctx.fillStyle = pt.color;
          ctx.strokeStyle = '#7a2024';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(0, -pt.size);
          ctx.lineTo(pt.size * 0.7, 0);
          ctx.lineTo(0, pt.size * 0.8);
          ctx.lineTo(-pt.size * 0.6, 0.2);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        } else if (pt.type === 'petal') {
          ctx.save();
          ctx.globalCompositeOperation = 'source-over';
          ctx.translate(pt.x, pt.y);
          ctx.rotate(pt.rot);
          ctx.globalAlpha = lp * 0.92;
          ctx.fillStyle = pt.color;
          ctx.strokeStyle = 'rgba(122, 32, 36, 0.35)';
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.moveTo(0, -pt.size);
          ctx.bezierCurveTo(pt.size, -pt.size * 0.3, pt.size * 0.8, pt.size, 0, pt.size);
          ctx.bezierCurveTo(-pt.size * 0.8, pt.size, -pt.size, -pt.size * 0.3, 0, -pt.size);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        } else if (pt.type === 'page') {
          ctx.save();
          ctx.globalCompositeOperation = 'source-over';
          ctx.translate(pt.x, pt.y);
          ctx.rotate(pt.rot);
          ctx.globalAlpha = lp * 0.92;
          ctx.fillStyle = '#fdf8f2';
          ctx.strokeStyle = '#b9925a';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(-pt.size * 0.8, -pt.size);
          ctx.quadraticCurveTo(0, -pt.size * 1.3, pt.size * 0.8, -pt.size);
          ctx.lineTo(pt.size * 0.7, pt.size);
          ctx.quadraticCurveTo(0, pt.size * 0.7, -pt.size * 0.7, pt.size);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        } else if (pt.type === 'wool') {
          ctx.save();
          ctx.globalCompositeOperation = 'source-over';
          ctx.globalAlpha = lp * 0.74;
          ctx.fillStyle = '#fdf6eb';
          ctx.strokeStyle = 'rgba(186, 152, 118, 0.45)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size * 0.65, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }

      if (elapsed < durMs) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, w, h);
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    timerRef.current = window.setTimeout(() => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      ctx.clearRect(0, 0, w, h);
      clearVfx(vfx.id);
    }, durMs + 60);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [vfx?.id, myId, clearVfx]);

  const portals =
    typeof document !== 'undefined'
      ? createPortal(
          <>
            <canvas ref={patrolCanvasRef} className="myy-patrol-canvas" aria-hidden="true" />
            <canvas ref={vfxCanvasRef} className="myy-vfx-canvas" aria-hidden="true" />
          </>,
          document.body,
        )
      : null;

  return (
    <>
      {showTableAmbient && (
        <div
          className={`myy-table-ambient-layer${jinShengActive ? ' is-jinsheng-active' : ''}`}
          aria-hidden="true"
        >
          {/* 正式 B3 法式童话绘本摊开童话书实绘底幕 + 四周柔焦景深虚化层（中央书页 100% 锐利） */}
          <div className="myy-bg-scene" />
          <div className="myy-bg-edge-blur" />

          {/* 【晋升】晴窗棱镜光束（结界金框由 patrolCanvas 实时贴合 .game-table 绘制） */}
          <div className="myy-jinsheng-barrier">
            <div className="myy-jinsheng-sunbeam" />
          </div>

          {/* 低密度漂浮金色书页微尘与七彩棱镜光斑 */}
          <div className="myy-ambient-dusts">
            {AMBIENT_DUSTS.map((d, idx) => (
              <span
                key={idx}
                className={`myy-ambient-dust${d.prism ? ' is-prism' : ''}`}
                style={
                  {
                    left: `${d.left}%`,
                    top: `${d.top}%`,
                    width: `${d.sz}px`,
                    height: `${d.sz}px`,
                    animationDuration: `${d.dur}s`,
                    animationDelay: `${d.delay}s`,
                  } as AmbientVars
                }
              />
            ))}
          </div>

          {/* 偶尔掠过边缘的半透明淡紫光蝶 */}
          <svg className="myy-edge-butterfly" viewBox="0 0 36 28" aria-hidden="true">
            <path
              d="M18 14 C10 4 2 8 9 16 C4 22 11 26 18 17 C25 26 32 22 27 16 C34 8 26 4 18 14 Z"
              fill="#c6a8ff"
              fillOpacity="0.46"
              stroke="#fdf8f2"
              strokeOpacity="0.62"
              strokeWidth="0.8"
            />
          </svg>
        </div>
      )}
      {portals}
    </>
  );
}
