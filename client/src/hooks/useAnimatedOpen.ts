// 弹窗两阶段开关动画钩子：开启即刻挂载，关闭先播退场动画再卸载（支持减弱动态）。
import { useEffect, useState } from 'react';

export function useAnimatedOpen(open: boolean, durationMs = 220): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!mounted) return;
    const reduce =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduce) {
      setMounted(false);
      setClosing(false);
      return;
    }
    setClosing(true);
    const t = window.setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, durationMs);
    return () => window.clearTimeout(t);
  }, [open, mounted, durationMs]);

  return { mounted, closing };
}
