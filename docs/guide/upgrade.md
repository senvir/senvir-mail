# 升级到新版本

中文 · [English](upgrade.en.md)

升级时数据库结构会自动更新，邮箱、邮件和设置都会保留。每个版本改了什么，见 [Releases](https://github.com/senvir/senvir-mail/releases)；你现在用的是哪个版本，在后台"设置 → 通用"最下面的"关于"里。

## 用按钮部署的

点按钮部署时，Cloudflare 在你名下建了一个仓库，并且设好了"往这个仓库推送就自动部署"。升级就是把新版本的代码合进这个仓库，再推送上去。

这个仓库不是 fork，GitHub 网页上没有"同步"按钮，要在电脑上用 git 操作。第一次升级做全部 5 步，以后每次从第 3 步做起。

1. 把你名下的那个仓库下载到电脑上（`<你的仓库地址>` 换成它的地址），并进入这个文件夹：

   ```bash
   git clone <你的仓库地址> senvir-mail
   ```

   ```bash
   cd senvir-mail
   ```

2. 加上原项目的地址：

   ```bash
   git remote add upstream https://github.com/senvir/senvir-mail.git
   ```

3. 打开 `wrangler.jsonc`，记下 `name`、`database_name` 和 `database_id` 这三行：部署时 Cloudflare 把它们改成了你自己的。然后把新版本合进来（两边改到同一处时用新版本的）：

   ```bash
   git fetch upstream
   ```

   ```bash
   git merge upstream/main --allow-unrelated-histories -X theirs --no-edit
   ```

4. 再打开 `wrangler.jsonc`，确认那三行还是你自己的。被改掉了的话改回去，再提交一次：

   ```bash
   git commit -am "chore: keep my deploy settings"
   ```

5. 推送上去。Cloudflare 会自动重新部署：先更新数据库结构，再换上新版本，一两分钟后生效。

   ```bash
   git push
   ```

部署进度和结果在 Cloudflare 后台"Workers 和 Pages"→ 这个程序 →"部署"里能看到。

## 用命令行部署的

拉取新代码，装好依赖，再部署一次：

```bash
git pull
```

```bash
pnpm install
```

```bash
pnpm run deploy
```

`wrangler.jsonc` 里的 `database_id` 保留你自己的。

## 想先留一份备份

把整个数据库导出成一个文件（要先用 `npx wrangler login` 登录 Cloudflare；数据库改过名字的话，把 `senvir-mail` 换成你的）：

```bash
npx wrangler d1 export senvir-mail --remote --output senvir-mail-backup.sql
```
