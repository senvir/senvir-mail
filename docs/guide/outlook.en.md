# Connect Outlook

[简体中文](outlook.md) | English

Once an Outlook personal mailbox (outlook.com, hotmail.com, live.com and so on) is connected to SenvirMail, the new mail it receives shows up in your SenvirMail inbox or the category you choose, and verification codes are detected as usual. You no longer have to sign in to each Outlook account one by one. You can connect many accounts, or import them in bulk.

- [What it can and cannot do](#what-it-can-and-cannot-do)
- [Connect an account](#connect-an-account)
- [Why the consent page says Thunderbird](#why-the-consent-page-says-thunderbird)
- [Bulk import](#bulk-import)
- [Account status and what to do when something is wrong](#account-status-and-what-to-do-when-something-is-wrong)
- [Push and scheduled checks](#push-and-scheduled-checks)
- [Use your own Microsoft app ID](#use-your-own-microsoft-app-id)
- [Security advice](#security-advice)

## What it can and cannot do

It can:

- Receive new mail for these accounts, from both the inbox and the junk folder, usually within seconds. Mail that came from the junk folder carries a “Junk” tag. In the inbox, categories and search results, these accounts' mail has a small “Outlook” tag next to the sender; when you view just one account, the whole page is its mail, so the “Outlook” tag is left off (the “Junk” tag still shows).
- Handle that mail like any other: verification codes and links are detected, you can star it, search it, and have it cleaned up by each category's keep days, and the open API can fetch the latest code for the address.
- Work without you registering an app with Microsoft or adding a card.

It cannot:

- **Send.** These accounts are read-only: you cannot send or reply from them. Only permission to read mail is requested, so it cannot delete anything in Outlook either.
- **Fetch old mail.** Only mail that arrives after an account is connected is received.
- **Sync back.** Marking mail as read or deleting it in SenvirMail does not change anything in Outlook, and the mail there stays.
- **Forward.** SenvirMail's “Forward to” doesn't apply to this mail. To forward it, set up automatic forwarding in Outlook.
- **Connect work or school accounts.** Only personal Microsoft accounts work.
- **Connect Gmail, QQ Mail and other providers.** Use their automatic forwarding for now; see the [FAQ](faq.en.md#how-do-i-bring-in-mail-from-outlook-gmail-or-qq-mail).

## Connect an account

1. In the admin console, open “Settings → External mailboxes” and click “Add Outlook” at the top right of “Connected mailboxes”.
2. The dialog shows a code and the address `microsoft.com/link`. Click “Open link” and enter the code on the page that opens.
3. Sign in to the Outlook account you want to connect and click “Accept” on the consent page.
4. Back in the dialog, wait a few seconds: it changes to “Connected” by itself, no need to refresh.

You can pick the category the account's mail goes into, which is Inbox by default. The code is valid for 15 minutes; if it expires, click “Get a new code”.

Connecting the same account again counts as re-authorizing it. It doesn't create a second entry.

**When the code doesn't work**: click “Can't use the code? Try another way” in the dialog. Click “Open consent page”, sign in and click “Accept”. Your browser then lands on a page that can't load (the address starts with `https://localhost`). That's normal. Copy the whole address from the address bar and paste it into the dialog within 10 minutes.

## Why the consent page says Thunderbird

SenvirMail uses the public app ID that Thunderbird (Mozilla's mail app) registered with Microsoft, so whoever deploys it doesn't have to register anything with Microsoft. On the consent page you will see:

- The app name “Thunderbird”, marked as verified by Mozilla.
- Four permissions in total: keep access to data you've given it access to, sign you in, view your email address, and read your mail. There is no permission to send or delete mail.

The token you get from authorizing (the key to that account) is encrypted and kept only in your own deployment. Mozilla can't see the token or your mail.

Microsoft then sends the account owner two emails: “New app connected” and “New sign-in”. Both are normal and don't mean the account was hacked. They are usually among the first mail received after the account is connected.

SenvirMail doesn't control Thunderbird's app ID. If Microsoft ever disables it, every account connected through it has to be re-authorized. With many accounts, consider [using your own Microsoft app ID](#use-your-own-microsoft-app-id).

## Bulk import

If you already hold tokens for these accounts (for example accounts bought together with their tokens), you can import them in bulk instead of signing in one by one.

Under “Settings → External mailboxes”, click “Bulk import” and paste the accounts into the box, one per line, in this format:

```
email----password----app ID----token
```

The four parts are separated by four hyphens `----`.

- The format is checked as soon as you paste. Lines with a wrong format are flagged with the line number and the problem (for example a wrong number of parts, an app ID that isn't 8-4-4-4-12 hexadecimal characters, or the same email twice). Those lines are not imported; the rest can still be imported.
- At most 300 lines per import. Split larger lists into batches.
- Pick one category for the whole batch.
- To avoid hitting a big batch of accounts at once, one line is verified per second: 100 lines take a minute or two. You can click “Stop” during the import, and closing the dialog also stops it at the current line.
- Every line gets a result when it finishes: “Added”, “Updated” (the account was already connected, so only its token was updated), “Failed” (with the reason), or “Skipped”.
- **The password isn't saved** and isn't sent to the server: the second part is only a placeholder, so put anything there (just not four hyphens in a row). From then on, the account uses the app ID on its line to refresh its token.

Things to know:

- The seller may still hold a copy of the same token.
- If an account's password changes, its token stops working and the account needs to be re-authorized. To cut off the seller's copy, change the password first, then click “Re-authorize” and sign in yourself.
- Some tokens only carry mail protocol (IMAP) permission and no permission to read mail. Importing such a token shows “Failed” with the reason that it can't read mail; SenvirMail can't use it, so use “Add Outlook” and authorize the account yourself.
- Expired or revoked tokens, and accounts that must verify their identity first, also show “Failed”, with the reason on that line.

**Add new accounts gradually**: don't connect a large batch at once. Start with about 10, let them run for a few days and see whether Microsoft asks any of them to verify again, then add more. The program doesn't enforce this; it's only a recommendation.

## Account status and what to do when something is wrong

Each account in the list has a status:

| Status | Meaning | What to do |
| --- | --- | --- |
| OK | Mail is being received | Nothing |
| Needs re-authorization | Microsoft needs the account to sign in again: the password may have changed, access may have been removed on Microsoft's side, or Microsoft wants to verify the account first | Click “Re-authorize” on that row; see below |
| Paused | You paused receiving | Choose “Resume receiving” in the “⋯” menu when you want it back |
| Error | Microsoft couldn't be reached, or had a problem on its side | It retries by itself and usually needs nothing from you; the row gives the reason |

“Needs re-authorization” alerts you: a red dot appears on the “Settings” icon in the sidebar (hover to see how many accounts), and a number appears next to the “External mailboxes” tab. With many accounts, click “Needs re-authorization” in the summary above the list to show only those; you can also search by address or filter by category. “Error” and “Paused” don't alert.

**Re-authorize**: click “Re-authorize” on the row (when you view just that account in the inbox, the header also has a red key button) and go through the same code sign-in as when connecting, using the same Microsoft account. When it's done, the status returns to normal and the category stays the same. Mail missed while the account was disconnected is picked up however long it was disconnected, as long as Microsoft's sync position for the account is still valid (it carries on from where the last check stopped). Only when that position is no longer valid (Microsoft doesn't recognise it any more), or for an account's very first check, is it limited to the last 24 hours, and anything older isn't picked up.

- If you sign in with a different account, it's added as a new one, and the original stays “Needs re-authorization”.
- If it says Microsoft needs to verify the account, first sign in to that Microsoft account on Microsoft's side and complete the verification, then click “Re-authorize”.

**The “⋯” menu** also has:

- **Check now**: checks right away. It re-validates the authorization first, so an account whose access you removed at Microsoft shows up immediately.
- **Change category**: mail already received moves to the new category with it.
- **Pause receiving / Resume receiving**: mail that arrives while paused isn't fetched; after resuming, mail is fetched from that moment. A paused account stays paused after re-authorization.
- **Delete**: the mail received from this account is deleted with it (the dialog says how many emails, trash included) and can't be recovered. Mail in Outlook isn't affected.

**After deleting, also remove the authorization at Microsoft.** Deleting only makes SenvirMail stop reading the account; the authorization at Microsoft is still there. To disconnect completely, sign in to that Microsoft account, open [Microsoft's app access page](https://account.live.com/consent/Manage), find Thunderbird (or the app you registered yourself, if you use your own app ID), click “Edit” next to it, then choose to remove these permissions (the exact wording is Microsoft's). You can connect the same account again after deleting it.

Select several accounts to change their category, pause, resume or delete them together; after a bulk delete, remove the authorizations at Microsoft the same way.

## Push and scheduled checks

New mail arrives mainly through Microsoft push notifications: as soon as Outlook receives a message, it notifies your site, usually within seconds. Pushes can occasionally get lost, so every account is also checked on a staggered schedule to catch anything missed.

At the top of “Settings → External mailboxes”, under “How mail arrives”, you can see:

- **Push**: shows “Working”, or “Push isn't reaching this site, so scheduled checks are used instead” with the reason. Without push, mail still arrives, but new mail can take up to one check interval.
- **Fallback check interval**: 30 minutes by default; set anything from 10 to 1440 minutes and click Save at the top right. Accounts are never all checked at once; they are staggered across the interval.
- **Last check**: when it ran, how many accounts were checked, how many emails were received and how many failed.

### When the site is behind Cloudflare Access

Microsoft sends its notifications to `https://<your site>/api/open/hooks/outlook`. Access blocks them, so push doesn't arrive (the settings page says why and switches to scheduled checks). Add a bypass rule for that path in Access. It's the same rule the open API uses: add a separate application for `<your site>/api/open/` with a policy whose action is **Bypass**, as described in [Open API](api.en.md#sites-behind-cloudflare-access). If you only want to let push through, the path `<your site>/api/open/hooks/outlook` is enough.

A service token alone doesn't work: Microsoft doesn't send those headers, so push needs Bypass. The address can be opened without signing in, but each notification carries a check string set when the subscription was created, and notifications that don't match are dropped.

### Open the settings page from one fixed address

Which address Microsoft pushes to depends on the address you use when you open “Settings → External mailboxes” (or add, import or re-authorize accounts): the first one is remembered and then kept. So always use the final address (for example your custom domain), rather than `workers.dev` one time and the custom domain another.

Once an address is remembered, it is replaced only when: the remembered one is a local address or isn't HTTPS; push can't be set up for any account at the remembered address; or there are no accounts that get checked (no accounts at all, or all of them paused or needing re-authorization).

There is currently no button to change the push address by hand. If the remembered address stops working (for example you turned off the address the site used before), push stops arriving and the settings page may still say “Working”, but scheduled checks keep receiving mail. To change it, use the last case above: pause all accounts, open “Settings → External mailboxes” from the new address, then resume them. Mail that arrives while paused isn't fetched later, so pick a quiet moment. This workaround is inferred from how the program behaves and **has not been tried on a real site**.

### Local development

When you run SenvirMail on your own machine (`pnpm dev`), Microsoft can't reach your computer, so push doesn't arrive; the settings page says it is running locally, and mail is received through scheduled checks only. To try push locally, give your machine a public HTTPS address with a tunnel tool and open the settings page from that address.

## Use your own Microsoft app ID

By default SenvirMail borrows Thunderbird's app ID, which needs no registration. With only a few accounts, that's enough.

**When it's worth switching**: with many accounts, switch at the start. If Microsoft ever disables Thunderbird's app ID, every account connected through it must be re-authorized one by one, and 100 accounts means 100 sign-ins. An app you registered yourself is under your control only.

Note that the setting only applies to accounts connected or re-authorized from then on; accounts already connected keep the ID they used. So accounts already connected through Thunderbird have to be re-authorized one by one to move over. Imported accounts each carry their own app ID and aren't affected by this setting.

### How to register

Registering is free. The hurdle is that a personal Microsoft account can't register an app directly: you first need an Azure “directory”, so you open a free Azure account first.

1. **Open a free Azure account**: go to [azure.microsoft.com/free](https://azure.microsoft.com/free) and sign up with your Microsoft account. You need a phone number and a credit or debit card that isn't prepaid (used only to verify your identity, with a temporary hold of about 1 USD). Signing in to Azure afterwards requires two-step verification: install Microsoft Authenticator, or use a passkey. According to a Microsoft Q&A thread, people who choose mainland China as their country or region can't open global Azure (no official statement found).
2. **Register the app**: open [entra.microsoft.com](https://entra.microsoft.com) (or the Azure portal), go to “App registrations” and click “New registration”. Pick any name (it appears on the consent page) and choose “Personal Microsoft accounts only” under “Supported account types”.
3. **Add the redirect address**: open the app's “Authentication” page, click “Add a platform”, choose “Mobile and desktop applications”, and enter `https://localhost` as a custom redirect URI. The copy-the-link sign-in needs it.
4. **Turn on “Allow public client flows”**: still on the “Authentication” page, set “Allow public client flows” to “Yes” and save. The code sign-in needs it.
5. **Copy the app ID**: go back to the app's “Overview” and copy the “Application (client) ID”.
6. **Enter it in SenvirMail**: open “Settings → External mailboxes”, expand “Advanced” under “How mail arrives”, turn on “Use my own Microsoft app ID”, paste the ID and click Save at the top right. Accounts you add or re-authorize from then on use your own app.

You don't need to add permissions in advance: you agree to them on the consent page the first time you sign in. No client secret is needed either. To go back to the default, turn the switch off in “Advanced” and save.

**The consent page will say “unverified”.** That's normal: an individual can't get Microsoft's publisher verification (it needs a company account and joining Microsoft's partner program), and it doesn't stop you from agreeing. The app name shown is the one you chose, and the permissions are the same four listed above.

According to a Microsoft Q&A thread, an app you've registered keeps working after the free credit runs out, even if you don't upgrade.

### What has not been tested

These registration steps follow Microsoft's documentation; nobody has walked through them from start to finish with a real Azure account. Two points are **not tested**:

- **Not tested**: whether `https://localhost` can be added under “Mobile and desktop applications”. Whether the portal accepts an `https` localhost address hasn't been tried. If it can't be added, the code sign-in is unaffected; only the copy-the-link fallback won't work.
- **Not tested**: directories created from 1 July 2026 have “Security defaults” turned on, which blocks flows like the code sign-in. Microsoft says it applies to the accounts inside the directory; whether it affects the code sign-in of a personal account hasn't been tried. If connecting really is blocked, open “Properties” of the directory, choose “Manage security defaults”, turn it off and try again. It also protects the sign-in of your Azure account, so only turn it off once you're sure it is the cause.

### When connecting says the app ID has a problem

If Microsoft says there's a problem with the app ID while connecting or re-authorizing, the dialog says which one in plain words:

- Microsoft can't find the app ID: check it for typos. If you didn't enter your own, the default Thunderbird ID may no longer work, so switch to your own.
- “Allow public client flows” isn't turned on: open the app's “Authentication” page in Azure, turn it on and save.
- The account type doesn't support personal Microsoft accounts: change the app's “Supported account types” to one that includes personal accounts, or use a different ID.
- Microsoft rejected the app ID: it may have been disabled. Check it or replace it.

## Security advice

**Turn on two-step verification for the SenvirMail admin console.** Whoever can sign in to the console can read the mail of every connected account, including the verification codes those accounts receive from other sites. With only a password, a leaked password is the same as all of those accounts being exposed. Turn on two-step verification under “Settings → Account & security” and scan the QR code with an authenticator app.

Also:

- A token is the key to a mailbox. Don't send tokens to others or paste them elsewhere.
- When you stop using an account, besides deleting it in SenvirMail, remove its authorization at Microsoft as described above.
