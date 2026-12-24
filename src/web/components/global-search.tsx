import * as DialogPrimitive from "@radix-ui/react-dialog";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, Bookmark, Search } from "lucide-react";
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { UnreadMark } from "@/components/address-switcher";
import { useRowText } from "@/components/mail/mail-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, call } from "@/lib/api";
import { formatListTime, splitAddress } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import {
  type MailItem,
  type SavedSearch,
  useCategories,
  useMailboxes,
  useSavedSearches,
  useUnclaimedList,
} from "@/lib/queries";
import { parseSearchInput, SEARCH_INPUT_MAX, type SearchIssue, termsToText } from "@/lib/search-query";
import { isEmptyTerms, searchApiQuery, searchKey } from "@/lib/search-terms";
import { useImeInput } from "@/lib/use-ime-input";
import { useMailPlace } from "@/lib/use-mail-place";
import { cn } from "@/lib/utils";
import { SEARCH_WORDS_MAX } from "../../shared/rules";
import { splitSearchWords } from "../../shared/search-words";

const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);
/** 界面上写的快捷键：Mac 是 ⌘K，其他是 Ctrl K */
const SHORTCUT = MAC ? "⌘K" : "Ctrl K";

const SAVED_CAP = 5;
const MAILBOX_CAP = 5;
const UNCLAIMED_CAP = 3;
const PREVIEW_COUNT = 6;

const OpenContext = createContext<(initial?: string, saved?: number) => void>(() => {});

/**
 * 打开全局搜索弹窗（initial 是先填进去的内容：结果页改搜索时，把字词和全部条件写成搜索写法填进来；
 * saved 是这次搜索从哪个常用搜索打开的，带着它去结果页，改完还能"更新"那一项）。
 * 在后台页面之外调用不会有任何效果
 */
export const useGlobalSearch = () => useContext(OpenContext);

/**
 * 全局搜索：在后台所有页面按 ⌘K（Windows、Linux 是 Ctrl+K）打开，再按一次关掉。
 * 输入框里、别的弹窗开着时也能按；挂在后台布局上，弹窗只在打开时才渲染（关了再开是干净的）。
 */
export function GlobalSearchProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<{ initial: string; saved?: number } | null>(null);
  const open = useCallback((initial = "", saved?: number) => setSession({ initial, saved }), []);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey) return;
      if (!(MAC ? event.metaKey : event.ctrlKey)) return;
      event.preventDefault();
      setSession((current) => (current ? null : { initial: "" }));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <OpenContext.Provider value={open}>
      {children}
      {session ? (
        <GlobalSearchDialog initial={session.initial} saved={session.saved} onClose={() => setSession(null)} />
      ) : null}
    </OpenContext.Provider>
  );
}

/** 列表头部搜索框右边的小标记：写着快捷键，悬停说明它搜的是全部邮箱和邮件，点一下打开。手机上没有键盘，不显示（侧栏有放大镜） */
export function ShortcutMark() {
  const { t } = useTranslation();
  const open = useGlobalSearch();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={t("search.open")}
          onClick={() => open()}
          className="meta-text hidden h-6 items-center rounded-sm border bg-muted px-1.5 text-[11px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 md:inline-flex"
        >
          {SHORTCUT}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {t("search.open")}
      </TooltipContent>
    </Tooltip>
  );
}

type Row =
  | { key: string; kind: "saved"; saved: SavedSearch }
  | { key: string; kind: "mailbox"; id: number; address: string; memo: string; unread: number; unclaimed: boolean }
  | { key: string; kind: "mail"; mail: MailItem }
  | { key: "all"; kind: "all" };
type SavedRow = Extract<Row, { kind: "saved" }>;
type BoxRow = Extract<Row, { kind: "mailbox" }>;
type MailRow = Extract<Row, { kind: "mail" }>;

const ROW_CLASS = "block w-full cursor-pointer rounded-sm px-2 py-1.5 text-left text-sm transition-colors duration-100";

/** 搜索条件里的字词：去掉引号，只剩字本身（找邮箱、未认领地址用） */
const wordsText = (q?: string) =>
  splitSearchWords(q ?? "")
    .map((word) => word.value)
    .join(" ");

