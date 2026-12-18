import { type ChangeEvent, type CompositionEvent, useEffect, useRef, useState } from "react";

/**
 * 搜索框配拼音输入法：拼音还没选字上屏的时候，不把"ni h"这种半截内容当搜索词往外报，
 * 选完字（compositionend）才把最终的值交给 onChange。用法：<Input {...useImeInput(value, onChange)} />
 */
export function useImeInput(value: string, onChange: (value: string) => void) {
  const [draft, setDraft] = useState(value);
  const composing = useRef(false);

  // 外面改了值（清空、预填）就跟着变；正在敲拼音时不动，免得把还没上屏的拼音冲掉
  useEffect(() => {
    if (!composing.current) setDraft(value);
  }, [value]);

  return {
    value: draft,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setDraft(event.target.value);
      if (!composing.current) onChange(event.target.value);
    },
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      composing.current = false;
      onChange(event.currentTarget.value);
    },
  };
}
