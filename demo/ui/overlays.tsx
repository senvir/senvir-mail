import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { type BlockedDetail, ready } from "../page";
import { useDemoText } from "../text";

/** 记在浏览器里：欢迎说明同一个浏览器只弹一次 */
const WELCOME_KEY = "senvir-mail:demo-welcome";

function welcomeSeen() {
  try {
    return localStorage.getItem(WELCOME_KEY) === "1";
  } catch {
    // 存不了就每次都弹：宁可多提醒一次，也不能让访客没看到说明
    return false;
  }
}

/** 第一次进来的欢迎说明：等后台开好机（`ready`）再弹，不等列表画出来；同一个浏览器只弹一次 */
function WelcomeDialog() {
  const text = useDemoText();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (welcomeSeen()) return;
    ready.then(
      () => {
        setOpen(true);
        try {
          localStorage.setItem(WELCOME_KEY, "1");
        } catch {
          // 记不下来就下次再弹
        }
      },
      () => {}, // 后台开机失败时不弹，页面上另有说明
    );
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{text.welcomeTitle}</DialogTitle>
        </DialogHeader>
        <ul className="grid list-disc gap-1.5 pl-5 text-foreground-2 text-sm">
          {text.welcomePoints.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        <DialogFooter>
          <Button type="button" onClick={() => setOpen(false)}>
            {text.welcomeStart}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 点到演示版里不能用的功能时弹的小窗：一句原因，带"部署自己的"和"知道了" */
function BlockedDialog() {
  const text = useDemoText();
  const [open, setOpen] = useState(false);
  // 关窗的淡出动画里原因不能变，所以和"开着没有"分开记
  const [reason, setReason] = useState<BlockedDetail["reason"]>("external");

  useEffect(() => {
    const onBlocked = (event: Event) => {
      setReason((event as CustomEvent<BlockedDetail>).detail.reason);
      setOpen(true);
    };
    window.addEventListener("demo-blocked", onBlocked);
    return () => window.removeEventListener("demo-blocked", onBlocked);
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent hideClose>
        <DialogHeader className="pr-0">
          <DialogTitle>{text.blockedTitle}</DialogTitle>
          <DialogDescription>{reason === "totp" ? text.blockedTotp : text.blockedExternal}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            {text.gotIt}
          </Button>
          <Button asChild>
            <a href={text.deployUrl} target="_blank" rel="noreferrer">
              {text.deploy}
            </a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 演示版自己挂在页面上的弹窗：欢迎说明、"不能用这个功能"。和正式页面各自一棵 React 树，由 ../main.tsx 挂上去 */
export function DemoOverlays() {
  return (
    <>
      <WelcomeDialog />
      <BlockedDialog />
    </>
  );
}
