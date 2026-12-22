/**
 * 首次引导的进度。存在数据库里，中途刷新、换个浏览器都能接着走。
 *
 * 怎么判断一个站点处在哪种情况：
 * - 没有密码、也没有进度记录：全新部署，从引导第 1 步开始；
 * - 有进度记录、还没走完：登录后接着走；
 * - 有密码、没有进度记录：引导功能上线以前就在用的老站点，直接算走完了（见 routes/auth.ts）；
 * - 走完了但没有密码：刚按文档重置过密码，只要重新设一个密码，不再走引导。
 */

import { and, eq, ne } from "drizzle-orm";

import { SETUP_CHECK_LOCAL, SETUP_STEPS } from "../shared/rules";
import { type Db, deleteSettings, getSetting, setSetting, setSettingIfUnset } from "./db";
import { domains } from "./db/schema";
import { EXTERNAL_DOMAIN } from "./external/accounts";

export const SETUP_KEY = "setup";
const TEST_MAIL_KEY = "setup.testMail";

export interface SetupState {
  /** 现在走到第几步（1 是设密码，设完才会有这条记录，所以这里最小是 2） */
  step: number;
  done: boolean;
}

/** 引导第 6 步的测试邮件：收到了就记下是谁发的、什么时候到的。信本身不保存 */
export interface TestMail {
  from: string;
  at: number;
}

export const SETUP_DONE: SetupState = { step: SETUP_STEPS, done: true };

export function getSetup(db: Db): Promise<SetupState | null> {
  return getSetting<SetupState | null>(db, SETUP_KEY, null);
}

export async function saveSetup(db: Db, state: SetupState): Promise<void> {
  await setSetting(db, SETUP_KEY, state);
}

/** 全新部署设好密码后，开始记引导进度。已经有记录（比如是重置后重新设密码）就不动它 */
export async function beginSetup(db: Db): Promise<void> {
  await setSettingIfUnset(db, SETUP_KEY, { step: 2, done: false } satisfies SetupState);
}

export function getTestMail(db: Db): Promise<TestMail | null> {
  return getSetting<TestMail | null>(db, TEST_MAIL_KEY, null);
}

export async function clearTestMail(db: Db): Promise<void> {
  await deleteSettings(db, [TEST_MAIL_KEY]);
}

/**
 * 来信是不是引导里的那封测试邮件（发到 setup-check@已添加的域名，而且引导还没走完）。
 * 是的话记一笔"收到了"，返回 true：这封信到此为止，不进任何收件箱。
 * 引导走完后这个地址和别的没建过的地址一样对待。
 */
export async function takeTestMail(db: Db, to: string, from: string, now = Date.now()): Promise<boolean> {
  const address = to.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (address.slice(0, at) !== SETUP_CHECK_LOCAL) return false;
  const [setup, domain] = await Promise.all([
    getSetup(db),
    db
      .select({ id: domains.id })
      .from(domains)
      .where(and(ne(domains.name, EXTERNAL_DOMAIN), eq(domains.name, address.slice(at + 1))))
      .get(),
  ]);
  if (!setup || setup.done || !domain) return false;
  await setSetting(db, TEST_MAIL_KEY, { from: from.trim().toLowerCase(), at: now } satisfies TestMail);
  return true;
}
