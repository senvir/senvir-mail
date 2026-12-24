import type { Database } from "@sqlite.org/sqlite-wasm";

import { ExternalHub } from "../../src/worker/external/hub";
import { RealtimeHub } from "../../src/worker/realtime";
import type { ToPage } from "../protocol";
import { createBucket } from "./bucket";
import { createD1 } from "./db";

/** Durable Object 绑定的替身：后台只用 idFromName + get 拿"那个唯一的实例"，这里不管名字，全都给同一个 */
const namespace = (instance: unknown) => ({ idFromName: (name: string) => name, get: () => instance });

/** 页面上一条实时推送的连接，在后台这头的样子（RealtimeHub 只用它的 send / close） */
interface PageSocket {
  send(text: string): void;
  close(code: number, reason: string): void;
}

/**
 * 造出后台的全部绑定：数据库、附件存储、两个常驻服务（都是真的类，只是 ctx 换成假的）。
 * 返回的 socket 那一组，是页面实时推送的连接进出的入口。
 */
export function createEnv(db: Database, post: (message: ToPage) => void) {
  const env = { DB: createD1(db), MAIL_BUCKET: createBucket(db) } as unknown as Env;

  // 实时推送：页面连上来的假连接都挂在这里。RealtimeHub 不分频道，getWebSockets 全部返回
  const sockets = new Map<number, PageSocket>();
  let autoResponse: { request: string; response: string } | undefined;
  const realtime = new RealtimeHub(
    {
      setWebSocketAutoResponse: (pair: typeof autoResponse) => {
        autoResponse = pair;
      },
      getWebSockets: () => [...sockets.values()],
    } as unknown as DurableObjectState,
    env,
  );

  // 外部邮箱：用真的 ExternalHub。存储放内存，闹钟什么都不做（演示版不会真去收信）
  const store = new Map<string, unknown>();
  const external = new ExternalHub(
    {
      storage: {
        get: async (key: string) => store.get(key),
        put: async (key: string, value: unknown) => void store.set(key, value),
        delete: async (keys: string | string[]) => [keys].flat().filter((key) => store.delete(key)).length,
        list: async ({ prefix, limit }: { prefix: string; limit?: number }) =>
          new Map(
            [...store]
              .filter(([key]) => key.startsWith(prefix))
              .sort(([a], [b]) => a.localeCompare(b))
              .slice(0, limit),
          ),
        getAlarm: async () => null,
        setAlarm: async () => {},
      },
      blockConcurrencyWhile: (run: () => Promise<void>) => run(),
    } as unknown as DurableObjectState,
    env,
  );

  Object.assign(env, { REALTIME: namespace(realtime), EXTERNAL: namespace(external) });

  return {
    env,
    realtime: {
      open(id: number) {
        sockets.set(id, {
          send: (data) => post({ kind: "ws-message", id, data }),
          close: (code, reason) => {
            sockets.delete(id);
            post({ kind: "ws-close", id, code, reason });
          },
        });
      },
      /** 页面发来的消息：心跳由"自动回复"答掉（和运行时一样不叫醒常驻服务），别的交给它自己处理 */
      message(id: number, data: string) {
        const socket = sockets.get(id);
        if (!socket) return;
        if (data === autoResponse?.request) socket.send(autoResponse.response);
        else realtime.webSocketMessage(socket as unknown as WebSocket);
      },
      close: (id: number) => void sockets.delete(id),
    },
  };
}
