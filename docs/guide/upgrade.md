# 升级指南

简体中文 | [English](upgrade.en.md)

升级时数据库结构会自动迁移，邮箱、邮件和设置均会保留。各版本的更新内容见 [Releases](https://github.com/senvir/senvir-mail/releases)；当前运行的版本可在管理后台“设置 → 通用”页面底部的“关于”中查看。

## 新版本提醒

管理后台每天会自动查一次有没有新版本，也可以在“设置 → 通用 → 更新”里点“检查更新”现在查。有新版本时，侧栏的“设置”旁会出现“新版本”标记，“更新”里能看到版本号和更新内容。

也可以让 GitHub 在新版本发布时通知你：

1. 登录 GitHub，打开 [SenvirMail 仓库](https://github.com/senvir/senvir-mail)。
2. 点击右上角的“Watch”，选择“Custom”。
3. 勾选“Releases”，点击“Apply”。

不使用 GitHub 账号的，也可以用 RSS 阅读器订阅 `https://github.com/senvir/senvir-mail/releases.atom`。

## 选择升级方式

| | 站内一键更新（推荐） | GitHub Action | 手动合并代码 |
| --- | --- | --- | --- |
| 怎么升级 | 在管理后台点“更新” | 在 GitHub 仓库的 Actions 页点“Run workflow” | 在本地用 git 合并并推送 |
| 事先要做 | 在 Cloudflare 里建一次“部署挂钩”，把网址粘贴进后台 | 无 | 无，但要用到 git 和命令行 |
| 适用的仓库 | GitHub、GitLab | 仅 GitHub | GitHub、GitLab |
| 你改过的程序代码 | 不会带到新版本里，仓库本身不被改动 | 被新版本覆盖（提交历史里仍保留） | 与新版本合并，同一处以新版本为准 |

> [!NOTE]
> 前两种方式从包含它们的版本起才有。更早部署的站点，请先用“手动合并代码”升级一次，之后就可以用前两种了。

## 方式一：站内一键更新（推荐）

设置一次，之后每次升级只要在后台点一下，不用碰 git 和命令行。

### 设置（只做一次）

新部署的站点，在设置向导最后一步“升级方式”里就能完成；跳过了的，到管理后台“设置 → 通用 → 更新”里设置。

1. 点“打开这个程序在 Cloudflare 的设置页”，在“构建”（Builds）里找到“部署挂钩”（Deploy hooks），点“添加”。
2. 名字随便填，分支选正在用来部署的那个（通常是 `main`），点创建。
3. 复制生成的网址，粘贴回后台，点“保存”。

这个网址只能让 Cloudflare 重新构建一次，改不了你的代码和账号。保存后页面上只显示它的最后 6 位。

### 升级

有新版本时，在“设置 → 通用 → 更新”里点“更新到 x.y.z”。后台会让 Cloudflare 重新构建一次：构建时取官方新版本的代码，先迁移数据库，再切换到新版本。一般 2 到 5 分钟，这期间邮件照常收发。完成后页面会提示刷新。

点了“更新”满 30 分钟还没升上去，页面会提示。多半是构建没成功，到 Cloudflare 控制台该应用的“构建”记录里看原因；可以点“再试一次”，也可以点“取消这次更新”。

### 需要知道

- 站内更新不改你的 GitHub 或 GitLab 仓库：仓库里的代码仍是旧版本，线上运行的是新版本。新版本取自官方发布，你在仓库里改过的程序代码（`wrangler.jsonc` 里属于你自己账号的几项除外）不会带过去。
- 用过站内更新后，之后任何一次构建（包括往仓库推送代码触发的）都不会把站点退回旧版本。
- 不再使用时，点“移除”，并在 Cloudflare 里删除这个部署挂钩。移除后，构建回到按仓库里的代码来：如果仓库里还是旧版本，线上会随下一次构建退回旧版本。需要的话，先用另外两种方式把仓库升到同一版本，再移除。

## 方式二：GitHub Action

仓库里带有一个“升级 SenvirMail”工作流（`.github/workflows/upgrade.yml`），只在你手动触发时运行。

1. 打开你的 GitHub 仓库，进入“Actions”，在左侧选“升级 SenvirMail”，点“Run workflow”。管理后台“设置 → 通用 → 更新”里有直达这个页面的链接。
2. 工作流会把仓库里的程序代码换成最新发布的版本，提交并推送。Cloudflare 收到推送后自动重新部署：先迁移数据库，再切换到新版本，一至两分钟后生效。

Worker 名称、数据库等属于你自己账号的配置会保留，`.github/` 目录不会被替换。仓库里的其他代码会整个换成新版本：你自己改过的地方会被覆盖，提交历史里仍保留着，需要时可以找回。

部署进度和结果可在 Cloudflare 控制台的“Workers 和 Pages”→ 该应用 →“部署”中查看。

## 方式三：手动合并代码

### 一键部署的仓库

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

### 命令行部署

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

回滚只切换线上运行的版本，不改动代码：之后再次部署（向仓库推送代码，或命令行部署运行 `pnpm run deploy`）时，部署的仍是当前代码。因此回滚后，请等待修复该问题的新版本发布，再按上文步骤升级。回滚完成后，请刷新已打开的 SenvirMail 页面。

如果用的是站内一键更新，回滚后还需要到“设置 → 通用 → 更新”点“取消这次更新”（点“更新”满 30 分钟后才会出现这个按钮），否则之后任何一次构建都会再次升到被回滚的那个版本。

## 备份数据

可将整个数据库导出为单个 SQL 文件。需先通过 `npx wrangler login` 登录 Cloudflare；如数据库已重命名，请将 `senvir-mail` 替换为实际名称：

```bash
npx wrangler d1 export senvir-mail --remote --output senvir-mail-backup.sql
```

## 停用依赖升级 PR（可选）

一键部署在 GitHub 上创建的仓库包含上游的 Dependabot 配置文件 `.github/dependabot.yml`，GitHub 会据此定期在你的仓库中创建依赖升级 PR。这些 PR 无需合并，依赖会随新版本一并更新，按上文任一方式升级即可。

如不希望收到这些 PR，可在本地仓库中删除该文件并推送。如在首次手动合并升级前删除，首次升级时该文件会被重新合并进来，需再删除一次：

```bash
git rm .github/dependabot.yml
```

```bash
git commit -m "chore: remove dependabot config"
```

```bash
git push
```

删除该文件不影响应用运行；站内一键更新和 GitHub Action 都不会把它加回来。之后用手动合并升级时，如上游修改过该文件，“一键部署的仓库”第 3 步的合并会提示该文件冲突并暂停。此时执行以下命令，保持删除并完成合并，再继续第 4 步：

```bash
git rm .github/dependabot.yml
```

```bash
git commit --no-edit
```
