// 大厅：Google Material 3 现代轻盈美学——大零壹帝国军事战略部门指导纲要。
import { useState } from 'react';
import { listRoles, type RoomMode } from '@gdys/shared';
import { useStore } from '../store';
import { STR } from '../strings';
import StatsModal from '../components/StatsModal';
import SkinModal from '../components/SkinModal';
import RenameModal from '../components/RenameModal';
import ShopGachaModal, { type ShopModalTab } from '../components/ShopGachaModal';
import AdminModal from '../components/AdminModal';

/** 极简现代四芒星徽（Google 蓝紫渐变） */
function GoogleSparkEmblem() {
  return (
    <svg className="g-emblem" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="gSparkGrad" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--ds-brand-grad-a)" />
          <stop offset="55%" stopColor="var(--ds-brand-grad-b)" />
          <stop offset="100%" stopColor="var(--ds-brand-grad-c)" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="36" height="36" rx="12" fill="var(--ds-accent-soft)" />
      <path
        d="M20 8C20.8 14.6 25.4 19.2 32 20C25.4 20.8 20.8 25.4 20 32C19.2 25.4 14.6 20.8 8 20C14.6 19.2 19.2 14.6 20 8Z"
        fill="url(#gSparkGrad)"
      />
    </svg>
  );
}