/**
 * 弹窗本体。四块：常用搜索（按名字，选中打开那个搜索，排在最上面）、邮箱（按地址、备注，含未认领，选中直接去那个邮箱）、邮件（最近的几封，选中去结果页并打开它）、
 * 最下面的"查看全部结果"。↑↓ 移动，Enter 选中，Esc 关闭；手机上占满整个屏幕。
 * 输入里可以写搜索写法（from:github is:unread），认出来的条件用来查邮件；邮箱只按其中的字词找。
 */
function GlobalSearchDialog({ initial, saved, onClose }: { initial: string; saved?: number; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [text, setText] = useState(initial);
  const ime = useImeInput(text, setText);
  const term = text.trim();
  const settled = useDebounced(term, 300);
  const place = useMailPlace();
  const mailboxes = useMailboxes().data;
  const savedSearches = useSavedSearches().data;
  const categories = useCategories().data ?? [];
  const inboxLabel = t("nav.inbox");
  // 边打边认的（决定"查看全部结果"和邮箱）；停下来才认的（决定预览的邮件和提示，免得日期打到一半就报错）
  const typed = parseSearchInput(term, categories, inboxLabel);
  const parsed = parseSearchInput(settled, categories, inboxLabel);
  const searchable = !isEmptyTerms(typed.terms);
  const settledWords = wordsText(parsed.terms.q);
  const unclaimed = useUnclaimedList(settledWords, true, settledWords !== "");
  // 结果里带上它是按哪些条件查的：打字时新结果还没回来，旧结果先留着（淡一点），选中它时按旧条件去结果页才对得上
  const preview = useQuery({
    queryKey: ["search", "preview", searchKey(parsed.terms)],
    queryFn: async () => ({
      terms: parsed.terms,
      page: await call(api.search.$get({ query: { ...searchApiQuery(parsed.terms), limit: String(PREVIEW_COUNT) } })),
    }),
    enabled: !isEmptyTerms(parsed.terms),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const needle = wordsText(typed.terms.q).toLowerCase();
  // 常用搜索按名字找：打的每个词都要在名字里。输入里写了条件时不出这一组：
  // 这时是在改搜索，回车要去带着条件的结果页，不能被名字匹配上的常用搜索抢走
  const wordsOnly = isEmptyTerms({ ...typed.terms, q: undefined });
  const savedRows: SavedRow[] = [];
  if (needle && wordsOnly) {
    const words = splitSearchWords(typed.terms.q ?? "").map((word) => word.value.toLowerCase());
    for (const item of savedSearches ?? []) {
      if (savedRows.length >= SAVED_CAP) break;
      const name = item.name.toLowerCase();
      if (words.every((word) => name.includes(word)))
        savedRows.push({ key: `saved-${item.id}`, kind: "saved", saved: item });
    }
  }
  const boxRows: BoxRow[] = [];
  if (needle) {
    for (const m of mailboxes ?? []) {
      if (boxRows.length >= MAILBOX_CAP) break;
      if (m.address.includes(needle) || m.memo.toLowerCase().includes(needle)) {
        boxRows.push({
          key: `box-${m.id}`,
          kind: "mailbox",
          id: m.id,
          address: m.address,
          memo: m.memo,
          unread: m.unread,
          unclaimed: false,
        });
      }
    }
    // 未认领的地址由服务端按词查；词刚变时拿到的还是上一批，所以这里再按现在的词筛一遍
    const found = (unclaimed.data?.groups ?? []).filter((group) => group.address.includes(needle));
    for (const group of found.slice(0, UNCLAIMED_CAP)) {
      boxRows.push({
        key: `unclaimed-${group.id}`,
        kind: "mailbox",
        id: group.id,
        address: group.address,
        memo: "",
        unread: 0,
        unclaimed: true,
      });
    }
  }
  const failed = preview.isError;
  const items = searchable && !failed ? (preview.data?.page.items ?? []) : [];
  const stale = searchKey(preview.data?.terms ?? {}) !== searchKey(typed.terms);
  const mailRows: MailRow[] = items.map((mail) => ({ key: `mail-${mail.id}`, kind: "mail", mail }));
  const rows: Row[] = [
    ...savedRows,
    ...boxRows,
    ...mailRows,
    ...(searchable ? [{ key: "all", kind: "all" } as const] : []),
  ];

  let note: string | null = null;
  if (searchable) {
    if (failed) note = t("search.failed");
    else if (items.length === 0) {
      const page = stale ? null : preview.data?.page;
      note = page ? t(page.nextBefore ? "search.notRecent" : "search.noMails") : t("search.searching");
    }
  }

  // 高亮的那一行按 key 记：结果换了，不在了就回到第一行
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const found = rows.findIndex((row) => row.key === activeKey);
  const active = found === -1 ? 0 : found;
  const listId = useId();
  const optionId = (key: string) => `${listId}-${key}`;

  const pick = (row: Row) => {
    onClose();
    if (row.kind === "saved") {
      void navigate({ to: "/admin/search", search: { ...row.saved.terms, saved: row.saved.id } });
    } else if (row.kind === "mailbox" && row.unclaimed) {
      void navigate({ to: "/admin/unclaimed/$addressId", params: { addressId: String(row.id) } });
    } else if (row.kind === "mailbox") {
      void navigate({ to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(row.id) } });
    } else if (row.kind === "mail") {
      void navigate({
        to: "/admin/search",
        search: { ...(preview.data?.terms ?? typed.terms), mail: row.mail.id, saved },
      });
    } else {
      void navigate({ to: "/admin/search", search: { ...typed.terms, saved } });
    }
  };
  const move = (step: number) => {
    const next = rows[(active + step + rows.length) % rows.length];
    if (!next) return;
    setActiveKey(next.key);
    document.getElementById(optionId(next.key))?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // 拼音还在选字时按的 ↑↓、回车是在选字，不是在选结果
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const row = rows[active];
      if (row) pick(row);
    }
  };
  const current = rows[active];
  const issueText = (issue: SearchIssue) => {
    switch (issue.kind) {
      case "date":
        return t("search.issueDate", { token: issue.token });
      case "size":
        return t("search.issueSize", { token: issue.token });
      case "place":
        return t("search.issuePlace", { token: issue.token });
      case "flag":
        return t("search.issueFlag", { token: issue.token });
      case "repeat":
        return t("search.issueRepeat", { name: issue.prefix });
      case "tooMany":
        return t("search.issueTooMany", { count: SEARCH_WORDS_MAX });
    }
  };

  const rowProps = (row: Row) => ({
    id: optionId(row.key),
    role: "option" as const,
    tabIndex: -1,
    "aria-selected": row === current,
    onMouseMove: () => setActiveKey(row.key),
    onClick: () => pick(row),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        hideClose
        // 拼音输入法里按 Esc 是取消这次输入，不是关弹窗
        onEscapeKeyDown={(event) => event.isComposing && event.preventDefault()}
        className="top-[10dvh] max-w-xl translate-y-0 gap-0 overflow-hidden p-0 max-md:top-0 max-md:left-0 max-md:h-dvh max-md:max-h-none max-md:w-screen max-md:max-w-none max-md:translate-x-0 max-md:grid-rows-[auto_minmax(0,1fr)] max-md:rounded-none max-md:border-0"
      >
        <DialogTitle className="sr-only">{t("search.title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("search.description")}</DialogDescription>
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <Input
            {...ime}
            role="combobox"
            aria-expanded
            aria-controls={rows.length > 0 ? listId : undefined}
            aria-activedescendant={current ? optionId(current.key) : undefined}
            aria-autocomplete="list"
            aria-label={t("search.title")}
            autoComplete="off"
            enterKeyHint="search"
            autoFocus
            maxLength={SEARCH_INPUT_MAX}
            onKeyDown={onKeyDown}
            placeholder={t("search.placeholder")}
            className="h-12 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <DialogPrimitive.Close asChild>
            <Button type="button" variant="ghost" size="sm" className="text-muted-foreground md:hidden">
              {t("common.close")}
            </Button>
          </DialogPrimitive.Close>
        </div>

        {term ? (
          <div
            id={listId}
            role="listbox"
            aria-label={t("search.title")}
            // 点列表（包括它的滚动条）时别让输入框失焦
            onMouseDown={(event) => event.preventDefault()}
            className="min-h-0 overflow-y-auto p-1.5 md:max-h-[min(28rem,60dvh)]"
          >
            {parsed.issues.length > 0 ? (
              <ul role="status" className="grid gap-0.5 px-2 pt-1 pb-1 text-muted-foreground text-xs">
                {parsed.issues.map((issue) => (
                  <li key={JSON.stringify(issue)}>{issueText(issue)}</li>
                ))}
              </ul>
            ) : null}
            {savedRows.length > 0 ? (
              // biome-ignore lint/a11y/useSemanticElements: 这是 listbox 里的选项分组，不是表单分组
              <div role="group" aria-label={t("savedSearch.title")}>
                <p aria-hidden="true" className="px-2 pt-1 pb-1 text-muted-foreground text-xs">
                  {t("savedSearch.title")}
                </p>
                {savedRows.map((row) => (
                  <div
                    key={row.key}
                    {...rowProps(row)}
                    className={cn(ROW_CLASS, "flex items-center gap-2", row === current && "bg-accent")}
                  >
                    <Bookmark aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate">{row.saved.name}</span>
                    <span className="meta-text min-w-0 flex-1 truncate text-muted-foreground text-xs">
                      {termsToText(row.saved.terms, categories, inboxLabel)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {boxRows.length > 0 ? (
              // biome-ignore lint/a11y/useSemanticElements: 这是 listbox 里的选项分组，不是表单分组
              <div role="group" aria-label={t("search.mailboxes")}>
                <p
                  aria-hidden="true"
                  className={cn("px-2 pb-1 text-muted-foreground text-xs", savedRows.length > 0 ? "pt-2" : "pt-1")}
                >
                  {t("search.mailboxes")}
                </p>
                {boxRows.map((row) => (
                  // 键盘操作都在输入框上（aria-activedescendant），选项本身不进 Tab 顺序
                  <div
                    key={row.key}
                    {...rowProps(row)}
                    className={cn(ROW_CLASS, "flex items-center gap-2", row === current && "bg-accent")}
                  >
                    <span className="meta-text min-w-0 truncate">
                      {splitAddress(row.address)[0]}
                      <span className="text-muted-foreground">{splitAddress(row.address)[1]}</span>
                    </span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">{row.memo}</span>
                    {row.unclaimed ? (
                      <Badge variant="outline" className="px-1.5 py-0 font-normal text-[11px] text-muted-foreground">
                        {t("search.unclaimed")}
                      </Badge>
                    ) : (
                      <UnreadMark count={row.unread} label={t("nav.unread", { count: row.unread })} />
                    )}
                  </div>
                ))}
              </div>
            ) : null}

            {searchable ? (
              // biome-ignore lint/a11y/useSemanticElements: 这是 listbox 里的选项分组，不是表单分组
              <div role="group" aria-label={t("search.mails")}>
                <p aria-hidden="true" className="px-2 pt-2 pb-1 text-muted-foreground text-xs">
                  {t("search.mails")}
                </p>
                {mailRows.map((row) => (
                  <div
                    key={row.key}
                    {...rowProps(row)}
                    className={cn(ROW_CLASS, row === current && "bg-accent", stale && "opacity-60")}
                  >
                    <MailOption mail={row.mail} place={place(row.mail)} />
                  </div>
                ))}
                {note ? (
                  <p role="status" className="px-2 py-2 text-muted-foreground text-sm">
                    {note}
                  </p>
                ) : null}
              </div>
            ) : null}

            {rows.map((row) =>
              row.kind === "all" ? (
                <div
                  key={row.key}
                  {...rowProps(row)}
                  className={cn(
                    ROW_CLASS,
                    "mt-1 flex items-center gap-2 border-t pt-2",
                    row === current && "bg-accent",
                  )}
                >
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 truncate">
                    {typed.terms.q ? t("search.viewAll", { q: typed.terms.q }) : t("search.viewAllConditions")}
                  </span>
                </div>
              ) : null,
            )}
          </div>
        ) : (
          <p className="px-4 py-6 text-center text-muted-foreground text-sm">{t("search.hint")}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 弹窗里的一封信：发件人和时间、主题、最底下一行是收件地址和它在哪个分类 */
function MailOption({ mail, place }: { mail: MailItem; place: string | null }) {
  const { t, i18n } = useTranslation();
  const { from, subject } = useRowText(mail);
  return (
    <>
      <span className="flex items-center gap-2">
        {mail.isRead ? null : <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-foreground" />}
        <span className={cn("min-w-0 flex-1 truncate", !mail.isRead && "font-medium")}>{from}</span>
        <time
          dateTime={new Date(mail.receivedAt).toISOString()}
          className="meta-text shrink-0 text-muted-foreground text-xs"
        >
          {formatListTime(mail.receivedAt, i18n.language, t("time.yesterday"))}
        </time>
      </span>
      <span className="block truncate text-[13px] text-foreground-2">{subject}</span>
      <span className="meta-text block truncate text-muted-foreground text-xs">
        {mail.toAddr}
        {place ? ` · ${place}` : ""}
      </span>
    </>
  );
}
