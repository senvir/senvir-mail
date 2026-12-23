import { useTranslation } from "react-i18next";

/**
 * 演示版自己的文字，中英文各一份，跟着界面语言走。放在这里而不是 src/web/i18n，
 * 是为了正式版的打包里不带这些文字。样例邮件本身不分语言，不在这里。
 */

const zh = {
  title: "SenvirMail 演示",
  badge: "演示",
  panelTitle: "关于演示版",
  panelBody: "这里的邮件都是样例，不能收发信。改动只存在这个浏览器里，清掉浏览器数据或者用无痕窗口就会丢。",
  storage: "保存位置：本浏览器",
  version: `版本：v${__APP_VERSION__}`,
  deploy: "部署自己的",
  reset: "重置演示数据",
  resetBody: "你在演示版里的所有改动都会清掉，换成新的样例数据。",
  resetFailed: "重置失败，请刷新页面后再试。",
  welcomeTitle: "欢迎来到 SenvirMail 演示版",
  welcomePoints: [
    "你已经自动登录，就是管理员。",
    "可以随便改，改动存在这个浏览器里。",
    "想重来，点标志旁的“演示”，再点“重置演示数据”。",
    "演示版不能收发信。",
    "点收件箱顶部的“模拟来信”图标试试。",
  ],
  welcomeStart: "开始体验",
  simulate: "模拟来信",
  simulateFailedTitle: "模拟来信没成功",
  simulateNoMailbox: "收件箱里没有能收信的邮箱。先在收件箱里新建一个邮箱，再试一次。",
  simulateFailed: "出了点问题，请刷新页面后再试一次。",
  blockedTitle: "演示版里不能用这个功能",
  blockedExternal: "它要连接 Cloudflare、微软、GitHub 这些外部服务。",
  blockedTotp: "开了以后，下次进演示版就要输验证码。",
  gotIt: "知道了",
  passwordHint: "演示密码：",
  deployUrl: `https://github.com/${__UPSTREAM_REPO__}#部署`,
};

const en: typeof zh = {
  title: "SenvirMail Demo",
  badge: "Demo",
  panelTitle: "About the demo",
  panelBody:
    "All mail here is sample data, and nothing can be sent or received. Changes are saved only in this browser, and are lost if you clear browser data or use a private window.",
  storage: "Storage: This browser",
  version: `Version: v${__APP_VERSION__}`,
  deploy: "Deploy your own",
  reset: "Reset demo data",
  resetBody: "Every change you made in the demo will be erased and replaced with fresh sample data.",
  resetFailed: "Reset failed. Refresh the page and try again.",
  welcomeTitle: "Welcome to the SenvirMail demo",
  welcomePoints: [
    "You are already signed in as the administrator.",
    "Change anything you like. Changes are saved in this browser.",
    "To start over, click “Demo” next to the logo, then “Reset demo data”.",
    "No mail can be sent or received in the demo.",
    "Try the “Simulate mail” icon at the top of the inbox.",
  ],
  welcomeStart: "Start exploring",
  simulate: "Simulate mail",
  simulateFailedTitle: "Couldn't simulate mail",
  simulateNoMailbox: "No mailbox in the inbox can receive mail. Create one in the inbox first, then try again.",
  simulateFailed: "Something went wrong. Refresh the page and try again.",
  blockedTitle: "This feature isn't available in the demo",
  blockedExternal: "It needs to connect to outside services such as Cloudflare, Microsoft or GitHub.",
  blockedTotp: "Once enabled, you would need a verification code the next time you open the demo.",
  gotIt: "Got it",
  passwordHint: "Demo password: ",
  deployUrl: `https://github.com/${__UPSTREAM_REPO__}/blob/main/README.en.md#deployment`,
};

export const demoText = (language: string) => (language.startsWith("zh") ? zh : en);

/** 当前界面语言的演示文字；切换语言时跟着换 */
export function useDemoText() {
  return demoText(useTranslation().i18n.language);
}
