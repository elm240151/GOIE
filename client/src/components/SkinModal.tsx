// 外观与皮肤装扮弹窗（本地实时预览与持久化，预留未来全套皮肤扩展槽位）。
import { useEffect } from 'react';
import { getSkinCatalogItem, hasSkinOwnership } from '@gdys/shared';
import { useAnimatedOpen } from '../hooks/useAnimatedOpen';
import { useStore } from '../store';
import type { ShopModalTab } from './ShopGachaModal';
import {
  getRoleSkinId,
  isSlotItemOwned,
  listSkinsBySlot,
  requiredRoleSkinForSlotItem,
  resetSkins,
  ROLE_SKIN_REGISTRY,
  saveSkins,
  setRoleSkin,
  useSkins,
  type RoleSkinDef,
  type SkinSlot,
} from '../skins';
import { STR } from '../strings';
import HolographicSkinCard from './HolographicSkinCard';
import { useWushuangSerial } from './WushuangShowcase';
import { FENG_YE_CI_ROLE_ID, FENG_YE_CI_SKIN_ID, saveWushuangSerial } from '../skinConfigs/doggieFengYeCi';
import { MU_YUN_YAO_CONFIG, MU_YUN_YAO_ROLE_ID, MU_YUN_YAO_SKIN_ID } from '../skinConfigs/juyuanMuYunYao';
import { YIN_LIN_DU_CONFIG, YIN_LIN_DU_ROLE_ID, YIN_LIN_DU_SKIN_ID } from '../skinConfigs/fishyYinLinDu';
import { getSeasonSkinById } from '../skinConfigs/seasonSkins';
import { MuYunYaoHoloCard, SheepLimitedTierBadge } from './MuYunYaoShowcase';
import { PreciousSilverTierBadge, YinLinDuHoloCard } from './YinLinDuShowcase';

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenShop?: (tab: ShopModalTab) => void;
}

const SLOT_ORDER: readonly SkinSlot[] = ['theme', 'backdrop', 'table', 'cardBack', 'cardFace', 'avatarFrame'];

