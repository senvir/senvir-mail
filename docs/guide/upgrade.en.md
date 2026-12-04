# Upgrade to a new version

[中文](upgrade.md) · English

The database schema updates automatically during an upgrade, and mailboxes, mail and settings are all kept. To see what changed in each version, go to [Releases](https://github.com/senvir/senvir-mail/releases). The version you're running is shown under "About" at the bottom of Settings → General in the admin.

## If you deployed with the button

When you deploy with the button, Cloudflare creates a repository under your account and sets it up so that pushing to that repository deploys automatically. Upgrading means merging the new version's code into that repository and pushing it.

This repository isn't a fork, so there's no “Sync” button on the GitHub website; you have to use git on your computer. Do all 5 steps the first time you upgrade; after that, start from step 3 each time.

1. Download the repository under your account to your computer (replace `<your-repo-url>` with its address), then go into the folder:

   ```bash
   git clone <your-repo-url> senvir-mail
   ```

   ```bash
   cd senvir-mail
   ```

2. Add the original project's address:

   ```bash
   git remote add upstream https://github.com/senvir/senvir-mail.git
   ```

3. Open `wrangler.jsonc` and note down the `name`, `database_name` and `database_id` lines: Cloudflare changed them to your own values during the deploy. Then merge the new version in (where both sides changed the same place, keep the new version's):

   ```bash
   git fetch upstream
   ```

   ```bash
   git merge upstream/main --allow-unrelated-histories -X theirs --no-edit
   ```

4. Open `wrangler.jsonc` again and check that those three lines are still yours. If they were changed, change them back and commit again:

   ```bash
   git commit -am "chore: keep my deploy settings"
   ```

5. Push. Cloudflare redeploys automatically: it updates the database schema first, then switches to the new version, and the change takes effect a minute or two later.

   ```bash
   git push
   ```

You can follow deploy progress and results in the Cloudflare dashboard under “Workers & Pages” → this app → “Deployments”.

## If you deployed from the command line

Pull the new code, install dependencies, then deploy again:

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

## Want a backup first?

Export the whole database to a single file (first sign in to Cloudflare with `npx wrangler login`; if you renamed the database, replace `senvir-mail` with your database's name):

```bash
npx wrangler d1 export senvir-mail --remote --output senvir-mail-backup.sql
```
