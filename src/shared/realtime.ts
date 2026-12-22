/**
 * 实时推送：页面和服务器之间的约定。两边都从这里拿，改一处两边一起变。
 * 和 rules.ts 一样，这个文件不能引用前端或后端各自的东西（两边都要打包它）。
 */

/** WebSocket 子协议名 */
export const WS_PROTOCOL = "sm.v1";
/** 页面只需要听，唯一会发的是心跳；服务器回一声表示连接还活着 */
export const WS_PING = "ping";
export const WS_PONG = "pong";

/** 服务器推给页面的消息：某个地址来了一封新邮件。只带编号，内容由页面自己再取（顺带过一遍权限） */
export interface MailEvent {
  type: "mail";
  addressId: number;
  id: number;
}

/** 服务器推给页面的消息：外部邮箱有号的状态变了（要重新授权了、暂停了、恢复了、删了…）。不带内容，页面自己重新拉计数和列表 */
export interface ExternalEvent {
  type: "external";
}

export type RealtimeEvent = MailEvent | ExternalEvent;
