# Deployment Guide

[简体中文](deploy.md) | English

This guide covers the full process, from one-click deployment to receiving your first email. It takes about 10 minutes.

## Prerequisites

- A Cloudflare account (the free plan is sufficient)
- A domain whose DNS is managed by Cloudflare
- A GitHub or GitLab account

> [!WARNING]
> If the domain currently receives mail through another mail service (a company mailbox, for example), that mailbox stops receiving mail once the domain is connected. Use a domain that is not already used for email.

## 1. One-click deployment

1. Click the **Deploy to Cloudflare** button in the [README](../../README.en.md#deployment) and sign in to Cloudflare when prompted.
2. Connect your GitHub or GitLab account. Cloudflare creates a new repository under it and copies the code into it; every push to that repository triggers a redeployment (this is also how [upgrades](upgrade.en.md) work). The first time, GitHub asks you to authorize Cloudflare's app; if you then land on a page asking you to select a repository, click the deploy button in the README again.
3. Keep the default names: both the app and the database are named `senvir-mail`. You can rename the app; if you do, substitute your name wherever `senvir-mail` appears below. Leave the other options on the page at their defaults.
4. Click “Deploy” at the bottom of the page and wait a minute or two.

If R2 (Cloudflare's object storage) is enabled on your account, the deployment automatically creates the `senvir-mail-files` bucket for attachments. Deployment also succeeds without R2; attachments simply cannot be downloaded. You can enable R2 at any time; see the [FAQ](faq.en.md#do-i-need-attachment-storage-r2).

A repository created on GitHub includes a Dependabot configuration, so GitHub periodically opens dependency update pull requests in it. You don't need to merge them, because dependencies are updated with each new version. To stop receiving them, delete the configuration; see the [Upgrade Guide](upgrade.en.md#turn-off-dependency-update-pull-requests-optional).

When the deployment finishes, Cloudflare assigns the app a URL of the form `https://senvir-mail.<your-subdomain>.workers.dev`. You can also find it later under “Workers & Pages” in the Cloudflare dashboard.

> [!IMPORTANT]
> The first person to open this URL becomes the administrator. Open it immediately after deployment.

## 2. Initial setup

The first visit opens the setup wizard, which has eight steps. Progress is saved as you go: if you close the page, the wizard resumes where you left off.

### 1. Admin password

Set a password of at least 8 characters for signing in to the admin console. There is a single administrator account.

You can also enable two-step verification in this step: scan the QR code with an authenticator app (such as Google Authenticator), then enter the 6-digit code it displays. This is optional and can be enabled later under “Settings → Account & security”.

![Setup wizard, step 1: set the admin password](../images/guide-1-password.en.webp)

### 2. Connect Cloudflare

The app uses a Cloudflare API token to configure mail receiving for you.

1. Click “Create a token in Cloudflare (permissions filled in)”.
2. On the page that opens, the scope defaults to “All Domains”, which works as is; to cover only some domains, choose “Specified Domains” and select them. Then click “Review token” and “Create token”.
3. Copy the generated token, paste it into the setup page, and click “Check token and continue”.

If the permissions are not pre-filled, add these four manually:

- In a policy scoped to “All Domains” or “Specified Domains”: Zone Read, Zone Settings Write, Email Routing Rules Write
- In a policy scoped to “Entire Account”: Email Routing Addresses Write

“Remember this token” is selected by default: the token is encrypted with your admin password before it is stored and is never displayed again. When you later add a domain or a forwarding address, you only need to enter your admin password. If you clear this option, the token is discarded when setup finishes.

If you prefer not to provide a token, click “Set up by hand, without a token” and follow the on-screen instructions in the Cloudflare dashboard. See [Manual configuration](#manual-configuration) below.

![Setup wizard, step 2: connect Cloudflare](../images/guide-2-key.en.webp)

### 3. Pick domains

Select the domains that will receive mail and choose a purpose for each:

- **Long-term**: mailboxes you create in the admin console; mail is retained
- **Anonymous**: temporary addresses generated in one click on the anonymous page, for website sign-ups and verification codes
- **Both**

You can change a domain's purpose or add domains later under “Settings → Domains & forwarding”.

### 4. Set up receiving

The app completes three tasks in order: it enables Email Routing, adds the DNS records required for receiving, and sets the catch-all rule so that mail sent to any address on the domain is delivered to the app. This usually takes less than a minute.

If a task fails, the page explains the cause and how to resolve it. Common cases:

- **The domain is used by another mail service** (its DNS contains another provider's MX records): delete those MX records on Cloudflare's DNS page; Email Routing cannot be enabled until you do. Once they are deleted, the previous mailbox stops receiving mail.
- **Cloudflare requires a verified destination address**: enter an address you use, click the confirmation link sent to it, then return and click “I clicked the confirmation link”.
- **Mail for the domain is already routed elsewhere** (forwarded to another mailbox or handled by another app, for example): the page asks whether to “Send it to SenvirMail”; you can also skip the domain.

#### Manual configuration

If you did not provide a token, or automatic configuration failed, complete these steps in the Cloudflare dashboard once for each domain:

1. Open the Cloudflare dashboard, select the domain, and go to “Email → Email Routing”. On first use, follow the prompts to enable it; Cloudflare adds the required DNS records automatically.
2. Open “Routing rules”, find “Catch-all address”, and click “Edit”.
3. Set the action to “Send to a Worker” and the destination to `senvir-mail`, then save and enable the rule.

When you are finished, return to the setup page and click “I'm done, check again”.

### 5. Anonymous page

The anonymous page is the site's home page. Once you set a passphrase, you can share the URL and the passphrase with others so they can generate temporary addresses there.

To keep the page private, click “Skip”; it is then available only to you while signed in to the admin console. You can change the passphrase at any time under “Settings → Anonymous page”.

### 6. Test email

From any mailbox you use, send an email to the address shown on the page (`setup-check@<your-domain>`). The page usually shows “Received” within a few seconds to a minute, confirming that receiving is configured.

![Setup wizard, step 6: test email received](../images/guide-6-test.en.webp)

If nothing arrives after several minutes, see [FAQ: Why am I not receiving mail?](faq.en.md#why-am-i-not-receiving-mail)

### 7. Attachments

If attachment storage was connected during deployment, this step shows “Attachment storage is already connected. Nothing to do here.” Otherwise, mail receiving is unaffected, and you can enable it later by following the steps in the [FAQ](faq.en.md#do-i-need-attachment-storage-r2).

### 8. Updates

Choose how to upgrade when a new version comes out. You can leave this unset and go straight to the admin console; you can set it up at any time under “Settings → General → Updates”:

- **One-click update in the admin (recommended)**: create a “deploy hook” in Cloudflare and paste its URL here. From then on, when a new version is available, click “Update” in the admin console. The page has a direct link to the right Cloudflare settings page and explains each step.
- **GitHub Action**: when a new version comes out, run “Upgrade SenvirMail” on the Actions tab of your GitHub repository.

For how the two differ and what to watch out for, see the [Upgrade Guide](upgrade.en.md#choose-how-to-upgrade).

Click “Finish and open admin” to start using the app. In the sidebar, click “New mailbox” to create a long-term mailbox such as `me@<your-domain>`.

## 3. Add to home screen

Open the app's URL in your phone's browser and add it to the home screen to launch it from an icon like a native app:

- iPhone (Safari): tap the Share button at the bottom, then choose “Add to Home Screen”
- Android (Chrome): open the menu in the top-right corner, then choose “Add to Home screen” or “Install app”

## 4. Custom domain (optional)

By default, the app is served from a `workers.dev` address. To use a custom domain such as `mail.example.com`:

1. In the Cloudflare dashboard, go to “Workers & Pages” → `senvir-mail` → “Settings” → “Domains & Routes” → “Add” → “Custom domain”.
2. Enter the domain, such as `mail.example.com`, and confirm. The domain must belong to the same Cloudflare account; Cloudflare configures the DNS record and HTTPS certificate automatically, usually within a few minutes.
   - If a CNAME record already exists for that hostname, delete it on the DNS page first.
3. Open the new address and sign in again (sign-in sessions are kept separately for each address).

After switching:

- The app's address and the mail domain can use the same domain without conflict. For example, serve the app at `mail.example.com` while receiving mail at `you@example.com`.
- The original `workers.dev` address remains available and serves the same app and data. To disable it, add `"workers_dev": false` to `wrangler.jsonc` in your repository and push; if you disable it only in the dashboard, the next deployment turns it back on.
- If human verification (Turnstile) is enabled on the anonymous page, add the new address to the widget's “Hostname” list in the Turnstile settings; otherwise, generating an address on the new site fails verification.
- Update any anonymous page URLs you have already shared.
