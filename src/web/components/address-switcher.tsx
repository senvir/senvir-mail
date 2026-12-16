import { Check, ChevronDown, type LucideIcon, Search } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Input } from "@/components/ui/input";
import { useDebounced } from "@/lib/hooks";
import { useSplitAddress } from "@/lib/queries";
import { cn } from "@/lib/utils";

export interface AddressOption {
  id: number;
  address: string;
  /** 地址右边的一句补充（备注） */
  hint?: string;
  /** 最右边的小标记：未读数、已暂停、最近来信时间 */
  trailing?: ReactNode;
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
  const trigger = useRef<HTMLButtonElement>(null);
  const split = useSplitAddress();
  const [local, domain] = address ? split(address) : ["", ""];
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
        <button
          ref={trigger}
          type="button"
          title={address ?? undefined}
          aria-haspopup="listbox"
          aria-expanded={open}
          // 展开时再点它要能收起：这次按下不能把焦点从搜索框抢走，否则搜索框一失焦先把面板收了，紧接着的点击又把它打开
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => (open ? close() : setOpen(true))}
          className="-ml-1.5 flex min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-left font-medium outline-none hover:bg-foreground/6 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {address === null ? (
            <span className="min-w-0 truncate text-base">{all?.label}</span>
          ) : (
            <span className="meta-text min-w-0 truncate text-sm">
              {local}
              <span className="font-normal text-muted-foreground">{domain}</span>
            </span>
          )}
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </h1>
      {/* 展开时才挂上，里面的列表查询也就只在展开时才跑 */}
      {open ? (
        <SwitchPanel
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
  currentId,
  all,
  useOptions,
  placeholder,
  footer,
  onPick,
  onClose,
}: {
  currentId: number;
  all?: { label: string; trailing?: ReactNode };
  useOptions: UseAddressOptions;
  placeholder: string;
  footer: SwitcherAction[];
  onPick: (id: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const split = useSplitAddress();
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
    input.current?.focus();
  }, []);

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
    <div className="absolute top-full left-0 z-20 mt-1 w-88 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md">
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
            const [local, domain] = split(row.address);
            const isAll = row.id === ALL_ID;
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: 键盘操作都在搜索框上（aria-activedescendant），选项本身不进 Tab 顺序
              <div
                key={row.id}
                id={optionId(row.id)}
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                title={isAll ? undefined : row.hint ? `${row.address}\n${row.hint}` : row.address}
                onMouseMove={() => setActiveId(row.id)}
                onClick={() => onPick(row.id)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm",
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
              className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground"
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
