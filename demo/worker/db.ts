import sqlite3InitModule, {
  type BindingSpec,
  type Database,
  type SAHPoolUtil,
  type Sqlite3Static,
} from "@sqlite.org/sqlite-wasm";

import type { StorageKind } from "../protocol";

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 数据库文件放在这个浏览器的私有文件系统（OPFS）里的哪个目录 */
const VFS_DIRECTORY = "/senvir-mail-demo";
const DB_FILE = "/demo.sqlite3";

let sqlite3: Sqlite3Static;
let pool: SAHPoolUtil | undefined;

/** 载入 SQLite（WASM 由页面下好传进来，下载进度才能让页面报）。出错多半是下回来的文件不对 */
export async function loadSqlite(wasm: ArrayBuffer) {
  // instantiateWasm 只给成功的回调，出错得自己接，不然载入会一直等下去。
  // 这个文件按 Workers 的类型检查，那里的 WebAssembly.instantiate 不收字节；浏览器的收，所以换个类型来调
  const instantiate = WebAssembly.instantiate as unknown as (
    bytes: ArrayBuffer,
    imports: WebAssembly.Imports,
  ) => Promise<{ instance: WebAssembly.Instance }>;
  sqlite3 = await new Promise<Sqlite3Static>((resolve, reject) => {
    (sqlite3InitModule as (options: object) => Promise<Sqlite3Static>)({
      instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) =>
        instantiate(wasm, imports).then(({ instance }) => done(instance), reject),
    }).then(resolve, reject);
  });
}

/** 浏览器有没有存数据要用的功能（在后台线程里读写文件的 OPFS） */
function hasOpfs() {
  const handle = (globalThis as { FileSystemFileHandle?: { prototype: object } }).FileSystemFileHandle;
  const storage = (navigator as { storage?: { getDirectory?: unknown } }).storage;
  return Boolean(handle && "createSyncAccessHandle" in handle.prototype && storage?.getDirectory);
}

/**
 * 挂上浏览器里存数据的地方。只有浏览器没有这个功能、或者不让用（SecurityError，有的无痕窗口）时，才退到内存库：
 * 整库放内存里，照样能用，关掉页面就恢复。别的错都往外抛：悄悄退到内存的话，会把存得好好的存档藏起来。
 */
export async function mountStorage(): Promise<StorageKind> {
  if (!hasOpfs()) return fallBackToMemory("this browser has no OPFS");
  // preserveOnInitFailure：挂不上时别让它顺手删掉存档（默认会）。forceReinit：不然重试只会拿到上一次缓存的失败
  const options = { directory: VFS_DIRECTORY, preserveOnInitFailure: true, forceReinitIfPreviouslyFailed: true };
  for (let attempt = 1; ; attempt++) {
    try {
      pool = await sqlite3.installOpfsSAHPoolVfs(options);
      return "browser";
    } catch (cause) {
      const name = cause instanceof Error ? cause.name : "";
      if (name === "SecurityError") return fallBackToMemory(cause);
      // 刷新或重置后马上重新打开时，上一个页面的后台可能还没放开文件：等一下再试
      if (name !== "NoModificationAllowedError" || attempt === 5) throw cause;
      await sleep(200);
    }
  }
}

function fallBackToMemory(reason: unknown): StorageKind {
  console.warn("[demo] browser storage is unavailable, using an in-memory database:", reason);
  return "memory";
}

/** 打开（没有就新建）库，补上还没跑过的迁移。任何一步出错，库都先关上再往外抛：留着没关的话，之后清不掉它的文件 */
export function openDatabase(): Database {
  const db = pool ? new pool.OpfsSAHPoolDb(DB_FILE) : new sqlite3.oo1.DB(":memory:", "c");
  try {
    // D1 默认强制外键，SQLite 默认不强制：不打开的话，级联删除和触发器的行为就和线上不一样
    db.exec("PRAGMA foreign_keys = ON");
    migrate(db);
    return db;
  } catch (cause) {
    db.close();
    throw cause;
  }
}

