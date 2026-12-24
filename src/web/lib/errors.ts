import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { ApiError, errorCode, fallbackErrorKey } from "@/lib/api";
import { PASSWORD_MIN } from "../../shared/rules";

/** 新设的密码（要输两遍）哪里不合格；合格返回 null */
export function newPasswordProblem(t: TFunction, password: string, again: string): string | null {
  if (password.length < PASSWORD_MIN) return t("auth.passwordTooShort");
  if (password !== again) return t("auth.passwordMismatch");
  return null;
}

/**
 * 有次数限制的那几处（登录、解开密钥、开关两步验证、忘记密码时的重置）共用的报错说法：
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

/** passwordErrorText 加上兜底：认不出的错误用通用的那两句 */
export function passwordFailureText(t: TFunction, cause: unknown): string {
  return passwordErrorText(t, cause) ?? t(fallbackErrorKey(cause));
}

/** 密码错了或被限制了：输密码的那一格要清空 */
export function clearsPassword(cause: unknown): boolean {
  return ["wrong_password", "locked"].includes(errorCode(cause));
}

/** 密码出错时的处理，和登录、两步验证那里一样；密码错了、被锁了就把密码框清空，再显示报错 */
export function usePasswordFailure(setPassword: (value: string) => void, setError: (value: string) => void) {
  const { t } = useTranslation();
  return (cause: unknown) => {
    if (clearsPassword(cause)) setPassword("");
    setError(passwordFailureText(t, cause));
  };
}

/** 检查更新、存部署钩子、点"更新"、取消更新共用的报错说法。认不出的错误用通用的那两句 */
export function updateErrorText(t: TFunction, cause: unknown): string {
  switch (errorCode(cause)) {
    case "no_hook":
      return t("update.noHook");
    case "no_update":
      return t("update.noUpdate");
    case "in_progress":
      return t("update.inProgress");
    case "hook_failed":
      return t("update.hookFailed");
    case "check_failed":
      return t("update.checkFailed");
    case "too_early":
      return t("update.tooEarly");
    case "nothing":
      return t("update.nothing");
    case "invalid_input":
      return t("update.badHook");
    default:
      return t(fallbackErrorKey(cause));
  }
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
