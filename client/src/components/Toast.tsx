// 顶部播报：
// 1. 技能触发采用队列化单条展示（activeSkillToast），统一格式「[玩家名] 发动 [技能名]（对 [目标]）：简短效果」，
//    高对比度深色底板 + 放大加粗亮金技能名，连续触发依次顺播不互相重叠遮挡；
// 2. 常规提示 / 错误走独立轻通道，同样高对比度清晰可读。
import { memo } from 'react';
import { useStore } from '../store';

const ICON: Record<string, string> = { skill: '⚡', info: '💬', error: '⚠️' };

function Toast() {
  const activeSkill = useStore((s) => s.activeSkillToast);
  const dismissSkill = useStore((s) => s.dismissSkillToast);
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);

  if (!activeSkill && toasts.length === 0) return null;

  return (
    <div className="toast-stack" aria-live="polite">
      {activeSkill && (
        <button
          key={activeSkill.id}
          type="button"
          className="toast toast-skill"
          onClick={dismissSkill}
          title={activeSkill.formatted}
        >
          <span className="toast-icon" aria-hidden="true">⚡</span>
          <span className="toast-skill-body">
            <span className="toast-skill-head">
              <strong className="toast-skill-actor">{activeSkill.actor}</strong>
              <span className="toast-skill-verb">发动</span>
              <strong className="toast-skill-name">【{activeSkill.skill}】</strong>
              {activeSkill.target && (
                <span className="toast-skill-target">对 {activeSkill.target}</span>
              )}
            </span>
            <span className="toast-skill-effect">{activeSkill.effect}</span>
          </span>
        </button>
      )}
      {toasts.map((t) => (
        <button key={t.id} type="button" className={`toast toast-${t.kind}`} onClick={() => dismiss(t.id)}>
          <span className="toast-icon" aria-hidden="true">{ICON[t.kind]}</span>
          <span className="toast-text">{t.text}</span>
        </button>
      ))}
    </div>
  );
}

export default memo(Toast);
