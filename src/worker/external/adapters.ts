import type { ExternalProvider } from "../db/schema";
import { outlookAdapter } from "./outlook/adapter";
import type { ExternalAdapter } from "./types";

const ADAPTERS: Record<ExternalProvider, ExternalAdapter> = {
  outlook: outlookAdapter,
};

/** 按邮箱类型拿适配器；以后加 Gmail、QQ 这些，在这里多登记一个就行 */
export function adapterFor(provider: ExternalProvider): ExternalAdapter {
  return ADAPTERS[provider];
}
