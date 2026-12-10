# 升级指南

简体中文 | [English](upgrade.en.md)

升级时数据库结构会自动迁移，邮箱、邮件和设置均会保留。各版本的更新内容见 [Releases](https://github.com/senvir/senvir-mail/releases)；当前运行的版本可在管理后台“设置 → 通用”页面底部的“关于”中查看。

## 获取新版本通知

新版本发布时，GitHub 可以通知你：

1. 登录 GitHub，打开 [SenvirMail 仓库](https://github.com/senvir/senvir-mail)。
2. 点击右上角的“Watch”，选择“Custom”。
3. 勾选“Releases”，点击“Apply”。

不使用 GitHub 账号的，也可以用 RSS 阅读器订阅 `https://github.com/senvir/senvir-mail/releases.atom`。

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

## 回滚到上一版本

如升级后出现问题，可在 Cloudflare 控制台中切回升级前的版本：

1. 在 Cloudflare 控制台中进入“Workers 和 Pages”，打开 `senvir-mail`，切换到“部署”标签页。
2. 在部署列表中按创建时间找到升级前的版本，点击该行右侧的“⋯”按钮，选择“回滚”并确认。

数据库结构的变更只做新增（如新的表和字段），不修改或删除已有的表和数据，旧版本可以直接运行在新的结构上，因此回滚时无需处理数据库。个别版本如不能回滚，会在其更新说明中注明。

回滚只切换线上运行的版本，不改动代码：之后再次部署（一键部署为向仓库推送代码，命令行部署为运行 `pnpm run deploy`）时，部署的仍是当前代码。因此回滚后，请等待修复该问题的新版本发布，再按上文步骤升级。回滚完成后，请刷新已打开的 SenvirMail 页面。

## 备份数据

可将整个数据库导出为单个 SQL 文件。需先通过 `npx wrangler login` 登录 Cloudflare；如数据库已重命名，请将 `senvir-mail` 替换为实际名称：

```bash
npx wrangler d1 export senvir-mail --remote --output senvir-mail-backup.sql
```

## 停用依赖升级 PR（可选）

一键部署在 GitHub 上创建的仓库包含上游的 Dependabot 配置文件 `.github/dependabot.yml`，GitHub 会据此定期在你的仓库中创建依赖升级 PR。这些 PR 无需合并，依赖会随新版本一并更新，按上文步骤升级即可。

如不希望收到这些 PR，可在本地仓库中删除该文件并推送。如在首次升级前删除，首次升级时该文件会被重新合并进来，需再删除一次：

```bash
git rm .github/dependabot.yml
```

```bash
git commit -m "chore: remove dependabot config"
```

```bash
git push
```

删除该文件不影响应用运行。之后升级时，如上游修改过该文件，第 3 步的合并会提示该文件冲突并暂停。此时执行以下命令，保持删除并完成合并，再继续第 4 步：

```bash
git rm .github/dependabot.yml
```

```bash
git commit --no-edit
```
