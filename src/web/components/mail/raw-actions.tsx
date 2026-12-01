import { useQuery } from "@tanstack/react-query";
import { Code, Download } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { IconAction } from "@/components/icon-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatSize } from "@/lib/format";
import { type MailFiles, safeFilename, useDownload } from "@/lib/mail-files";
import type { MailDetail } from "@/lib/queries";
import { RAW_VIEW_BYTES } from "../../../shared/rules";

/**
 * 读信区图标排上的两个按钮："查看原始邮件"和"下载 .eml"。后台和匿名页共用。
 * 这封信没有原文时：missingHint 给了就把按钮变灰并在提示里说明原因（后台）；没给就不显示（匿名页，访客看了也做不了什么）。
 */
export function RawActions({ mail, files, missingHint }: { mail: MailDetail; files: MailFiles; missingHint?: string }) {
  const { t } = useTranslation();
  const [viewing, setViewing] = useState(false);
  const { busy, failed, download } = useDownload();
  if (!mail.hasRaw && !missingHint) return null;

  const saveEml = () =>
    void download("raw", () => files.raw(mail.id, false), `${safeFilename(mail.subject, "message")}.eml`);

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
          files={files}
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
  files,
  onDownload,
  downloading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mail: MailDetail;
  files: MailFiles;
  onDownload: () => void;
  downloading: boolean;
}) {
  const { t } = useTranslation();
  const raw = useQuery({
    queryKey: ["raw-view", mail.id],
    queryFn: async () => (await files.raw(mail.id, true)).text(),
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
          <div className="flex flex-col items-center gap-3 py-6 text-center text-muted-foreground text-sm">
            <p>{t("inbox.rawFailed")}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void raw.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        ) : (
          <p className="py-6 text-center text-muted-foreground text-sm">{t("common.loading")}</p>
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
