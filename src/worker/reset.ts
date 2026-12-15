/**
 * 忘记密码、丢了两步验证时的重置办法，分两步：
 * 1. 在 Cloudflare 后台给这个 Worker 加一个名叫 RESET_ADMIN 的机密，值是自己现编的一串字（至少 8 位）；
 * 2. 回到登录页，把同一串字和新密码填进"忘记密码"里的表单。
 * 对上了才重置：换成新密码，清掉两步验证、所有登录状态、保存的 Cloudflare 密钥和全部开放 API 密钥。邮箱、邮件和各项设置都不动。
 *
 * 为什么要在页面上把那串字再填一遍：要是"加了机密之后谁先打开网站，谁就能设新密码"，
 * 一直盯着这个网站的人就能抢在管理员前面把账号占掉、读走所有邮件。
 * 说得出那串字的，才是进得了 Cloudflare 后台的人——而能进后台改这个 Worker 的人本来就能做任何事，所以这不算多开了一道门。
 *
 * 同一个值只生效一次（这里记着它的摘要），所以那个机密留着不删，也没法被人拿来再重置一次；想再重置，把值改成别的。
 */

import { RESET_CODE_MIN } from "../shared/rules";
import { PASSWORD_KEY } from "./auth";
import { CF_SETTING_KEYS } from "./cfkey";
import { safeEqual, sha256Hex } from "./crypto";
import type { Db } from "./db";
import { deleteSettings, upsertSetting } from "./db";
import { apiKeys, loginThrottle, sessions } from "./db/schema";
import type { PasswordRecord } from "./password";
import { TOTP_KEY } from "./totp";

export const RESET_MARK_KEY = "admin.resetMark";

/** 重置时清掉的设置项。保存的 Cloudflare 密钥是用旧密码加的锁，密码换了它也解不开，一并清掉 */
const RESET_KEYS = [TOTP_KEY, ...CF_SETTING_KEYS];

/** 部署时没设这个机密就是 undefined。它不在 wrangler 配置里，所以类型里没有，这里单独取 */
const resetValue = (env: Env) => {
  const value = (env as unknown as { RESET_ADMIN?: unknown }).RESET_ADMIN;
  const text = typeof value === "string" ? value.trim() : "";
  // 太短的不认：它相当于一次性的口令，短了容易被猜中
  return text.length >= RESET_CODE_MIN ? text : null;
};

/**
 * 现在是不是有一次重置在等着：设了 RESET_ADMIN，而且这个值还没用过。
 * 等着就返回这个值的摘要（下面两个函数要用），没有就是 null。
 * appliedMark 是库里记着的"上次用过的值的摘要"，调用方顺手读好传进来，省一次查询。
 */
export async function pendingReset(env: Env, appliedMark: string | null): Promise<string | null> {
  const value = resetValue(env);
  if (value === null) return null;
  const mark = await sha256Hex(value);
  return mark === appliedMark ? null : mark;
}

/** 页面上填的那串字，和 RESET_ADMIN 的值是不是同一串 */
export async function matchesReset(mark: string, code: string): Promise<boolean> {
  return safeEqual(await sha256Hex(code.trim()), mark);
}

/**
 * 执行重置：换成新密码，清掉两步验证、保存的密钥、所有登录状态和输错次数，并记下这个值已经用过。
 * 开放 API 密钥也全删：要重置密码，多半是怀疑后台被人动过，那时建的密钥也可能已经泄露（选定的地址跟着级联删除）。
 * 放在一个事务里：不会出现"旧密码清了、新密码却没存上"或者"重置了、却没记下这个值已经用过"。
 */
export async function applyReset(db: Db, mark: string, record: PasswordRecord): Promise<void> {
  await db.batch([
    deleteSettings(db, RESET_KEYS),
    db.delete(sessions),
    db.delete(apiKeys),
    db.delete(loginThrottle),
    upsertSetting(db, PASSWORD_KEY, record),
    upsertSetting(db, RESET_MARK_KEY, mark),
  ]);
}
