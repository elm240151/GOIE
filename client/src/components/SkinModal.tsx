// 外观与皮肤装扮弹窗（本地实时预览与持久化，预留未来全套皮肤扩展槽位）。
import { useEffect } from 'react';
import { useAnimatedOpen } from '../hooks/useAnimatedOpen';
import { listSkinsBySlot, resetSkins, saveSkins, useSkins, type SkinSlot } from '../skins';
import { STR } from '../strings';

interface Props {
  open: boolean;
  onClose: () => void;
}

const SLOT_ORDER: readonly SkinSlot[] = ['theme', 'backdrop', 'table', 'cardBack', 'cardFace', 'avatarFrame'];

export default function SkinModal({ open, onClose }: Props) {
  const loadout = useSkins();
  const { mounted, closing } = useAnimatedOpen(open, 220);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  return (
    <div
      className={`modal-overlay overlay-in ${closing ? 'overlay-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={STR.skins.title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal modal-in skin-modal ${closing ? 'modal-closing' : ''}`}>
        <header className="skin-modal-head">
          <div>
            <h2>{STR.skins.title}</h2>
            <p className="skin-modal-sub">{STR.skins.subtitle}</p>
          </div>
          <button type="button" className="btn btn-secondary skin-modal-reset" onClick={() => resetSkins()}>
            {STR.skins.reset}
          </button>
        </header>

        <div className="skin-modal-body">
          {SLOT_ORDER.map((slot) => {
            const items = listSkinsBySlot(slot);
            const activeId = loadout[slot];
            return (
              <section className="skin-slot-section" key={slot}>
                <h3 className="skin-slot-title">{STR.skins.slots[slot]}</h3>
                <div className="skin-grid">
                  {items.map((item) => {
                    const active = activeId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`skin-card ${active ? 'is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => saveSkins({ [slot]: item.id })}
                      >
                        <span
                          className={`skin-swatch ${slot === 'cardBack' ? 'is-cardback' : ''}`}
                          style={{ background: item.preview }}
                          aria-hidden="true"
                        />
                        <span className="skin-card-meta">
                          <strong>
                            {item.name}
                            {active && <em className="skin-active-tag">{STR.skins.inUse}</em>}
                          </strong>
                          <span>{item.desc}</span>
                        </span>
                      </button>
                    );
                  })}
                  <div className="skin-card skin-card-placeholder" aria-hidden="true">
                    <span className="skin-swatch skin-swatch-empty">＋</span>
                    <span className="skin-card-meta">
                      <strong>{STR.skins.comingSoon}</strong>
                      <span>{STR.skins.comingSoonDesc}</span>
                    </span>
                  </div>
                </div>
              </section>
            );
          })}
        </div>

        <footer className="skin-modal-foot">
          <p className="skin-role-note">{STR.skins.roleNote}</p>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {STR.skins.close}
          </button>
        </footer>
      </div>
    </div>
  );
}
