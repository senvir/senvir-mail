import { DurableObject } from "cloudflare:workers";

/**
 * 实时推送中心（第四步实现）：WebSocket Hibernation，
 * email() 入库后调用它广播新邮件；断线时前端退回定时刷新。
 */
export class RealtimeHub extends DurableObject<Env> {}
