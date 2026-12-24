import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorText } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useDemoText } from "../text";
import { useBoot } from "./use-boot";

/** 点了确认就清掉浏览器里存的全部数据，重新载入页面，样例数据会重新放一份 */
function ResetDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const text = useDemoText();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = async () => {
    setPending(true);
    setError(null);
    try {
      const reply = await fetch("/api/demo/reset", { method: "POST" });
      if (!reply.ok) throw new Error(`reset failed: ${reply.status}`);
      window.location.reload();
    } catch {
      setError(text.resetFailed);
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent hideClose>
        <DialogHeader className="pr-0">
          <DialogTitle>{text.reset}</DialogTitle>
          <DialogDescription>{text.resetBody}</DialogDescription>
        </DialogHeader>
        <ErrorText>{error}</ErrorText>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => void reset()}>
            {text.reset}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 品牌旁边的"演示"小标记：点开是说明面板（保存位置、版本、"部署自己的"和"重置演示数据"） */
export function DemoBadge() {
  const text = useDemoText();
  const boot = useBoot();
  const [panel, setPanel] = useState(false);
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <Badge
        asChild
        variant="outline"
        className="cursor-pointer px-1.5 font-normal text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <button type="button" aria-haspopup="dialog" onClick={() => setPanel(true)}>
          {text.badge}
        </button>
      </Badge>

      <Dialog open={panel} onOpenChange={setPanel}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{text.panelTitle}</DialogTitle>
            <DialogDescription>{text.panelBody}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1 text-sm">
            <p>{boot.phase === "ready" && boot.storage === "memory" ? text.storageMemory : text.storage}</p>
            <p>{text.version}</p>
          </div>
          <DialogFooter>
            {/* 两个按钮同尺寸同样式，各占一半 */}
            <Button asChild variant="outline" className="flex-1">
              <a href={text.deployUrl} target="_blank" rel="noreferrer">
                {text.deploy}
              </a>
            </Button>
            <Button
              type="button"
              variant="outline"
              className="flex-1"
              onClick={() => {
                setPanel(false);
                setConfirming(true);
              }}
            >
              {text.reset}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ResetDialog open={confirming} onOpenChange={setConfirming} />
    </>
  );
}
