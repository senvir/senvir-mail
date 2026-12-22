import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { CategorySelect } from "@/components/category-select";
import { textareaClass } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorCode } from "@/lib/api";
import { type BadRow, parseImport } from "@/lib/external-import";
import { importExternalLine, keys, useCategories } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { EXTERNAL_IMPORT_MAX, INBOX_CATEGORY_ID } from "../../shared/rules";

/** 每行之间至少隔这么久：每秒验证一行，不一下子刷一大批号（100 行一两分钟） */
const LINE_GAP_MS = 1000;
/** 微软说请求太多时，歇这么久再导下一行 */
const RATE_LIMIT_PAUSE_MS = 15_000;

interface LineResult {
  /** 在粘贴的文字里是第几行 */
  line: number;
  address: string;
  status: "created" | "updated" | "failed" | "skipped";
  /** failed 是失败原因的代码；skipped 是格式问题（bad）或者"已停止" */
  reason?: string;
  bad?: BadRow;
}

type Run = { total: number; done: number; results: LineResult[]; finished: boolean; stopped: boolean };

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * 批量导入 Outlook 号：粘贴卖家给的「邮箱----密码----应用编号----令牌」，先在页面上预检格式，
 * 再一行一行（每秒一行）交给后端验证，每行都给结果。密码在预检时就丢了，不会进页面状态，也不会送给服务器。
 * 每次打开都是新的一张；关掉弹窗就停在当前这一行。
 */
