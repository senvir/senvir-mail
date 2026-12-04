# FAQ

[中文](faq.md) · English

- [What if I don't get the email?](#what-if-i-dont-get-the-email)
- [I forgot my password, or lost two-step verification](#i-forgot-my-password-or-lost-two-step-verification)
- [How do I move mail from Gmail or QQ Mail?](#how-do-i-move-mail-from-gmail-or-qq-mail)
- [Should I turn on attachment storage (R2)?](#should-i-turn-on-attachment-storage-r2)
- [Is the free plan enough?](#is-the-free-plan-enough)
- [Can I send or reply to mail?](#can-i-send-or-reply-to-mail)
- [Where is my data?](#where-is-my-data)
- [What if someone else set the admin password first?](#what-if-someone-else-set-the-admin-password-first)
- [How do I upgrade?](#how-do-i-upgrade)
- [How do I uninstall?](#how-do-i-uninstall)

## What if I don't get the email?

First check whether the sending mailbox got a bounce; the bounce message says why.

**If there is a bounce**, common reasons:

- **The address was never created**: mail to an address you haven't created is bounced by default. Create that mailbox in the admin; or under “Settings → Domains & forwarding”, change the domain's “Unknown addresses” setting to “Keep as unclaimed”. For a domain used only for anonymous mail, addresses that were never created are always bounced.
- **The mailbox is paused**: turn off “Pause receiving” in the mailbox settings.
- **The email is too large**: Cloudflare Email Routing accepts at most 25 MB per email; anything larger is bounced.
- **The database is full**: once it's full, new mail is rejected, and the admin shows a prominent warning. Under “Settings → Storage & cleanup”, see which mailboxes take up the most space, delete some mail, or turn on auto cleanup.

**If there is no bounce and no email**:

1. In the Cloudflare dashboard, select the domain and open “Email → Email Routing”. It must be on; the “Catch-all address” under “Routing rules” must be “Send to a Worker” with `senvir-mail` as the target, and must be enabled.
2. The Email Routing overview page has an Activity log that shows whether each incoming email was handed to the app, rejected, or failed.
3. If the page says there's a problem with the DNS records, fix it as instructed. The most common cause is MX records left over from the previous mail service.
4. Some senders take a few minutes to send; wait a little and check again.

## I forgot my password, or lost two-step verification

You need to be able to sign in to the Cloudflare account the app is deployed on. Mailboxes, mail and other settings are not affected.

1. Open the Cloudflare dashboard, go to “Workers & Pages”, open the app (named `senvir-mail` by default), then go to “Settings → Variables and Secrets”.
2. Add a variable of type “Secret”: set the name to `RESET_ADMIN` and the value to a string you make up that others can't guess (at least 8 characters), then click “Deploy”.
3. Go back to the sign-in page and reload it, click “Forgot the password?” (“Forgot the password or lost your authenticator?” if two-step verification is on), enter the same string and a new password, and click “Reset and sign in”.

After the reset, two-step verification is turned off and the saved Cloudflare token is deleted (it was locked with the old password, so save a new one if you need it). Each value works once; to reset again later, change `RESET_ADMIN` to a different string.

<details>
<summary>If none of that works: edit the database directly</summary>

In the Cloudflare dashboard, open “Storage & Databases → D1”, open the app's database, and run this in the “Console”:

```sql
DELETE FROM settings WHERE key IN ('admin.password', 'admin.totp', 'cf.key', 'cf.sealKey');
DELETE FROM sessions;
DELETE FROM login_throttle;
```

After that, **the first person to open the site can set a new password**, so open the site right away and set the password.

</details>

## How do I move mail from Gmail or QQ Mail?

senvir-mail can't sign in to other mailboxes and pull mail. Instead, set up automatic forwarding in the old mailbox, forwarding to a long-term mailbox you created in senvir-mail; new mail then shows up in the admin in real time.

First create the mailbox that will receive the mail in the admin, such as `me@your-domain`.

**Gmail** (open the web version on a computer):

1. Click the Settings gear in the top right → “See all settings” → “Forwarding and POP/IMAP”.
2. In the “Forwarding” section, click “Add a forwarding address”, enter `me@your-domain`, and click “Next” → “Proceed” → “OK”.
3. Gmail sends a verification email to that address. Open it in the senvir-mail admin and click the verification link in it.
4. Go back to Gmail's settings page and reload it. In the “Forwarding” section, choose “Forward a copy of incoming mail to” this address, pick what should happen to Gmail's copy (keeping it in the inbox is recommended), then click “Save Changes” at the bottom of the page.

**QQ Mail and other providers**: the same idea. In the web settings, find the automatic forwarding or mail forwarding option and enter `me@your-domain`. If verification is needed, the verification email shows up in the senvir-mail admin too.

Limits of this approach: only mail received after you set it up is forwarded, not older mail; and you can't reply as the original mailbox.

## Should I turn on attachment storage (R2)?

You can receive and read mail as usual without it; the only differences are:

- Attachments show only their file name and size, and can't be downloaded
- You can't view the original email or download .eml files
- Images pasted directly into the body by the sender don't show
- For very large emails, only the first part of the body may be shown

R2 is Cloudflare's file storage. The first 10 GB each month are free, but Cloudflare asks you to add a payment method when you turn it on. To turn it on:

1. Open the R2 Object Storage page in the Cloudflare dashboard and follow the prompts to turn it on.
2. Deploy the app again: Cloudflare dashboard → “Workers & Pages” → open the app → under “Deployments”, click “Retry build” on the latest build. If you deploy from the command line, run `pnpm run deploy` again.
3. When the deploy finishes, go back to the admin under “Settings → Storage & cleanup” and click “Check again”.

The deploy creates the bucket for original emails and connects it automatically; there's nothing to configure by hand. Emails that arrived before you turned it on have no saved original, so their attachments still can't be downloaded.

## Is the free plan enough?

For personal use, usually yes. The main items (see [Cloudflare's pricing page](https://developers.cloudflare.com/workers/platform/pricing/) for the authoritative numbers):

- **Requests**: the free plan allows 100,000 a day. Static files on the page don't count; new mail arrives by live push rather than repeated refreshes. In testing, 20 open pages used about 1% of the daily allowance.
- **Database**: a free D1 database is 500 MB, and mail bodies and settings both live there. In the admin, “Settings → Storage & cleanup” shows usage; you're warned at 80%, and once it's full new mail is rejected. With auto cleanup on (trash, anonymous mail and unclaimed mail are deleted when they expire), it usually doesn't fill up.
- **Attachment storage**: R2 is free for the first 10 GB each month; anything over that is billed by usage. In the admin you can set how much this app may use; going over only shows a reminder and never stops saving.
- **Receiving**: Cloudflare Email Routing is free, with a 25 MB limit per email.

These allowances are shared across the whole Cloudflare account; if other apps run in the account, they count too.

## Can I send or reply to mail?

For now it only receives mail. To reply, use your usual mailbox.

You can also have a long-term mailbox forward incoming mail to your usual mailbox automatically: first add a forwarding address under “Settings → Domains & forwarding” (Cloudflare sends it a verification email; it works only after you click the link in it), then choose “Forward to” it in that mailbox's settings.

## Where is my data?

All of it is in your own Cloudflare account: mail and settings in the D1 database, attachments and original emails in R2. It doesn't pass through any other server, and the author can't see it either.

A remembered Cloudflare token is stored locked with your admin password and never shown on the page.

## What if someone else set the admin password first?

The app runs in your Cloudflare account, so you can always take it back: reset it using the method above in [I forgot my password](#i-forgot-my-password-or-lost-two-step-verification).

## How do I upgrade?

See [Upgrade to a new version](upgrade.en.md).

## How do I uninstall?

In the Cloudflare dashboard:

1. Select the domain, and under “Email → Email Routing → Routing rules”, change the “Catch-all address” to another action or disable it; otherwise incoming mail is bounced because the app can't be found.
2. Go to “Workers & Pages” → open `senvir-mail` → “Settings”, and delete the app.
3. Under “Storage & Databases → D1”, delete the `senvir-mail` database. **All mail is deleted with it**; export it first if you want to keep it.
4. If you turned on attachment storage, empty and delete the `senvir-mail-files` bucket in R2.
5. Under “My Profile → API Tokens”, delete the token created for senvir-mail; delete unused forwarding destinations under “Destination addresses” in Email Routing.

If you don't need the repository on GitHub or GitLab, you can delete it too.
