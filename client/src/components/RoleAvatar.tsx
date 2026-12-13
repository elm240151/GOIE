// 角色头像组件：自动尝试加载 client/public/avatars/<roleId>.png，无图时回落为清爽现代色调首字占位。
import { memo, useEffect, useState } from 'react';
import type { RoleDef } from '@gdys/shared';

interface Props {
  role: Pick<RoleDef, 'id' | 'name'>;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** 现代低饱和粉彩色盘（零绿色） */
const TONES = ['tone-blue', 'tone-indigo', 'tone-lavender', 'tone-rose', 'tone-amber', 'tone-slate'] as const;
/** 每次打开/刷新页面生成唯一版本号，强制绕过浏览器曾存下的旧图强缓存 */
const AVATAR_SESSION_V = Date.now();
/** 缓存已确认无头像文件的角色 id，避免切换筛选或重渲染时反复请求 404 */
const failedAvatars = new Set<string>();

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

export default memo(function RoleAvatar({ role, size = 'md', className = '' }: Props) {
  const [failed, setFailed] = useState(() => failedAvatars.has(role.id));

  useEffect(() => {
    setFailed(failedAvatars.has(role.id));
  }, [role.id]);

  const tone = toneOf(role.id);
  const src = `/avatars/${role.id}.png?v=${AVATAR_SESSION_V}`;

  return (
    <div className={`role-avatar role-avatar-${size} ${tone} ${className}`.trim()} aria-hidden="true">
      {!failed ? (
        <img
          src={src}
          alt={role.name}
          className="role-avatar-img"
          loading="lazy"
          decoding="async"
          onError={() => {
            failedAvatars.add(role.id);
            setFailed(true);
          }}
        />
      ) : (
        <span className="role-avatar-fallback">{roleInitial(role.name)}</span>
      )}
    </div>
  );
});
