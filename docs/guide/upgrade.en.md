# Upgrade Guide

[简体中文](upgrade.md) | English

The database schema is migrated automatically during an upgrade, and all mailboxes, mail and settings are preserved. See [Releases](https://github.com/senvir/senvir-mail/releases) for the changes in each version. The version you are running is shown under “About” at the bottom of “Settings → General” in the admin console.

## Get notified of new versions

GitHub can notify you when a new version is released:

1. Sign in to GitHub and open the [SenvirMail repository](https://github.com/senvir/senvir-mail).
2. Click “Watch” in the upper-right corner and choose “Custom”.
3. Select “Releases” and click “Apply”.

Without a GitHub account, you can subscribe to `https://github.com/senvir/senvir-mail/releases.atom` in a feed reader instead.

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

## Roll back to the previous version

If something goes wrong after an upgrade, you can switch back to the version you ran before in the Cloudflare dashboard:

1. In the Cloudflare dashboard, go to “Workers & Pages”, open `senvir-mail`, and select the “Deployments” tab.
2. In the list of deployments, find the version from before the upgrade by its creation time, click the “⋯” button at the right of its row, choose “Rollback”, and confirm.

Database schema changes only add things (such as new tables and columns) and never modify or remove existing tables or data, so an earlier version runs on the newer schema and the database needs no attention when you roll back. If a version cannot be rolled back, its release notes say so.

Rolling back only switches the version that is running and leaves your code unchanged: the next deployment (a push to your repository for a one-click deployment, or `pnpm run deploy` for a command-line deployment) deploys the current code again. After rolling back, wait for a new version that fixes the problem, then upgrade as described above. Once the rollback is complete, reload any SenvirMail pages you have open.

## Back up your data

You can export the entire database to a single SQL file. Sign in to Cloudflare with `npx wrangler login` first; if you renamed the database, replace `senvir-mail` with its name:

```bash
npx wrangler d1 export senvir-mail --remote --output senvir-mail-backup.sql
```

## Turn off dependency update pull requests (optional)

On GitHub, the repository created by one-click deployment includes the upstream Dependabot configuration file `.github/dependabot.yml`, so GitHub periodically opens dependency update pull requests in your repository. You don't need to merge them: dependencies are updated with each new version, so upgrading as described above is enough.

To stop receiving these pull requests, delete the file in your local clone and push. If you delete it before your first upgrade, the first upgrade merges it back in and you need to delete it again:

```bash
git rm .github/dependabot.yml
```

```bash
git commit -m "chore: remove dependabot config"
```

```bash
git push
```

Deleting the file does not affect how the app runs. In later upgrades, if upstream has changed the file, the merge in step 3 reports a conflict on it and pauses. Run the following to keep the file deleted and complete the merge, then continue with step 4:

```bash
git rm .github/dependabot.yml
```

```bash
git commit --no-edit
```
