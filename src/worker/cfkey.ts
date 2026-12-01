/**
 * Cloudflare 密钥的保管。
 *
 * - 记住的密钥：用管理员密码加锁后存进数据库（见 secretbox.ts）。库里只有密文、结尾 4 位和保存时间，
 *   没有管理员密码谁也解不开——包括拿到数据库的人和这个程序自己。
 * - 正在用的密钥：管理员输对密码（或刚粘贴一把）之后的一小段时间里要反复用到它。
 *   Worker 不留内存、常驻的那个服务也会随时睡着，所以把它封进一个只有服务端能读的 cookie：
 *   内容用数据库里的一把随机钥匙加密，还绑着当前这次登录。浏览器拿着的是打不开的密文，
 *   数据库里没有密文，两边凑齐了才用得了；到时间自动作废。
 * 密钥原文不进日志，任何接口都不返回它。
 */

import { fromBase64, toBase64 } from "./crypto";
import { type Db, deleteSettings, getSetting, setSetting } from "./db";
import { settings } from "./db/schema";
import type { SecretBox } from "./secretbox";

/** 封着"正在用的密钥"的 cookie */
export const CF_COOKIE = "sm_cf";
/** 输过一次管理员密码后，10 分钟内不用再输 */
export const UNLOCK_TTL_MS = 10 * 60 * 1000;
/** 首次引导里不另外问密码，密钥要一直用到引导走完，所以给得长一些；引导一结束就作废 */
export const SETUP_UNLOCK_TTL_MS = 2 * 60 * 60 * 1000;

const SAVED_KEY = "cf.key";
const SEAL_KEY = "cf.sealKey";
/** 重置管理员密码时要一起清掉的设置项：旧密码加的锁已经没人能解开了 */
export const CF_SETTING_KEYS = [SAVED_KEY, SEAL_KEY] as const;

export interface SavedKey {
  box: SecretBox;
  /** 密钥的结尾 4 位，给页面显示"保存的是哪一把" */
  last4: string;
  savedAt: number;
  /** Cloudflare 说这把密钥不能用了（过期或被撤销），要换一把 */
  invalid: boolean;
}

export function getSavedKey(db: Db): Promise<SavedKey | null> {
  return getSetting<SavedKey | null>(db, SAVED_KEY, null);
}

export async function saveKey(db: Db, box: SecretBox, token: string, now = Date.now()): Promise<void> {
  await setSetting(db, SAVED_KEY, { box, last4: token.slice(-4), savedAt: now, invalid: false } satisfies SavedKey);
}

export async function deleteSavedKey(db: Db): Promise<void> {
  await deleteSettings(db, [SAVED_KEY]);
}

export async function markSavedKeyInvalid(db: Db): Promise<void> {
  const saved = await getSavedKey(db);
  if (saved && !saved.invalid) await setSetting(db, SAVED_KEY, { ...saved, invalid: true });
}

/** 封 cookie 用的那把随机钥匙；还没有就生成一把存起来。两个请求同时来时，以先存进去的为准 */
async function sealingKey(db: Db): Promise<CryptoKey> {
  let raw = await getSetting<string | null>(db, SEAL_KEY, null);
  if (!raw) {
    await db
      .insert(settings)
      .values({ key: SEAL_KEY, value: JSON.stringify(toBase64(crypto.getRandomValues(new Uint8Array(32)))) })
      .onConflictDoNothing();
    raw = await getSetting<string | null>(db, SEAL_KEY, null);
  }
  if (!raw) throw new Error("sealing key missing");
  return crypto.subtle.importKey("raw", fromBase64(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

export interface ActiveKey {
  token: string;
  /** 是从"记住的密钥"解锁出来的（而不是这次现粘贴的）。Cloudflare 说它失效时，要把保存的那把标成失效 */
  fromSaved: boolean;
  expiresAt: number;
}

const encoder = new TextEncoder();

/** 把正在用的密钥封成 cookie 的值。session 是当前登录的令牌：换一次登录，这个 cookie 就打不开了 */
export async function sealActiveKey(db: Db, key: ActiveKey, session: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(session) },
    await sealingKey(db),
    encoder.encode(JSON.stringify(key)),
  );
  return `${toBase64(iv)}.${toBase64(new Uint8Array(data))}`;
}

/** 打开 cookie 里封着的密钥。打不开、过期了都返回 null */
export async function openActiveKey(
  db: Db,
  value: string | undefined,
  session: string | undefined,
  now = Date.now(),
): Promise<ActiveKey | null> {
  if (!value || !session) return null;
  const [iv = "", data = ""] = value.split(".");
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(iv), additionalData: encoder.encode(session) },
      await sealingKey(db),
      fromBase64(data),
    );
    const key = JSON.parse(new TextDecoder().decode(plain)) as ActiveKey;
    return key.expiresAt > now ? key : null;
  } catch {
    return null;
  }
}
