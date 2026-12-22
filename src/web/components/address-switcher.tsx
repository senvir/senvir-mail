import { Check, ChevronDown, type LucideIcon, Search } from "lucide-react";
import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { splitAddress } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { cn } from "@/lib/utils";

export interface AddressOption {
  id: number;
  address: string;
  /** 地址右边的一句补充（备注） */
  hint?: string;
  /** 最右边的小标记：未读数、已暂停、最近来信时间 */
  trailing?: ReactNode;
  /** 属于哪一组：和上一项不同时，前面多一行小标题（同一组的项要挨在一起） */
  group?: string;
}

/** 按搜索词查出能切过去的地址。长期邮箱、匿名地址、未认领各接各的列表查询，这个组件不关心数据从哪来。 */
export type UseAddressOptions = (q: string) => { options: AddressOption[]; more: boolean; pending: boolean };

/** 面板最底下的一个入口（新建、去管理页） */
export interface SwitcherAction {
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
  /** 行尾的小标记（比如未认领有几个地址有信） */
  trailing?: ReactNode;
}

/** 列表里"全部"那一项的编号。数据库里的编号从 1 开始，不会撞上 */
const ALL_ID = 0;

/**
 * 邮件列表头部的标题：点一下展开一个能输入过滤的下拉，选一个就直接看那个地址的信。
 * 给了 all 的话最上面多一项"全部"，选它就回到全部（这时 address、currentId 都是 null）。
 * 键盘：↑↓ 移动，Enter 选中，Esc 收起。
 */
