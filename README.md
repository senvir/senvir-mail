# senvir-mail

中文 · [English](README.en.md)

用自己的域名收邮件的开源邮箱，整个跑在你自己的 Cloudflare 账号上，免费套餐就够用。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/inbox-dark.webp">
  <img src="docs/images/inbox-light.webp" alt="后台收件箱：左边是邮箱列表，中间是邮件列表，右边打开了一封验证码邮件，验证码显示成一排键帽">
</picture>

部署的人就是管理员。后台管着你的长期邮箱，比如 `me@你的域名`；匿名页一键生成随机地址，拿去注册网站、收验证码。验证码会被单独认出来，点一下就复制。

## 能做什么

- **长期邮箱**：在后台建任意多个地址，按邮箱、未读、星标看信，也可以转发到你常用的邮箱
- **临时地址**：匿名页一键生成随机地址；设一个口令，就能把它分享给朋友用
- **验证码和验证链接**：自动认出邮件里的验证码，单独显示，一键复制；网站发的是"点击验证"链接的，直接给出打开按钮，并写明链接指向哪个网站
- **没建过的地址**：按域名选择直接退信，或者先收进"未认领"再决定
- **附件和原始邮件**：开通 Cloudflare R2 后可以下载附件、查看和下载原始邮件（可选）
- **自动清理**：回收站、匿名邮件、旧邮件按规则定时清理，数据库快满时提醒
- **手机上也好用**：适配手机，可以添加到主屏幕；深色模式；中英双语
- **实时**：新邮件不用刷新就会出现

第一版（v0.1）只收信，不发信。

<p>
  <img src="docs/images/anon.webp" alt="匿名页：临时地址显示成一排键帽，下面的收件箱里收到了一封验证码邮件" width="62%">
  &nbsp;
  <img src="docs/images/phone-code.webp" alt="手机深色模式下打开的验证码邮件" width="30%">
</p>

## 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/senvir/senvir-mail)

开始之前要有：

- 一个 Cloudflare 账号（免费的就行）
- 一个已经接入 Cloudflare 的域名（域名的 DNS 由 Cloudflare 管）
- 一个 GitHub 或 GitLab 账号（Cloudflare 会把代码复制一份到你名下，以后升级要用）

大致三步：点上面的按钮部署 → 打开 Cloudflare 给的网址 → 跟着首次设置走完：设密码、连接 Cloudflare、选域名，最后发一封测试邮件确认能收到。每一步怎么做，见[部署教程](docs/guide/deploy.md)。

**第一个打开这个网址的人会成为管理员**，所以部署完请马上打开并设好密码。

## 文档

- [部署教程](docs/guide/deploy.md)：从点按钮到收到第一封信，以及怎么给程序换成自己的网址
- [常见问题](docs/guide/faq.md)：收不到邮件怎么排查、忘记密码怎么办、免费额度够不够用、怎么卸载
- [升级到新版本](docs/guide/upgrade.md)

## 路线图

以后打算做的，版本号和先后顺序都可能调整。没做的功能只写在这里，程序里不放点了没反应的入口。

- **v0.2**：Telegram 新邮件通知、开放 API、有新版本时提示并一键升级、临时地址可以用好记的单词做前缀（比如 `blue.tiger42`）
- **v0.3**：发信和回信，签名、模板、自动回复
- **v0.4**：
  - 整理邮件：归档、文件夹、标签（主要靠脚本和收信规则自动打）、稍后提醒、高级搜索
  - 收信规则、垃圾邮件处理（拉黑发件人、标为垃圾）、显示发件人认证结果（SPF / DKIM / DMARC）
  - 邮箱管理：分组、置顶、表格式的管理页；删掉的邮箱在一段时间内还能恢复；一个邮箱转发到多个地址
  - 邮件导出和导入；更多清理天数可以自己设（现在只有回收站能改）；临时地址可以设有效期
- **v0.5**：多用户、邀请码、登录历史和会话管理
- **之后**：浏览器推送、Webhook、一次性地址（不单独建收件箱，直接投进指定的长期邮箱）、更多主题和自定义样式、统计和日志、公开演示站、没开附件存储时也能显示随信附带的小图片、拖动调整栏宽和键盘快捷键
- **远期**：用邮件客户端直连（IMAP / SMTP）；把 Gmail、QQ 邮箱等外部邮箱的信收进来（现在可以先用这些邮箱的自动转发，见[常见问题](docs/guide/faq.md#怎么把-gmailqq-邮箱的邮件转过来)）

想要的功能不在上面、或者遇到问题，欢迎[提 Issue](https://github.com/senvir/senvir-mail/issues)。

## 本地开发

需要 Node.js 22 以上和 pnpm。

```bash
pnpm install
```

```bash
pnpm db:migrate:local
```

```bash
pnpm dev
```

提交前跑一遍检查（代码风格、类型、测试）：

```bash
pnpm check
```

用命令行部署到自己的 Cloudflare 账号（先把 `wrangler.jsonc` 里的 `database_id` 换成你自己的数据库）：

```bash
pnpm run deploy
```

## 用了什么

Cloudflare Workers、D1、Durable Objects、Email Routing、R2；页面是 React + Vite + Tailwind，接口用 Hono，数据库用 Drizzle。

功能清单和开发计划在 [docs/pm/mvp](docs/pm/mvp/readme.md)。

## 许可

[MIT](LICENSE)
