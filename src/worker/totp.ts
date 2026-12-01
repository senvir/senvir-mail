/**
 * 两步验证（TOTP）：验证器 App 里每 30 秒换一次的 6 位数字。
 * 用的是所有验证器 App 都认的默认规格（SHA-1、6 位、30 秒），所以二维码谁家的 App 都能扫。
 */

import { Secret, TOTP } from "otpauth";

import { type Db, deleteSettings, getSetting, setSetting } from "./db";

export const TOTP_KEY = "admin.totp";
const ISSUER = "Senvir Mail";

export interface TotpRecord {
  /** 和验证器 App 共用的那串密钥（base32） */
  secret: string;
  /** 上一次用掉的验证码是第几个 30 秒。同一个验证码不能用第二次 */
  lastCounter: number;
}

export function getTotp(db: Db): Promise<TotpRecord | null> {
  return getSetting<TotpRecord | null>(db, TOTP_KEY, null);
}

export async function saveTotp(db: Db, record: TotpRecord): Promise<void> {
  await setSetting(db, TOTP_KEY, record);
}

export async function removeTotp(db: Db): Promise<void> {
  await deleteSettings(db, [TOTP_KEY]);
}

/** 生成一串新密钥，以及给验证器 App 扫的那个链接。label 显示在 App 里，用来区分是哪个站点 */
export function newTotpSecret(label: string): { secret: string; uri: string } {
  const secret = new Secret({ size: 20 });
  return { secret: secret.base32, uri: new TOTP({ issuer: ISSUER, label, secret }).toString() };
}

/**
 * 核对验证码。前后各放宽一个 30 秒（手机的时间不一定准）。
 * 对了就返回它是第几个 30 秒（调用方要把它记成 lastCounter）；不对、或者已经用过，返回 null。
 */
export function checkTotpCode(secret: string, code: string, lastCounter: number, now = Date.now()): number | null {
  let delta: number | null;
  try {
    delta = TOTP.validate({
      token: code,
      secret: Secret.fromBase32(secret),
      timestamp: now,
      window: 1,
      afterCounter: lastCounter,
    });
  } catch {
    // 密钥不是合法的 base32（只可能来自开启时页面传回来的那串）
    return null;
  }
  return delta === null ? null : TOTP.counter({ timestamp: now }) + delta;
}
