<div align="center">

<img src="docs/images/logo.svg" width="88" height="88" alt="SenvirMail">

# SenvirMail

An open-source, self-hosted mailbox for your own domain, built on Cloudflare

[![CI](https://github.com/senvir/senvir-mail/actions/workflows/ci.yml/badge.svg)](https://github.com/senvir/senvir-mail/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Live demo](https://demo.senvir.org) · [Features](#features) · [Getting Started](#getting-started) · [Documentation](#documentation) · [Roadmap](#roadmap) · [Local Development](#local-development)

[简体中文](README.md) | English

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/inbox-dark.en.webp">
  <img src="docs/images/inbox-light.en.webp" alt="Admin console inbox: the mailbox list on the left, the message list in the middle, and a verification code email open on the right, with the code displayed as keycaps">
</picture>

SenvirMail is a self-hosted mailbox for receiving email on your own domain, built on Cloudflare Workers. The application and all of its data live in your own Cloudflare account, and the free plan is sufficient for personal use. Whoever deploys it is the administrator: create mailboxes such as `me@example.com` in the admin console, organize them into categories, or generate a random-prefix address in one click for website sign-ups and verification codes.

> **Live demo**: [demo.senvir.org](https://demo.senvir.org). Unlike a real deployment, it can't send or receive mail, and every change stays in your own browser.

## Features

- **Mailbox categories**: create any number of addresses in the admin console and organize them into categories (built-in Inbox plus your own, each with its own keep days); or generate a random-prefix address in one click, with a prefix of random characters or memorable words in a format you can customize; mailboxes can forward mail to an existing mailbox.
- **Starred**: star mail you want to keep and find it all under Starred in the sidebar.
- **Archive**: archive mail you have read but do not want to delete; it stops taking up space in your inbox and stays one click away under Archived in the sidebar.
- **Snooze**: set a reminder on mail you cannot deal with yet (later today, tomorrow morning, next Monday morning or a time you pick; the usual times can be changed in settings). When the time comes, the mail returns to its original category, moves to the top and is marked unread. Mail that is snoozed is listed under Snoozed in the sidebar.
- **Global search**: press ⌘K (Ctrl+K on Windows and Linux) on any page to search mailboxes and mail, including archived, snoozed and unclaimed mail but not the trash. The search box understands search syntax such as `from:github` and `is:unread`, and words separated by spaces are searched separately, all of them having to appear. The results page can be narrowed by sender, recipient address, subject, words, date, size, attachments, unread, starred and location; each condition shows as a tag you can remove, and every item in the conditions panel is labeled with its syntax. A search can be saved as a “saved search”, opened with one click in the sidebar and found by name in ⌘K; it is stored on the server, so it is there in any browser or on your phone. With a lot of mail, search works back through it in segments, and how many messages one search covers can be set in settings.
- **Verification code detection**: codes are detected automatically and shown separately for one-click copying; verification links get an open button that names the site the link points to.
- **Open API**: with a key, scripts can fetch codes or links, read mail and create addresses (optionally in a category); each key can be limited in permission and in the addresses it can reach.
- **Outlook mailboxes**: connect Outlook personal mailboxes, and new mail from their inbox and junk folder appears in your inbox or a category you choose within seconds, with verification codes detected as usual; read-only, tokens can be imported in bulk, and many accounts are managed in one place. See [Connect Outlook](docs/guide/outlook.en.md).
- **Unknown addresses**: for each domain, choose whether mail to addresses you have not created is bounced or kept as “Unclaimed” for later review.
- **Attachments and original messages**: with Cloudflare R2 enabled, download attachments and view or download original messages (optional).
- **Automatic cleanup**: trash, unclaimed mail and mail past each category's keep days are cleaned up on a schedule, with a warning when the database approaches capacity.
- **Desktop and mobile**: responsive layout, installable to the home screen as a PWA, dark mode, and an English and Chinese interface.
- **Real-time updates**: new mail appears instantly without refreshing.
- **Update notifications and one-click updates**: the admin console tells you when a new version is out; set it up once, and one click on “Update” upgrades the site, database migrations included.

> [!NOTE]
> The current version is receive-only. Sending is on the [Roadmap](#roadmap).

## Getting Started

### Prerequisites

- A Cloudflare account (the free plan is sufficient)
- A domain whose DNS is managed by Cloudflare
- A GitHub or GitLab account (Cloudflare creates a repository under it during deployment, which is later used for upgrades)

### Deployment

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/senvir/senvir-mail)

1. Click the **Deploy to Cloudflare** button above and follow the prompts. The first time you connect GitHub, if you land on a “Select a repository” page after authorizing, click the button above again.
2. Open the URL Cloudflare assigns to the app (`*.workers.dev`).
3. Complete the setup wizard: set the admin password, connect Cloudflare, select domains, and send a test email to confirm that mail is received.

> [!IMPORTANT]
> The first person to open the URL becomes the administrator. Open it and set the password immediately after deployment.

See the [Deployment Guide](docs/guide/deploy.en.md) for step-by-step instructions.

## Documentation

- [Deployment Guide](docs/guide/deploy.en.md): from one-click deployment to your first received email, plus custom domain setup
- [Upgrade Guide](docs/guide/upgrade.en.md): update notifications, three ways to upgrade, rolling back and backing up data
- [Open API](docs/guide/api.en.md): create keys so scripts can fetch codes, read mail and create addresses, with examples and error codes for every endpoint
- [Connect Outlook](docs/guide/outlook.en.md): connecting Outlook mailboxes, bulk import, what to do when an account needs re-authorization, allowing push through Access, and using your own Microsoft app ID when you have many accounts
- [FAQ](docs/guide/faq.en.md): troubleshooting delivery, resetting the password, organizing and finding mail, free plan limits, uninstalling, and more

## Roadmap

The following is planned roughly in order, and the order may change; see [Releases](https://github.com/senvir/senvir-mail/releases) for the version in which each feature ships. Features that are not yet implemented are listed here only; the app does not show entry points for them.

- **Later**:
  - Mail rules and spam handling (block senders, mark as spam); display of sender authentication results (SPF / DKIM / DMARC)
  - Labels (applied mainly by scripts and mail rules)
  - Mailbox management: pinning, a table-based management view; recovery of deleted mailboxes within a grace period; forwarding a mailbox to multiple addresses
  - Mail export and import; more configurable cleanup rules
  - Sending and replying, signatures, templates, auto-reply
  - Multiple users, invitation codes, login history and session management
  - Telegram notifications for new mail
  - Browser push notifications, webhooks, one-off addresses (no separate inbox; mail goes directly to a chosen mailbox), additional themes and custom styling, statistics and logs, display of small inline images without attachment storage, resizable columns and keyboard shortcuts
- **Long term**: mail client access (IMAP / SMTP); fetching mail from other external mailboxes such as Gmail or QQ Mail (Outlook is already supported, see [Connect Outlook](docs/guide/outlook.en.md); for the others, use their automatic forwarding for now, see the [FAQ](docs/guide/faq.en.md#how-do-i-bring-in-mail-from-outlook-gmail-or-qq-mail))

Feature requests and bug reports are welcome via [GitHub Issues](https://github.com/senvir/senvir-mail/issues).

## Local Development

Requires Node.js 22.19 or later and pnpm.

```bash
pnpm install
```

```bash
pnpm db:migrate:local
```

```bash
pnpm dev
```

Run the full check suite (code style, type checking and unit tests) before committing:

```bash
pnpm check
```

To deploy to your own Cloudflare account from the command line, first replace `database_id` in `wrangler.jsonc` with the ID of your own D1 database:

```bash
pnpm run deploy
```

## Tech Stack

- **Platform**: Cloudflare Workers, D1, Durable Objects, Email Routing, R2
- **Backend**: Hono, Drizzle ORM, Zod, postal-mime
- **Frontend**: React, TanStack Router, TanStack Query, Tailwind CSS, Radix UI
- **Tooling**: TypeScript, Vite, Vitest, Biome

## License

Released under the [MIT License](LICENSE).