export function AddressSwitcher({
  address,
  currentId,
  all,
  useOptions,
  placeholder,
  onSwitch,
  footer = [],
}: {
  /** 现在选中的地址；null 是选了"全部" */
  address: string | null;
  currentId: number | null;
  all?: { label: string; trailing?: ReactNode };
  useOptions: UseAddressOptions;
  placeholder: string;
  onSwitch: (id: number | null) => void;
  footer?: SwitcherAction[];
}) {
  const [open, setOpen] = useState(false);
  // 关闭时留 150ms 播完收起动画再卸载；平时仍不挂载，里面的列表查询只在展开时才跑
  const [mounted, setMounted] = useState(false);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open || !mounted) return;
    const timer = window.setTimeout(() => setMounted(false), 160);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);
  const trigger = useRef<HTMLButtonElement>(null);
  const [local, domain] = address ? splitAddress(address) : ["", ""];
  // 收起后把焦点还给标题，键盘用户不会"丢"到页面开头
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: onBlur 只用来看焦点是不是走出了这一块，这个 div 本身不是交互元素
    <div
      className="relative min-w-0 shrink"
      // 焦点走出这一块（点了别处、按 Tab 走了）就收起
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <h1 className="flex min-w-0">
        {/* 和头部其他按钮同一个按钮组件、同一个高度，选"全部"和选某个地址时大小不变 */}
        <Button
          ref={trigger}
          variant="ghost"
          size="sm"
          title={address ?? undefined}
          aria-haspopup="listbox"
          aria-expanded={open}
          // 展开时再点它要能收起：这次按下不能把焦点从搜索框抢走，否则搜索框一失焦先把面板收了，紧接着的点击又把它打开
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => (open ? close() : setOpen(true))}
          className="-ml-2.5 min-w-0 shrink justify-start"
        >
          {address === null ? (
            <span className="min-w-0 truncate">{all?.label}</span>
          ) : (
            <span className="meta-text min-w-0 truncate">
              {local}
              <span className="font-normal text-muted-foreground">{domain}</span>
            </span>
          )}
          <ChevronDown
            className={cn(
              "text-muted-foreground transition-transform duration-200 motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </Button>
      </h1>
      {mounted ? (
        <SwitchPanel
          open={open}
          currentId={currentId ?? ALL_ID}
          all={all}
          useOptions={useOptions}
          placeholder={placeholder}
          footer={footer}
          onPick={(id) => {
            if (id !== (currentId ?? ALL_ID)) onSwitch(id === ALL_ID ? null : id);
            close();
          }}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

function SwitchPanel({
  open,
  currentId,
  all,
  useOptions,
  placeholder,
  footer,
  onPick,
  onClose,
}: {
  open: boolean;
  currentId: number;
  all?: { label: string; trailing?: ReactNode };
  useOptions: UseAddressOptions;
  placeholder: string;
  footer: SwitcherAction[];
  onPick: (id: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 300);
  // shortcut: 查询失败时也显示"没有匹配的地址"，要分开提示就给 UseAddressOptions 加个 error
  const { options, more, pending } = useOptions(q);
  // 没在搜索时最上面是"全部"
  const rows: AddressOption[] = all && !query.trim() ? [{ id: ALL_ID, address: "" }, ...options] : options;
  // 高亮的那条按 id 记：搜索结果换了，不在了就回到第一条，不用另外清零
  const [activeId, setActiveId] = useState<number | null>(null);
  const found = rows.findIndex((row) => row.id === activeId);
  const active = found === -1 ? 0 : found;
  const listId = useId();
  const optionId = (id: number) => `${listId}-${id}`;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const move = (step: number) => {
    const next = rows[(active + step + rows.length) % rows.length];
    if (!next) return;
    setActiveId(next.id);
    // 只在按键时滚，不跟着高亮滚：鼠标一划过就跟着滚会越滚越偏
    document.getElementById(optionId(next.id))?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 中文输入法选字时按的回车是在确认拼音，不是选地址
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const row = rows[active];
      if (row) onPick(row.id);
    } else if (event.key === "Escape") {
      // 挡住，不然读信区也会把这个 Esc 当成"关掉正在读的邮件"
      event.preventDefault();
      onClose();
    }
  };

  const current = rows[active];
  return (
    <div
      data-state={open ? "open" : "closed"}
      aria-hidden={!open || undefined}
      inert={!open}
      className="data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-top-1 data-[state=open]:slide-in-from-top-1 data-[state=closed]:fill-mode-forwards absolute top-full left-0 z-20 mt-1 w-88 max-w-[calc(100vw-2rem)] origin-top-left overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md duration-150 data-[state=closed]:pointer-events-none data-[state=closed]:animate-out data-[state=open]:animate-in motion-reduce:animate-none"
    >
      <div className="relative p-1.5">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={input}
          role="combobox"
          aria-expanded
          aria-controls={rows.length > 0 ? listId : undefined}
          aria-activedescendant={current ? optionId(current.id) : undefined}
          aria-autocomplete="list"
          aria-label={t("address.switch")}
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className="h-8 bg-card pr-2 pl-8 shadow-none md:text-[13px]"
        />
      </div>
      {rows.length > 0 ? (
        <div
          id={listId}
          role="listbox"
          aria-label={t("address.switch")}
          // 点列表（包括它的滚动条）时别让搜索框失焦，不然上面的 onBlur 会先把面板收掉
          onMouseDown={(event) => event.preventDefault()}
          className="max-h-[min(18rem,50dvh)] overflow-y-auto p-1 pt-0"
        >
          {rows.map((row, index) => {
            const [local, domain] = splitAddress(row.address);
            const isAll = row.id === ALL_ID;
            const heading = row.group && row.group !== rows[index - 1]?.group ? row.group : null;
            return (
              <Fragment key={row.id}>
                {heading ? (
                  <div role="presentation" className="px-2 pt-2 pb-1 text-muted-foreground text-xs">
                    {heading}
                  </div>
                ) : null}
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: 键盘操作都在搜索框上（aria-activedescendant），选项本身不进 Tab 顺序 */}
                <div
                  id={optionId(row.id)}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === active}
                  title={isAll ? undefined : row.hint ? `${row.address}\n${row.hint}` : row.address}
                  onMouseMove={() => setActiveId(row.id)}
                  onClick={() => onPick(row.id)}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors duration-100",
                    index === active && "bg-accent text-accent-foreground",
                  )}
                >
                  <Check className={cn("size-4 shrink-0 text-muted-foreground", row.id !== currentId && "invisible")} />
                  {isAll ? (
                    <span className="min-w-0 flex-1 truncate">{all?.label}</span>
                  ) : (
                    <>
                      <span className="meta-text min-w-0 truncate">
                        {local}
                        <span className="text-muted-foreground">{domain}</span>
                      </span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">{row.hint}</span>
                    </>
                  )}
                  {isAll ? all?.trailing : row.trailing}
                </div>
              </Fragment>
            );
          })}
        </div>
      ) : (
        <p className="px-3 pt-1 pb-3 text-center text-muted-foreground text-sm">
          {pending ? t("common.loading") : t("address.noMatch")}
        </p>
      )}
      {more ? (
        <p className="border-t px-3 py-2 text-muted-foreground text-xs">
          {t("address.capped", { count: options.length })}
        </p>
      ) : null}
      {footer.length > 0 ? (
        <div className="grid gap-px border-t p-1">
          {footer.map(({ icon: Icon, label, onSelect, trailing }) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                onClose();
                onSelect();
              }}
              className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
            >
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex-1">{label}</span>
              {trailing}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 下拉里地址右边的未读数 */
export function UnreadMark({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null;
  return (
    <span role="img" aria-label={label} className="meta-text shrink-0 font-medium text-xs">
      {count}
    </span>
  );
}
