// 皮肤商城 & 祈愿抽奖弹窗：点数直售、单抽/十连、四阶光效、紫变金改命彩蛋、重复转化、档位宝箱与积分兑换。
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import {
  availableChestCount,
  GACHA_CONFIG,
  hasSkinOwnership,
  SKIN_CATALOG,
  SKIN_QUALITY_CONFIG,
  type GachaItemResult,
  type GachaVisualTier,
  type SkinCatalogItem,
  type SkinQuality,
} from '@gdys/shared';
import { useAnimatedOpen } from '../hooks/useAnimatedOpen';
import { useStore } from '../store';
import { ROLE_SKIN_REGISTRY, setRoleSkin } from '../skins';

export type ShopModalTab = 'gacha' | 'shop' | 'exchange';

interface Props {
  open: boolean;
  initialTab?: ShopModalTab;
  onClose: () => void;
}

interface RevealSession {
  source: 'single' | 'ten' | 'chest';
  items: GachaItemResult[];
  highestTier: GachaVisualTier;
  fakeoutPurpleToGold: boolean;
  totalTokensGained: number;
}

const QUALITY_FILTER_ORDER: { id: 'all' | SkinQuality; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'wushuang', label: '无双限定' },
  { id: 'precious', label: '珍品传说' },
  { id: 'legendary', label: '传说品质' },
  { id: 'epic', label: '史诗品质' },
  { id: 'season', label: '赛季限定' },
];

const TIER_CAPTION: Record<GachaVisualTier, string> = {
  gold: '✦ 流金降临 · 欧气爆发 ✦',
  purple: '✦ 紫韵星芒 · 史诗降临 ✦',
  blue: '✦ 冰蓝微光 · 祈愿应答 ✦',
  white: '✦ 星尘微光 ✦',
};

