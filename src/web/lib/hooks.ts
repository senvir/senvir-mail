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

/** 多宽算电脑：和样式里的 md 断点一致 */
export const DESKTOP_QUERY = "(min-width: 768px)";

/** 现在是不是电脑的宽度。只在点的那一刻问，不用跟着窗口变化重画。 */
export const isDesktop = () => window.matchMedia(DESKTOP_QUERY).matches;
