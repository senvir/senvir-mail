import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { type AnonAddress, useGenerateAddress } from "@/lib/anon";
import { errorCode, fallbackErrorKey } from "@/lib/api";

/** 生成一个地址的结果：成了、没成（带一句给人看的原因）、或者上一次还没结束 */
export type GenerateResult =
  | { status: "done"; address: AnonAddress }
  | { status: "failed"; message: string }
  | { status: "cancelled" };

/** 生成地址，随机生成和自己填前缀共用 */
export function useGenerate(): {
  generate: (input: { domainId: number; localPart?: string }) => Promise<GenerateResult>;
  pending: boolean;
  dialog: ReactNode;
} {
  const { t } = useTranslation();
  const create = useGenerateAddress();
  const [busy, setBusy] = useState(false);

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
      default:
        return t(fallbackErrorKey(cause));
    }
  };

  const generate = async (input: { domainId: number; localPart?: string }): Promise<GenerateResult> => {
    if (busy) return { status: "cancelled" };
    setBusy(true);
    try {
      return { status: "done", address: await create.mutateAsync(input) };
    } catch (cause) {
      return { status: "failed", message: explain(cause) };
    } finally {
      setBusy(false);
    }
  };

  return { generate, pending: busy, dialog: null };
}
