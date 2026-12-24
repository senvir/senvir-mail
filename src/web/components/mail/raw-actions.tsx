import { useQuery } from "@tanstack/react-query";
import { Code, Download } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { IconAction } from "@/components/icon-action";
import { LoadFailed } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatSize } from "@/lib/format";
import { adminFiles, safeFilename, useDownload } from "@/lib/mail-files";
import type { MailDetail } from "@/lib/queries";
import { RAW_VIEW_BYTES } from "../../../shared/rules";

/**
 * 读信区图标排上的两个按钮："查看原始邮件"和"下载 .eml"。
 * 这封信没有原文时按钮变灰，missingHint 在提示里说明原因。
 */
export function RawActions({ mail, missingHint }: { mail: MailDetail; missingHint: string }) {
  const { t } = useTranslation();
  const [viewing, setViewing] = useState(false);
  const { busy, failed, download } = useDownload();

  const saveEml = () =>
    void download("raw", () => adminFiles.raw(mail.id, false), `${safeFilename(mail.subject, "message")}.eml`);

  return (
    <>
      {failed ? (
        <span role="alert" className="mr-1 truncate text-destructive text-xs">
          {t("inbox.downloadFailed")}
        </span>
      ) : null}
      <IconAction
        icon={Code}
        label={t("inbox.viewRaw")}
        hint={mail.hasRaw ? undefined : missingHint}
        disabled={!mail.hasRaw}
        onClick={() => setViewing(true)}
      />
      <IconAction
        icon={Download}
        label={busy ? t("inbox.downloading") : t("inbox.downloadEml")}
        hint={mail.hasRaw ? undefined : missingHint}
        disabled={!mail.hasRaw || busy !== null}
        onClick={saveEml}
      />
      {mail.hasRaw ? (
        <RawDialog
          open={viewing}
          onOpenChange={setViewing}
          mail={mail}
          onDownload={saveEml}
          downloading={busy !== null}
        />
      ) : null}
    </>
  );
}

/** 原始邮件的文字：邮件头和没解码的正文。很长的只显示开头一段，要看全的下载 .eml */
function RawDialog({
  open,
  onOpenChange,
  mail,
  onDownload,
  downloading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mail: MailDetail;
  onDownload: () => void;
  downloading: boolean;
}) {
  const { t } = useTranslation();
  const raw = useQuery({
    queryKey: ["raw-view", mail.id],
    queryFn: async () => (await adminFiles.raw(mail.id, true)).text(),
    enabled: open,
    staleTime: Number.POSITIVE_INFINITY,
    // 关掉就不留着了：一份可能有几百 KB
    gcTime: 0,
    retry: false,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("inbox.rawTitle")}</DialogTitle>
        </DialogHeader>
        {raw.data !== undefined ? (
          <pre className="meta-text max-h-[60dvh] min-w-0 overflow-auto whitespace-pre-wrap break-all rounded-md border bg-muted/40 p-3 text-xs leading-5">
            {raw.data}
          </pre>
        ) : raw.isError ? (
          <LoadFailed text={t("inbox.rawFailed")} onRetry={() => void raw.refetch()} />
        ) : (
          <Loading />
        )}
        <DialogFooter className="sm:items-center sm:justify-between">
          <p className="text-muted-foreground text-xs">
            {mail.rawSize > RAW_VIEW_BYTES
              ? t("inbox.rawPartial", { shown: formatSize(RAW_VIEW_BYTES), total: formatSize(mail.rawSize) })
              : t("inbox.rawSize", { total: formatSize(mail.rawSize) })}
          </p>
          <Button type="button" variant="outline" disabled={downloading} onClick={onDownload}>
            <Download />
            {t("inbox.downloadEml")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
