// 角色头像组件：支持皮肤头像三级回落（皮肤图 -> 默认图 -> 首字色盘占位）。
import { memo, useEffect, useState } from 'react';
import type { RoleDef } from '@gdys/shared';
import { getRoleSkinId, loadSkins, useSkins } from '../skins';

interface Props {
  role: Pick<RoleDef, 'id' | 'name'>;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** 可选指定皮肤 ID；未传则读取当前全局配置 */
  skinId?: string;
  /** 可选指定头像框 ID；未传则读取当前全局配置 */
  frameId?: string;
}

/** 现代低饱和粉彩色盘（零绿色） */
const TONES = ['tone-blue', 'tone-indigo', 'tone-lavender', 'tone-rose', 'tone-amber', 'tone-slate'] as const;
/** 每次打开/刷新页面生成唯一版本号，强制绕过浏览器曾存下的旧图强缓存 */
const AVATAR_SESSION_V = Date.now();
/** 缓存已确认加载失败的完整 URL，避免切换筛选或重渲染时反复请求 404 */
const failedUrls = new Set<string>();
const preloadedUrls = new Set<string>();

/** 静默预加载同角色其他形态头像，切换形态滑动时零闪白 */
export function preloadRoleAvatars(roleIds: readonly string[]): void {
  if (typeof Image === 'undefined') return;
  const loadout = loadSkins();
  for (const id of roleIds) {
    const urls: string[] = [];
    const skinId = getRoleSkinId(id, loadout);
    if (skinId && skinId !== 'default') {
      urls.push(`/avatars/skins/${id}/${skinId}.png?v=${AVATAR_SESSION_V}`);
    }
    urls.push(`/avatars/${id}.png?v=${AVATAR_SESSION_V}`);
    for (const url of urls) {
      if (preloadedUrls.has(url) || failedUrls.has(url)) continue;
      preloadedUrls.add(url);
      const img = new Image();
      img.onerror = () => {
        failedUrls.add(url);
      };
      img.src = url;
    }
  }
}

function toneOf(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return TONES[h % TONES.length]!;
}

/** 去掉「第X席 」前缀后取首字 */
export function roleInitial(name: string): string {
  const clean = name.replace(/^第.{1,2}席\s*/, '').trim();
  return (clean || name).slice(0, 1);
}

type Tier = 'skin' | 'default' | 'fallback';

function resolveInitialTier(roleId: string, skinId: string | undefined): Tier {
  if (skinId && skinId !== 'default') {
    const skinUrl = `/avatars/skins/${roleId}/${skinId}.png?v=${AVATAR_SESSION_V}`;
    if (!failedUrls.has(skinUrl)) return 'skin';
  }
  const defaultUrl = `/avatars/${roleId}.png?v=${AVATAR_SESSION_V}`;
  if (!failedUrls.has(defaultUrl)) return 'default';
  return 'fallback';
}

export default memo(function RoleAvatar({ role, size = 'md', className = '', skinId, frameId }: Props) {
  const skins = useSkins();
  const activeSkinId = skinId ?? getRoleSkinId(role.id, skins);
  const activeFrameId = frameId ?? skins.avatarFrame;

  const [tier, setTier] = useState<Tier>(() => resolveInitialTier(role.id, activeSkinId));

  useEffect(() => {
    setTier(resolveInitialTier(role.id, activeSkinId));
  }, [role.id, activeSkinId]);

  const tone = toneOf(role.id);
  const src =
    tier === 'skin' && activeSkinId
      ? `/avatars/skins/${role.id}/${activeSkinId}.png?v=${AVATAR_SESSION_V}`
      : `/avatars/${role.id}.png?v=${AVATAR_SESSION_V}`;

  return (
    <div
      className={`role-avatar role-avatar-${size} ${tone} ${className}`.trim()}
      data-avatar-frame={activeFrameId}
      aria-hidden="true"
    >
      {tier !== 'fallback' ? (
        <img
          src={src}
          alt={role.name}
          className="role-avatar-img"
          loading="lazy"
          decoding="async"
          onError={() => {
            failedUrls.add(src);
            if (tier === 'skin') {
              const defaultUrl = `/avatars/${role.id}.png?v=${AVATAR_SESSION_V}`;
              setTier(failedUrls.has(defaultUrl) ? 'fallback' : 'default');
            } else {
              setTier('fallback');
            }
          }}
        />
      ) : (
        <span className="role-avatar-fallback">{roleInitial(role.name)}</span>
      )}
    </div>
  );
});
