import { useSyncExternalStore } from "react";

import { getBoot, subscribeBoot } from "../state";

/** 页面现在处在哪一步（加载中、能用了、让给别的标签页了、打不开），见 ../state.ts */
export const useBoot = () => useSyncExternalStore(subscribeBoot, getBoot);
