import sqlite3InitModule, { type BindingSpec, type Database, type SAHPoolUtil } from "@sqlite.org/sqlite-wasm";

/** 数据库文件放在这个浏览器的私有文件系统（OPFS）里的哪个目录 */
const VFS_DIRECTORY = "/senvir-mail-demo";
const DB_FILE = "/demo.sqlite3";

let pool: SAHPoolUtil | undefined;

/** 打开（没有就新建）存在浏览器里的 SQLite 库，补上还没跑过的迁移 */
export async function openDatabase(): Promise<Database> {
  const sqlite3 = await sqlite3InitModule();
  pool = await sqlite3.installOpfsSAHPoolVfs({ directory: VFS_DIRECTORY });
  const db = new pool.OpfsSAHPoolDb(DB_FILE);
  // D1 默认强制外键，SQLite 默认不强制：不打开的话，级联删除和触发器的行为就和线上不一样
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db);
  return db;
}

/** 关掉库、清掉浏览器里存的全部数据（含文件存储那张表）。之后要重新载入页面，才会重新放样例 */
export async function wipeDatabase(db: Database) {
  db.close();
  await pool?.wipeFiles();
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
