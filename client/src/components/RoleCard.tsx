// 角色卡片：名字、技能名、技能说明；已选/已被他人选状态。
import type { RoleDef } from '@gdys/shared';
import { STR } from '../strings';

interface Props {
  def: RoleDef;
  /** 选了该角色的玩家名（null = 可选） */
  takenBy: string | null;
  mine: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export default function RoleCard({ def, takenBy, mine, disabled, onSelect }: Props) {
  const takenByOther = takenBy !== null && !mine;
  return (
    <button
      type="button"
      className={`role-card ${mine ? 'role-mine' : ''} ${takenByOther ? 'role-taken' : ''}`}
      disabled={disabled || takenBy !== null}
      onClick={onSelect}
    >
      <div className="role-head">
        <div className="role-name">{def.name}</div>
        {(mine || takenByOther) && (
          <span className={`role-status ${mine ? 'role-status-mine' : 'role-status-taken'}`}>
            {mine ? `✓ ${STR.room.roleYours}` : STR.room.roleTaken.replace('{name}', takenBy!)}
          </span>
        )}
      </div>
      <div className="role-skills-list">
        {def.skills.map((s) => (
          <div key={s.id} className="role-skill-block">
            <div className="role-skill">
              【{s.name}】{s.locked && <em className="role-locked-tag">{STR.room.lockedSkill}</em>}
            </div>
            <div className="role-desc">{s.description}</div>
          </div>
        ))}
      </div>
    </button>
  );
}
