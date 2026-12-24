import { Hono } from "hono";

import { getSearchSegment, searchMessages, searchQuery } from "../mail/search";
import { wakeDue } from "../mail/snooze";
import { type AppEnv, queryParams, requireAuth } from "./common";

export const searchRoutes = new Hono<AppEnv>().use(requireAuth).get("/", queryParams(searchQuery), async (c) => {
  const db = c.var.db;
  // 到点的提醒先放回收件箱再查，"提醒中"的标记和筛选才是准的；读"一次查多少封"的设置和它不相干，一起发
  const [, segment] = await Promise.all([wakeDue(db), getSearchSegment(db)]);
  return c.json(await searchMessages(db, c.req.valid("query"), segment));
});
