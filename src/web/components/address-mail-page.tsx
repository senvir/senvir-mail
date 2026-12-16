import { Link } from "@tanstack/react-router";
import { Ellipsis, Inbox, type LucideIcon, MailX } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { HEADER_COPY, HeadingTag, ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, fallbackErrorKey } from "@/lib/api";

/** 地址已经不在时，空状态里那个"回列表"的按钮回到邮箱管理的哪一栏 */
type Back = "anon" | "unclaimed";

/** 头部「⋯」菜单里的一项操作 */
export interface AddressAction {
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
}

/**
 * 匿名地址、未认领地址点进去后的整页：这个地址收到的邮件（列表 + 读信区）。
 * 头部一行：地址下拉（各页自己给）、备注和未读、可选的"临时"小标记（鼠标放上去才显示说明）；右边复制地址和收着各种操作的「⋯」。
 * 两处只有文案、菜单里的操作、头部的下拉和弹窗不一样，那些由各自的页面给。
 * 地址还没读出来时显示"加载中"或报错；地址已经不在了（删掉了、转成长期邮箱了）就说明白，并给一个回列表的按钮。
 */
export function AddressMailPage({
  address,
  mailId,
  onSelect,
  heading,
  memo,
  meta,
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
  /** 头部左边的地址下拉（地址读出来了才显示） */
  heading: ReactNode;
  memo?: string;
  meta?: (string | null)[];
  back: Back;
  backLabel: string;
  /** 鼠标放到头部"临时"标记上显示的那句"这个地址是什么情况"；不给就不放这个标记 */
  note?: string;
  notFoundTitle: string;
  notFoundBody: string;
  /** 「⋯」菜单里的操作（转成长期邮箱、删除…） */
  actions: AddressAction[];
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
              <Link to="/admin/manage/$tab" params={{ tab: back }}>
                {backLabel}
              </Link>
            </Button>
          </EmptyState>
        ) : address.isError ? (
          <p className="text-muted-foreground text-sm">{t(fallbackErrorKey(address.error))}</p>
        ) : (
          <Loading />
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
      title={
        <ListHeading
          title={heading}
          memo={memo}
          meta={meta}
          tags={note ? <HeadingTag label={t("address.temporary")} note={note} /> : null}
        />
      }
      actions={
        <>
          <CopyIcon text={target.address} label={t("inbox.copyAddress")} className={HEADER_COPY} />
          <ActionsMenu actions={actions} />
        </>
      }
      empty={<EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyMailboxBody")} />}
    />
  );
}

/** 头部右边的「⋯」：转成长期邮箱、删除这类不常点的操作收在这里，给地址名多留点地方 */
function ActionsMenu({ actions }: { actions: AddressAction[] }) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("address.more")}
              className="size-8 text-muted-foreground"
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {t("address.more")}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">
        {actions.map(({ icon: Icon, label, onSelect }) => (
          <DropdownMenuItem key={label} onSelect={onSelect}>
            <Icon />
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
