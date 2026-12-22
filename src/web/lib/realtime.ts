import { useEffect, useRef, useSyncExternalStore } from "react";

import { type MailEvent, type RealtimeEvent, WS_PING, WS_PONG, WS_PROTOCOL } from "../../shared/realtime";

/**
 * 实时推送的页面这一头：和服务器保持一条 WebSocket 连接，来新邮件时服务器推一条"某个地址来信了"。
 * 连接断了（网络抖动、电脑睡了一觉）会自己重连，间隔越来越长，最长一分钟；
 * 断着的这段时间，各个列表改成每 30 秒自己刷新一次（见 POLL_WHEN_OFFLINE_MS 用的地方），所以最多晚半分钟看到信。
 * 整个页面同一时间只有一条连接。
 * 和服务器约定的那几样（子协议名、心跳的一问一答、消息的样子）在 shared/realtime.ts，两头用同一份。
 */

/** 每隔这么久发一次心跳。隔太久的话，中间的网络设备会把"没动静"的连接悄悄掐掉 */
const HEARTBEAT_MS = 30_000;
/** 心跳发出去这么久没回音，就当连接已经死了 */
const PONG_TIMEOUT_MS = 10_000;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 60_000;
/** 一下子来很多封信时，最多每隔这么久刷新一次列表 */
const EVENT_GAP_MS = 1_000;

/** 连接断着的时候，列表多久自己刷新一次 */
export const POLL_WHEN_OFFLINE_MS = 30_000;

let live = false;
const listeners = new Set<() => void>();

function setLive(next: boolean) {
  if (live === next) return;
  live = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 实时连接现在通不通。通着的时候列表标题旁边亮一个绿点，列表也不用定时刷新 */
export function useLive(): boolean {
  return useSyncExternalStore(subscribe, () => live);
}

/** 列表的定时刷新间隔：连接通着就不用刷，断了才刷 */
export function usePollInterval(): number | false {
  return useLive() ? false : POLL_WHEN_OFFLINE_MS;
}

function parseEvent(data: unknown): RealtimeEvent | null {
  if (typeof data !== "string") return null;
  try {
    const event = JSON.parse(data) as Partial<MailEvent> | { type?: string } | null;
    if (event?.type === "external") return { type: "external" };
    const mail = event as Partial<MailEvent> | null;
    return mail?.type === "mail" && typeof mail.addressId === "number" && typeof mail.id === "number"
      ? { type: "mail", addressId: mail.addressId, id: mail.id }
      : null;
  } catch {
    return null;
  }
}

/**
 * 保持实时连接。
 * - onMail：来新邮件了。短时间来很多封时会合并，参数是这段时间里所有来信的地址。
 * - onExternal：外部邮箱有号的状态变了（要重新授权了、暂停了…），重新拉红点、页签数字和外部邮箱列表。
 * - onResume：断过之后重新连上了。断着的时候可能漏了消息，这时要把列表重新拉一次。
 */
export function useRealtime(
  enabled: boolean,
  handlers: { onMail: (addressIds: number[]) => void; onExternal: () => void; onResume: () => void },
) {
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | null = null;
    let stopped = false;
    let everOpened = false;
    let attempt = 0;
    let heartbeat = 0;
    let pongTimer = 0;
    let retryTimer = 0;
    let eventTimer = 0;
    let pending = new Set<number>();

    const flush = () => {
      const ids = [...pending];
      pending = new Set();
      if (ids.length > 0) latest.current.onMail(ids);
    };
    /** 第一封马上通知；接下来一秒内再来的攒在一起，到点通知一次 */
    const onEvent = (event: MailEvent) => {
      pending.add(event.addressId);
      if (eventTimer) return;
      flush();
      eventTimer = window.setTimeout(function tick() {
        eventTimer = 0;
        if (pending.size === 0) return;
        flush();
        eventTimer = window.setTimeout(tick, EVENT_GAP_MS);
      }, EVENT_GAP_MS);
    };

    /** 这条连接不要了：不管它是自己断的还是我们判定它死了，都从这里收尾，然后安排重连 */
    const drop = (ws: WebSocket) => {
      if (socket !== ws) return;
      socket = null;
      window.clearInterval(heartbeat);
      window.clearTimeout(pongTimer);
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
      try {
        ws.close();
      } catch {
        // 已经关了
      }
      setLive(false);
      if (stopped) return;
      // 间隔翻倍，加一点随机，免得服务器恢复时所有页面同一秒涌回来
      const delay = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** attempt) * (0.5 + Math.random() / 2);
      attempt += 1;
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(open, delay);
    };

    const ping = (ws: WebSocket) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(WS_PING);
      window.clearTimeout(pongTimer);
      pongTimer = window.setTimeout(() => drop(ws), PONG_TIMEOUT_MS);
    };

    function open() {
      if (stopped || socket) return;
      const scheme = window.location.protocol === "https:" ? "wss" : "ws";
      let ws: WebSocket;
      try {
        ws = new WebSocket(`${scheme}://${window.location.host}/api/realtime`, [WS_PROTOCOL]);
      } catch {
        return;
      }
      socket = ws;
      ws.onopen = () => {
        attempt = 0;
        setLive(true);
        if (everOpened) latest.current.onResume();
        everOpened = true;
        heartbeat = window.setInterval(() => ping(ws), HEARTBEAT_MS);
      };
      ws.onmessage = (message) => {
        if (message.data === WS_PONG) {
          window.clearTimeout(pongTimer);
          return;
        }
        const event = parseEvent(message.data);
        if (event?.type === "mail") onEvent(event);
        else if (event?.type === "external") latest.current.onExternal();
      };
      ws.onclose = () => drop(ws);
      ws.onerror = () => drop(ws);
    }

    /** 回到这个页面、或者网络恢复时：断着就马上重连，连着就立刻发个心跳确认它还活着 */
    const wake = () => {
      if (document.visibilityState === "hidden") return;
      if (socket) return ping(socket);
      attempt = 0;
      window.clearTimeout(retryTimer);
      open();
    };

    open();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.clearTimeout(retryTimer);
      window.clearTimeout(eventTimer);
      if (socket) drop(socket);
      setLive(false);
    };
  }, [enabled]);
}
