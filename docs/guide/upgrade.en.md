# Upgrade Guide

[简体中文](upgrade.md) | English

The database schema is migrated automatically during an upgrade, and all mailboxes, mail and settings are preserved. See [Releases](https://github.com/senvir/senvir-mail/releases) for the changes in each version. The version you are running is shown under “About” at the bottom of “Settings → General” in the admin console.

## Upgrading a one-click deployment

During one-click deployment, Cloudflare creates a repository under your account and configures it so that every push deploys automatically. To upgrade, merge the new version into that repository and push.

The repository is not a fork, so GitHub offers no button to sync it with upstream; use git on your computer instead. Complete all five steps for your first upgrade; for later upgrades, start from step 3.

1. Clone your repository (replace `<your-repo-url>` with its URL) and change into its directory:

   ```bash
   git clone <your-repo-url> senvir-mail
   ```

   ```bash
   cd senvir-mail
   ```

2. Add the upstream repository:

   ```bash
   git remote add upstream https://github.com/senvir/senvir-mail.git
   ```

3. Open `wrangler.jsonc` and note the values of `name`, `database_name` and `database_id` (Cloudflare set them to your own values during deployment). Then merge the new version; where both sides changed the same lines, the new version's changes take precedence:

   ```bash
   git fetch upstream
   ```

   ```bash
   git merge upstream/main --allow-unrelated-histories -X theirs --no-edit
   ```

4. Open `wrangler.jsonc` again and confirm that those three values are still yours. If they were overwritten, restore them and commit again:

   ```bash
   git commit -am "chore: keep my deploy settings"
   ```

5. Push. Cloudflare redeploys automatically: it migrates the database schema first, then switches to the new version, which takes effect within a minute or two.

   ```bash
   git push
   ```

You can follow the deployment's progress and results in the Cloudflare dashboard under “Workers & Pages” → the app → “Deployments”.

## Upgrading a command-line deployment

Pull the latest code, install dependencies, and deploy again:

```bash
git pull
```

```bash
pnpm install
```

```bash
pnpm run deploy
```

Keep your own `database_id` in `wrangler.jsonc`.

## Back up your data

You can export the entire database to a single SQL file. Sign in to Cloudflare with `npx wrangler login` first; if you renamed the database, replace `senvir-mail` with its name:

```bash
npx wrangler d1 export senvir-mail --remote --output senvir-mail-backup.sql
```
