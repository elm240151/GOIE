// 共用「敦煌壁画」牌桌底布与牌背骨架组件（含专属 SVG 元素动态插槽）。
// 所有颜色差异均通过 --skin-accent / --skin-accent-rgb 驱动，支持在局内 GameTable 与预览馆中复用。
import type { CSSProperties } from 'react';
import { hexToRgbTuple, type SeasonSkinConfig } from '../skinConfigs/seasonSkins';

type AccentStyle = CSSProperties & Record<`--${string}`, string>;

export function dunhuangAccentStyle(accentColor: string): AccentStyle {
  return {
    '--skin-accent': accentColor,
    '--skin-accent-rgb': hexToRgbTuple(accentColor),
  };
}

/** 四角优雅忍冬 / 连珠纹边饰（共用层） */
function CornerHoneysuckle({ pos }: { pos: 'tl' | 'tr' | 'bl' | 'br' }) {
  return (
    <svg
      className={`dh-corner dh-corner-${pos}`}
      viewBox="0 0 88 88"
      fill="none"
      stroke="currentColor"
      strokeWidth="0.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 76 L8 14 C8 10 10 8 14 8 L76 8" strokeOpacity="0.62" />
      <path d="M15 62 L15 19 C15 16.5 16.5 15 19 15 L62 15" strokeOpacity="0.34" strokeDasharray="2 4" />
      <path d="M16 42 C22 36 28 24 42 16" strokeOpacity="0.56" />
      <path d="M19 30 C24 30 28 26 28 20 C24 20 20 24 19 30 Z" fill="currentColor" fillOpacity="0.13" />
      <path d="M26 48 C34 44 38 34 36 26 C44 26 50 22 54 16" strokeOpacity="0.42" />
      <circle cx="8" cy="8" r="2" fill="#C4543A" stroke="none" opacity="0.68" />
      <circle cx="24" cy="8" r="1.15" fill="currentColor" stroke="none" opacity="0.55" />
      <circle cx="40" cy="8" r="1.15" fill="currentColor" stroke="none" opacity="0.52" />
      <circle cx="56" cy="8" r="1.15" fill="currentColor" stroke="none" opacity="0.42" />
      <circle cx="8" cy="24" r="1.15" fill="currentColor" stroke="none" opacity="0.55" />
      <circle cx="8" cy="40" r="1.15" fill="currentColor" stroke="none" opacity="0.52" />
      <circle cx="8" cy="56" r="1.15" fill="currentColor" stroke="none" opacity="0.42" />
    </svg>
  );
}

/** 敦煌壁画牌桌共用层 + 当前皮肤 tableElementSvg 专属暗纹层 */
export function DunhuangTableBackdrop({
  skin,
  className = '',
}: {
  skin: SeasonSkinConfig;
  className?: string;
}) {
  return (
    <div
      className={`dh-table-backdrop ${className}`.trim()}
      style={dunhuangAccentStyle(skin.accentColor)}
      aria-hidden="true"
    >
      {/* 砂岩肌理与柔和边缘微光 */}
      <div className="dh-table-grain" />
      <div className="dh-table-rim" />

      {/* 四角忍冬 / 连珠纹边饰 */}
      <CornerHoneysuckle pos="tl" />
      <CornerHoneysuckle pos="tr" />
      <CornerHoneysuckle pos="bl" />
      <CornerHoneysuckle pos="br" />

      {/* 专属元素层：动态渲染当前皮肤的 tableElementSvg（克制透明度，不干扰手牌） */}
      <div
        key={skin.id}
        className="dh-table-element"
        dangerouslySetInnerHTML={{ __html: skin.tableElementSvg }}
      />
    </div>
  );
}

/** 敦煌壁画牌背骨架：共用壁画底纹 + 内缩藻井/连珠纹几何外框 + 中央专属 cardBackEmblemSvg */
export function DunhuangCardBack({
  skin,
  size = 'md',
  className = '',
  label,
}: {
  skin: SeasonSkinConfig;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  label?: string;
}) {
  return (
    <div
      className={`dh-cardback is-${size} ${className}`.trim()}
      style={dunhuangAccentStyle(skin.accentColor)}
      aria-label={label ?? `${skin.name}牌背`}
    >
      {/* 共用藻井 / 连珠纹几何内框 */}
      <svg
        className="dh-cardback-frame"
        viewBox="0 0 120 176"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.85"
        aria-hidden="true"
      >
        <rect x="6" y="6" width="108" height="164" rx="7" strokeOpacity="0.68" />
        <rect x="11" y="11" width="98" height="154" rx="4" strokeOpacity="0.34" strokeDasharray="2 3.5" />
        <path d="M16 26 L16 16 L26 16 M94 16 L104 16 L104 26 M16 150 L16 160 L26 160 M94 160 L104 160 L104 150" strokeOpacity="0.8" />
        <circle cx="60" cy="11" r="1.5" fill="#C4543A" stroke="none" opacity="0.72" />
        <circle cx="52" cy="11" r="1" fill="currentColor" stroke="none" opacity="0.5" />
        <circle cx="68" cy="11" r="1" fill="currentColor" stroke="none" opacity="0.5" />
        <circle cx="60" cy="165" r="1.5" fill="#C4543A" stroke="none" opacity="0.72" />
        <circle cx="52" cy="165" r="1" fill="currentColor" stroke="none" opacity="0.5" />
        <circle cx="68" cy="165" r="1" fill="currentColor" stroke="none" opacity="0.5" />
      </svg>

      {/* 专属元素层：正中央极简线稿纹章 */}
      <div
        key={skin.id}
        className="dh-cardback-emblem"
        dangerouslySetInnerHTML={{ __html: skin.cardBackEmblemSvg }}
      />
    </div>
  );
}