/** 关掉库、清掉浏览器里存的全部数据（含文件存储那张表）。之后要重新载入页面，才会重新放样例 */
export async function wipeDatabase(db?: Database) {
  db?.close();
  if (pool) return void (await pool.wipeFiles());
  // 存储没挂上（挂载时出错，pool 是空的）：没有现成的办法可用，直接删掉浏览器里存数据的目录，
  // 不然"重置"什么都没清，下次开机还会遇到同一个错
  if (!hasOpfs()) return;
  const { storage } = navigator as unknown as {
    storage: { getDirectory(): Promise<{ removeEntry(name: string, options: { recursive: boolean }): Promise<void> }> };
  };
  try {
    await (await storage.getDirectory()).removeEntry(VFS_DIRECTORY.slice(1), { recursive: true });
  } catch (cause) {
    if (!(cause instanceof Error) || cause.name !== "NotFoundError") {
      console.warn("[demo] could not remove the saved data:", cause);
    }
  }
}

/** 关掉库、放开浏览器里的数据文件，好让另一个标签页接手。这个后台之后不能再用了 */
export function releaseDatabase(db?: Database) {
  db?.close();
  pool?.pauseVfs();
}

/**
 * 和 `wrangler d1 migrations apply` 一样：按文件名顺序跑 drizzle/ 里的迁移，记在 d1_migrations 表里（/api/health 会读它），
 * 跑过的不再跑。
 */
function migrate(db: Database) {
  const files = import.meta.glob<string>("../../drizzle/*.sql", { query: "?raw", import: "default", eager: true });
  db.exec(
    "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  const done = new Set(db.selectValues("SELECT name FROM d1_migrations"));
  for (const [path, sql] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (done.has(name)) continue;
    db.transaction(() => {
      db.exec(sql);
      db.exec({ sql: "INSERT INTO d1_migrations (name) VALUES (?)", bind: [name] });
    });
  }
}

type Row = Record<string, unknown>;

/** D1 回执里的 meta：后台只读 size_after（存储页用它显示数据库用了多少），用的时候才算 */
const metaOf = (db: Database) => ({
  get size_after() {
    return Number(db.selectValue("PRAGMA page_count")) * Number(db.selectValue("PRAGMA page_size"));
  },
});

class Statement {
  constructor(
    private readonly db: Database,
    private readonly sql: string,
    private readonly params: readonly unknown[] = [],
  ) {}

  bind(...params: unknown[]) {
    return new Statement(this.db, this.sql, params);
  }

  /** 同步跑完一条语句。每一步都是同步的，所以一条语句（和 batch 里的一整批）不会被别的请求打断 */
  execute(rowMode: "object" | "array") {
    const rows = this.db.exec({
      sql: this.sql,
      bind: this.params as BindingSpec,
      rowMode,
      returnValue: "resultRows",
    }) as unknown[];
    return { rows, meta: metaOf(this.db) };
  }

  async run() {
    const { rows, meta } = this.execute("object");
    return { success: true, results: rows as Row[], meta };
  }

  async all() {
    return this.run();
  }

  async raw() {
    return this.execute("array").rows;
  }
}

/** 给 drizzle 的 D1 驱动用的 D1Database 替身，只做它（和 api.ts、storage.ts 直接调的那几处）用到的 prepare / bind / run / all / raw / batch */
export function createD1(db: Database) {
  return {
    prepare: (sql: string) => new Statement(db, sql),
    /** 一批语句要么都成要么都不成。用 SAVEPOINT 而不是 BEGIN，外面已经开着事务时（第一次开机）也能用 */
    async batch(statements: Statement[]) {
      db.exec("SAVEPOINT d1_batch");
      try {
        const results = statements.map((statement) => {
          const { rows, meta } = statement.execute("object");
          return { success: true, results: rows as Row[], meta };
        });
        db.exec("RELEASE d1_batch");
        return results;
      } catch (cause) {
        try {
          db.exec("ROLLBACK TO d1_batch; RELEASE d1_batch");
        } catch {
          // SQLite 已经自己回滚了：别让回滚的报错盖住真正的原因
        }
        throw cause;
      }
    },
  };
}
