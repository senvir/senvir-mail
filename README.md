# senvir-mail

用自己的域名收信的邮箱，整个跑在 Cloudflare 上，免费套餐就够用。部署的人就是管理员：在后台管理自己的长期邮箱，也可以开一个匿名页，一键生成随机地址拿去注册网站、收验证码。

> **还在开发中。** 第一版（v0.1）只收信、只有网页版，功能还没做完，暂时不建议拿来放重要邮件。完整的图文教程、英文说明和常见问题会在第一版发布时补上。

## 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/senvir/senvir-mail)

开始之前要有：

- 一个 Cloudflare 账号（免费的就行）
- 一个已经接入 Cloudflare 的域名（域名的 DNS 由 Cloudflare 管）
- 一个 GitHub 或 GitLab 账号（Cloudflare 会把代码复制一份到你名下，以后升级要用）

步骤：

1. 点上面的按钮，按页面提示登录 Cloudflare、授权 GitHub。数据库的名字保持默认，点"创建并部署"，等一两分钟。
2. 部署完成后打开 Cloudflare 给的网址（`https://senvir-mail.你的子域.workers.dev`）。
3. 跟着首次引导走完 7 步：设管理员密码、粘贴一把 Cloudflare 密钥、选域名，程序会自动把收信配好，最后发一封测试邮件确认能收到。

**第一个打开这个网址的人会成为管理员**，所以部署完请马上打开并设好密码。

## 忘记密码，或者丢了两步验证

需要能登录部署这个程序的 Cloudflare 账号。邮箱、邮件和其他设置都不受影响。

1. 打开 Cloudflare 后台，进入"Workers 和 Pages"，点开这个程序（默认叫 senvir-mail），再进"设置 → 变量和机密"。
2. 添加一条类型为"密钥"（Secret）的变量：名字填 `RESET_ADMIN`，值填一串你现编的、别人猜不到的字（至少 8 位），然后点"部署"。
3. 回到登录页并刷新，点开"忘记密码"，填上同一串字和新密码。

重置后两步验证会关掉，保存的 Cloudflare 密钥也会删掉（它是用旧密码加锁的，需要的话重新粘贴一把）。同一个值只生效一次，下次再要重置，把 `RESET_ADMIN` 的值改成另一串。

<details>
<summary>上面的办法用不了时：直接改数据库</summary>

在 Cloudflare 后台打开"存储和数据库 → D1"，点开这个程序的数据库，在"控制台"里执行：

```sql
DELETE FROM settings WHERE key IN ('admin.password', 'admin.totp', 'cf.key', 'cf.sealKey');
DELETE FROM sessions;
DELETE FROM login_throttle;
```

执行完之后，**第一个打开网站的人就能设新密码**，所以请马上打开网站把密码设好。

</details>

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

Cloudflare Workers、D1、Durable Objects、Email Routing；页面是 React + Vite + Tailwind，接口用 Hono，数据库用 Drizzle。

功能清单和开发计划在 [docs/pm/mvp](docs/pm/mvp/readme.md)。
