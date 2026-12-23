/**
 * 替换 "cloudflare:workers"（见 vite.config.ts 里的 alias）：src/worker 里的两个常驻服务只从它拿 DurableObject 这个基类，
 * 真的基类做的事就是把 ctx 和 env 存下来。
 */
export class DurableObject<E = unknown> {
  constructor(
    readonly ctx: DurableObjectState,
    readonly env: E,
  ) {}
}
