import type { TFunction } from "i18next";

import { ApiError, fallbackErrorKey } from "@/lib/api";

/**
 * 要输管理员密码的地方（登录、解开密钥、开关两步验证、忘记密码时的重置）共用的报错说法：
 * 密码、验证码或重置用的那串字不对（还能试几次）、试太多次被暂时限制（要等多久）。不是这几种时返回 null。
 */
export function passwordErrorText(t: TFunction, cause: unknown): string | null {
  if (!(cause instanceof ApiError)) return null;
  const count = Number(cause.data.remaining) || 0;
  if (cause.code === "wrong_password") return t("auth.wrongPassword", { count });
  if (cause.code === "wrong_code") {
    // 开启两步验证时验证码不对不算次数（那时密码已经对了），所以没有"还能试几次"
    return cause.data.remaining === undefined ? t("auth.wrongCodePlain") : t("auth.wrongCode", { count });
  }
  if (cause.code === "wrong_reset_code") return t("auth.wrongResetCode", { count });
  if (cause.code === "locked") {
    return t("auth.locked", { minutes: Math.max(1, Math.ceil((Number(cause.data.retryAfter) || 0) / 60)) });
  }
  return null;
}

/** 用到 Cloudflare 密钥的操作共用的报错说法。认不出的错误用通用的那两句 */
export function keyErrorText(t: TFunction, cause: unknown): string {
  const password = passwordErrorText(t, cause);
  if (password) return password;
  if (cause instanceof ApiError) {
    const detail = String(cause.data.detail ?? "");
    switch (cause.code) {
      case "bad_token":
        return t("cfkey.badToken");
      case "token_forbidden":
        return t("cfkey.forbidden", { detail });
      case "cloudflare_failed":
        return t("cfkey.cloudflareFailed", { detail });
      case "password_required":
        return t("cfkey.passwordForRemember");
      case "key_required":
      case "no_saved_key":
        return t("cfkey.keyRequired");
      case "invalid_input":
        return t("cfkey.notAToken");
    }
  }
  return t(fallbackErrorKey(cause));
}