export default function Lobby() {
  const connected = useStore((s) => s.connected);
  const authProfile = useStore((s) => s.authProfile);
  const playerName = useStore((s) => s.playerName);
  const createRoom = useStore((s) => s.createRoom);
  const joinRoom = useStore((s) => s.joinRoom);
  const logoutAccount = useStore((s) => s.logoutAccount);
  const setScreen = useStore((s) => s.setScreen);
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<RoomMode>('casual');
  const [busy, setBusy] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [skinOpen, setSkinOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const [shopTab, setShopTab] = useState<ShopModalTab>('gacha');
  const [adminOpen, setAdminOpen] = useState(false);

  const openShop = (tab: ShopModalTab = 'gacha') => {
    setShopTab(tab);
    setShopOpen(true);
  };

  const roleCount = listRoles().length;
  const displayName = (authProfile?.nickname ?? playerName).trim();
  const canJoin = /^\d{6}$/.test(code) && displayName.length > 0;

  const doCreate = async () => {
    setBusy(true);
    await createRoom(mode);
    setBusy(false);
  };
  const doJoin = async () => {
    if (!canJoin) return;
    setBusy(true);
    await joinRoom(code);
    setBusy(false);
  };

  return (
    <div className="screen lobby">
      {authProfile && (
        <aside className="g-account-corner" aria-label="账号管理">
          <div className="g-account-info">
            <span className="g-account-nick">{authProfile.nickname}</span>
            <span className="g-account-id">ID: {authProfile.playerId}</span>
            {authProfile.isAdmin && <span className="g-account-admin-tag">管理员</span>}
            <span className="g-account-pts">{authProfile.points} 点</span>
            <span className="g-account-pts is-tokens">{authProfile.gachaTokens} 积分</span>
          </div>
          <span className="g-account-divider" aria-hidden="true" />
          <div className="g-account-actions">
            {authProfile.isAdmin && (
              <button
                type="button"
                className="g-corner-btn is-admin"
                onClick={() => setAdminOpen(true)}
              >
                管理后台
              </button>
            )}
            <button
              type="button"
              className="g-corner-btn"
              onClick={() => setRenameOpen(true)}
            >
              改名
            </button>
            <button
              type="button"
              className="g-corner-btn is-switch"
              onClick={() => void logoutAccount()}
            >
              切换账号
            </button>
          </div>
        </aside>
      )}
      <main className="g-lobby-shell">
        <header className="g-lobby-hero">
          <GoogleSparkEmblem />
          <div className="g-lobby-eyebrow">{STR.lobby.empireHeader}</div>
          <h1 className="g-lobby-title">{STR.lobby.title}</h1>
          <div className="g-lobby-meta-row">
            <span className={`g-status-chip ${connected ? 'is-on' : 'is-off'}`}>
              <span className="g-status-dot" aria-hidden="true" />
              {connected ? STR.lobby.online : STR.lobby.offline}
            </span>
            <span className="g-roster-chip">
              {STR.lobby.rosterStat.replace('{n}', String(roleCount))}
            </span>
          </div>
        </header>

        <section className="g-lobby-card">
          <div className="g-identity-bar">
            <div className="g-identity-meta">
              <span className="g-identity-label">{STR.lobby.nameLabel}</span>
              <strong className="g-identity-name">
                {displayName || '未登录'}
                {authProfile?.isAdmin && <em className="g-account-admin-tag">管理员</em>}
              </strong>
            </div>
            {authProfile && (
              <button
                type="button"
                className="g-identity-edit"
                onClick={() => setRenameOpen(true)}
              >
                修改昵称
              </button>
            )}
          </div>

          <div className="g-mode-group" role="radiogroup" aria-label={STR.lobby.modeLabel}>
            <span className="g-mode-label">{STR.lobby.modeLabel}</span>
            <div className="g-mode-options" data-mode={mode}>
              <span className="g-mode-thumb" aria-hidden="true" />
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'casual'}
                className={`g-mode-btn ${mode === 'casual' ? 'is-active' : ''}`}
                onClick={() => setMode('casual')}
              >
                <strong>{STR.lobby.modeCasual}</strong>
                <span>{STR.lobby.modeCasualDesc}</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'match'}
                className={`g-mode-btn ${mode === 'match' ? 'is-active' : ''}`}
                onClick={() => setMode('match')}
              >
                <strong>{STR.lobby.modeMatch}</strong>
                <span>{STR.lobby.modeMatchDesc}</span>
              </button>
            </div>
          </div>

          <button
            className="btn g-btn-filled"
            disabled={busy || !connected || !displayName}
            onClick={doCreate}
          >
            {STR.lobby.create}
          </button>

          <div className="g-divider">
            <span>{STR.lobby.orJoin}</span>
          </div>

          <div className="g-join-row">
            <input
              className="g-code-input"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !busy && connected && canJoin) void doJoin();
              }}
              placeholder={STR.lobby.codePlaceholder}
              inputMode="numeric"
            />
            <button
              className="btn g-btn-tonal"
              disabled={busy || !connected || !canJoin}
              onClick={doJoin}
            >
              {STR.lobby.join}
            </button>
          </div>
        </section>

        <section className="g-bp-entry" aria-label="纯 BP 模拟器">
          <div className="g-bp-entry-text">
            <strong>纯 BP 模拟器 · 线下辅助器</strong>
            <span>不走对局引擎，快速完成 Ban/Pick、录入胜负并同步战绩</span>
          </div>
          <button
            type="button"
            className="btn g-btn-tonal g-bp-entry-btn"
            disabled={busy || !connected}
            onClick={() => setScreen('bp')}
          >
            进入纯 BP 模拟器 →
          </button>
        </section>

        <footer className="g-lobby-foot">
          <button
            type="button"
            className="g-text-btn"
            disabled={busy || !connected}
            onClick={() => openShop('gacha')}
          >
            ✦ 皮肤商城 &amp; 祈愿抽奖
          </button>
          <button
            type="button"
            className="g-text-btn"
            onClick={() => setSkinOpen(true)}
          >
            {STR.skins.entry}
          </button>
          <button
            type="button"
            className="g-text-btn"
            disabled={busy || !connected}
            onClick={() => setStatsOpen(true)}
          >
            历史战绩与角色统计
          </button>
          <button
            type="button"
            className="g-text-btn"
            disabled={busy || !connected}
            onClick={() => setScreen('scoreboard')}
          >
            {STR.lobby.scores} →
          </button>
        </footer>
      </main>
      <SkinModal
        open={skinOpen}
        onClose={() => setSkinOpen(false)}
        onOpenShop={(tab) => {
          setSkinOpen(false);
          openShop(tab);
        }}
      />
      <ShopGachaModal open={shopOpen} initialTab={shopTab} onClose={() => setShopOpen(false)} />
      {authProfile?.isAdmin && <AdminModal open={adminOpen} onClose={() => setAdminOpen(false)} />}
      <StatsModal open={statsOpen} onClose={() => setStatsOpen(false)} />
      <RenameModal open={renameOpen} onClose={() => setRenameOpen(false)} />
    </div>
  );
}