export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">{open ? <ImportForm onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function ImportForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const categories = useCategories().data ?? [];
  const textId = useId();
  const categoryInputId = useId();
  const [text, setText] = useState("");
  const [categoryId, setCategoryId] = useState(INBOX_CATEGORY_ID);
  const [run, setRun] = useState<Run | null>(null);
  const preview = useMemo(() => parseImport(text), [text]);
  const stop = useRef(false);

  // 弹窗关了（卸载）就不再往下导
  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );

  const tooMany = preview.rows.length > EXTERNAL_IMPORT_MAX;
  const badResults = (bad: readonly BadRow[]): LineResult[] =>
    bad.map((item) => ({ line: item.line, address: "", status: "skipped", bad: item }));

  const start = async () => {
    const { rows, bad } = preview;
    stop.current = false;
    // 密码在预检时就没留下；这里再把文本框清掉，原文也不留在页面里
    setText("");
    const results: LineResult[] = [];
    const show = (extra: Partial<Run> = {}) =>
      setRun({
        total: rows.length,
        done: results.length,
        results: [...results],
        finished: false,
        stopped: false,
        ...extra,
      });
    show();
    try {
      for (const [index, row] of rows.entries()) {
        if (stop.current) break;
        const began = Date.now();
        let result: LineResult;
        try {
          const answer = await importExternalLine({
            address: row.address,
            clientId: row.clientId,
            token: row.token,
            categoryId,
          });
          result =
            answer.status === "failed"
              ? { line: row.line, address: row.address, status: "failed", reason: answer.reason }
              : { line: row.line, address: answer.address, status: answer.status };
        } catch (cause) {
          // 没连上服务器：不知道这一行有没有导进去
          const known = errorCode(cause) === "invalid_input" || errorCode(cause) === "category_not_found";
          result = {
            line: row.line,
            address: row.address,
            status: "failed",
            reason: known ? "unknown" : "request_failed",
          };
        }
        results.push(result);
        show();
        if (index === rows.length - 1 || stop.current) continue;
        const gap = result.reason === "rate_limited" ? RATE_LIMIT_PAUSE_MS : LINE_GAP_MS;
        await sleep(Math.max(0, gap - (Date.now() - began)));
      }
    } finally {
      const stopped = results.length < rows.length;
      // 没来得及导的和格式不对的，一起列在后面，都是"没导入"
      for (const row of rows.slice(results.length)) {
        results.push({ line: row.line, address: row.address, status: "skipped", reason: "stopped" });
      }
      results.push(...badResults(bad));
      show({ finished: true, stopped });
      for (const queryKey of [keys.externalAccounts, keys.categories, keys.counts]) {
        void qc.invalidateQueries({ queryKey });
      }
    }
  };

  if (run)
    return <RunView run={run} onStop={() => (stop.current = true)} onClose={onClose} onAgain={() => setRun(null)} />;

  const badText = (item: BadRow) => {
    const reason =
      item.reason === "fields"
        ? t("external.import.bad.fields", { count: item.detail })
        : item.reason === "duplicate"
          ? t("external.import.bad.duplicate", { line: item.detail })
          : t(`external.import.bad.${item.reason}`);
    return t("external.import.badLine", { line: item.line, reason });
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (preview.rows.length > 0 && !tooMany) void start();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("external.import.title")}</DialogTitle>
        <DialogDescription>{t("external.import.intro")}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor={textId} className="font-medium text-sm">
          {t("external.import.label")}
        </label>
        <textarea
          id={textId}
          rows={6}
          wrap="off"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t("external.import.placeholder")}
          spellCheck={false}
          autoComplete="off"
          className={cn(textareaClass, "text-xs md:text-xs")}
        />
        <div aria-live="polite" className="grid gap-1 text-sm">
          {preview.lines === 0 ? (
            <p className="text-muted-foreground">{t("external.import.previewEmpty")}</p>
          ) : (
            <p>
              {preview.bad.length === 0
                ? t("external.import.previewAll", { lines: preview.lines })
                : t("external.import.previewSome", {
                    lines: preview.lines,
                    ok: preview.rows.length,
                    bad: preview.bad.length,
                  })}
            </p>
          )}
          {tooMany ? (
            <p className="text-destructive">{t("external.import.tooMany", { max: EXTERNAL_IMPORT_MAX })}</p>
          ) : null}
          {preview.bad.length > 0 ? (
            <ul className="max-h-24 list-disc overflow-y-auto pl-5 text-destructive text-xs leading-5">
              {preview.bad.map((item) => (
                <li key={item.line}>{badText(item)}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={categoryInputId} className="font-medium text-sm">
          {t("external.category")}
        </label>
        <CategorySelect
          id={categoryInputId}
          value={categoryId}
          onChange={setCategoryId}
          categories={categories}
          ariaLabel={t("external.category")}
        />
      </div>
      <div className="grid gap-1 rounded-md border bg-muted/50 p-3 text-[13px]">
        <p>{t("external.import.warn")}</p>
        <p className="text-muted-foreground">{t("external.import.pace")}</p>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("external.cancel")}
        </Button>
        <Button type="submit" disabled={preview.rows.length === 0 || tooMany}>
          {t("external.import.start", { count: preview.rows.length })}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 导入进行中和导完以后：进度条（进行中）、汇总（导完后）、逐行的结果 */
function RunView({
  run,
  onStop,
  onClose,
  onAgain,
}: {
  run: Run;
  onStop: () => void;
  onClose: () => void;
  onAgain: () => void;
}) {
  const { t } = useTranslation();
  const count = (status: LineResult["status"]) => run.results.filter((item) => item.status === status).length;
  const skippedByStop = run.results.filter((item) => item.status === "skipped" && !item.bad).length;
  const badCount = run.results.filter((item) => item.bad).length;
  const pct = run.total === 0 ? 100 : Math.round((run.done / run.total) * 100);
  const title = run.finished
    ? t(run.stopped ? "external.import.stoppedTitle" : "external.import.doneTitle")
    : t("external.import.title");

  const reasonText = (item: LineResult) => {
    if (item.bad) {
      const bad = item.bad;
      const reason =
        bad.reason === "fields"
          ? t("external.import.bad.fields", { count: bad.detail })
          : bad.reason === "duplicate"
            ? t("external.import.bad.duplicate", { line: bad.detail })
            : t(`external.import.bad.${bad.reason}`);
      return reason;
    }
    if (item.status === "updated") return t("external.import.updatedNote");
    if (item.status === "skipped") return t("external.import.skippedReason");
    if (item.status === "failed")
      return t(`external.import.reason.${item.reason ?? "unknown"}` as "external.import.reason.unknown");
    return "";
  };

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="sr-only">{title}</DialogDescription>
      </DialogHeader>
      {run.finished ? (
        <p className="text-sm">
          {t("external.import.summary", {
            created: count("created"),
            updated: count("updated"),
            failed: count("failed"),
          })}
          {skippedByStop > 0 ? ` ${t("external.import.summarySkipped", { count: skippedByStop })}` : ""}
          {badCount > 0 ? ` ${t("external.import.summaryBad", { count: badCount })}` : ""}
        </p>
      ) : (
        <div className="grid gap-2">
          <p role="status" className="flex items-center gap-2 text-sm">
            <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
            {t("external.import.running", { done: run.done, total: run.total })}
          </p>
          <div
            role="progressbar"
            aria-label={t("external.import.running", { done: run.done, total: run.total })}
            aria-valuemin={0}
            aria-valuemax={run.total}
            aria-valuenow={run.done}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}
      {run.results.length > 0 ? (
        <ul className="max-h-72 divide-y overflow-y-auto rounded-md border text-sm">
          {run.results.map((item) => (
            <li
              key={`${item.line}-${item.status}`}
              className="grid grid-cols-[3.75rem_minmax(0,1fr)] items-baseline gap-x-2 px-3 py-1.5"
            >
              <span
                className={cn(
                  "font-medium text-xs",
                  item.status === "failed" && "text-destructive",
                  item.status === "skipped" && "text-muted-foreground",
                )}
              >
                {t(`external.import.result.${item.status}`)}
              </span>
              <span className="min-w-0">
                <span className="meta-text block break-all">
                  {item.address || t("external.import.lineNo", { line: item.line })}
                </span>
                {reasonText(item) ? (
                  <span
                    className={cn(
                      "block text-xs",
                      item.status === "failed" ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {reasonText(item)}
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <DialogFooter>
        {run.finished ? (
          <>
            <Button type="button" variant="outline" onClick={onAgain}>
              {t("external.import.again")}
            </Button>
            <Button type="button" onClick={onClose}>
              {t("external.done")}
            </Button>
          </>
        ) : (
          <Button type="button" variant="outline" onClick={onStop}>
            {t("external.import.stop")}
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}
