import { useEffect, useState } from "react";

/** 值停下来不变 delay 毫秒后才跟上（搜索框用：打字时不每敲一个字就查一次） */
export function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

const SPIN_MS = 700;
const SPIN_CLASS = "motion-safe:[&_svg]:animate-spin motion-safe:[&_svg]:[animation-duration:700ms]";

/** 转圈动画至少转完一整圈再停：接口几十毫秒就回来时，图标不会转到一半突然弹回原位 */
export function useSpinning(active: boolean) {
  const [spinning, setSpinning] = useState(active);
  if (active && !spinning) setSpinning(true);
  // 兜底：后台标签页或系统关闭动效时 animationiteration 不会触发，到一圈时间后自然收尾
  useEffect(() => {
    if (active || !spinning) return;
    const timer = window.setTimeout(() => setSpinning(false), SPIN_MS + 50);
    return () => window.clearTimeout(timer);
  }, [active, spinning]);
  return {
    className: spinning ? SPIN_CLASS : undefined,
    onAnimationIteration: spinning
      ? () => {
          if (!active) setSpinning(false);
        }
      : undefined,
  };
}

/** 多宽算电脑：和样式里的 md 断点一致 */
export const DESKTOP_QUERY = "(min-width: 768px)";

/** 现在是不是电脑的宽度。只在点的那一刻问，不用跟着窗口变化重画。 */
export const isDesktop = () => window.matchMedia(DESKTOP_QUERY).matches;
