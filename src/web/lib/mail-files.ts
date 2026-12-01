import { useCallback, useState } from "react";

import { ApiError, api } from "@/lib/api";

/**
 * 取一封信的原文和附件（要接了附件存储才取得到）。
 * 后台和匿名页走的接口不一样（匿名页要带设备钥匙），所以各有一套；读信的界面只认这个形状，不管自己在哪一边。
 */
export interface MailFiles {
  /** 整封原文。view：只要开头一段（"查看原始邮件"用）；否则是完整的 .eml */
  raw(id: number, view: boolean): Promise<Blob>;
  /** 第 index 个附件（按读信接口给的 attachments 的顺序数） */
  attachment(id: number, index: number): Promise<Blob>;
}

interface FileResponse {
  ok: boolean;
  status: number;
  blob(): Promise<Blob>;
}

/** 发一个请求，把回来的内容当文件收下；失败（网络不通或接口报错）时抛 ApiError，和 call() 一样 */
export async function fetchFile(request: Promise<FileResponse>): Promise<Blob> {
  let res: FileResponse;
  try {
    res = await request;
  } catch {
    throw new ApiError(0, "network");
  }
  if (!res.ok) throw new ApiError(res.status, `http_${res.status}`);
  return res.blob();
}

export const adminFiles: MailFiles = {
  raw: (id, view) =>
    fetchFile(api.messages[":id"].raw.$get({ param: { id: String(id) }, query: view ? { view: "1" } : {} })),
  attachment: (id, index) =>
    fetchFile(api.messages[":id"].attachments[":index"].$get({ param: { id: String(id), index: String(index) } })),
};

/** 存成文件时的名字：去掉各个系统不让用的字符 */
export function safeFilename(name: string, fallback: string): string {
  const cleaned = [...name]
    .filter((ch) => ch >= " ")
    .join("")
    .replace(/[\\/:*?"<>|]/g, "_")
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

/** 让浏览器把一份内容存成文件 */
function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // 浏览器开始存了之后这个临时地址就没用了，留一会儿再收回，免得还没开始就失效
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * 下载：先把内容取回来，再存成文件。what 是给这次下载起的记号（比如 "raw"、"file-2"），
 * busy / failed 说的是哪一个正在下、哪一个没下成，界面据此显示"正在下载""没成功"。
 */
export function useDownload() {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const download = useCallback(async (what: string, load: () => Promise<Blob>, filename: string) => {
    setBusy(what);
    setFailed(null);
    try {
      saveBlob(await load(), filename);
    } catch {
      setFailed(what);
    } finally {
      setBusy((current) => (current === what ? null : current));
    }
  }, []);
  return { busy, failed, download };
}
