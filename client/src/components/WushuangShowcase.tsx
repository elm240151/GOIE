// 「无双限定」排面组件集合：动态品质角标、流光 ID + 收藏编号、BP/开局 1.5s 极简入场横幅。
import { useState, useSyncExternalStore } from 'react';
import {
  FENG_YE_CI_CONFIG,
  loadWushuangSerial,
  subscribeWushuangSerial,
  type FengYeCiForm,
} from '../skinConfigs/doggieFengYeCi';
import { useStore } from '../store';

export function useWushuangSerial(): string {
  return useSyncExternalStore(subscribeWushuangSerial, loadWushuangSerial, loadWushuangSerial);
}

export function WushuangTierBadge({ compact = false, className = '' }: { compact?: boolean; className?: string }) {
  return (
    <span className={`ws-tier-badge${compact ? ' is-compact' : ''} ${className}`.trim()}>
      {FENG_YE_CI_CONFIG.tier}
    </span>
  );
}

export function WushuangPlayerIdentity({
  name,
  serial,
  compact = false,
  className = '',
}: {
  name: string;
  serial?: string;
  compact?: boolean;
  className?: string;
}) {
  const resolvedSerial = serial || FENG_YE_CI_CONFIG.forms.A.id ? (serial || 'No.001') : 'No.001';
  return (
    <span className={`ws-id-wrap${compact ? ' is-compact' : ''} ${className}`.trim()}>
      <span className="ws-flow-name">{name}</span>
      <span className="ws-serial-pill" title={`无双限定 · ${FENG_YE_CI_CONFIG.name} · ${resolvedSerial}`}>
        <i aria-hidden="true">❖</i>
        <span>{resolvedSerial}</span>
      </span>
    </span>
  );
}

/** 破框立绘内嵌 SVG 回落（待透明底 PNG 放入 public/assets/skins/doggie_fengyeci/portrait-{a|b}.png 后自动替换） */
export function FengYeCiPortraitFallback({ form }: { form: FengYeCiForm }) {
  const isA = form === 'A';
  if (isA) {
    return (
      <svg viewBox="0 0 120 124" className="fyc-breakout-svg" aria-hidden="true">
        <defs>
          <radialGradient id="fycAvGlowA" cx="50%" cy="38%" r="48%">
            <stop offset="0%" stopColor="#e4f7ff" stopOpacity="0.86" />
            <stop offset="52%" stopColor="#4ea8de" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#4ea8de" stopOpacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="60" cy="18" rx="34" ry="8" fill="none" stroke="#e4f7ff" strokeWidth="2.1" />
        <ellipse cx="60" cy="18" rx="42" ry="10.5" fill="none" stroke="#4ea8de" strokeWidth="0.9" opacity="0.72" />
        <circle cx="60" cy="56" r="38" fill="url(#fycAvGlowA)" />
        <path
          d="M 30,62 L 22,22 L 44,40 C 53,34 67,34 76,40 L 98,22 L 90,62 C 98,80 96,100 84,112 L 36,112 C 24,100 22,80 30,62 Z"
          fill="#0a1a34"
          stroke="#9ad8fa"
          strokeWidth="1.6"
        />
        <path d="M 48,54 A 14,14 0 1 0 72,70 A 11,11 0 1 1 48,54 Z" fill="#e4f7ff" opacity="0.88" />
        <line x1="16" y1="8" x2="16" y2="28" stroke="#d9f2ff" strokeWidth="1.2" opacity="0.85" />
        <line x1="104" y1="12" x2="104" y2="34" stroke="#4ea8de" strokeWidth="1.2" opacity="0.85" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 120 124" className="fyc-breakout-svg" aria-hidden="true">
      <defs>
        <radialGradient id="fycAvGlowB" cx="50%" cy="38%" r="48%">
          <stop offset="0%" stopColor="#fff0cf" stopOpacity="0.86" />
          <stop offset="52%" stopColor="#c42c34" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#c42c34" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="60" cy="18" rx="34" ry="8" fill="none" stroke="#ffe4b8" strokeWidth="2.2" />
      <ellipse cx="60" cy="18" rx="42" ry="10.5" fill="none" stroke="#e9c46a" strokeWidth="0.95" opacity="0.76" />
      <circle cx="60" cy="56" r="38" fill="url(#fycAvGlowB)" />
      <path
        d="M 30,62 L 22,22 L 44,40 C 53,34 67,34 76,40 L 98,22 L 90,62 C 98,80 96,100 84,112 L 36,112 C 24,100 22,80 30,62 Z"
        fill="#240b0e"
        stroke="#e9c46a"
        strokeWidth="1.6"
      />
      <path
        transform="translate(60, 66) scale(0.82)"
        fill="#c42c34"
        stroke="#ffe2b4"
        strokeWidth="0.6"
        d="M 0,12 C 0.5,8 0.7,4.5 1.1,2.2 C 4,4.6 8.4,5.8 11.4,4.6 C 8.4,2.8 6.8,1 6,-0.4 C 10.6,-0.7 15.2,-3.2 17.5,-6.4 C 13.4,-6 9.8,-5 7.2,-3.8 C 10,-8.4 11.8,-13.6 11.4,-18 C 8.2,-14.8 5.6,-11.2 3.8,-8.4 C 3.6,-14.2 2.1,-20 0,-23.5 C -2.1,-20 -3.6,-14.2 -3.8,-8.4 C -5.6,-11.2 -8.2,-14.8 -11.4,-18 C -11.8,-13.6 -10,-8.4 -7.2,-3.8 C -9.8,-5 -13.4,-6 -17.5,-6.4 C -15.2,-3.2 -10.6,-0.7 -6,-0.4 C -6.8,1 -8.4,2.8 -11.4,4.6 C -8.4,5.8 -4,4.6 -1.1,2.2 C -0.7,4.5 -0.5,8 0,12 Z"
      />
    </svg>
  );
}

/** 1.5 秒极简 BP / 开局入场流光横幅（左幽蓝、右枫红，无冗余副文案） */
export function FengYeCiEntranceBanner() {
  const banner = useStore((s) => s.fengYeCiBanner);
  const [bustBroken, setBustBroken] = useState(false);

  if (!banner) return null;

  return (
    <div key={banner.id} className="fyc-entrance-banner" role="status" aria-live="polite">
      <div className="fyc-entrance-bust" aria-hidden="true">
        {!bustBroken ? (
          <img
            src={FENG_YE_CI_CONFIG.bannerBustImage}
            alt=""
            className="fyc-entrance-bust-img"
            onError={() => setBustBroken(true)}
          />
        ) : (
          <FengYeCiPortraitFallback form="A" />
        )}
      </div>
      <div className="fyc-entrance-meta">
        <div className="fyc-entrance-top">
          <span className="fyc-entrance-title">{FENG_YE_CI_CONFIG.name}</span>
          <WushuangTierBadge compact />
        </div>
        <div className="fyc-entrance-sub">
          <span>{FENG_YE_CI_CONFIG.roleName}</span>
          <span>·</span>
          <span>{banner.playerName}</span>
          <span>·</span>
          <span className="fyc-entrance-serial">{banner.serial}</span>
        </div>
      </div>
    </div>
  );
}
