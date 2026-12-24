<div align="center">

<img src="docs/images/logo.svg" width="88" height="88" alt="SenvirMail">

# SenvirMail

基于 Cloudflare 的开源自托管域名邮箱

[![CI](https://github.com/senvir/senvir-mail/actions/workflows/ci.yml/badge.svg)](https://github.com/senvir/senvir-mail/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[在线演示](https://demo.senvir.org) · [功能特性](#功能特性) · [快速开始](#快速开始) · [文档](#文档) · [路线图](#路线图) · [本地开发](#本地开发)

简体中文 | [English](README.en.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/inbox-dark.webp">
  <img src="docs/images/inbox-light.webp" alt="管理后台收件箱：左侧为邮箱列表，中间为邮件列表，右侧打开了一封验证码邮件，验证码以键帽样式显示">
</picture>

SenvirMail 是一个基于 Cloudflare Workers 的自托管域名邮箱，用于接收发往自有域名的邮件。应用与数据完全部署在你自己的 Cloudflare 账号中，免费套餐即可满足个人使用。部署者即管理员，可在管理后台创建邮箱（如 `me@example.com`），按分类整理，也可以一键生成随机前缀的地址，用于注册网站、接收验证码。

> **在线演示**：[demo.senvir.org](https://demo.senvir.org)。和自己部署的版本不同，它不能收发邮件，所有改动只保存在你自己的浏览器里。

## 功能特性

- **邮箱分类**：在管理后台创建任意数量的地址，按分类整理（内置收件箱，可自建分类并给每个分类设置信保留天数）；也可以一键生成随机前缀的地址，前缀可用随机字符或易记的单词组合，格式可自定义；邮箱可转发至常用邮箱。
- **星标**：给想留着的邮件加星标，在侧栏「星标」里集中查看。
- **归档**：看过又不想删的邮件可以归档，不再占着收件箱，随时在侧栏「已归档」里找回。
- **稍后提醒**：暂时不想处理的邮件设个提醒（今天晚些时候、明天早上、下周一早上或自选时间，常用时间可在设置里改），到点后回到原来的分类、排在最上面并标为未读；提醒中的邮件在侧栏「稍后提醒」里集中查看。
- **全局搜索**：在任何页面按 ⌘K（Windows / Linux 为 Ctrl+K）即可搜邮箱和邮件，已归档、提醒中和未认领的邮件也在范围内，回收站除外。搜索框认 `from:github`、`is:unread` 这类搜索写法，几个字词用空格隔开时分开查找、都要出现；结果页可再按发件人、收件地址、主题、字词、日期、大小、是否有附件、未读、星标和所在位置细筛，条件以标签显示，可逐个去掉，条件面板里每一项旁边标着对应的写法。搜索可以保存为「常用搜索」，在侧栏点一下就打开，也能在 ⌘K 里按名字找到，保存在服务器上，换浏览器、换手机都在。邮件很多时分段往前搜，一次查多少封可在设置里调。
- **验证码识别**：自动识别邮件中的验证码并单独展示，一键复制；对于验证链接，提供打开按钮并标明链接指向的网站。
- **开放 API**：脚本凭密钥即可取验证码或链接、读邮件、新建地址（可指定分类）；密钥可限定权限和能访问的地址。
- **接入 Outlook 邮箱**：把 Outlook 个人邮箱接进来，收件箱和垃圾邮件文件夹里的新信几秒内出现在收件箱或指定分类里，验证码照常识别；只读，可整批导入令牌，也可在一处管理很多个号。详见[接入 Outlook](docs/guide/outlook.md)。
- **未创建地址处理**：按域名选择直接退信，或先收入“未认领”再行处理。
- **附件与原始邮件**：启用 Cloudflare R2 后，可下载附件、查看和下载原始邮件（可选）。
- **自动清理**：按规则定期清理回收站、未认领邮件和各分类到期的邮件，数据库接近容量上限时发出提醒。
- **多端适配**：适配桌面与移动设备，支持以 PWA 方式添加到主屏幕；支持深色模式与中英文界面。
- **实时推送**：新邮件实时送达，无需刷新页面。
- **新版本提醒与一键更新**：后台自动提醒新版本；设置一次后，点一下“更新”即可升级，数据库结构一并迁移。

> [!NOTE]
> 当前版本仅支持收信，发信功能已列入[路线图](#路线图)。

## 快速开始

### 前置条件

- Cloudflare 账号（免费套餐即可）
- 已托管在 Cloudflare 的域名（由 Cloudflare 负责 DNS 解析）
- GitHub 或 GitLab 账号（部署时 Cloudflare 会在该账号下创建代码仓库，后续升级需要用到）

### 部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/senvir/senvir-mail)

1. 点击上方的 **Deploy to Cloudflare** 按钮，按提示完成部署。首次连接 GitHub 时，授权后如果停在“Select a repository”页面，重新点击上方按钮即可。
2. 打开 Cloudflare 分配的访问地址（`*.workers.dev`）。
3. 按照首次设置向导完成配置：设置管理员密码、连接 Cloudflare、选择域名，最后发送一封测试邮件以确认收信正常。

> [!IMPORTANT]
> 首个访问该地址的用户将成为管理员，请在部署完成后立即打开并设置密码。

各步骤的详细说明请参阅[部署指南](docs/guide/deploy.md)。

## 文档

- [部署指南](docs/guide/deploy.md)：从一键部署到收到第一封邮件的完整流程，以及如何绑定自定义域名
- [升级指南](docs/guide/upgrade.md)：新版本提醒、三种升级方式、回滚与数据备份
- [开放 API](docs/guide/api.md)：创建密钥，让脚本取验证码、读邮件、新建地址，含各接口示例和错误码
- [接入 Outlook](docs/guide/outlook.md)：把 Outlook 邮箱接进来、批量导入、需要重新授权时怎么办、推送放行，以及号多时换用自己的微软应用编号
- [常见问题](docs/guide/faq.md)：收信排查、密码重置、整理和查找邮件、免费额度、卸载等

## 路线图

以下为后续规划，大致按先后排列，顺序可能调整；各功能在哪个版本提供，以 [Releases](https://github.com/senvir/senvir-mail/releases) 中的更新说明为准。尚未实现的功能仅在此列出，应用内不提供对应入口。

- **之后**：
  - 收信规则与垃圾邮件处理（屏蔽发件人、标记为垃圾邮件），展示发件人认证结果（SPF / DKIM / DMARC）
  - 标签（主要由脚本和收信规则自动添加）
  - 邮箱管理：置顶、表格式管理页；已删除的邮箱可在一定期限内恢复；单个邮箱转发至多个地址
  - 邮件导出与导入；更多可自定义的清理规则
  - 发信与回信、签名、模板、自动回复
  - 多用户、邀请码、登录历史与会话管理
  - Telegram 新邮件通知
  - 浏览器推送、Webhook、一次性地址（不单独创建收件箱，邮件直接投递到指定的邮箱）、更多主题与自定义样式、统计与日志、未启用附件存储时显示随信附带的小图片、可拖动调整的栏宽与键盘快捷键
- **远期**：邮件客户端接入（IMAP / SMTP）；收取 Gmail、QQ 邮箱等其他外部邮箱的邮件（Outlook 已支持，见[接入 Outlook](docs/guide/outlook.md)；其他邮箱目前可借助自动转发实现，见[常见问题](docs/guide/faq.md#如何转入-outlookgmailqq-邮箱的邮件)）

如有功能建议或问题反馈，欢迎[提交 Issue](https://github.com/senvir/senvir-mail/issues)。

## 本地开发

环境要求：Node.js 22.19 及以上、pnpm。

```bash
pnpm install
```

```bash
pnpm db:migrate:local
```

```bash
pnpm dev
```

提交前请运行完整检查（代码风格、类型检查、单元测试）：

```bash
pnpm check
```

通过命令行部署到自己的 Cloudflare 账号（需先将 `wrangler.jsonc` 中的 `database_id` 替换为你自己的 D1 数据库 ID）：

```bash
pnpm run deploy
```

## 技术栈

- **平台**：Cloudflare Workers、D1、Durable Objects、Email Routing、R2
- **后端**：Hono、Drizzle ORM、Zod、postal-mime
- **前端**：React、TanStack Router、TanStack Query、Tailwind CSS、Radix UI
- **工具链**：TypeScript、Vite、Vitest、Biome

## 许可证

本项目基于 [MIT 许可证](LICENSE) 开源。