export default function ShopGachaModal({ open, initialTab = 'gacha', onClose }: Props) {
  const authProfile = useStore((s) => s.authProfile);
  const buySkin = useStore((s) => s.buySkin);
  const exchangeSkin = useStore((s) => s.exchangeSkin);
  const pullGacha = useStore((s) => s.pullGacha);
  const claimGachaChest = useStore((s) => s.claimGachaChest);
  const toast = useStore((s) => s.toast);
  const { mounted, closing } = useAnimatedOpen(open, 220);

  const [tab, setTab] = useState<ShopModalTab>(initialTab);
  const [qualityFilter, setQualityFilter] = useState<'all' | SkinQuality>('all');
  const [showOdds, setShowOdds] = useState(false);
  const [busy, setBusy] = useState(false);

  // 抽奖演出状态
  const [reveal, setReveal] = useState<RevealSession | null>(null);
  const [stage, setStage] = useState<'idle' | 'beam' | 'cards'>('idle');
  const [beamTier, setBeamTier] = useState<GachaVisualTier>('white');
  const [beamShatter, setBeamShatter] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [tokenPulsing, setTokenPulsing] = useState(false);
  const [flippedIndices, setFlippedIndices] = useState<number[]>([]);
  const [convertedIndices, setConvertedIndices] = useState<number[]>([]);
  const [wushuangSpotlight, setWushuangSpotlight] = useState<GachaItemResult | null>(null);

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTimers = () => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  };

  const schedule = (fn: () => void, ms: number) => {
    const t = setTimeout(fn, ms);
    timersRef.current.push(t);
    return t;
  };

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    } else {
      clearTimers();
      setReveal(null);
      setStage('idle');
      setFlippedIndices([]);
      setConvertedIndices([]);
      setWushuangSpotlight(null);
    }
  }, [open, initialTab]);

  useEffect(() => () => clearTimers(), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage === 'idle') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, stage, onClose]);

  const previewMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const sk of ROLE_SKIN_REGISTRY) {
      m.set(sk.id, sk.preview);
    }
    return m;
  }, []);

  if (!mounted || !authProfile) return null;

  const chestsAvailable = availableChestCount(authProfile);
  const pullsIntoCycle = authProfile.totalPulls % GACHA_CONFIG.pullsPerChest;
  const pullsToNextChest = GACHA_CONFIG.pullsPerChest - pullsIntoCycle;
  const chestPct = Math.round((pullsIntoCycle / GACHA_CONFIG.pullsPerChest) * 100);

  const triggerShake = () => {
    setShaking(false);
    requestAnimationFrame(() => setShaking(true));
    schedule(() => setShaking(false), 520);
  };

  const triggerTokenPulse = () => {
    setTokenPulsing(false);
    requestAnimationFrame(() => setTokenPulsing(true));
    schedule(() => setTokenPulsing(false), 700);
  };

  const startRevealSequence = (session: RevealSession) => {
    clearTimers();
    setReveal(session);
    setFlippedIndices([]);
    setConvertedIndices([]);
    setWushuangSpotlight(null);
    setBeamShatter(false);
    setStage('beam');

    if (session.fakeoutPurpleToGold) {
      // 「紫变金」改命彩蛋：先放紫光 → 停顿瞬间碎裂 → 转为满屏金光 + 震屏
      setBeamTier('purple');
      schedule(() => {
        setBeamShatter(true);
        setBeamTier('gold');
        triggerShake();
      }, 760);
      schedule(() => {
        setBeamShatter(false);
        setStage('cards');
      }, 1780);
    } else {
      setBeamTier(session.highestTier);
      if (session.highestTier === 'gold') {
        triggerShake();
      }
      const dur = session.highestTier === 'gold' ? 1150 : session.highestTier === 'purple' ? 880 : 620;
      schedule(() => {
        setStage('cards');
      }, dur);
    }
  };

  const flipCardAt = (idx: number) => {
    if (!reveal) return;
    setFlippedIndices((prev) => {
      if (prev.includes(idx)) return prev;
      const item = reveal.items[idx];
      if (item) {
        if (item.visualTier === 'gold') {
          triggerShake();
        }
        if (item.isWushuang) {
          schedule(() => setWushuangSpotlight(item), 380);
        }
        // 重复转化动画：先展示完整金/紫皮肤卡面停顿约 0.8s，再化作光点飞向积分栏
        if (item.kind === 'skin' && item.isDuplicate && item.tokensAwarded > 0) {
          schedule(() => {
            setConvertedIndices((cPrev) => (cPrev.includes(idx) ? cPrev : [...cPrev, idx]));
            triggerTokenPulse();
          }, 820);
        }
      }
      return [...prev, idx];
    });
  };

  const handleFlipAll = () => {
    if (!reveal) return;
    reveal.items.forEach((_, idx) => {
      if (!flippedIndices.includes(idx)) {
        schedule(() => flipCardAt(idx), idx * 75);
      }
    });
  };

  const handlePull = async (count: 1 | 10) => {
    if (busy) return;
    setBusy(true);
    const res = await pullGacha(count);
    setBusy(false);
    if (res.ok && res.data) {
      startRevealSequence({
        source: count === 10 ? 'ten' : 'single',
        items: res.data.items,
        highestTier: res.data.highestTier,
        fakeoutPurpleToGold: res.data.fakeoutPurpleToGold,
        totalTokensGained: res.data.totalTokensGained,
      });
    }
  };

  const handleClaimChest = async () => {
    if (busy || chestsAvailable <= 0) return;
    setBusy(true);
    const res = await claimGachaChest();
    setBusy(false);
    if (res.ok && res.data) {
      startRevealSequence({
        source: 'chest',
        items: [res.data.item],
        highestTier: res.data.item.visualTier,
        fakeoutPurpleToGold: false,
        totalTokensGained: res.data.item.tokensAwarded,
      });
    }
  };

  const handleBuy = async (skin: SkinCatalogItem) => {
    if (busy || skin.directPrice === null) return;
    if (!window.confirm(`确认花费 ${skin.directPrice} 游戏点数购买【${skin.roleName} · ${skin.name}】？`)) return;
    setBusy(true);
    const res = await buySkin(skin.id);
    setBusy(false);
    if (res.ok) {
      toast('info', `已解锁皮肤【${skin.roleName} · ${skin.name}】`);
    }
  };

  const handleExchange = async (skin: SkinCatalogItem) => {
    if (busy || skin.exchangePrice === null) return;
    if (!window.confirm(`确认消耗 ${skin.exchangePrice} 抽奖积分兑换【${skin.roleName} · ${skin.name}】？`)) return;
    setBusy(true);
    const res = await exchangeSkin(skin.id);
    setBusy(false);
    if (res.ok) {
      toast('info', `已成功兑换【${skin.roleName} · ${skin.name}】`);
    }
  };

  const handleEquip = (skin: SkinCatalogItem) => {
    setRoleSkin(skin.roleId, skin.id);
    toast('info', `已为 ${skin.roleName} 装备皮肤「${skin.name}」`);
  };

  const shopList = SKIN_CATALOG.filter((s) => qualityFilter === 'all' || s.quality === qualityFilter);
  const exchangeList = SKIN_CATALOG.filter((s) => s.exchangePrice !== null);

  const allFlipped = reveal ? flippedIndices.length >= reveal.items.length : false;

  return createPortal(
    <div
      className={`shop-backdrop ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="皮肤商城与祈愿抽奖"
      onClick={(e) => {
        if (e.target === e.currentTarget && stage === 'idle') onClose();
      }}
    >
      <div className={`shop-modal ${closing ? 'is-closing' : ''} ${shaking ? 'is-shaking' : ''}`}>
        <header className="shop-header">
          <div className="shop-title-group">
            <h2>皮肤商城 &amp; 祈愿抽奖</h2>
            {authProfile.isAdmin && <span className="shop-admin-pill">管理员全皮特权</span>}
          </div>
          <div className="shop-wallet">
            <span className="shop-currency-pill is-points">
              <span>游戏点数</span>
              <strong>{authProfile.points}</strong>
            </span>
            <span className={`shop-currency-pill is-tokens ${tokenPulsing ? 'is-pulsing' : ''}`}>
              <span>抽奖积分</span>
              <strong>{authProfile.gachaTokens}</strong>
            </span>
            <button type="button" className="shop-close-btn" onClick={onClose}>
              关闭
            </button>
          </div>
        </header>

        <nav className="shop-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'gacha'}
            className={`shop-tab ${tab === 'gacha' ? 'is-active' : ''}`}
            onClick={() => setTab('gacha')}
          >
            祈愿抽奖
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'shop'}
            className={`shop-tab ${tab === 'shop' ? 'is-active' : ''}`}
            onClick={() => setTab('shop')}
          >
            皮肤商城
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'exchange'}
            className={`shop-tab ${tab === 'exchange' ? 'is-active' : ''}`}
            onClick={() => setTab('exchange')}
          >
            积分兑换
          </button>
        </nav>

        <div className="shop-body">
          {tab === 'gacha' && (
            <div className="shop-tab-panel" key="gacha">
              <section className="gacha-hero">
                <div className="gacha-hero-top">
                  <div>
                    <h3 className="gacha-hero-title">星穹祈愿 · 无双限定奖池</h3>
                    <p className="gacha-hero-sub">
                      单抽 {GACHA_CONFIG.singleCost} 点数 · 十连 {GACHA_CONFIG.tenCost} 点数。抽中无双限定或珍品传说触发全服金色播报，重复皮肤自动转化为高额抽奖积分。
                    </p>
                  </div>
                  <div className="gacha-featured-row">
                    {SKIN_CATALOG.filter((s) => s.quality === 'wushuang' || s.quality === 'precious').map((s) => (
                      <div className="gacha-featured-chip" key={s.id}>
                        <span
                          className="gacha-featured-swatch"
                          style={{ background: previewMap.get(s.id) ?? '#444' }}
                        />
                        <span>
                          <strong>{s.name}</strong> · {SKIN_QUALITY_CONFIG[s.quality].label}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="gacha-chest-bar">
                  <div className="gacha-chest-info">
                    <div className="gacha-chest-meta">
                      <span>
                        档位宝箱进度（累计 <strong>{authProfile.totalPulls}</strong> 抽 · 已领 {authProfile.claimedChests} 个）
                      </span>
                      <span>
                        {chestsAvailable > 0
                          ? `当前可领 ${chestsAvailable} 个宝箱`
                          : `距下个宝箱还差 ${pullsToNextChest} 抽`}
                      </span>
                    </div>
                    <div className="gacha-progress-track">
                      <div className="gacha-progress-fill" style={{ width: `${chestPct}%` }} />
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`gacha-chest-btn ${chestsAvailable > 0 ? 'is-ready' : ''}`}
                    disabled={busy || chestsAvailable <= 0}
                    onClick={() => void handleClaimChest()}
                  >
                    {chestsAvailable > 0 ? `开启档位宝箱（${chestsAvailable}）` : '每 10 抽可领宝箱'}
                  </button>
                </div>

                <div className="gacha-cta-row">
                  <button
                    type="button"
                    className="gacha-pull-btn"
                    disabled={busy || authProfile.points < GACHA_CONFIG.singleCost}
                    onClick={() => void handlePull(1)}
                  >
                    <strong>祈愿一次</strong>
                    <span>{GACHA_CONFIG.singleCost} 游戏点数</span>
                  </button>
                  <button
                    type="button"
                    className="gacha-pull-btn is-ten"
                    disabled={busy || authProfile.points < GACHA_CONFIG.tenCost}
                    onClick={() => void handlePull(10)}
                  >
                    <strong>祈愿十连</strong>
                    <span>{GACHA_CONFIG.tenCost} 游戏点数（立省 50 点 · 必得 1 个档位宝箱）</span>
                  </button>
                </div>
              </section>

              <button
                type="button"
                className="gacha-odds-toggle"
                onClick={() => setShowOdds((v) => !v)}
              >
                {showOdds ? '收起概率公示与兑换规则 ▲' : '查看概率公示与重复转化规则 ▼'}
              </button>

              {showOdds && (
                <div className="gacha-odds-box">
                  <div>
                    <h4>单抽奖池概率（重复皮肤自动转化积分）</h4>
                    <ul>
                      <li>无双限定直出：0.5%（重复转 398 积分）</li>
                      <li>珍品传说：1.0%（重复转 148 积分）</li>
                      <li>传说品质：2.5%（重复转 98 积分）</li>
                      <li>史诗品质：5.0%（重复转 58 积分）</li>
                      <li>勇者品质：6.0%（重复/暂无皮肤直接给 28 积分）</li>
                      <li>大额积分 48（5%）/ 中额 28（20%）/ 小额 18（40%）/ 基础 8（20%）</li>
                    </ul>
                  </div>
                  <div>
                    <h4>每 10 抽档位宝箱概率</h4>
                    <ul>
                      <li>巨额积分 88：10.0%（金光）</li>
                      <li>大额积分 58：30.0%（紫光）</li>
                      <li>中额积分 28：45.0%（蓝光）</li>
                      <li>随机史诗皮肤：9.0%（重复转 58 积分）</li>
                      <li>随机传说皮肤：4.5%（重复转 98 积分）</li>
                      <li>随机珍品传说：1.5%（重复转 148 积分）</li>
                    </ul>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'shop' && (
            <div className="shop-tab-panel" key="shop">
              <div className="shop-filter-row">
                {QUALITY_FILTER_ORDER.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`shop-filter-chip ${qualityFilter === f.id ? 'is-active' : ''}`}
                    onClick={() => setQualityFilter(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="shop-grid">
                {shopList.map((skin, idx) => {
                  const owned = hasSkinOwnership(authProfile, skin.id);
                  const qMeta = SKIN_QUALITY_CONFIG[skin.quality];
                  return (
                    <article
                      className={`shop-skin-card q-${skin.quality}`}
                      style={{ '--i': idx } as CSSProperties}
                      key={skin.id}
                    >
                      <div
                        className="shop-skin-banner"
                        style={{ background: previewMap.get(skin.id) ?? '#334' }}
                      >
                        <span className={`shop-quality-badge q-${skin.quality}`}>
                          {skin.tagLabel && skin.tagLabel !== qMeta.label ? `${qMeta.label} · ${skin.tagLabel}` : qMeta.label}
                        </span>
                        {owned && (
                          <span className="shop-owned-pill">
                            {skin.quality === 'season' ? '免费可用' : authProfile.isAdmin ? '全皮特权' : '已拥有'}
                          </span>
                        )}
                      </div>
                      <div className="shop-skin-info">
                        <div className="shop-skin-name">{skin.name}</div>
                        <div className="shop-skin-role">适用角色：{skin.roleName}</div>
                        <div className="shop-skin-foot">
                          {skin.directPrice === 0 ? (
                            <span className="shop-price">免费（0 点数）</span>
                          ) : skin.directPrice !== null ? (
                            <span className="shop-price">{skin.directPrice} 点数</span>
                          ) : (
                            <span className="shop-price is-muted">仅限抽奖 / 积分兑换</span>
                          )}

                          {owned ? (
                            <button
                              type="button"
                              className="shop-action-btn is-equip"
                              onClick={() => handleEquip(skin)}
                            >
                              立即装备
                            </button>
                          ) : skin.directPrice !== null ? (
                            <button
                              type="button"
                              className="shop-action-btn"
                              disabled={busy || authProfile.points < skin.directPrice}
                              onClick={() => void handleBuy(skin)}
                            >
                              立即购买
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="shop-action-btn"
                              onClick={() => setTab('gacha')}
                            >
                              前往祈愿
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'exchange' && (
            <div className="shop-grid shop-tab-panel" key="exchange">
              {exchangeList.map((skin, idx) => {
                const owned = hasSkinOwnership(authProfile, skin.id);
                const qMeta = SKIN_QUALITY_CONFIG[skin.quality];
                const price = skin.exchangePrice!;
                return (
                  <article
                    className={`shop-skin-card q-${skin.quality}`}
                    style={{ '--i': idx } as CSSProperties}
                    key={skin.id}
                  >
                    <div
                      className="shop-skin-banner"
                      style={{ background: previewMap.get(skin.id) ?? '#334' }}
                    >
                      <span className={`shop-quality-badge q-${skin.quality}`}>
                        {skin.tagLabel && skin.tagLabel !== qMeta.label ? `${qMeta.label} · ${skin.tagLabel}` : qMeta.label}
                      </span>
                      {owned && (
                        <span className="shop-owned-pill">
                          {authProfile.isAdmin ? '全皮特权' : '已拥有'}
                        </span>
                      )}
                    </div>
                    <div className="shop-skin-info">
                      <div className="shop-skin-name">{skin.name}</div>
                      <div className="shop-skin-role">适用角色：{skin.roleName}</div>
                      <div className="shop-skin-foot">
                        <span className="shop-price is-token">{price} 积分</span>
                        {owned ? (
                          <button
                            type="button"
                            className="shop-action-btn is-equip"
                            onClick={() => handleEquip(skin)}
                          >
                            立即装备
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="shop-action-btn"
                            disabled={busy || authProfile.gachaTokens < price}
                            onClick={() => void handleExchange(skin)}
                          >
                            立即兑换
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* ── 抽奖演出舞台 ── */}
        {reveal && stage !== 'idle' && (
          <div className="gacha-stage">
            {stage === 'beam' && (
              <div className={`gacha-beam-scene tier-${beamTier} ${beamShatter ? 'is-shatter' : ''}`}>
                <button
                  type="button"
                  className="gacha-beam-skip"
                  onClick={() => {
                    clearTimers();
                    setStage('cards');
                  }}
                >
                  跳过开场
                </button>
                <div className="gacha-beam-flash" aria-hidden="true" />
                <div className="gacha-beam-ring" aria-hidden="true" />
                <div className="gacha-beam-pillar" aria-hidden="true" />
                <div className="gacha-beam-caption">
                  {beamShatter ? '✦ 紫碎金生 · 逆天改命 ✦' : TIER_CAPTION[beamTier]}
                </div>
              </div>
            )}

            {stage === 'cards' && (
              <div className="gacha-cards-wrap">
                <div className="gacha-cards-head">
                  <h3>
                    {reveal.source === 'chest'
                      ? '档位宝箱开启结果'
                      : reveal.source === 'ten'
                        ? '十连祈愿结果（点击单张翻开或一键全开）'
                        : '单抽祈愿结果（点击牌面翻开）'}
                  </h3>
                  <div className="gacha-stage-actions">
                    {!allFlipped && (
                      <button type="button" className="shop-action-btn" onClick={handleFlipAll}>
                        一键全开
                      </button>
                    )}
                    <button
                      type="button"
                      className="shop-close-btn"
                      onClick={() => {
                        clearTimers();
                        setReveal(null);
                        setStage('idle');
                      }}
                    >
                      {allFlipped ? '收下奖励' : '关闭'}
                    </button>
                  </div>
                </div>

                <div className={`gacha-cards-grid ${reveal.items.length === 1 ? 'is-single' : ''}`}>
                  {reveal.items.map((item, idx) => {
                    const flipped = flippedIndices.includes(idx);
                    const converted = convertedIndices.includes(idx);
                    const swatch = item.skinId ? previewMap.get(item.skinId) : undefined;
                    return (
                      <div
                        key={idx}
                        role="button"
                        tabIndex={0}
                        style={{ '--i': idx } as CSSProperties}
                        className={`gacha-card-slot tier-${item.visualTier} ${item.isWushuang ? 'is-wushuang' : ''} ${flipped ? 'is-flipped' : ''} ${converted ? 'is-dup-converted' : ''}`}
                        onClick={() => flipCardAt(idx)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            flipCardAt(idx);
                          }
                        }}
                      >
                        <div className="gacha-card-inner">
                          <div className="gacha-card-face gacha-card-back">
                            <span className="gacha-back-emblem">✦</span>
                            <span className="gacha-back-hint">点击翻开</span>
                          </div>
                          <div className="gacha-card-face gacha-card-front">
                            <span className="gacha-front-sheen" aria-hidden="true" />
                            <span className="gacha-front-tag">{item.label}</span>
                            {item.kind === 'skin' ? (
                              <>
                                <span
                                  className="gacha-front-swatch"
                                  style={{ background: swatch ?? 'linear-gradient(135deg,#ffd278,#8e2432)' }}
                                />
                                <span className="gacha-front-name">{item.skinName}</span>
                                <span className="gacha-front-sub">
                                  {item.roleName}
                                  {item.isDuplicate ? ' · 已有' : ' · 新解锁'}
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="gacha-front-token-orb">+{item.tokensAwarded}</span>
                                <span className="gacha-front-name">{item.tokensAwarded} 积分</span>
                                <span className="gacha-front-sub">可用于积分兑换</span>
                              </>
                            )}
                            {converted && (
                              <>
                                <div className="gacha-dup-motes" aria-hidden="true">
                                  <span />
                                  <span />
                                  <span />
                                  <span />
                                  <span />
                                </div>
                                <div className="gacha-dup-float">重复转化 +{item.tokensAwarded} 积分</div>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 无双限定红金二段爆发专属大字弹窗 */}
            {wushuangSpotlight && (
              <div className="wushuang-burst-overlay" role="alertdialog" aria-label="无双限定降临">
                <span className="wushuang-burst-kicker">✦ 无双限定 · 红金降临 ✦</span>
                <h2 className="wushuang-burst-title">{wushuangSpotlight.skinName}</h2>
                <p className="wushuang-burst-sub">
                  {wushuangSpotlight.roleName} · 至臻双形态限定
                  {wushuangSpotlight.isDuplicate
                    ? `（已拥有，自动转化为 +${wushuangSpotlight.tokensAwarded} 积分）`
                    : '（已收入皮肤库并同步全服播报）'}
                </p>
                <button
                  type="button"
                  className="shop-action-btn"
                  style={{ padding: '10px 26px', fontSize: 14 }}
                  onClick={() => setWushuangSpotlight(null)}
                >
                  收入囊中
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
