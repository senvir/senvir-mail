# Deployment guide

[中文](deploy.md) · English

From clicking the button to receiving your first email takes about 10 minutes.

## Before you start

- A Cloudflare account (the free one is fine)
- A domain already set up on Cloudflare (Cloudflare manages the domain's DNS)
- A GitHub or GitLab account

If this domain currently receives mail through another mail service (a company mailbox, for example), that mailbox will stop receiving mail once you move the domain here. It's best to use a domain that isn't in use.

## 1. Deploy with the button

1. Open the **Deploy to Cloudflare** button in the [README](../../README.en.md) and sign in to Cloudflare when prompted.
2. Connect your GitHub or GitLab. Cloudflare creates a new repository under your account and copies the code into it; pushing to that repository later redeploys automatically (you'll need it for [upgrades](upgrade.en.md)).
3. Keep the default names: the app is called `senvir-mail`, and so is the database. You can change the app's name; if you do, use your name wherever `senvir-mail` appears below.
4. Click “Create and deploy” and wait a minute or two.

If R2 (Cloudflare's file storage) is enabled on your account, the deploy automatically creates the bucket for attachments, `senvir-mail-files`. Deploying works without it too; you just can't download attachments. You can turn it on at any time; see the [FAQ](faq.en.md#should-i-turn-on-attachment-storage-r2).

When the deploy finishes, Cloudflare gives you a URL like `https://senvir-mail.your-subdomain.workers.dev`. You can also find it later in the Cloudflare dashboard under “Workers & Pages” by opening the app.

**The first person to open this URL becomes the admin**, so open it right after deploying.

## 2. First-time setup

Opening the URL takes you straight into first-time setup, 7 steps in all. It's fine to close the page partway through; next time it picks up where you left off.

### 1. Admin password

Set a password of at least 8 characters; you'll use it to sign in to the admin from now on. You are the only admin.

You can turn on two-step verification here too: scan the code with an authenticator app (Google Authenticator, for example), then enter the 6 digits it shows. Leaving it off is fine; you can turn it on later under “Settings → Account & security”.

![First-time setup, step 1: set the admin password](../images/guide-1-password.en.webp)

### 2. Connect Cloudflare

The app sets up receiving for you in Cloudflare, and it needs a Cloudflare token (API token) for that.

1. Click “Create a token in Cloudflare (permissions filled in)”.
2. On the page that opens, set “Zone Resources” to the domains you want to use, then click “Continue” and “Create Token” all the way through.
3. Copy the token it creates, paste it back here, and click “Check token and continue”.

If the page doesn't come with the permissions filled in, add these four by hand:

- Zone → Zone → Read
- Zone → Zone Settings → Edit
- Zone → Email Routing Rules → Edit
- Account → Email Routing Addresses → Edit

“Remember this token” is checked by default: the token is locked with your admin password and saved, and its text is never shown on the page again. When you add a domain or a forwarding address later, you just enter your admin password once. If you uncheck it, the token is thrown away when setup ends.

You don't have to provide a token either: click “Set up by hand, without a token”, then follow the steps on the page to click through the Cloudflare dashboard yourself. See [Set up receiving by hand](#set-up-receiving-by-hand) below.

![First-time setup, step 2: connect Cloudflare](../images/guide-2-key.en.webp)

### 3. Pick domains

Check the domains to receive mail on and pick what each is for:

- **Long-term**: the mailboxes you create in the admin; mail is kept
- **Anonymous**: temporary addresses created in one click on the anonymous page, for signing up on websites and receiving verification codes
- **Both**

You can change the purpose or add domains later under “Settings → Domains & forwarding”.

### 4. Set up receiving

The app does three things in turn: turn on Email Routing, add the DNS records receiving needs, and set up the catch-all rule (mail sent to any address at the domain goes to the app). It usually takes under a minute.

If it doesn't succeed, the page says why and what to do. The common cases:

- **The domain is still used by another mail service** (its DNS has another provider's MX records): delete those MX records on Cloudflare's DNS page first, or Email Routing can't be turned on. Once you delete them, the old mailbox stops receiving mail.
- **Cloudflare asks you to verify an email address you use first**: enter your address, click the confirmation link in that mailbox, then come back and click “I clicked the confirmation link”.
- **Mail for this domain already goes somewhere else** (it's forwarded to another mailbox, or handed to another app, for example): the page asks whether to “Send it to senvir-mail”; you can also skip this domain.

#### Set up receiving by hand

If you didn't provide a token, or automatic setup didn't work, do this in the Cloudflare dashboard, once per domain:

1. Open the Cloudflare dashboard, select the domain, and go to “Email → Email Routing”. The first time, follow the prompts to turn it on; Cloudflare adds the DNS records receiving needs automatically.
2. Open “Routing rules”, find “Catch-all address”, and click “Edit”.
3. Set the action to “Send to a Worker” and the target to `senvir-mail`, then save and enable it.

When you're done, go back to the page and click “I'm done, check again”.

### 5. Anonymous page passphrase

The anonymous page is this site's home page. Set a passphrase and send friends the URL and the passphrase together; they can then create temporary addresses there.

If you don't want it open to others, click “Skip”; then only you, signed in to the admin, can use the anonymous page. You can change the passphrase later under “Settings → Anonymous page”.

### 6. Test email

From your usual mailbox, send any email to the address shown on the page (`setup-check@your-domain`). Usually within a few seconds to a minute, the page shows “Received”, which means receiving is set up.

![First-time setup, step 6: the test email arrived](../images/guide-6-test.en.webp)

If it still hasn't arrived after a few minutes, see [FAQ: What if I don't get the email?](faq.en.md#what-if-i-dont-get-the-email).

### 7. Attachments

If attachment storage was connected during the deploy, this step just says “Attachment storage is already connected. Nothing to do here.” If it wasn't, receiving still works; follow the steps in the [FAQ](faq.en.md#should-i-turn-on-attachment-storage-r2) whenever you want to turn it on.

Click “Finish and open admin” and you're ready to go: in the sidebar, click “New mailbox” to create a long-term mailbox, such as `me@your-domain`.

## 3. Add it to your phone

Open the URL in your phone's browser and add it to your home screen; after that, it opens from the icon like an app:

- iPhone (Safari): tap the Share button at the bottom, then choose Add to Home Screen
- Android (Chrome): open the menu in the top right, then choose Add to Home screen or Install app

## 4. Use your own address (optional)

The default address is on `workers.dev`. To use your own address like `mail.example.com`:

1. Open the Cloudflare dashboard → “Workers & Pages” → open `senvir-mail` → “Settings” → “Domains & Routes” → “Add” → “Custom domain”.
2. Enter the address you want, such as `mail.example.com`, and confirm. The domain must be in the same Cloudflare account; Cloudflare sets up the DNS record and the HTTPS certificate for you, and it usually takes effect within a few minutes.
   - If this address already has a CNAME record, delete it on the DNS page first.
3. Open the new address and sign in again (sign-in state is kept per address).

After the switch:

- The site address and the domain used for receiving mail can be the same domain, and they don't interfere: for example, use `mail.example.com` for the site and receive mail at `you@example.com`.
- The old `workers.dev` address still works and opens the same app with the same data. To turn it off, add `"workers_dev": false` to `wrangler.jsonc` in the repository under your account and push; switching it off only in the dashboard gets undone on the next deploy.
- If the anonymous page has the human check (Turnstile) turned on, add the new address to the widget's “Hostname” list in the Turnstile settings; otherwise creating an address on the new site fails the check.
- Give friends the new anonymous page URL too.
