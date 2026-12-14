# Upgrade Guide

[简体中文](upgrade.md) | English

The database schema is migrated automatically during an upgrade, and all mailboxes, mail and settings are preserved. See [Releases](https://github.com/senvir/senvir-mail/releases) for the changes in each version. The version you are running is shown under “About” at the bottom of “Settings → General” in the admin console.

## Get notified of new versions

The admin console checks for a new version once a day by itself; you can also choose “Check for updates” under “Settings → General → Updates” to check right away. When a new version is available, a “New version” badge appears next to “Settings” in the sidebar, and “Updates” shows the version number and what changed.

GitHub can also notify you when a new version is released:

1. Sign in to GitHub and open the [SenvirMail repository](https://github.com/senvir/senvir-mail).
2. Click “Watch” in the upper-right corner and choose “Custom”.
3. Select “Releases” and click “Apply”.

Without a GitHub account, you can subscribe to `https://github.com/senvir/senvir-mail/releases.atom` in a feed reader instead.

## Choose how to upgrade

| | One-click update in the admin (recommended) | GitHub Action | Merging the code by hand |
| --- | --- | --- | --- |
| How you upgrade | Click “Update” in the admin console | Click “Run workflow” on the Actions tab of your GitHub repository | Merge and push with git on your computer |
| Set-up beforehand | Create a “deploy hook” in Cloudflare once and paste its URL into the admin console | None | None, but you need git and a command line |
| Repositories it works with | GitHub, GitLab | GitHub only | GitHub, GitLab |
| App code you changed yourself | Not carried into the new version; the repository itself is left alone | Overwritten by the new version (the commit history keeps it) | Merged with the new version; where both changed the same lines, the new version wins |

> [!NOTE]
> The first two methods exist from the version that introduced them. For a site deployed earlier, upgrade once by merging the code by hand; after that, the first two methods are available.

## Method 1: One-click update in the admin (recommended)

Set it up once, and from then on each upgrade takes a single click in the admin console, with no git and no command line.

### Set-up (once)

For a new deployment, you can do this in the last step of the setup wizard, “Updates”. If you skipped it, set it up under “Settings → General → Updates” in the admin console.

1. Click “Open this app's settings in Cloudflare”, find “Deploy hooks” under “Builds”, and click “Add”.
2. Give it any name, pick the branch you deploy from (usually `main`), and create it.
3. Copy the URL it gives you, paste it back into the admin console, and click “Save”.

This URL can only make Cloudflare run one more build; it can't change your code or your account. After saving, the page only shows its last 6 characters.

### Upgrading

When a new version is available, click “Update to x.y.z” under “Settings → General → Updates”. The admin console makes Cloudflare run one more build. That build takes the code of the official new version, migrates the database first, and then switches to the new version. It usually takes 2 to 5 minutes, and mail keeps arriving in the meantime. When it's done, the page asks you to refresh.

If 30 minutes pass after you click “Update” and the new version still isn't running, the page says so. Most likely the build failed: look for the reason in the app's build history in the Cloudflare dashboard. You can then choose “Try again” or “Cancel this update”.

### Good to know

- A one-click update does not change your GitHub or GitLab repository: the code in it stays at the old version while the new version runs live. The new version comes from the official release, so changes you made to the app code in your repository (other than the items in `wrangler.jsonc` that belong to your own account) are not carried over.
- Once you have used a one-click update, no later build (including one triggered by pushing to your repository) takes the site back to an older version.
- To stop using it, choose “Remove” and delete the deploy hook in Cloudflare. After removal, builds go back to using the code in your repository: if it is still at the old version, the next build puts the old version back live. If needed, first bring the repository up to the same version with one of the other two methods, then remove the hook.

## Method 2: GitHub Action

The repository contains an “Upgrade SenvirMail” workflow (`.github/workflows/upgrade.yml`) that only runs when you start it.

1. Open your GitHub repository, go to “Actions”, choose “Upgrade SenvirMail” on the left, and click “Run workflow”. “Settings → General → Updates” in the admin console has a direct link to this page.
2. The workflow replaces the app code in the repository with the latest release, commits and pushes. Cloudflare then redeploys automatically: it migrates the database first, then switches to the new version, which takes effect within a minute or two.

Settings that belong to your own account, such as the Worker name and the database, are kept, and the `.github/` directory is not replaced. The rest of the code in the repository is replaced as a whole: changes you made yourself are overwritten, but the commit history still has them, so you can get them back if you need to.

You can follow the deployment's progress and results in the Cloudflare dashboard under “Workers & Pages” → the app → “Deployments”.

## Method 3: Merging the code by hand

### A repository created by one-click deployment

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

### A command-line deployment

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

Rolling back only switches the version that is running and leaves your code unchanged: the next deployment (a push to your repository, or `pnpm run deploy` for a command-line deployment) deploys the current code again. After rolling back, wait for a new version that fixes the problem, then upgrade as described above. Once the rollback is complete, reload any SenvirMail pages you have open.

If you use the one-click update in the admin, also choose “Cancel this update” under “Settings → General → Updates” after rolling back (the button appears 30 minutes after you clicked “Update”). Otherwise, any later build puts the version you rolled back from live again.

## Back up your data

You can export the entire database to a single SQL file. Sign in to Cloudflare with `npx wrangler login` first; if you renamed the database, replace `senvir-mail` with its name:

```bash
npx wrangler d1 export senvir-mail --remote --output senvir-mail-backup.sql
```

## Turn off dependency update pull requests (optional)

On GitHub, the repository created by one-click deployment includes the upstream Dependabot configuration file `.github/dependabot.yml`, so GitHub periodically opens dependency update pull requests in your repository. You don't need to merge them: dependencies are updated with each new version, so upgrading with any of the methods above is enough.

To stop receiving these pull requests, delete the file in your local clone and push. If you delete it before your first upgrade by merging by hand, that upgrade merges it back in and you need to delete it again:

```bash
git rm .github/dependabot.yml
```

```bash
git commit -m "chore: remove dependabot config"
```

```bash
git push
```

Deleting the file does not affect how the app runs, and neither the one-click update nor the GitHub Action adds it back. In later upgrades by merging by hand, if upstream has changed the file, the merge in step 3 of “A repository created by one-click deployment” reports a conflict on it and pauses. Run the following to keep the file deleted and complete the merge, then continue with step 4:

```bash
git rm .github/dependabot.yml
```

```bash
git commit --no-edit
```
