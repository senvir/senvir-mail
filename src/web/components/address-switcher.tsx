import { Check, ChevronsUpDown, Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Input } from "@/components/ui/input";
import { splitAddress } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { cn } from "@/lib/utils";

export interface AddressOption {
  id: number;
  address: string;
  /** 地址右边的一句补充（匿名池里是备注） */
  hint?: string;
}

/** 按搜索词查出能切过去的地址。匿名池和未认领各接各的列表查询，这个组件不关心数据从哪来。 */
export type UseAddressOptions = (q: string) => { options: AddressOption[]; more: boolean; pending: boolean };

/**
 * 地址页头部的地址名：点一下展开一个能输入过滤的下拉，选一个就直接换成那个地址，不用先退回列表。
 * 键盘：↑↓ 移动，Enter 选中，Esc 收起。
 */
export function AddressSwitcher({
  address,
  currentId,
  useOptions,
  placeholder,
  onSwitch,
}: {
  address: string;
  currentId: number;
  useOptions: UseAddressOptions;
  placeholder: string;
  onSwitch: (id: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [local, domain] = splitAddress(address);
  // 收起后把焦点还给地址名，键盘用户不会"丢"到页面开头
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: onBlur 只用来看焦点是不是走出了这一块，这个 div 本身不是交互元素
    <div
      className="relative min-w-0"
      // 焦点走出这一块（点了别处、按 Tab 走了）就收起
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <h1 className="flex min-w-0">
        <button
          ref={trigger}
          type="button"
          title={address}
          aria-haspopup="listbox"
          aria-expanded={open}
          // 展开时再点它要能收起：这次按下不能把焦点从搜索框抢走，否则搜索框一失焦先把面板收了，紧接着的点击又把它打开
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => (open ? close() : setOpen(true))}
          className="meta-text flex min-w-0 items-center gap-1 rounded-sm text-left font-medium text-sm outline-none hover:bg-foreground/6 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="min-w-0 truncate">
            {local}
            <span className="font-normal text-muted-foreground">{domain}</span>
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </h1>
      {/* 展开时才挂上，里面的列表查询也就只在展开时才跑 */}
      {open ? (
        <SwitchPanel
          currentId={currentId}
          useOptions={useOptions}
          placeholder={placeholder}
          onPick={(id) => {
            if (id !== currentId) onSwitch(id);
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
  useOptions,
  placeholder,
  onPick,
  onClose,
}: {
  currentId: number;
  useOptions: UseAddressOptions;
  placeholder: string;
  onPick: (id: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 300);
  // shortcut: 查询失败时也显示"没有匹配的地址"，要分开提示就给 UseAddressOptions 加个 error
  const { options, more, pending } = useOptions(q);
  // 高亮的那条按 id 记：搜索结果换了，不在了就回到第一条，不用另外清零
  const [activeId, setActiveId] = useState<number | null>(null);
  const found = options.findIndex((option) => option.id === activeId);
  const active = found === -1 ? 0 : found;
  const listId = useId();
  const optionId = (id: number) => `${listId}-${id}`;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);

  const move = (step: number) => {
    const next = options[(active + step + options.length) % options.length];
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
      const option = options[active];
      if (option) onPick(option.id);
    } else if (event.key === "Escape") {
      // 挡住，不然读信区也会把这个 Esc 当成"关掉正在读的邮件"
      event.preventDefault();
      onClose();
    }
  };

  const current = options[active];
  return (
    <div className="absolute top-full left-0 z-20 mt-1 w-88 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md">
      <div className="relative p-1.5">
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={input}
          role="combobox"
          aria-expanded
          aria-controls={options.length > 0 ? listId : undefined}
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
      {options.length > 0 ? (
        <div
          id={listId}
          role="listbox"
          aria-label={t("address.switch")}
          // 点列表（包括它的滚动条）时别让搜索框失焦，不然上面的 onBlur 会先把面板收掉
          onMouseDown={(event) => event.preventDefault()}
          className="max-h-[min(18rem,50dvh)] overflow-y-auto p-1 pt-0"
        >
          {options.map((option, index) => {
            const [local, domain] = splitAddress(option.address);
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: 键盘操作都在搜索框上（aria-activedescendant），选项本身不进 Tab 顺序
              <div
                key={option.id}
                id={optionId(option.id)}
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                onMouseMove={() => setActiveId(option.id)}
                onClick={() => onPick(option.id)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm",
                  index === active && "bg-accent text-accent-foreground",
                )}
              >
                <span className="meta-text min-w-0 truncate">
                  {local}
                  <span className="text-muted-foreground">{domain}</span>
                </span>
                {option.hint ? (
                  <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">{option.hint}</span>
                ) : null}
                {option.id === currentId ? <Check className="ml-auto size-4 shrink-0 text-muted-foreground" /> : null}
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
    </div>
  );
}
