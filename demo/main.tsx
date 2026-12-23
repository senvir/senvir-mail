import i18n from "i18next";
import { createRoot } from "react-dom/client";

import "../src/web/i18n";
import { demoText } from "./text";
import { DemoOverlays } from "./ui/overlays";

/**
 * 演示版页面的入口（在正式页面的入口之后执行，见 index.html）：
 * 标签页标题带"演示"（跟着界面语言换），再单独挂一棵 React 树放演示版自己的加载画面和弹窗。
 *
 * 注意：Tailwind 会把 demo/ 也扫进正式版的打包。这里的界面只用正式版样式里已经有的类，
 * 用了新的类，它就会漏进正式版的样式文件（打包后要对比样式文件的哈希）。
 */

const setTitle = () => {
  document.title = demoText(i18n.language).title;
};
setTitle();
i18n.on("languageChanged", setTitle);

const host = document.createElement("div");
document.body.append(host);
createRoot(host).render(<DemoOverlays />);
