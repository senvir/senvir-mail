# FAQ

[简体中文](faq.md) | English

- [Why am I not receiving mail?](#why-am-i-not-receiving-mail)
- [How do I reset the admin password?](#how-do-i-reset-the-admin-password)
- [How do I bring in mail from Outlook, Gmail or QQ Mail?](#how-do-i-bring-in-mail-from-outlook-gmail-or-qq-mail)
- [How can a script fetch verification codes?](#how-can-a-script-fetch-verification-codes)
- [How do I organize and find mail?](#how-do-i-organize-and-find-mail)
- [Do I need attachment storage (R2)?](#do-i-need-attachment-storage-r2)
- [Is the free plan sufficient?](#is-the-free-plan-sufficient)
- [Can I send mail?](#can-i-send-mail)
- [Where is my data stored?](#where-is-my-data-stored)
- [What if someone else set the admin password first?](#what-if-someone-else-set-the-admin-password-first)
- [What if the GitHub authorization step gets stuck?](#what-if-the-github-authorization-step-gets-stuck)
- [How do I upgrade?](#how-do-i-upgrade)
- [How do I uninstall?](#how-do-i-uninstall)

## Why am I not receiving mail?

First, check whether the sending mailbox received a bounce message; it states the reason for the failure.

**If there is a bounce**, the common causes are:

- **The address has not been created**: mail to an address you have not created is bounced by default. Create the mailbox in the admin console, or under “Settings → Domains & forwarding”, change the domain's “Unknown addresses” setting to “Keep as unclaimed”. Every domain follows this setting.
- **The mailbox is paused**: turn off “Pause receiving” in the mailbox settings.
- **The message is too large**: Cloudflare Email Routing accepts messages of up to 25 MB; larger messages are bounced.
- **The database is full**: once the database is full, new mail is rejected and the admin console shows a prominent warning. Under “Settings → Storage & cleanup”, check which mailboxes use the most space, then delete some mail or turn on automatic cleanup.

**If there is no bounce and no mail**, check the following in order:

1. In the Cloudflare dashboard, select the domain and open “Email → Email Routing”. Confirm that it is enabled, and that the “Catch-all address” under “Routing rules” is set to “Send to a Worker” with `senvir-mail` as the destination, and is enabled.
2. The Activity log on the Email Routing overview page shows whether each incoming message was delivered to the app, rejected, or failed.
3. If the page reports a problem with the DNS records, fix it as instructed. The most common cause is MX records left over from a previous mail service.
4. Some senders delay delivery by a few minutes; wait and check again.

## How do I reset the admin password?

If you have forgotten the admin password or lost access to two-step verification, reset it as follows. You need access to the Cloudflare account the app is deployed on. Mailboxes, mail and other settings are not affected.

1. Open the Cloudflare dashboard, go to “Workers & Pages”, open the app (named `senvir-mail` by default), then go to “Settings → Variables and Secrets”.
2. Add a variable of type “Secret” named `RESET_ADMIN`, with a value of your choice that others cannot guess (at least 8 characters), then click “Deploy”.
3. Return to the sign-in page and reload it. Click “Forgot the password?” (shown as “Forgot the password or lost your authenticator?” when two-step verification is on), enter the same value and a new password, and click “Reset and sign in”.

After the reset, two-step verification is turned off and the saved Cloudflare token is deleted (it was encrypted with the old password; save a new one if needed). All open API keys are deleted as well; scripts need newly created keys. Each value can be used only once; to reset again later, change `RESET_ADMIN` to a new value.

<details>
<summary>If this does not work: edit the database directly</summary>

In the Cloudflare dashboard, open “Storage & Databases → D1”, open the app's database, and run the following in the “Console”:

```sql
DELETE FROM settings WHERE key IN ('admin.password', 'admin.totp', 'cf.key', 'cf.sealKey');
DELETE FROM sessions;
DELETE FROM login_throttle;
```

Afterwards, **the first person to open the site can set a new password**, so open the site and set the password immediately.

</details>

## How do I bring in mail from Outlook, Gmail or QQ Mail?

**Outlook** (personal mailboxes such as outlook.com, hotmail.com and live.com) can now be connected directly: sign in and authorize it under “Settings → External mailboxes”, and the new mail it receives appears in SenvirMail with no forwarding needed. See [Connect Outlook](outlook.en.md). If you'd rather not authorize it, you can also set up automatic forwarding in Outlook, in the same way as for QQ Mail and other providers below.

**Gmail, QQ Mail and other providers** can't be connected directly yet, so use automatic forwarding: set it up in the original mailbox to forward to a mailbox you created in SenvirMail; new mail then appears in the admin console in real time.

First, create the receiving mailbox in the admin console, such as `me@<your-domain>`.

**Gmail** (web version on a computer):

1. Click the Settings gear in the top-right corner → “See all settings” → “Forwarding and POP/IMAP”.
2. In the “Forwarding” section, click “Add a forwarding address”, enter `me@<your-domain>`, then click “Next” → “Proceed” → “OK”.
3. Gmail sends a verification email to that address. Open it in the SenvirMail admin console and click the verification link.
4. Return to Gmail's settings page and reload it. In the “Forwarding” section, select “Forward a copy of incoming mail to” this address, choose what Gmail should do with its copy (keeping it in the inbox is recommended), then click “Save Changes” at the bottom of the page.

**QQ Mail and other providers**: the process is similar. In the web settings, find the automatic forwarding or mail forwarding option and enter `me@<your-domain>`. If verification is required, the verification email also arrives in the SenvirMail admin console.

Limitations of this approach: only mail received after forwarding is set up is forwarded, not earlier mail, and you cannot reply as the original mailbox.

## How can a script fetch verification codes?

Use the open API: create a key under “Settings → Open API”, and a script that sends the key can fetch the latest verification code or link for an address, read mail and create addresses. See [Open API](api.en.md) for examples and error codes for every endpoint.

If the site is behind Cloudflare Access, Access blocks the script's requests. Add a Bypass rule for `/api/open/` or use a service token, as described in [Open API](api.en.md#sites-behind-cloudflare-access).

## How do I organize and find mail?

- **Archive**: click “Archive” on mail you have finished with. It leaves its category and no longer counts as unread, but it is not deleted: find it under Archived in the sidebar, and click “Unarchive” to put it back in its category.
- **Snooze**: click “Snooze” on mail you cannot deal with yet and choose later today, tomorrow morning, next Monday morning or a time of your own. Until then the mail waits under Snoozed in the sidebar; when the time comes it returns to its original category, moves to the top and is marked unread. The times behind “Later today” and the morning options can be changed under “Settings → General → Snooze”.
- **Search**: press ⌘K (Ctrl+K on Windows and Linux) on any page to search mailboxes and mail; on a phone, tap the magnifier at the top of the sidebar. Archived, snoozed and unclaimed mail is included, but not the trash. Choose “See all results for …” to open the results page, then “Filters” to narrow by sender, recipient address, subject, words, date, size, attachments, unread, starred and location; each filter becomes a tag you can remove on its own. Words separated by spaces are searched separately, and all of them have to appear, though not next to each other; to search for an exact phrase, put it in quotes, such as `"monthly bill"`. Up to the first 8 words are used and the rest are ignored. With a lot of mail, one search looks only through the most recent stretch, and “Search further back” at the bottom continues from there (see [Is the free plan sufficient?](#is-the-free-plan-sufficient)). The search box above a mail list only looks within that page; it also searches words separately, but does not understand search syntax.
- **Search syntax**: in the ⌘K search box you can type syntax directly instead of setting filters one by one. The common ones:
  - `from:github`: sender
  - `to:work@`: recipient address
  - `subject:"monthly bill"`: subject; put a value that contains spaces in quotes
  - `after:2026-12-01`, `before:2027-01-01`: date; `after:` includes that day, `before:` does not
  - `larger:5M`, `smaller:500K`: size, in K or M; without a unit it is bytes
  - `has:attachment`: has an attachment
  - `is:unread`, `is:starred`: unread, starred
  - `in:inbox`: location; the inbox, another category by its name (such as `in:work`), or `in:archived`, `in:snoozed`, `in:unclaimed`

  Syntax can be combined with words, for example `invoice from:github is:unread`. Prefixes are not case-sensitive, and the full-width colon “：” and curly quotes typed with a Chinese input method are accepted too. A misspelled prefix (such as `form:`) is searched as an ordinary word; a value that is wrong (such as a date that does not exist) is flagged with a note and that filter is ignored; if the same filter is written twice, the later one is used. On the results page, the search box shows the syntax for all current filters and you can edit it directly; every item in the filters panel is also labeled with its syntax in grey.
- **Saved searches**: on the results page, click “Save search” (the bookmark icon) in the toolbar and give it a name; the default name is the syntax built from the filters. Saved searches are listed under “Saved searches” below Archived in the sidebar, one click opens them; the group can be collapsed and is hidden while you have none. After opening a saved search and changing its filters, click “Save search” again to choose “Update” (replace that saved search's filters with the new ones) or “Save as” (keep it and save a new one). Hover over an item to show “⋯” on its right (always shown on touch screens), with Rename, Move up, Move down and Delete; Delete asks for confirmation and removes only the saved search, never any mail. You can also find them by name in ⌘K, where they are the top group. Saved searches are stored on the server, so they are there in any browser or on your phone. The sidebar does not show how much mail each search matches, because that would mean running every search, which costs too many database reads on the free plan. If a category used by a saved search is deleted later, that filter shows as “Deleted category” and the result is empty; click × to remove that filter and the search runs on the remaining ones.

## Do I need attachment storage (R2)?

Without attachment storage, you can still receive and read mail, with the following limitations:

- Attachments show only their file name and size and cannot be downloaded
- Original messages cannot be viewed or downloaded as .eml files
- Images embedded directly in the message body are not displayed
- For very large messages, only the first part of the body may be displayed

R2 is Cloudflare's object storage service. The first 10 GB each month are free, but Cloudflare requires a payment method when you enable it. To enable it:

1. Open the R2 Object Storage page in the Cloudflare dashboard and follow the prompts.
2. Redeploy the app: in the Cloudflare dashboard, go to “Workers & Pages” → the app → “Deployments”, open the “…” menu on the latest build, and click “Retry build”. If you deploy from the command line, run `pnpm run deploy` again.
3. When the deployment finishes, go to “Settings → Storage & cleanup” in the admin console and click “Check again”.

The deployment creates the bucket for original messages and connects it automatically; no manual configuration is needed. Messages received before R2 was enabled have no stored original, so their attachments still cannot be downloaded.

## Is the free plan sufficient?

For personal use, usually yes. The main limits are listed below (see [Cloudflare's pricing page](https://developers.cloudflare.com/workers/platform/pricing/) for authoritative figures):

- **Requests**: the free plan allows 100,000 requests per day, and static assets do not count. New mail is delivered by real-time push rather than repeated refreshes; in testing, 20 open pages used about 1% of the daily allowance.
- **Database**: a free D1 database holds 500 MB, and both message bodies and settings are stored there. “Settings → Storage & cleanup” in the admin console shows usage; you are warned at 80%, and once the database is full, new mail is rejected. With automatic cleanup on (expired trash, unclaimed mail and mail past each category's keep days are deleted), it rarely fills up.
- **Search**: each search looks through only the most recent stretch of mail (2,000 messages by default, adjustable from 100 to 20,000 under “Settings → General → Search”); for older mail, click “Search further back” to check the next stretch. With the default, one search reads at most about 4,000 database rows, while the free D1 plan allows 5 million row reads per day, so a few hundred searches a day are fine; the larger you set the number, the more each search reads.
- **Attachment storage**: R2 is free for the first 10 GB each month, and usage beyond that is billed. You can set a usage limit for this app in the admin console; exceeding it only triggers a warning and never stops storage.
- **Receiving**: Cloudflare Email Routing is free, with a limit of 25 MB per message.

These allowances are shared across the entire Cloudflare account, so usage by other apps in the account counts toward them.

## Can I send mail?

The current version is receive-only; to reply, use your usual mailbox. Sending is on the [roadmap](../../README.en.md#roadmap).

You can also forward mail from a mailbox to your usual mailbox automatically: first add a forwarding address under “Settings → Domains & forwarding” (Cloudflare sends a verification email to it, and it can be used once you click the link), then select it under “Forward to” in that mailbox's settings.

## Where is my data stored?

All data is stored in your own Cloudflare account: mail and settings in the D1 database, attachments and original messages in R2. Data does not pass through any third-party server, and the project's author has no access to it.

A saved Cloudflare token is stored encrypted with your admin password and is never displayed on the page.

## What if someone else set the admin password first?

The app runs in your own Cloudflare account, so you can always regain control: reset the password as described in [How do I reset the admin password?](#how-do-i-reset-the-admin-password)

## What if the GitHub authorization step gets stuck?

One-click deployment asks you to authorize Cloudflare's GitHub app (Cloudflare Workers and Pages). It most often gets stuck in one of two ways.

**If GitHub shows a 404 page after you authorize**, the GitHub account has most likely been restricted by GitHub's automated abuse filters. A restricted account is hidden from the public and cannot authorize apps, and GitHub does not always send a notice. To check, sign out of GitHub (or use a private window) and open your profile page, `https://github.com/<username>`; a 404 means the account is restricted. You can:

- Request reinstatement through GitHub's [appeal and reinstatement form](https://support.github.com/contact/reinstatement) ([policy](https://github.com/github/site-policy/blob/main/Policies/acceptable-use-policies/github-appeal-and-reinstatement.md)). GitHub decides how long it takes.
- Or deploy with another GitHub account in good standing, or a GitLab account.

If your profile page opens normally, uninstall the app and connect again, as described below.

**If clicking to connect takes you straight to the app's settings page on GitHub instead of back to Cloudflare**, the app is already installed on this GitHub account, usually because it was connected to another Cloudflare account earlier. Cloudflare's documentation says [a GitHub account should only point to one Cloudflare account](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/), so the new Cloudflare account cannot connect. You can:

- **Use a different account**, which leaves the other Cloudflare account untouched: deploy with another GitHub account or a GitLab account.
- **Uninstall the app and connect again**:
  1. Open [GitHub's installed apps page](https://github.com/settings/installations) (for an organization, `https://github.com/organizations/<organization>/settings/installations`), find Cloudflare Workers and Pages, click “Configure”, scroll to the bottom, and click “Uninstall”.
  2. Click the deploy button in the README again and authorize in the new Cloudflare account.

  Uninstalling removes Cloudflare's access to every repository in that GitHub account: projects in the other Cloudflare account that were connected through it stop building automatically, while existing deployments keep running. Two Cloudflare accounts generally cannot stay connected to the same GitHub account at the same time.

## How do I upgrade?

See the [Upgrade Guide](upgrade.en.md).

## How do I uninstall?

In the Cloudflare dashboard:

1. Select the domain, and under “Email → Email Routing → Routing rules”, change the “Catch-all address” to another action or disable it; otherwise, incoming mail is bounced because the app no longer exists.
2. Go to “Workers & Pages” → `senvir-mail` → “Settings”, and delete the app.
3. Under “Storage & Databases → D1”, delete the `senvir-mail` database. **All mail is deleted with it**; to keep it, [back up your data](upgrade.en.md#back-up-your-data) first.
4. If you enabled attachment storage, empty and delete the `senvir-mail-files` bucket in R2.
5. Under “My Profile → API Tokens”, delete the token created for SenvirMail (named `senvir-mail` by default); delete unused forwarding destinations under “Destination addresses” in Email Routing.

You can also delete the corresponding GitHub or GitLab repository if you no longer need it.
