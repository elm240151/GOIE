// FMVP 皮肤专属局内大牌/技能/召唤特效层（纯视觉装饰，pointer-events: none，不阻塞任何操作）。
import { useEffect, useState } from 'react';
import { getRoleSkinId, useSkins } from '../skins';
import { useStore } from '../store';

const FMVP_TABLES = new Set([
  'qiyang-xilu',
  'yaobo-yingtang',
  'qiongying-yaoguang',
  'nanming-tuoyu',
  'huanyu-shengfang',
]);

export default function SkinVfxOverlay() {
  const skinVfx = useStore((s) => s.skinVfx);
  const clearSkinVfx = useStore((s) => s.clearSkinVfx);
  const myId = useStore((s) => s.myId);
  const snap = useStore((s) => s.snap);
  const skins = useSkins();

  const myRoleId = snap?.players.find((p) => p.id === myId)?.roleId ?? '';
  const roleTable = myRoleId ? getRoleSkinId(myRoleId, skins) : undefined;
  const domTable = typeof document !== 'undefined' ? document.documentElement.dataset.table : undefined;
  const activeTable = domTable && FMVP_TABLES.has(domTable) ? domTable : roleTable && FMVP_TABLES.has(roleTable) ? roleTable : '';

  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!skinVfx || !activeTable) {
      setVisible(false);
      return;
    }
    setVisible(true);
    const t = setTimeout(() => {
      setVisible(false);
      clearSkinVfx();
    }, 1350);
    return () => clearTimeout(t);
  }, [skinVfx?.id, activeTable, clearSkinVfx]);

  if (!visible || !skinVfx || !activeTable) return null;

  return (
    <div
      key={skinVfx.id}
      className={`skin-vfx-overlay is-${activeTable} is-kind-${skinVfx.kind}`}
      aria-hidden="true"
    >
      {activeTable === 'qiyang-xilu' && (
        <svg className="skin-vfx-svg" viewBox="0 0 420 220" preserveAspectRatio="xMidYMid slice">
          <g className="vfx-dawn-rays" transform="translate(210 110)">
            <polygon points="0,0 -18,-160 18,-160" />
            <polygon points="0,0 130,-110 155,-78" />
            <polygon points="0,0 160,-10 160,26" />
            <polygon points="0,0 -155,-78 -130,-110" />
            <polygon points="0,0 -160,26 -160,-10" />
            <polygon points="0,0 -90,150 -52,165" />
            <polygon points="0,0 52,165 90,150" />
          </g>
          <circle cx="210" cy="110" r="36" className="vfx-ring vfx-ring-gold" />
          <circle cx="210" cy="110" r="36" className="vfx-ring vfx-ring-dew" />
          <g className="vfx-oriole-sweep-left">
            <path d="M90 138 C108 118, 128 110, 148 114 C132 120, 120 130, 110 144 Z" fill="#f5b952" />
            <path d="M114 126 C108 104, 92 94, 78 96 C92 108, 102 118, 114 126 Z" fill="#ff7e47" />
            <path d="M120 128 C126 106, 138 96, 154 96 C140 108, 130 118, 120 128 Z" fill="#dff6f0" />
          </g>
          <g className="vfx-oriole-sweep-right">
            <path d="M330 82 C312 102, 292 110, 272 106 C288 100, 300 90, 310 76 Z" fill="#f5b952" />
            <path d="M306 94 C312 116, 328 126, 342 124 C328 112, 318 102, 306 94 Z" fill="#ff7e47" />
            <path d="M300 92 C294 114, 282 124, 266 124 C280 112, 290 102, 300 92 Z" fill="#dff6f0" />
          </g>
          <g className="vfx-dew-stars" fill="#dff6f0">
            <path d="M135 66 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3 z" />
            <path d="M292 152 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 z" />
            <path d="M258 46 l2 6 6 2 -6 2 -2 6 -2 -6 -6 -2 6 -2 z" />
          </g>
        </svg>
      )}

      {activeTable === 'yaobo-yingtang' && (
        <svg className="skin-vfx-svg" viewBox="0 0 420 220" preserveAspectRatio="xMidYMid slice">
          <circle cx="210" cy="110" r="32" className="vfx-ring vfx-ring-jade" />
          <circle cx="210" cy="110" r="32" className="vfx-ring vfx-ring-moon" />
          <g className="vfx-petals">
            <ellipse cx="120" cy="60" rx="8" ry="4" transform="rotate(-25 120 60)" fill="#ffb7c5" />
            <ellipse cx="295" cy="54" rx="7" ry="4" transform="rotate(32 295 54)" fill="#ffd1dc" />
            <ellipse cx="150" cy="162" rx="8" ry="4" transform="rotate(18 150 162)" fill="#ffb7c5" />
            <ellipse cx="282" cy="158" rx="9" ry="4.5" transform="rotate(-22 282 158)" fill="#f9e8c0" />
            <ellipse cx="88" cy="118" rx="7" ry="3.5" transform="rotate(42 88 118)" fill="#ffb7c5" />
            <ellipse cx="332" cy="116" rx="7" ry="3.5" transform="rotate(-38 332 116)" fill="#ffd1dc" />
          </g>
        </svg>
      )}

      {activeTable === 'qiongying-yaoguang' && (
        <svg className="skin-vfx-svg" viewBox="0 0 420 220" preserveAspectRatio="xMidYMid slice">
          <g className="vfx-astrolabe" transform="translate(210 110)">
            <circle r="58" fill="none" stroke="#7ce0e8" strokeWidth="1.4" strokeDasharray="10 6" opacity="0.85" />
            <circle r="76" fill="none" stroke="#8b7eff" strokeWidth="1.2" strokeDasharray="24 10" opacity="0.7" />
            <polygon points="0,-68 62,0 0,68 -62,0" fill="none" stroke="#f4d078" strokeWidth="1" opacity="0.72" />
          </g>
          <path
            className="vfx-star-flare"
            d="M210 24 L220 96 L296 110 L220 124 L210 196 L200 124 L124 110 L200 96 Z"
          />
          <circle cx="210" cy="110" r="24" className="vfx-ring vfx-ring-astral" />
        </svg>
      )}

      {(activeTable === 'nanming-tuoyu' || activeTable === 'huanyu-shengfang') && (
        <svg className="skin-vfx-svg" viewBox="0 0 420 220" preserveAspectRatio="xMidYMid slice">
          <circle
            cx="210"
            cy="110"
            r="34"
            className={`vfx-ring ${activeTable === 'nanming-tuoyu' ? 'vfx-ring-inkgold' : 'vfx-ring-blossom'}`}
          />
          <circle
            cx="210"
            cy="110"
            r="50"
            className={`vfx-ring ${activeTable === 'nanming-tuoyu' ? 'vfx-ring-inkgold' : 'vfx-ring-blossom'}`}
            style={{ animationDelay: '0.12s' }}
          />
        </svg>
      )}
    </div>
  );
}
