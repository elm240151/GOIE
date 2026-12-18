// 分段标签滑动高亮块钩子：精准测量当前选中 tab 的位置与尺寸，支持多形态与换行。
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

export function useSlidingThumb(activeKey: string | number | undefined) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [thumbStyle, setThumbStyle] = useState<CSSProperties>({});
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const activeEl = container.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (!activeEl) {
        setReady(false);
        return;
      }
      setThumbStyle({
        transform: `translate3d(${activeEl.offsetLeft}px, ${activeEl.offsetTop}px, 0)`,
        width: `${activeEl.offsetWidth}px`,
        height: `${activeEl.offsetHeight}px`,
      });
      setReady(true);
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    return () => ro.disconnect();
  }, [activeKey]);

  return { containerRef, thumbStyle, ready };
}
