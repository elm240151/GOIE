// 角色头像组件：自动尝试加载 client/public/avatars/<roleId>.png，无图时优雅回落为首字占位。
import { useEffect, useState } from 'react';
import type { RoleDef } from '@gdys/shared';

interface Props {
  role: Pick<RoleDef, 'id' | 'name'>;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/** 根据 role.id 映射到一组克制的低饱和东方古色（零绿色） */
const TONES = ['tone-ochre', 'tone-vermilion', 'tone-indigo', 'tone-plum', 'tone-bronze', 'tone-sepia'] as const;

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

export default function RoleAvatar({ role, size = 'md', className = '' }: Props) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [role.id]);

  const tone = toneOf(role.id);
  const src = `/avatars/${role.id}.png`;

  return (
    <div className={`role-avatar role-avatar-${size} ${tone} ${className}`.trim()} aria-hidden="true">
      {!failed ? (
        <img
          src={src}
          alt={role.name}
          className="role-avatar-img"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="role-avatar-fallback">{roleInitial(role.name)}</span>
      )}
    </div>
  );
}
