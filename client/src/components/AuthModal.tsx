// 免密纯 ID 登录弹窗：防手滑建废号二次确认、防误顶号强接管确认、管理员口令保护。
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../store';

export default function AuthModal() {
  const connected = useStore((s) => s.connected);
  const authProfile = useStore((s) => s.authProfile);
  const authChecking = useStore((s) => s.authChecking);
  const authKickedMessage = useStore((s) => s.authKickedMessage);
  const authPendingAction = useStore((s) => s.authPendingAction);
  const loginWithId = useStore((s) => s.loginWithId);
  const clearAuthPending = useStore((s) => s.clearAuthPending);

  const [playerIdInput, setPlayerIdInput] = useState('');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    if (authPendingAction?.kind !== 'passcode') {
      setPasscodeInput('');
    }
  }, [authPendingAction]);

  if (authProfile) return null;

  const handleSubmitId = async () => {
    const clean = playerIdInput.trim();
    if (!clean) {
      setError('请输入账号 ID');
      return;
    }
    if (clean.length > 24) {
      setError('账号 ID 长度不能超过 24 个字符');
      return;
    }
    setBusy(true);
    setError('');
    const res = await loginWithId({ playerId: clean });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? '登录失败');
    }
  };

  const handleConfirmRegister = async () => {
    if (authPendingAction?.kind !== 'register') return;
    setBusy(true);
    setError('');
    const res = await loginWithId({
      playerId: authPendingAction.playerId,
      confirmRegister: true,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? '注册失败');
    }
  };

  const handleSubmitPasscode = async () => {
    if (authPendingAction?.kind !== 'passcode') return;
    const code = passcodeInput.trim();
    if (!code) {
      setError('请输入管理员口令');
      return;
    }
    setBusy(true);
    setError('');
    const res = await loginWithId({
      playerId: authPendingAction.playerId,
      passcode: code,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? '管理员口令错误');
    }
  };

  const handleConfirmTakeover = async () => {
    if (authPendingAction?.kind !== 'takeover') return;
    setBusy(true);
    setError('');
    const res = await loginWithId({
      playerId: authPendingAction.playerId,
      passcode: authPendingAction.passcode,
      forceTakeover: true,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? '接管连接失败');
    }
  };

  return createPortal(
    <div className="auth-backdrop" role="dialog" aria-modal="true" aria-label="账号登录">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="auth-badge">大零壹帝国 · 账号链路</span>
          <h2 className="auth-title">
            {authPendingAction?.kind === 'register'
              ? '确认创建新账号'
              : authPendingAction?.kind === 'passcode'
                ? '管理员身份校验'
                : authPendingAction?.kind === 'takeover'
                  ? '账号当前在线'
                  : '免密纯 ID 登录'}
          </h2>
          <p className="auth-subtitle">
            {authPendingAction?.kind === 'register'
              ? '防手滑提示：请确认你的账号 ID 拼写无误'
              : authPendingAction?.kind === 'passcode'
                ? `账号「${authPendingAction.playerId}」拥有管理员权限，需输入口令`
                : authPendingAction?.kind === 'takeover'
                  ? '防误顶号提示：检测到该账号已有活跃连接'
                  : '输入你的固定账号 ID 即可进入游戏，昵称登录后可随时修改'}
          </p>
        </div>

        {authKickedMessage && !authPendingAction && (
          <div className="auth-alert is-warn">{authKickedMessage}</div>
        )}

        {authChecking && connected ? (
          <div className="auth-checking">
            <span className="auth-spinner" aria-hidden="true" />
            <span>正在自动校验登录态…</span>
          </div>
        ) : !connected ? (
          <div className="auth-checking">
            <span className="auth-spinner" aria-hidden="true" />
            <span>正在连接游戏服务器…</span>
          </div>
        ) : authPendingAction?.kind === 'register' ? (
          <div className="auth-step" key="register">
            <div className="auth-confirm-box">
              <p className="auth-confirm-main">
                该 ID（<strong>{authPendingAction.playerId}</strong>）尚未注册，是否创建新账号？
              </p>
              <p className="auth-confirm-sub">
                新账号默认赠送 4000 游戏点数，初始昵称与 ID 相同，进入大厅后可随时自由改名。
              </p>
            </div>
            {error && <div className="auth-alert is-error">{error}</div>}
            <div className="auth-actions">
              <button
                type="button"
                className="btn g-btn-tonal"
                disabled={busy}
                onClick={() => {
                  setError('');
                  clearAuthPending();
                }}
              >
                返回重输
              </button>
              <button
                type="button"
                className="btn g-btn-filled"
                disabled={busy}
                onClick={() => void handleConfirmRegister()}
              >
                {busy ? '创建中…' : '确认创建新账号'}
              </button>
            </div>
          </div>
        ) : authPendingAction?.kind === 'passcode' ? (
          <div className="auth-step" key="passcode">
            <label className="g-field">
              <span>请输入管理员口令</span>
              <input
                type="password"
                autoFocus
                value={passcodeInput}
                onChange={(e) => {
                  setPasscodeInput(e.target.value);
                  if (error) setError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !busy) void handleSubmitPasscode();
                }}
                placeholder="输入管理员口令"
                maxLength={32}
              />
            </label>
            {error && <div className="auth-alert is-error">{error}</div>}
            <div className="auth-actions">
              <button
                type="button"
                className="btn g-btn-tonal"
                disabled={busy}
                onClick={() => {
                  setError('');
                  clearAuthPending();
                }}
              >
                返回
              </button>
              <button
                type="button"
                className="btn g-btn-filled"
                disabled={busy || !passcodeInput.trim()}
                onClick={() => void handleSubmitPasscode()}
              >
                {busy ? '校验中…' : '验证并登录'}
              </button>
            </div>
          </div>
        ) : authPendingAction?.kind === 'takeover' ? (
          <div className="auth-step" key="takeover">
            <div className="auth-confirm-box is-warn">
              <p className="auth-confirm-main">
                账号 <strong>{authPendingAction.playerId}</strong>
                {authPendingAction.nickname && authPendingAction.nickname !== authPendingAction.playerId
                  ? `（${authPendingAction.nickname}）`
                  : ''}{' '}
                当前在线，是否强制接管连接？
              </p>
              <p className="auth-confirm-sub">
                确认后将立即断开原设备的活跃连接，并由当前页面接管该账号。
              </p>
            </div>
            {error && <div className="auth-alert is-error">{error}</div>}
            <div className="auth-actions">
              <button
                type="button"
                className="btn g-btn-tonal"
                disabled={busy}
                onClick={() => {
                  setError('');
                  clearAuthPending();
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="btn g-btn-filled auth-btn-danger"
                disabled={busy}
                onClick={() => void handleConfirmTakeover()}
              >
                {busy ? '接管中…' : '强制接管连接'}
              </button>
            </div>
          </div>
        ) : (
          <div className="auth-step" key="login">
            <label className="g-field">
              <span>账号 ID</span>
              <input
                autoFocus
                value={playerIdInput}
                onChange={(e) => {
                  setPlayerIdInput(e.target.value.slice(0, 24));
                  if (error) setError('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !busy && playerIdInput.trim()) void handleSubmitId();
                }}
                placeholder="输入固定账号 ID（如 Elm / 你的专属代号）"
                maxLength={24}
              />
            </label>
            {error && <div className="auth-alert is-error">{error}</div>}
            <button
              type="button"
              className="btn g-btn-filled"
              disabled={busy || !playerIdInput.trim()}
              onClick={() => void handleSubmitId()}
            >
              {busy ? '校验中…' : '进入游戏'}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
