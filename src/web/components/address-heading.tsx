import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { splitAddress } from "@/lib/format";

/**
 * 匿名池、未认领里点进某一个地址后，邮件列表头部左边的那块：
 * 第一行是地址（可复制），第二行是"返回"和一句这个地址是什么情况的说明。
 */
export function AddressHeading({
  address,
  back,
  backLabel,
  note,
}: {
  address: string;
  back: "/admin/pool" | "/admin/unclaimed";
  backLabel: string;
  note: string;
}) {
  const { t } = useTranslation();
  const [local, domain] = splitAddress(address);
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1">
        <h1 title={address} className="meta-text min-w-0 truncate font-medium text-sm">
          {local}
          <span className="font-normal text-muted-foreground">{domain}</span>
        </h1>
        <CopyIcon text={address} label={t("inbox.copyAddress")} />
      </div>
      <p className="flex min-w-0 items-center gap-2 text-muted-foreground text-xs">
        <Link
          to={back}
          className="inline-flex shrink-0 items-center gap-1 rounded-sm text-foreground-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <ArrowLeft className="size-3" />
          {backLabel}
        </Link>
        <span title={note} className="truncate">
          {note}
        </span>
      </p>
    </div>
  );
}
