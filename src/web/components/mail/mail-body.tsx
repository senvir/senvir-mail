import { Link } from "@tanstack/react-router";
import { ImageOff } from "lucide-react";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * 邮件正文的安全显示。
 *
 * HTML 邮件放进一个隔离的框里（iframe），三道保险：
 * 1. 框本身不允许运行脚本、不允许提交表单（sandbox 没给 allow-scripts / allow-forms）；
 * 2. 框里的内容安全策略只放行内联样式和内嵌图片，远程图片要用户点了"加载图片"才放行；
 * 3. 放进去之前把会自己跳转、会加载外部东西的标签拿掉，链接一律在新标签页打开。
 * 纯文本邮件不进框，直接按文字显示（React 会转义），里面的网址变成可以点的链接。
 *
 * 随信附带的图片（正文里写成 cid:名字 的那种）：图片本身在附件里。外面把它们取回来变成本页面的临时地址（blob:），
 * 这里等框加载完再把地址填到对应的 <img> 上。邮件自己写不出这种地址（它跑不了脚本，地址也猜不到），所以放行它不会开口子。
 *
 * 框的大小跟着邮件走：高度等于内容高度；邮件比阅读栏宽时先加宽阅读栏，再不够就整体缩小，
 * 所以框里一般不会出现滚动条（只有宽得离谱的邮件会留一条横向的）。
 */

/** HTML 邮件按"白纸"显示：很多邮件自己写死了深色文字，放在深色背景上会看不清 */
const SHEET_CSS = `
html, body { height: auto !important; min-height: 0 !important; }
html { color-scheme: light; background: #fff; overflow-y: hidden !important; }
body {
  margin: 0; padding: 16px; color: #1a1a1a; background: #fff;
  font: 15px/1.6 system-ui, -apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  overflow-wrap: anywhere;
}
img { max-width: 100%; height: auto; }
img[src^="cid:"] { display: none; }
table { max-width: 100%; }
pre { white-space: pre-wrap; }
a { color: #0b57d0; }
`;

const isRemote = (url: string | null) => !!url && /^\s*(https?:)?\/\//i.test(url);

interface PreparedHtml {
  srcdoc: string;
  /** 远程图片有几张 */
  images: number;
  /** 除了 <img>，样式里还引用了远程图片（背景图之类），数不清几张 */
  otherRemote: boolean;
  /** 随信附带的内嵌图片（cid:）有几张：图片本身存在附件里，没有原文时显示不了 */
  embedded: number;
}

