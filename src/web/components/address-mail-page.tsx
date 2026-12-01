import { Link } from "@tanstack/react-router";
import { ArrowLeft, Inbox, MailX } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ApiError, fallbackErrorKey } from "@/lib/api";
import { splitAddress } from "@/lib/format";

/** 这种页面是从哪个列表点进来的，"返回"就回哪儿 */
type Back = "/admin/pool" | "/admin/unclaimed";

/**
 * 匿名池、未认领里点进某一个地址后的整页：这个地址收到的邮件（列表 + 读信区），头部是地址和"返回"。
 * 两处只有文案、右上角的操作和弹窗不一样，那些由各自的页面给。
 * 地址还没读出来时显示"加载中"或报错；地址已经不在了（删掉了、转成长期邮箱了）就说明白，并给一个回列表的按钮。
 */
export function AddressMailPage({
  address,
  mailId,
  onSelect,
  back,
  backLabel,
  note,
  notFoundTitle,
  notFoundBody,
  actions,
}: {
  /** 读这个地址的那次查询 */
  address: { data: { id: number; address: string } | undefined; error: unknown; isError: boolean };
  /** 现在在读哪一封（记在网址里） */
  mailId: number | null;
  onSelect: ComponentProps<typeof MailView>["onSelect"];
  back: Back;
  backLabel: string;
  /** 地址下面那句"这个地址是什么情况" */
  note: string;
  notFoundTitle: string;
  notFoundBody: string;
  /** 列表头部右边的操作（转成长期邮箱、删除…） */
  actions: ReactNode;
}) {
  const { t } = useTranslation();
  const target = address.data;

  if (!target) {
    const missing = address.error instanceof ApiError && address.error.status === 404;
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        {missing ? (
          <EmptyState icon={MailX} title={notFoundTitle} body={notFoundBody}>
            <Button asChild variant="outline">
              <Link to={back}>{backLabel}</Link>
            </Button>
          </EmptyState>
        ) : (
          <p className="text-muted-foreground text-sm">
            {address.isError ? t(fallbackErrorKey(address.error)) : t("common.loading")}
          </p>
        )}
      </div>
    );
  }

  return (
    <MailView
      key={target.id}
      scope={{ kind: "mailbox", id: target.id }}
      selectedId={mailId}
      onSelect={onSelect}
      title={<AddressHeading address={target.address} back={back} backLabel={backLabel} note={note} />}
      actions={actions}
      empty={<EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyMailboxBody")} />}
    />
  );
}

/** 邮件列表头部左边的那块：第一行是地址（可复制），第二行是"返回"和一句这个地址是什么情况的说明 */
function AddressHeading({
  address,
  back,
  backLabel,
  note,
}: {
  address: string;
  back: Back;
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
