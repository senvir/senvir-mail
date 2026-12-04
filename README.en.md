# senvir-mail

[中文](README.md) · English

An open-source mailbox for receiving mail on your own domain. It runs entirely in your own Cloudflare account, and the free plan is enough.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/inbox-dark.en.webp">
  <img src="docs/images/inbox-light.en.webp" alt="Admin inbox: the mailbox list on the left, the email list in the middle, and a verification-code email open on the right with the code shown as a row of keycaps">
</picture>

Whoever deploys it is the admin. The admin manages your long-term mailboxes, such as `me@your-domain`; the anonymous page creates a random address in one click to use for signing up on websites and receiving verification codes. Verification codes are picked out separately, ready to copy with one click.

## What it does

- **Long-term mailboxes**: create as many addresses as you like in the admin, browse mail by mailbox, unread or starred, and forward it to a mailbox you already use
- **Temporary addresses**: the anonymous page creates a random address in one click; set a passphrase and you can share it with friends
- **Verification codes and verification links**: codes in emails are detected and shown separately, ready to copy with one click; when a site sends a click-to-verify link, the email offers a button to open it and says which site the link points to
- **Addresses you haven't created**: choose per domain whether to bounce such mail, or keep it as “Unclaimed” first and decide later
- **Attachments and original emails**: turn on Cloudflare R2 to download attachments and view or download the original email (optional)
- **Auto cleanup**: the trash, anonymous mail and old mail are cleaned up on a schedule, and you're warned when the database is nearly full
- **Works well on your phone**: mobile-friendly and can be added to your home screen; dark mode; Chinese and English
- **Live**: new mail appears without a refresh

Version 1 (v0.1) only receives mail; it doesn't send.

<p>
  <img src="docs/images/anon.en.webp" alt="Anonymous page: the temporary address shown as a row of keycaps, with a verification-code email in the inbox below" width="62%">
  &nbsp;
  <img src="docs/images/phone-code.en.webp" alt="A verification-code email open on a phone in dark mode" width="30%">
</p>

## One-click deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/senvir/senvir-mail)

Before you start, you need:

- A Cloudflare account (the free one is fine)
- A domain already set up on Cloudflare (Cloudflare manages the domain's DNS)
- A GitHub or GitLab account (Cloudflare copies the code into a repository under your account, which you'll need for upgrades later)

Roughly three steps: click the button above to deploy → open the URL Cloudflare gives you → follow first-time setup to the end: set a password, connect Cloudflare, pick a domain, and finally send a test email to confirm mail arrives. For each step, see the [deployment guide](docs/guide/deploy.en.md).

**The first person to open that URL becomes the admin**, so open it and set the password right after deploying.

## Docs

- [Deployment guide](docs/guide/deploy.en.md): from clicking the button to receiving your first email, and how to move the app to your own address
- [FAQ](docs/guide/faq.en.md): what to check when mail doesn't arrive, what to do if you forget the password, whether the free plan is enough, how to uninstall
- [Upgrade to a new version](docs/guide/upgrade.en.md)

The feature list and development plan are in [docs/pm/mvp](docs/pm/mvp/readme.md) (in Chinese only).

## Roadmap

What's planned next. Version numbers and order may change. Features that aren't built yet are only listed here; the app doesn't show buttons that do nothing.

- **v0.2**: Telegram notifications for new mail, an open API, a notice when a new version is out with one-click upgrade, easy-to-remember word prefixes for temporary addresses (such as `blue.tiger42`)
- **v0.3**: sending and replying, signatures, templates, auto-reply
- **v0.4**:
  - Organizing mail: archive, folders, labels (mostly applied automatically by scripts and mail rules), remind me later, advanced search
  - Mail rules, spam handling (block a sender, mark as spam), showing sender authentication results (SPF / DKIM / DMARC)
  - Managing mailboxes: groups, pinning, a table-style management page; a deleted mailbox can be restored for a while; forwarding one mailbox to several addresses
  - Exporting and importing mail; more cleanup periods you can set yourself (today only the trash's can be changed); an expiry time for temporary addresses
- **v0.5**: multiple users, invite codes, login history and session management
- **Later**: browser push notifications, webhooks, one-off addresses (no inbox of their own; mail goes straight into a long-term mailbox you choose), more themes and custom styles, stats and logs, a public demo site, showing small images sent with a message even without attachment storage, resizable columns and keyboard shortcuts
- **Long term**: connecting from mail clients (IMAP / SMTP); bringing in mail from external mailboxes such as Gmail or QQ Mail (for now, use those mailboxes' auto-forwarding; see the [FAQ](docs/guide/faq.en.md#how-do-i-move-mail-from-gmail-or-qq-mail))

If what you want isn't listed, or something doesn't work, please [open an issue](https://github.com/senvir/senvir-mail/issues).

## Local development

Needs Node.js 22 or later and pnpm.

```bash
pnpm install
```

```bash
pnpm db:migrate:local
```

```bash
pnpm dev
```

Run the checks before committing (code style, types, tests):

```bash
pnpm check
```

To deploy to your own Cloudflare account from the command line (first replace `database_id` in `wrangler.jsonc` with your own database's):

```bash
pnpm run deploy
```

## Built with

Cloudflare Workers, D1, Durable Objects, Email Routing and R2; the pages use React + Vite + Tailwind, the API uses Hono, and the database uses Drizzle.

## License

[MIT](LICENSE)
