# 升级指南

简体中文 | [English](upgrade.en.md)

升级时数据库结构会自动迁移，邮箱、邮件和设置均会保留。各版本的更新内容见 [Releases](https://github.com/senvir/senvir-mail/releases)；当前运行的版本可在管理后台“设置 → 通用”页面底部的“关于”中查看。

## 一键部署的升级步骤

一键部署时，Cloudflare 会在你的账号下创建一个仓库，并配置为向该仓库推送代码后自动部署。升级即是将新版本的代码合并到该仓库并推送。

该仓库不是 fork，GitHub 网页上没有同步上游的按钮，需要在本地使用 git 操作。首次升级需完成全部 5 个步骤，之后每次从第 3 步开始。

1. 将部署时创建的仓库克隆到本地（将 `<你的仓库地址>` 替换为实际地址），并进入该目录：

   ```bash
   git clone <你的仓库地址> senvir-mail
   ```

   ```bash
   cd senvir-mail
   ```

2. 添加上游仓库：

   ```bash
   git remote add upstream https://github.com/senvir/senvir-mail.git
   ```

3. 打开 `wrangler.jsonc`，记下 `name`、`database_name` 和 `database_id` 三项的值（部署时 Cloudflare 已将它们改为你自己的配置）。然后合并新版本，双方修改同一处时以新版本为准：

   ```bash
   git fetch upstream
   ```

   ```bash
   git merge upstream/main --allow-unrelated-histories -X theirs --no-edit
   ```

4. 再次打开 `wrangler.jsonc`，确认上述三项仍为你自己的值。如被覆盖，请改回后重新提交：

   ```bash
   git commit -am "chore: keep my deploy settings"
   ```

5. 推送代码。Cloudflare 会自动重新部署：先迁移数据库结构，再切换到新版本，一至两分钟后生效。

   ```bash
   git push
   ```

部署进度和结果可在 Cloudflare 控制台的“Workers 和 Pages”→ 该应用 →“部署”中查看。

## 命令行部署的升级步骤

拉取最新代码并安装依赖，然后重新部署：

```bash
git pull
```

```bash
pnpm install
```

```bash
pnpm run deploy
```

请保留 `wrangler.jsonc` 中你自己的 `database_id`。

## 备份数据

可将整个数据库导出为单个 SQL 文件。需先通过 `npx wrangler login` 登录 Cloudflare；如数据库已重命名，请将 `senvir-mail` 替换为实际名称：

```bash
npx wrangler d1 export senvir-mail --remote --output senvir-mail-backup.sql
```