/** 正文里 cid:名字 的那个"名字"；不是这种写法就是 null */
function cidOf(src: string | null): string | null {
  const match = /^\s*cid:(.+)$/i.exec(src ?? "");
  if (!match?.[1]) return null;
  const raw = match[1].trim();
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function prepareHtml(html: string, allowRemote: boolean): PreparedHtml {
  const doc = new DOMParser().parseFromString(html, "text/html");

  // 会自己跳转、会加载外部内容、会改掉我们设置的标签，全部拿掉
  for (const el of doc.querySelectorAll("script, base, link, meta[http-equiv], iframe, frame, object, embed")) {
    el.remove();
  }
  // 链接一律在新标签页打开，不带来源信息
  for (const link of doc.querySelectorAll("a[href], area[href]")) {
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
  }

  let images = 0;
  let embedded = 0;
  for (const img of doc.querySelectorAll("img")) {
    if (isRemote(img.getAttribute("src")) || isRemote(img.getAttribute("srcset"))) {
      images += 1;
      continue;
    }
    const cid = cidOf(img.getAttribute("src"));
    if (cid === null) continue;
    embedded += 1;
    // 记下它要的是哪张图：取到之后按这个记号把地址填上（见 HtmlBody 的 showEmbedded）
    img.setAttribute("data-cid", cid);
  }

  const head = doc.head;
  const add = (tag: string, attrs: Record<string, string>, text?: string) => {
    const el = doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    if (text) el.textContent = text;
    return el;
  };
  const csp = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src data: blob:${allowRemote ? " https: http:" : ""}`,
    "font-src data:",
    "form-action 'none'",
  ].join("; ");
  // 顺序有讲究：安全策略必须排在邮件自己的任何内容之前才管得住它们；我们的样式排在邮件样式之前，让邮件自己的样式优先
  head.prepend(
    add("meta", { charset: "utf-8" }),
    add("meta", { "http-equiv": "Content-Security-Policy", content: csp }),
    add("meta", { name: "referrer", content: "no-referrer" }),
    add("base", { target: "_blank" }),
    add("style", {}, SHEET_CSS),
  );

  // 整封邮件只转成文字一次（大邮件有一兆多）：既拿去显示，也顺便查样式里有没有引用远程图片
  const markup = doc.documentElement.outerHTML;
  const otherRemote = doc.querySelector("[background]") !== null || /url\(\s*['"]?\s*(https?:)?\/\//i.test(markup);

  return { srcdoc: `<!doctype html>${markup}`, images, otherRemote, embedded };
}

/** 屏幕太窄时最多缩到这么小；再宽的邮件就在框里左右滑动，不再缩（字会小到看不清） */
const MIN_ZOOM = 0.4;

function HtmlBody({
  html,
  blockImages,
  settingsLink,
  title,
  column,
  embedded,
  embeddedMissing,
}: {
  html: string;
  blockImages: boolean;
  settingsLink: boolean;
  title: string;
  column: RefObject<HTMLElement | null>;
  embedded: EmbeddedImages | null;
  embeddedMissing: (count: number) => string;
}) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState(false);
  const allowRemote = !blockImages || loaded;
  const prepared = useMemo(() => prepareHtml(html, allowRemote), [html, allowRemote]);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(160);

  // 把已经取到的随信图片填到正文里对应的位置。框每次重新加载（比如点了"加载图片"）、每取到一张新的，都填一遍
  const showEmbedded = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc || !embedded) return;
    for (const img of doc.querySelectorAll<HTMLImageElement>("img[data-cid]")) {
      const url = embedded[img.dataset.cid ?? ""];
      if (url && img.getAttribute("src") !== url) img.setAttribute("src", url);
    }
  }, [embedded]);
  const showEmbeddedRef = useRef(showEmbedded);
  useEffect(() => {
    showEmbeddedRef.current = showEmbedded;
    showEmbedded();
  }, [showEmbedded]);

  // 框的高度跟着内容走，这样整页只有一条滚动条，不会出现"框里再套一个滚动条"
  const measure = useCallback(() => {
    const el = frame.current;
    const doc = el?.contentDocument;
    const view = el?.contentWindow;
    if (!doc?.body || !view) return;
    // 量根元素而不是 body：body 可能被我们整体缩小过，各浏览器对缩小后的尺寸报法不一样，根元素没缩、量出来最稳
    const root = doc.documentElement;
    const box = root.getBoundingClientRect().height;
    // 绝对定位之类的内容会伸出根元素，这时候看滚动高度
    const overflow = root.scrollHeight > root.clientHeight ? root.scrollHeight : 0;
    // 内容太宽、底下有一条横向滚动条时，它占的高度也要算进来
    const scrollbar = Math.max(0, view.innerHeight - root.clientHeight);
    setHeight(Math.ceil(Math.max(box, overflow) + scrollbar));
  }, []);

  /**
   * 宽度怎么定：先按适合阅读的宽度排一遍；邮件自己更宽（很多商家邮件是写死的六七百像素），
   * 右边又有空间，就把这一栏加宽；加到头还是放不下（比如手机），就把正文整体缩小到正好放下。
   */
  const fitWidth = useCallback(() => {
    const col = column.current;
    const doc = frame.current?.contentDocument;
    const body = doc?.body;
    if (!col || !doc || !body) return;
    const root = doc.documentElement;

    col.style.maxWidth = "none";
    const available = col.clientWidth;
    col.style.removeProperty("max-width");
    body.style.removeProperty("zoom");

    if (root.scrollWidth > root.clientWidth + 1) {
      // 邮件内容右边也留出和左边一样的空白
      const pad = Number.parseFloat(doc.defaultView?.getComputedStyle(body).paddingRight ?? "") || 0;
      const border = col.clientWidth - root.clientWidth;
      col.style.maxWidth = `${Math.min(root.scrollWidth + pad + border, available)}px`;
      if (root.scrollWidth > root.clientWidth + 1) {
        const zoom = Math.floor((root.clientWidth / (root.scrollWidth + pad)) * 1000) / 1000;
        body.style.setProperty("zoom", String(Math.max(zoom, MIN_ZOOM)));
      }
    }
    measure();
  }, [column, measure]);

  useEffect(() => {
    const el = frame.current;
    const col = column.current;
    if (!el) return;
    let bodyObserver: ResizeObserver | undefined;
    // 图片加载完会把内容撑高，也可能撑宽，要重新排。一封信几十张图常常是同时到的，攒到下一帧只排一次
    let refitFrame = 0;
    const refit = () => {
      cancelAnimationFrame(refitFrame);
      refitFrame = requestAnimationFrame(fitWidth);
    };
    const onLoad = () => {
      showEmbeddedRef.current();
      fitWidth();
      const body = el.contentDocument?.body;
      if (!body) return;
      bodyObserver?.disconnect();
      bodyObserver = new ResizeObserver(measure);
      bodyObserver.observe(body);
      body.addEventListener("load", refit, true);
    };
    el.addEventListener("load", onLoad);
    // srcdoc 很小的时候，可能在我们挂上监听之前就加载完了
    if (el.contentDocument?.readyState === "complete") onLoad();

    // 读信区变宽变窄（拖窗口、手机转屏）时重新排；只是变高变矮不用管
    const room = col?.parentElement;
    let roomWidth = room?.clientWidth;
    const roomObserver = new ResizeObserver(() => {
      if (!room || room.clientWidth === roomWidth) return;
      roomWidth = room.clientWidth;
      fitWidth();
    });
    if (room) roomObserver.observe(room);

    return () => {
      el.removeEventListener("load", onLoad);
      cancelAnimationFrame(refitFrame);
      bodyObserver?.disconnect();
      roomObserver.disconnect();
      col?.style.removeProperty("max-width");
    };
  }, [column, fitWidth, measure]);

  const blocked = !allowRemote && (prepared.images > 0 || prepared.otherRemote);

  return (
    <>
      {blocked ? (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-muted px-3 py-2 text-[13px] text-foreground-2">
          <ImageOff className="size-4 shrink-0 text-muted-foreground" />
          <span>
            {prepared.images > 0 ? t("read.imagesBlocked", { count: prepared.images }) : t("read.remoteBlocked")}
          </span>
          <button
            type="button"
            onClick={() => setLoaded(true)}
            className="rounded-sm font-medium text-foreground underline decoration-input underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {t("read.loadImages")}
          </button>
          {settingsLink ? (
            <Link
              to="/admin/settings"
              search={{ tab: "general" }}
              hash="reading"
              className="ml-auto rounded-sm text-muted-foreground text-xs underline decoration-input underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {t("read.imagesSettingsLink")}
            </Link>
          ) : null}
        </div>
      ) : null}
      {/* 随信附带的图片显示不了（这封信没有原文）：说一声，免得图片悄悄不见了 */}
      {prepared.embedded > 0 && !embedded ? (
        <p className="mb-4 flex items-start gap-3 rounded-md bg-muted px-3 py-2 text-[13px] text-foreground-2">
          <ImageOff className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span>{embeddedMissing(prepared.embedded)}</span>
        </p>
      ) : null}
      {/* 边框画在外面这层上：框本身不带边框，量出来的内容高度才正好等于框的高度，不会多出一条滚动条 */}
      <div className="overflow-hidden rounded-md border bg-white">
        <iframe
          ref={frame}
          title={title}
          srcDoc={prepared.srcdoc}
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
          style={{ height }}
          className="block w-full"
        />
      </div>
    </>
  );
}

const URL_PATTERN = /(https?:\/\/[^\s<>"'，。；！？）》」】]+)/g;

/** 纯文本正文：保留换行，网址变成链接 */
function TextBody({ text }: { text: string }) {
  const parts = text.split(URL_PATTERN);
  return (
    <div className="whitespace-pre-wrap break-words text-[15px] leading-6">
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <a
            // biome-ignore lint/suspicious/noArrayIndexKey: 正文切出来的片段顺序固定
            key={index}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-input underline-offset-4 hover:decoration-foreground"
          >
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </div>
  );
}

/** 随信图片的对照表：正文里写的名字（cid）→ 取回来的图片在本页面的临时地址 */
export type EmbeddedImages = Record<string, string>;

export function MailBody({
  html,
  text,
  truncatedNote,
  blockImages,
  settingsLink = true,
  title,
  column,
  embedded,
  embeddedMissing,
}: {
  html: string | null;
  text: string | null;
  /** 正文被截断过时，正文上方的那句说明；没截断是 null */
  truncatedNote: string | null;
  blockImages: boolean;
  /** 屏蔽图片的提示条上要不要带"去设置里关掉屏蔽"的链接。匿名页的访客进不了设置，不带 */
  settingsLink?: boolean;
  /** 给读屏软件的框名字，一般用邮件主题 */
  title: string;
  /** 读信区里装着主题、正文、附件的那一栏：HTML 邮件比它宽时，会把它加宽 */
  column: RefObject<HTMLElement | null>;
  /** 取回来的随信图片；这封信没有原文、取不了的时候是 null */
  embedded: EmbeddedImages | null;
  /** 随信图片取不了时，正文上方的那句说明（count 是有几张） */
  embeddedMissing: (count: number) => string;
}) {
  const { t } = useTranslation();
  return (
    <div className="mt-6">
      {truncatedNote ? (
        <p className="mb-4 rounded-md bg-muted px-3 py-2 text-[13px] text-foreground-2">{truncatedNote}</p>
      ) : null}
      {html ? (
        <HtmlBody
          html={html}
          blockImages={blockImages}
          settingsLink={settingsLink}
          title={title}
          column={column}
          embedded={embedded}
          embeddedMissing={embeddedMissing}
        />
      ) : text ? (
        <TextBody text={text} />
      ) : (
        <p className="text-muted-foreground text-sm">{t("read.emptyBody")}</p>
      )}
    </div>
  );
}
