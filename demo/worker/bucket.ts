import type { Database } from "@sqlite.org/sqlite-wasm";

/**
 * 附件存储（R2）的替身：原始邮件存在同一个 SQLite 库的一张表里，不单独放文件。
 * 这样重置、升级失败、存不了数据时，它都跟着库一起走。只做后台用到的 get / put / delete。
 */
export function createBucket(db: Database): R2Bucket {
  db.exec("CREATE TABLE IF NOT EXISTS demo_objects (key TEXT PRIMARY KEY, body BLOB NOT NULL)");
  return {
    // shortcut: range 只认 {offset, length}（后台只这么用，见 raw.ts），别的写法用到时再补
    async get(key: string, options?: { range?: { offset: number; length: number } }) {
      const range = options?.range;
      const row = range
        ? db.selectArray("SELECT substr(body, ?, ?) FROM demo_objects WHERE key = ?", [
            range.offset + 1,
            range.length,
            key,
          ])
        : db.selectArray("SELECT body FROM demo_objects WHERE key = ?", [key]);
      if (!row) return null;
      const bytes = row[0] as Uint8Array;
      return {
        body: new Response(bytes).body,
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      };
    },
    async put(key: string, value: ArrayBuffer) {
      db.exec({
        sql: "INSERT OR REPLACE INTO demo_objects (key, body) VALUES (?, ?)",
        bind: [key, new Uint8Array(value)],
      });
      return null;
    },
    async delete(keys: string | string[]) {
      db.exec({
        sql: "DELETE FROM demo_objects WHERE key IN (SELECT value FROM json_each(?))",
        bind: [JSON.stringify([keys].flat())],
      });
    },
  } as unknown as R2Bucket;
}
