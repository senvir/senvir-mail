/**
 * 实时推送：页面和服务器之间的约定。两边都从这里拿，改一处两边一起变。
 * 和 rules.ts 一样，这个文件不能引用前端或后端各自的东西（两边都要打包它）。
 */

/** WebSocket 子协议名。匿名页的设备钥匙也借这个头带上去：浏览器的 WebSocket 加不了别的头 */
export const WS_PROTOCOL = "sm.v1";
/** 借子协议头带钥匙时，每把钥匙前面加这个前缀 */
export const WS_KEY_PREFIX = "k.";
/** 页面只需要听，唯一会发的是心跳；服务器回一声表示连接还活着 */
export const WS_PING = "ping";
export const WS_PONG = "pong";

/** 服务器推给页面的消息：某个地址来了一封新邮件。只带编号，内容由页面自己再取（顺带过一遍权限） */
export interface MailEvent {
  type: "mail";
  addressId: number;
  id: number;
}
