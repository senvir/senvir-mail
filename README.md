<div align="center">

<img src="docs/images/logo.svg" width="88" height="88" alt="SenvirMail">

# SenvirMail

基于 Cloudflare 的开源自托管域名邮箱

[![CI](https://github.com/senvir/senvir-mail/actions/workflows/ci.yml/badge.svg)](https://github.com/senvir/senvir-mail/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[功能特性](#功能特性) · [快速开始](#快速开始) · [文档](#文档) · [路线图](#路线图) · [本地开发](#本地开发)

简体中文 | [English](README.en.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/inbox-dark.webp">
  <img src="docs/images/inbox-light.webp" alt="管理后台收件箱：左侧为邮箱列表，中间为邮件列表，右侧打开了一封验证码邮件，验证码以键帽样式显示">
</picture>

SenvirMail 是一个基于 Cloudflare Workers 的自托管域名邮箱，用于接收发往自有域名的邮件。应用与数据完全部署在你自己的 Cloudflare 账号中，免费套餐即可满足个人使用。部署者即管理员，可在管理后台创建长期邮箱（如 `me@example.com`），也可通过匿名页一键生成临时地址，用于注册网站、接收验证码。

## 功能特性

- **长期邮箱**：在管理后台创建任意数量的地址，按邮箱、未读、星标分类浏览，并可转发至常用邮箱。
- **临时邮箱**：在匿名页一键生成地址，前缀可用随机字符，也可用易记的单词组合，格式可自定义；设置访问口令后，可将匿名页分享给他人使用。
- **验证码识别**：自动识别邮件中的验证码并单独展示，一键复制；对于验证链接，提供打开按钮并标明链接指向的网站。
- **开放 API**：脚本凭密钥即可取验证码或链接、读邮件、新建匿名地址；密钥可限定权限和能访问的地址。
- **未创建地址处理**：按域名选择直接退信，或先收入“未认领”再行处理。
- **附件与原始邮件**：启用 Cloudflare R2 后，可下载附件、查看和下载原始邮件（可选）。
- **自动清理**：按规则定期清理回收站、匿名邮件、未认领邮件及已读旧邮件，数据库接近容量上限时发出提醒。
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

1. 点击上方的 **Deploy to Cloudflare** 按钮，按提示完成部署。
2. 打开 Cloudflare 分配的访问地址（`*.workers.dev`）。
3. 按照首次设置向导完成配置：设置管理员密码、连接 Cloudflare、选择域名，最后发送一封测试邮件以确认收信正常。

> [!IMPORTANT]
> 首个访问该地址的用户将成为管理员，请在部署完成后立即打开并设置密码。

各步骤的详细说明请参阅[部署指南](docs/guide/deploy.md)。

## 文档

- [部署指南](docs/guide/deploy.md)：从一键部署到收到第一封邮件的完整流程，以及如何绑定自定义域名
- [升级指南](docs/guide/upgrade.md)：新版本提醒、三种升级方式、回滚与数据备份
- [开放 API](docs/guide/api.md)：创建密钥，让脚本取验证码、读邮件、新建匿名地址，含各接口示例和错误码
- [常见问题](docs/guide/faq.md)：收信排查、密码重置、免费额度、卸载等

## 路线图

以下为后续规划，大致按先后排列，顺序可能调整；各功能在哪个版本提供，以 [Releases](https://github.com/senvir/senvir-mail/releases) 中的更新说明为准。尚未实现的功能仅在此列出，应用内不提供对应入口。

- **之后**：
  - 邮件整理：归档、文件夹、标签（主要由脚本和收信规则自动添加）、稍后提醒、高级搜索
  - 收信规则与垃圾邮件处理（屏蔽发件人、标记为垃圾邮件），展示发件人认证结果（SPF / DKIM / DMARC）
  - 邮箱管理：分组、置顶、表格式管理页；已删除的邮箱可在一定期限内恢复；单个邮箱转发至多个地址
  - 邮件导出与导入；更多可自定义的清理周期（目前仅回收站可调整）；临时地址有效期
  - 发信与回信、签名、模板、自动回复
  - 多用户、邀请码、登录历史与会话管理
  - Telegram 新邮件通知
  - 浏览器推送、Webhook、一次性地址（不单独创建收件箱，邮件直接投递到指定的长期邮箱）、更多主题与自定义样式、统计与日志、公开演示站点、未启用附件存储时显示随信附带的小图片、可拖动调整的栏宽与键盘快捷键
- **远期**：邮件客户端接入（IMAP / SMTP）；收取 Gmail、QQ 邮箱等外部邮箱的邮件（目前可借助这些邮箱的自动转发实现，见[常见问题](docs/guide/faq.md#如何转入-gmailqq-邮箱的邮件)）

如有功能建议或问题反馈，欢迎[提交 Issue](https://github.com/senvir/senvir-mail/issues)。

## 本地开发

环境要求：Node.js 22 及以上、pnpm。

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
