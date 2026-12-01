/**
 * 用管理员密码给一小段机密（Cloudflare 密钥）加锁 / 开锁。
 * 密码先经 PBKDF2-SHA256（10 万次）变成一把加密钥匙，再用 AES-GCM 加密；库里只存加密后的内容。
 * 只在 Durable Object 里调用：算一次约 17 ms CPU，普通 Worker 免费套餐会超（见 docs/pm/mvp/poc-report.md）。
 */

import { fromBase64, toBase64 } from "./crypto";
import { ITERATIONS } from "./password";

export interface SecretBox {
  iterations: number;
  /** base64；和登录密码的哈希用的不是同一个 salt，两边互不相干 */
  salt: string;
  /** base64 */
  iv: string;
  /** base64，加密后的内容 */
  data: string;
}

async function boxKey(
  password: string,
  salt: Uint8Array,
  iterations: number,
  usage: "encrypt" | "decrypt",
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

export async function lockSecret(password: string, plain: string): Promise<SecretBox> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await boxKey(password, salt, ITERATIONS, "encrypt");
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain));
  return { iterations: ITERATIONS, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

/** 密码不对（或者内容被改过）时解不开，返回 null */
export async function unlockSecret(password: string, box: SecretBox): Promise<string | null> {
  try {
    const key = await boxKey(password, fromBase64(box.salt), box.iterations, "decrypt");
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(box.iv) }, key, fromBase64(box.data));
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