export default function SkinModal({ open, onClose, onOpenShop }: Props) {
  const authProfile = useStore((s) => s.authProfile);
  const toast = useStore((s) => s.toast);
  const loadout = useSkins();
  const wushuangSerial = useWushuangSerial();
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
                    const owned = isSlotItemOwned(authProfile, slot, item.id);
                    const reqSkinId = requiredRoleSkinForSlotItem(slot, item.id);
                    const reqCatalog = reqSkinId ? getSkinCatalogItem(reqSkinId) : undefined;
                    const active = owned && activeId === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`skin-card ${active ? 'is-active' : ''} ${!owned ? 'is-locked' : ''}`}
                        style={!owned ? { opacity: 0.68 } : undefined}
                        aria-pressed={active}
                        onClick={() => {
                          if (!owned) {
                            if (onOpenShop) {
                              onOpenShop(reqCatalog?.directPrice === null ? 'gacha' : 'shop');
                            } else {
                              toast('info', `「${item.name}」需先解锁对应皮肤后方可使用`);
                            }
                            return;
                          }
                          saveSkins({ [slot]: item.id });
                        }}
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
                            {!owned && (
                              <em className="skin-active-tag" style={{ background: 'rgba(100,116,139,0.2)', color: '#64748b' }}>
                                🔒 未解锁
                              </em>
                            )}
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

          {ROLE_SKIN_REGISTRY.length > 0 && (() => {
            const byRole = new Map<string, { roleName: string; items: RoleSkinDef[] }>();
            for (const sk of ROLE_SKIN_REGISTRY) {
              const g = byRole.get(sk.roleId) ?? { roleName: sk.roleName, items: [] };
              g.items.push(sk);
              byRole.set(sk.roleId, g);
            }
            return (
              <section className="skin-slot-section">
                <h3 className="skin-slot-title">{STR.skins.roleSkinsTitle}</h3>
                {[...byRole.entries()].map(([roleId, group]) => {
                  const activeSkin = getRoleSkinId(roleId, loadout) ?? 'default';
                  return (
                    <div className="skin-role-group" key={roleId}>
                      <div className="skin-role-name">{group.roleName}</div>
                      <div className="skin-grid">
                        <button
                          type="button"
                          className={`skin-card ${activeSkin === 'default' ? 'is-active' : ''}`}
                          aria-pressed={activeSkin === 'default'}
                          onClick={() => setRoleSkin(roleId, 'default')}
                        >
                          <span
                            className="skin-swatch"
                            style={{ background: 'linear-gradient(135deg, #f3f5fa 0%, #dce4f5 100%)' }}
                            aria-hidden="true"
                          />
                          <span className="skin-card-meta">
                            <strong>
                              {STR.skins.roleSkinDefault}
                              {activeSkin === 'default' && <em className="skin-active-tag">{STR.skins.inUse}</em>}
                            </strong>
                            <span>{STR.skins.roleSkinDefaultDesc}</span>
                          </span>
                        </button>
                        {group.items.map((sk) => {
                          const owned = hasSkinOwnership(authProfile, sk.id);
                          const catalog = getSkinCatalogItem(sk.id);
                          const active = owned && activeSkin === sk.id;
                          const unlockHint =
                            catalog?.directPrice === null
                              ? '未解锁 · 仅限抽奖/积分兑换'
                              : catalog?.directPrice
                                ? `未解锁 · ${catalog.directPrice} 点数`
                                : '未解锁';
                          return (
                            <button
                              key={sk.id}
                              type="button"
                              className={`skin-card ${active ? 'is-active' : ''} ${!owned ? 'is-locked' : ''}`}
                              style={!owned ? { opacity: 0.72 } : undefined}
                              aria-pressed={active}
                              onClick={() => {
                                if (!owned) {
                                  if (onOpenShop) {
                                    onOpenShop(catalog?.directPrice === null ? 'gacha' : 'shop');
                                  } else {
                                    toast('info', `「${sk.name}」尚未解锁，请前往大厅「皮肤商城 & 祈愿抽奖」获取`);
                                  }
                                  return;
                                }
                                setRoleSkin(roleId, sk.id);
                              }}
                            >
                              <span className="skin-swatch" style={{ background: sk.preview }} aria-hidden="true" />
                              <span className="skin-card-meta">
                                <strong>
                                  {sk.name}
                                  {sk.tier &&
                                    (sk.tierTone === 'sheep-limited' ? (
                                      <SheepLimitedTierBadge compact />
                                    ) : sk.tierTone === 'precious-silver' ? (
                                      <PreciousSilverTierBadge compact />
                                    ) : (
                                      <em
                                        className={`skin-tier-badge is-compact${sk.tierTone ? ` is-tone-${sk.tierTone}` : ''}${sk.tier === 'FMVP' ? ' is-fmvp' : ''}`}
                                        data-season={sk.seasonSkinId ? getSeasonSkinById(sk.seasonSkinId)?.season : undefined}
                                      >
                                        {sk.tier}
                                      </em>
                                    ))}
                                  {active && <em className="skin-active-tag">{STR.skins.inUse}</em>}
                                  {!owned && (
                                    <em className="skin-active-tag" style={{ background: 'rgba(100,116,139,0.2)', color: '#64748b' }}>
                                      🔒 {unlockHint}
                                    </em>
                                  )}
                                </strong>
                                <span>{sk.desc}</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {roleId === FENG_YE_CI_ROLE_ID && activeSkin === FENG_YE_CI_SKIN_ID && (
                        <div className="fyc-modal-showcase">
                          <HolographicSkinCard compact autoCycle showControls />
                          <div>
                            <div className="fyc-serial-editor">
                              <span>无双收藏编号</span>
                              <input
                                type="text"
                                className="fyc-serial-input"
                                value={wushuangSerial}
                                maxLength={12}
                                onChange={(e) => saveWushuangSerial(e.target.value)}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                      {roleId === MU_YUN_YAO_ROLE_ID && activeSkin === MU_YUN_YAO_SKIN_ID && (
                        <div className="myy-modal-showcase">
                          <MuYunYaoHoloCard compact />
                          <div className="myy-modal-showcase-copy">
                            <div className="myy-modal-showcase-title">
                              <span>{MU_YUN_YAO_CONFIG.name}</span>
                              <SheepLimitedTierBadge compact />
                            </div>
                            <p>
                              法式古典童话绘本风次顶级限定：含 3D 全息烫金书封闪卡、破框动态头像、立体童话书牌桌、三处「云朵小羊」技能交互与晴窗丁达尔结算底板。
                            </p>
                          </div>
                        </div>
                      )}
                      {roleId === YIN_LIN_DU_ROLE_ID && activeSkin === YIN_LIN_DU_SKIN_ID && (
                        <div className="yld-modal-showcase">
                          <YinLinDuHoloCard compact />
                          <div className="yld-modal-showcase-copy">
                            <div className="yld-modal-showcase-title">
                              <span>{YIN_LIN_DU_CONFIG.name}</span>
                              <PreciousSilverTierBadge compact />
                            </div>
                            <p>
                              苗疆青蓝银墨写意画卷珍品传说全配置：含 3D 苗银拉丝闪卡、蝶冠银鱼破框头像、动态水墨牌桌、双技能【洄游】【隐匿】与全套适配牌序倒转的大牌特效及专属画卷结算底板。
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            );
          })()}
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
