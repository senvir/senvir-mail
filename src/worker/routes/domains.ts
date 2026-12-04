import { asc, count, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { DOMAIN_NAME } from "../../shared/rules";
import { addresses, DOMAIN_PURPOSES, domains, UNKNOWN_POLICIES } from "../db/schema";
import { type AppEnv, idParam, jsonBody, requireAuth } from "./common";

const domainName = z.string().trim().toLowerCase().regex(DOMAIN_NAME);
const purpose = z.enum(DOMAIN_PURPOSES);

const domainColumns = {
  id: domains.id,
  name: domains.name,
  purpose: domains.purpose,
  /** 没建过的地址来信时：拒收，还是收进"未认领"。只用于匿名的域名不看这一项，一律拒收 */
  unknownPolicy: domains.unknownPolicy,
};

export const domainRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", async (c) => {
    const rows = await c.var.db.select(domainColumns).from(domains).orderBy(asc(domains.name));
    return c.json({ domains: rows });
  })

  /**
   * 手动添加域名：只是在程序里登记"这个域名归我收"。
   * 把域名的来信指到程序上，要在 Cloudflare 后台手动设一次（页面上有步骤）；首次引导时给了 Cloudflare 密钥的话会自动做。
   */
  .post("/", jsonBody(z.object({ name: domainName, purpose })), async (c) => {
    const input = c.req.valid("json");
    const row = await c.var.db.insert(domains).values(input).onConflictDoNothing().returning(domainColumns).get();
    if (!row) return c.json({ error: "domain_exists" as const }, 409);
    return c.json({ domain: row }, 201);
  })

  .patch(
    "/:id",
    jsonBody(z.object({ purpose: purpose.optional(), unknownPolicy: z.enum(UNKNOWN_POLICIES).optional() })),
    async (c) => {
      const id = idParam(c.req.param("id"));
      if (id === null) return c.json({ error: "not_found" as const }, 404);
      const input = c.req.valid("json");
      const patch = {
        ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
        ...(input.unknownPolicy !== undefined ? { unknownPolicy: input.unknownPolicy } : {}),
      };
      if (Object.keys(patch).length === 0) return c.json({ error: "invalid_input" as const }, 400);
      const row = await c.var.db.update(domains).set(patch).where(eq(domains.id, id)).returning(domainColumns).get();
      if (!row) return c.json({ error: "not_found" as const }, 404);
      return c.json({ domain: row });
    },
  )

  /** 移除域名：下面还有邮箱时不让删，免得邮箱和邮件悄悄没了 */
  .delete("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const db = c.var.db;
    const used = await db.select({ n: count() }).from(addresses).where(eq(addresses.domainId, id)).get();
    if (used && used.n > 0) return c.json({ error: "domain_in_use" as const, addresses: used.n }, 409);
    const row = await db.delete(domains).where(eq(domains.id, id)).returning({ id: domains.id }).get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  });
