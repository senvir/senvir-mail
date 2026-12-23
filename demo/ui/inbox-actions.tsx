import { MailPlus } from "lucide-react";
import { useState } from "react";

import { IconAction } from "@/components/icon-action";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NewMailboxButton } from "@/components/view-pickers";
import type { Category } from "@/lib/queries";
import { useDemoText } from "../text";

/** 分类列表头部右边的操作：还是原来的"新建邮箱"，收件箱里前面多一个"模拟来信"（和它一样是只有图标的按钮，文字在提示里） */
export function DemoInboxActions({ category }: { category: Category }) {
  const text = useDemoText();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  // 和"开着没有"分开记：关窗淡出的时候，原因那句不能先消失
  const [open, setOpen] = useState(false);
  const fail = (reason: string) => {
    setProblem(reason);
    setOpen(true);
  };

  const simulate = async () => {
    if (pending) return;
    setPending(true);
    try {
      // 信是后台真收进去的，列表靠实时推送自己更新；这里只管出错时说一声
      const reply = await fetch("/api/demo/simulate", { method: "POST" });
      if (!reply.ok) fail(reply.status === 409 ? text.simulateNoMailbox : text.simulateFailed);
    } catch {
      fail(text.simulateFailed);
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      {category.inbox ? (
        <IconAction icon={MailPlus} label={text.simulate} disabled={pending} onClick={() => void simulate()} />
      ) : null}
      <NewMailboxButton categoryId={category.id} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent hideClose>
          <DialogHeader className="pr-0">
            <DialogTitle>{text.simulateFailedTitle}</DialogTitle>
            <DialogDescription>{problem}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => setOpen(false)}>
              {text.gotIt}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
