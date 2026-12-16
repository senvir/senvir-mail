import { Link } from "@tanstack/react-router";
import { Ellipsis, Inbox, type LucideIcon, MailX } from "lucide-react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { AddressSwitcher, type UseAddressOptions } from "@/components/address-switcher";
import { CopyIcon } from "@/components/copy";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, fallbackErrorKey } from "@/lib/api";
import { splitAddress } from "@/lib/format";

/** 地址已经不在时，空状态里那个"回列表"的按钮回到邮箱管理的哪一栏 */
type Back = "anon" | "unclaimed";

/** 头部「⋯」菜单里的一项操作 */
export interface AddressAction {
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
}

/**
 * 匿名地址、未认领地址点进去后的整页：这个地址收到的邮件（列表 + 读信区），
 * 头部是地址名（给了 switcher 的话点开可以换到别的地址）、一个"临时"小标记（鼠标放上去才显示说明）和一个收着各种操作的「⋯」菜单。
 * 两处只有文案、菜单里的操作、候选地址的来源和弹窗不一样，那些由各自的页面给。
 * 地址还没读出来时显示"加载中"或报错；地址已经不在了（删掉了、转成长期邮箱了）就说明白，并给一个回列表的按钮。
 */
export function AddressMailPage({
  address,
  mailId,
  onSelect,
  switcher,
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
  /** 头部地址名下拉里的候选地址，以及选中后怎么切过去。匿名地址不给：侧栏里已经有列表了 */
  switcher?: { useOptions: UseAddressOptions; placeholder: string; onSwitch: (id: number) => void };
  back: Back;
  backLabel: string;
  /** 鼠标放到头部"临时"标记上显示的那句"这个地址是什么情况" */
  note: string;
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
      title={<AddressHeading address={target.address} currentId={target.id} switcher={switcher} />}
      status={<Reminder note={note} />}
      actions={<ActionsMenu actions={actions} />}
      empty={<EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyMailboxBody")} />}
    />
  );
}

/** 邮件列表头部左边的那块：地址（点开能换到别的地址），旁边可复制 */
function AddressHeading({
  address,
  currentId,
  switcher,
}: {
  address: string;
  currentId: number;
  switcher: ComponentProps<typeof AddressMailPage>["switcher"];
}) {
  const { t } = useTranslation();
  const [local, domain] = splitAddress(address);
  return (
    <div className="flex min-w-0 items-center gap-1">
      {switcher ? (
        <AddressSwitcher address={address} currentId={currentId} {...switcher} />
      ) : (
        <h1 className="meta-text min-w-0 truncate font-medium text-sm">
          {local}
          <span className="font-normal text-muted-foreground">{domain}</span>
        </h1>
      )}
      <CopyIcon text={address} label={t("inbox.copyAddress")} />
    </div>
  );
}

/** 头部右边的"临时"小标记，代替"实时"指示灯：平时只占两个字，鼠标放上去才显示那句完整的说明（读屏软件直接读出来） */
function Reminder({ note }: { note: string }) {
  const { t } = useTranslation();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className="cursor-default font-normal text-muted-foreground max-sm:px-1.5">
          {t("address.temporary")}
          <span className="sr-only">: {note}</span>
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {note}
      </TooltipContent>
    </Tooltip>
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
