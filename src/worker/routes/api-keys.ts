import { asc, count, desc, eq, inArray, or } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { randomToken } from "../../shared/random";
import {
  API_KEY_ADDRESSES_MAX,
  API_KEY_NAME_MAX,
  API_KEY_PERMISSIONS,
  API_KEY_PREFIX,
  API_KEY_SCOPES,
} from "../../shared/rules";
import { sha256Hex } from "../crypto";
import { IDS_PER_STATEMENT } from "../db";
import { addresses, apiKeyAddresses, apiKeys } from "../db/schema";
import { type AppEnv, confirmPassword, idParam, jsonBody, queryParams, requireAuth } from "./common";
import { contains, searchNeedle } from "./messages";

/** 挑选地址时一次最多给几条候选 */
const OPTIONS_LIMIT = 20;

const password = z.string().min(1).max(256);

/** 新的一把密钥：完整密钥只在这里出现一次，库里存它的开头几位和 SHA-256 */
async function newKey() {
  const key = API_KEY_PREFIX + randomToken();
  return { key, prefix: key.slice(0, API_KEY_PREFIX.length + 4), hash: await sha256Hex(key) };
}

const keyColumns = {
  id: apiKeys.id,
  name: apiKeys.name,
  prefix: apiKeys.prefix,
  permission: apiKeys.permission,
  scope: apiKeys.scope,
  createdAt: apiKeys.createdAt,
  lastUsedAt: apiKeys.lastUsedAt,
};

const keyView = (row: Omit<typeof apiKeys.$inferSelect, "hash">, addressCount: number) => ({
  id: row.id,
  name: row.name,
  prefix: row.prefix,
  permission: row.permission,
  scope: row.scope,
  addressCount,
  createdAt: row.createdAt.getTime(),
  lastUsedAt: row.lastUsedAt?.getTime() ?? null,
});

/** 设置里「开放 API」页用的密钥管理。创建和重新生成要再输一次管理员密码，删除不用 */
export const apiKeyRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", async (c) => {
    const db = c.var.db;
    const [rows, counts] = await db.batch([
      db.select(keyColumns).from(apiKeys).orderBy(asc(apiKeys.id)),
      db.select({ keyId: apiKeyAddresses.keyId, n: count() }).from(apiKeyAddresses).groupBy(apiKeyAddresses.keyId),
    ]);
    const countOf = new Map(counts.map((row) => [row.keyId, row.n]));
    return c.json({ items: rows.map((row) => keyView(row, countOf.get(row.id) ?? 0)) });
  })

  /** 给"只限选定的地址"挑地址：按地址或备注搜，长期、匿名、未认领的都算 */
  .get("/address-options", queryParams(z.object({ q: z.string().trim().max(100).optional() })), async (c) => {
    const { q } = c.req.valid("query");
    const needle = q ? searchNeedle(q) : null;
    const items = await c.var.db
      .select({ id: addresses.id, address: addresses.address, kind: addresses.kind, memo: addresses.memo })
      .from(addresses)
      .where(needle ? or(contains(addresses.address, needle), contains(addresses.memo, needle)) : undefined)
      .orderBy(desc(addresses.id))
      .limit(OPTIONS_LIMIT);
    return c.json({ items });
  })

  .post(
    "/",
    jsonBody(
      z
        .object({
          name: z.string().trim().min(1).max(API_KEY_NAME_MAX),
          permission: z.enum(API_KEY_PERMISSIONS),
          scope: z.enum(API_KEY_SCOPES),
          addressIds: z.array(z.number().int().positive()).max(API_KEY_ADDRESSES_MAX).default([]),
          password,
        })
        // "只限它自己新建的"只对能新建地址的密钥有意义；"选定的地址"至少要选一个，别的范围不带地址
        .refine((input) => input.scope !== "own" || input.permission === "write")
        .refine((input) => (input.scope === "selected") === input.addressIds.length > 0),
    ),
    async (c) => {
      const db = c.var.db;
      const input = c.req.valid("json");
      const denied = await confirmPassword(c, input.password);
      if (denied) return denied;

      // 地址都得在：不在的编号写进去会撞外键，整批失败，所以先拦下来
      const ids = [...new Set(input.addressIds)];
      const chunks: number[][] = [];
      for (let i = 0; i < ids.length; i += IDS_PER_STATEMENT) chunks.push(ids.slice(i, i + IDS_PER_STATEMENT));
      const found = await Promise.all(
        chunks.map((chunk) =>
          db
            .select({ n: count() })
            .from(addresses)
            .where(inArray(addresses.id, chunk))
            .get()
            .then((row) => row?.n ?? 0),
        ),
      );
      if (found.reduce((sum, n) => sum + n, 0) !== ids.length) return c.json({ error: "invalid_input" as const }, 400);

      const { key, prefix, hash } = await newKey();
      // 密钥和它的地址一起写：要么都写上，要么都不写。地址那几条按 hash 找回刚插进去的密钥编号
      const [inserted] = await db.batch([
        db
          .insert(apiKeys)
          .values({ name: input.name, prefix, hash, permission: input.permission, scope: input.scope })
          .returning(keyColumns),
        ...chunks.map((chunk) =>
          db
            .insert(apiKeyAddresses)
            .select(
              db
                .select({ keyId: apiKeys.id, addressId: addresses.id })
                .from(apiKeys)
                .innerJoin(addresses, inArray(addresses.id, chunk))
                .where(eq(apiKeys.hash, hash)),
            ),
        ),
      ]);
      const row = inserted[0];
      if (!row) throw new Error("api key insert returned nothing");
      return c.json({ key, item: keyView(row, ids.length) });
    },
  )

  /** 换一把新密钥：名字、权限、范围都不变，旧的立刻作废 */
  .post("/:id/regenerate", jsonBody(z.object({ password })), async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const denied = await confirmPassword(c, c.req.valid("json").password);
    if (denied) return denied;
    const db = c.var.db;
    const { key, prefix, hash } = await newKey();
    const [rows, addressCount] = await db.batch([
      db.update(apiKeys).set({ prefix, hash, lastUsedAt: null }).where(eq(apiKeys.id, id)).returning(keyColumns),
      db.select({ n: count() }).from(apiKeyAddresses).where(eq(apiKeyAddresses.keyId, id)),
    ]);
    const row = rows[0];
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ key, item: keyView(row, addressCount[0]?.n ?? 0) });
  })

  .delete("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const gone = await c.var.db.delete(apiKeys).where(eq(apiKeys.id, id)).returning({ id: apiKeys.id });
    if (!gone.length) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  });
