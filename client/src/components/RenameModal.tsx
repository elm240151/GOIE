// 自由改名弹窗：修改 players.nickname 并实时同步当前页面及房间内显示名称，固定 player_id 不变。
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAnimatedOpen } from '../hooks/useAnimatedOpen';
import { useStore } from '../store';

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function RenameModal({ open, onClose }: Props) {
  const authProfile = useStore((s) => s.authProfile);
  const renameAccount = useStore((s) => s.renameAccount);
  const { mounted, closing } = useAnimatedOpen(open, 220);
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open && authProfile) {
      setNickname(authProfile.nickname);
      setError('');
    }
  }, [open, authProfile]);

  if (!mounted || !authProfile) return null;

  const trimmed = nickname.trim();
  const handleSave = async () => {
    if (!trimmed) {
      setError('昵称不能为空');
      return;
    }
    if (trimmed.length > 12) {
      setError('昵称长度不能超过 12 个字符');
      return;
    }
    if (trimmed === authProfile.nickname) {
      onClose();
      return;
    }
    setBusy(true);
    setError('');
    const res = await renameAccount(trimmed);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? '修改昵称失败');
      return;
    }
    onClose();
  };

  return createPortal(
    <div
      className={`auth-backdrop is-overlay ${closing ? 'is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="修改昵称"
      onClick={onClose}
    >
      <div className={`auth-card auth-card-compact ${closing ? 'is-closing' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="auth-brand">
          <span className="auth-badge">自由改名</span>
          <h2 className="auth-title">修改游戏内昵称</h2>
          <p className="auth-subtitle">
            登录账号 ID <strong>{authProfile.playerId}</strong> 保持不变，不会影响你的历史战绩归属
          </p>
        </div>

        <div className="auth-step">
          <label className="g-field">
            <span className="auth-field-row">
              <span>新昵称</span>
              <em className="auth-char-count">{trimmed.length}/12</em>
            </span>
            <input
              autoFocus
              value={nickname}
              onChange={(e) => {
                setNickname(e.target.value.slice(0, 12));
                if (error) setError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !busy) void handleSave();
                if (e.key === 'Escape' && !busy) onClose();
              }}
              placeholder="输入新昵称（1-12 个字符）"
              maxLength={12}
            />
          </label>
          {error && <div className="auth-alert is-error">{error}</div>}
          <div className="auth-actions">
            <button type="button" className="btn g-btn-tonal" disabled={busy} onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn g-btn-filled"
              disabled={busy || !trimmed}
              onClick={() => void handleSave()}
            >
              {busy ? '保存中…' : '保存昵称'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
