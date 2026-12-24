import { type ReactNode, useLayoutEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { resetArchiveAndReload } from "../page";
import { useDemoText } from "../text";
import { useBoot } from "./use-boot";

/** 加载画面里的一段进度：名称、百分比，下面是进度条。进度条和文字的位置在加载画面摆出来的时候就定好了，数字变化不会让版面动 */
function Stage({ name, value }: { name: string; value: number }) {
  const text = useDemoText();
  const percent = Math.round(value * 100);
  return (
    <div className="grid gap-2">
      <p className="text-muted-foreground">{text.progress(name, percent)}</p>
      <div
        role="progressbar"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        {/* 进度每读到一块就更新，本身就是连续的，不加过渡：加了的话，主线程忙的时候数字已经变了、条还停在原处 */}
        <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** 打不开、或者让给了另一个标签页时的说明：标题、一段话、可选的按钮，最下面是错误（"错误：名称: 消息"） */
function Notice({ title, body, action, error }: { title: string; body: string; action?: ReactNode; error?: string }) {
  const text = useDemoText();
  return (
    <div className="grid w-full max-w-md gap-4">
      <h1 className="font-semibold text-lg">{title}</h1>
      <p className="text-foreground-2 text-sm">{body}</p>
      {action}
      {error ? <p className="break-words text-muted-foreground text-xs">{text.errorLine(error)}</p> : null}
    </div>
  );
}

/** 存档读不出来：清掉再重试。这个画面只在自动清掉重来也失败以后才出现，存档已经没有可惜的了，所以不再二次确认 */
function ResetArchiveButton({ label }: { label: string }) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      type="button"
      disabled={pending}
      onClick={() => {
        setPending(true);
        void resetArchiveAndReload();
      }}
    >
      {label}
    </Button>
  );
}

/**
 * 盖住整个页面的加载画面和"打不开"的画面。后台开好机（ready）就撤掉。
 * index.html 里有一份长得一样的静态画面，在页面程序还没下好时先顶着；这里画出来的同一帧把它拿掉，所以不会闪。
 */
export function BootScreen() {
  const text = useDemoText();
  const boot = useBoot();
  useLayoutEffect(() => {
    document.getElementById("demo-boot")?.remove();
  }, []);

  if (boot.phase === "ready") return null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-background p-6 text-center">
      <img src="/favicon.svg" alt="" className="size-10" />
      {boot.phase === "loading" ? (
        <div className="grid w-full max-w-sm gap-4 text-left text-sm">
          <Stage name={text.stageDownload} value={boot.download} />
          <Stage name={text.stagePrepare} value={boot.prepare} />
        </div>
      ) : boot.phase === "other-tab" ? (
        <Notice
          title={text.otherTabTitle}
          body={text.otherTabBody}
          action={
            <Button type="button" onClick={() => window.location.reload()}>
              {text.otherTabContinue}
            </Button>
          }
        />
      ) : boot.reason === "old" ? (
        <Notice
          title={text.oldTitle}
          body={text.oldBody}
          error={boot.error}
          action={
            <Button asChild>
              <a href={text.repoUrl} target="_blank" rel="noreferrer">
                {text.oldLink}
              </a>
            </Button>
          }
        />
      ) : boot.reason === "download" ? (
        <Notice title={text.downloadTitle} body={text.downloadBody} error={boot.error} />
      ) : (
        <Notice
          title={text.archiveTitle}
          body={text.archiveBody}
          error={boot.error}
          action={<ResetArchiveButton label={text.archiveReset} />}
        />
      )}
    </div>
  );
}
