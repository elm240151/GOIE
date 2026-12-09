// 角色卡片：收藏级武将牌笺——香槟金头带 + 姓名徽章 + 墨印技能标签。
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
  // 取角色名最有辨识度的首字作为印章徽章（去掉「第X席 」前缀）
  const cleanName = def.name.replace(/^第.{1,2}席\s*/, '');
  const crestChar = cleanName.slice(0, 1);

  return (
    <button
      type="button"
      className={`role-card ${mine ? 'role-mine' : ''} ${takenByOther ? 'role-taken' : ''}`}
      disabled={disabled || takenBy !== null}
      onClick={onSelect}
    >
      <div className="role-head">
        <div className="role-head-left">
          <span className="role-crest" aria-hidden="true">{crestChar}</span>
          <div className="role-name">{def.name}</div>
        </div>
        {(mine || takenByOther) && (
          <span className={`role-status ${mine ? 'role-status-mine' : 'role-status-taken'}`}>
            {mine ? STR.room.roleYours : STR.room.roleTaken.replace('{name}', takenBy!)}
          </span>
        )}
      </div>
      <div className="role-skills-list">
        {def.skills.map((s) => (
          <div key={s.id} className="role-skill-block">
            <div className="role-skill">
              <span className="role-skill-pill">{s.name}</span>
              {s.locked && <em className="role-locked-tag">{STR.room.lockedSkill}</em>}
            </div>
            <div className="role-desc">{s.description}</div>
          </div>
        ))}
      </div>
    </button>
  );
}
