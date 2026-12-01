import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { TurnstileDialog } from "@/components/anon/turnstile-dialog";
import { type AnonAddress, type AnonState, anonKeys, useGenerateAddress } from "@/lib/anon";
import { ApiError, errorCode, fallbackErrorKey } from "@/lib/api";

/** 生成一个地址的结果：成了、没成（带一句给人看的原因）、或者用户自己在人机验证那一步取消了 */
export type GenerateResult =
  | { status: "done"; address: AnonAddress }
  | { status: "failed"; message: string }
  | { status: "cancelled" };

/**
 * 生成地址的整个过程，随机生成和自己填前缀共用。
 *
 * 先直接问服务器要地址。服务器会按顺序检查：前缀能不能用、这一小时是不是生成太多了、要不要人机验证。
 * 只有前面都没问题、而且真的要验证时，才弹出人机验证，通过后带着凭据再要一次。
 * 这样前缀被占用、或者次数用完了的时候，不会让人白白做一遍验证。
 *
 * 用的地方要把返回的 dialog 放进页面里（它就是那个人机验证弹窗）。
 */
export function useGenerate(state: AnonState): {
  generate: (input: { domainId: number; localPart?: string }) => Promise<GenerateResult>;
  pending: boolean;
  dialog: ReactNode;
} {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const create = useGenerateAddress();
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState(false);
  const [round, setRound] = useState(0);
  const answer = useRef<((token: string | null) => void) | null>(null);

  const settle = (token: string | null) => {
    answer.current?.(token);
    answer.current = null;
    setChallenge(false);
  };
  const askHuman = () =>
    new Promise<string | null>((resolve) => {
      answer.current = resolve;
      setRound((current) => current + 1);
      setChallenge(true);
    });

  const explain = (cause: unknown): string => {
    switch (errorCode(cause)) {
      case "address_taken":
        return t("anon.taken");
      case "address_used":
        return t("anon.used");
      case "prefix_reserved":
        return t("anon.reserved");
      case "invalid_input":
        return t("mailbox.invalidLocalPart");
      case "turnstile_failed":
        return t("anon.turnstileFailed");
      case "rate_limited": {
        const seconds = cause instanceof ApiError ? Number(cause.data.retryAfter) || 0 : 0;
        return t("anon.rateLimited", { minutes: Math.max(1, Math.ceil(seconds / 60)) });
      }
      default:
        return t(fallbackErrorKey(cause));
    }
  };

  const generate = async (input: { domainId: number; localPart?: string }): Promise<GenerateResult> => {
    if (busy) return { status: "cancelled" };
    setBusy(true);
    try {
      try {
        return { status: "done", address: await create.mutateAsync(input) };
      } catch (cause) {
        if (errorCode(cause) !== "turnstile_required") return { status: "failed", message: explain(cause) };
      }
      if (!state.turnstileSiteKey) {
        // 管理员刚刚才打开人机验证，页面还不知道：重新问一遍状态，让人再点一次
        void qc.invalidateQueries({ queryKey: anonKeys.state });
        return { status: "failed", message: t("anon.turnstileNowRequired") };
      }
      const turnstileToken = await askHuman();
      if (turnstileToken === null) return { status: "cancelled" };
      try {
        return { status: "done", address: await create.mutateAsync({ ...input, turnstileToken }) };
      } catch (cause) {
        return { status: "failed", message: explain(cause) };
      }
    } finally {
      setBusy(false);
    }
  };

  return {
    generate,
    pending: busy,
    dialog: state.turnstileSiteKey ? (
      <TurnstileDialog
        siteKey={state.turnstileSiteKey}
        round={round}
        open={challenge}
        onToken={settle}
        onCancel={() => settle(null)}
      />
    ) : null,
  };
}
