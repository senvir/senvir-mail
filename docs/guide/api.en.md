# Open API

[简体中文](api.md) | English

The open API is for your own scripts: with a key, and without signing in to the admin console, they can fetch codes or links, read mail, or create anonymous addresses. A typical use is automated sign-up testing: the script creates an address, signs up on the target site with it, then fetches the verification code.

- [Creating a key](#creating-a-key)
- [Making requests](#making-requests)
- [Latest code or link](#latest-code-or-link)
- [Listing an address's mail](#listing-an-addresss-mail)
- [Reading one message](#reading-one-message)
- [Creating an anonymous address](#creating-an-anonymous-address)
- [Error codes](#error-codes)
- [Rate limits](#rate-limits)
- [Sites behind Cloudflare Access](#sites-behind-cloudflare-access)

## Creating a key

In the admin console, open “Settings → Open API”, click “Create key”, enter a name and choose:

- **Permission**: “Read only” can fetch codes and read mail; “Read + create anonymous addresses” can also create addresses.
- **Scope**: “All addresses”; “Selected addresses only” (up to 100); or “Only addresses it creates”, for scripts that only work with addresses they create themselves. Whatever the scope, a key can always read the addresses it created.

Creating or regenerating a key asks for the admin password again. The full key is shown only once, so copy it right away. If you lose it, regenerate it; the old key stops working immediately.

## Making requests

All endpoints live under `https://<your site>/api/open/`. Put the key in the request header:

```
Authorization: Bearer smk_…
```

Responses are JSON, and times are UTC in ISO 8601 format. These endpoints only read mail; they never mark it as read.

## Latest code or link

```
GET /api/open/latest?address=<address>&minutes=<minutes>
```

| Parameter | Description |
| --- | --- |
| `address` | The address to check. Required |
| `minutes` | Only look at mail received in the last this many minutes. Optional, defaults to 10, at most 1440 |

Returns the newest message in that time with a verification code or link:

```bash
curl -H "Authorization: Bearer smk_…" \
  "https://mail.example.com/api/open/latest?address=hello@example.com&minutes=10"
```

```json
{
  "found": true,
  "code": "483920",
  "link": null,
  "from": "no-reply@service.example",
  "subject": "Your login code",
  "receivedAt": "2026-12-15T09:21:07.000Z"
}
```

If no such message arrived, you get `{"found": false}`; this is not an error. Times are when the server received the mail.

## Listing an address's mail

```
GET /api/open/messages?address=<address>&before=<page cursor>
```

Newest first, 50 per page; mail in the trash isn't listed. When `nextBefore` isn't `null` there is another page: pass it unchanged as the `before` parameter.

```bash
curl -H "Authorization: Bearer smk_…" \
  "https://mail.example.com/api/open/messages?address=hello@example.com"
```

```json
{
  "items": [
    {
      "id": 128,
      "from": "no-reply@service.example",
      "fromName": "Service",
      "subject": "Your login code",
      "preview": "Your code is 483920. It expires in 10 minutes.",
      "code": "483920",
      "link": null,
      "attachmentCount": 0,
      "receivedAt": "2026-12-15T09:21:07.000Z"
    }
  ],
  "nextBefore": null
}
```

## Reading one message

```
GET /api/open/messages/<id>
```

The `id` comes from the mail list. Returns the plain-text body and attachment details:

```json
{
  "id": 128,
  "to": "hello@example.com",
  "from": "no-reply@service.example",
  "fromName": "Service",
  "subject": "Your login code",
  "receivedAt": "2026-12-15T09:21:07.000Z",
  "text": "Your code is 483920. It expires in 10 minutes.",
  "truncated": false,
  "code": "483920",
  "link": null,
  "attachments": [{ "filename": "invoice.pdf", "size": 48213 }]
}
```

- `text` is the plain-text body; for HTML-only mail it is converted to plain text.
- `truncated` is `true` when the body was too long and only the first part was stored.
- `attachments` lists file names and sizes (in bytes) only; there is no download. Images embedded in the body don't count as attachments.

## Creating an anonymous address

Needs a key with “Read + create anonymous addresses”.

```
POST /api/open/addresses
```

The body is JSON, and every field is optional:

| Field | Description |
| --- | --- |
| `prefix` | The part before the `@`. If left out, a random one is generated in the address format set under “Settings → Anonymous page” |
| `domain` | The domain to use; it must be one available for anonymous addresses. If left out, the default anonymous domain is used |
| `memo` | A note of up to 200 characters, to help you find the address in the anonymous address pool |

```bash
curl -H "Authorization: Bearer smk_…" \
  -d '{"memo": "signup test"}' \
  "https://mail.example.com/api/open/addresses"
```

On success it returns `201`:

```json
{
  "id": 57,
  "address": "sunny-maple@example.com",
  "memo": "signup test",
  "createdAt": "2026-12-15T09:20:41.000Z"
}
```

The new address belongs to the admin and can be seen and deleted in the anonymous address pool. Its mail is cleaned up like that of other anonymous addresses, following the anonymous mail rule under “Settings → Storage & cleanup”. Creating addresses through the API needs no human verification and isn't subject to the anonymous page's per-IP limit; the [hourly limit for new addresses](#rate-limits) applies instead.

## Error codes

Errors come with the matching HTTP status and `{"error": "<code>"}`:

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_input` | A parameter or the body is invalid, e.g. `address` is missing, `prefix` has characters that aren't allowed, or the body isn't JSON |
| 401 | `invalid_key` | No key, a malformed key, or a key that was deleted or regenerated |
| 403 | `read_only_key` | A read-only key tried to create an address |
| 404 | `not_found` | The address or message doesn't exist, is in the trash, or is outside this key's scope |
| 404 | `domain_not_found` | The given domain doesn't exist or can't be used for anonymous addresses; without a domain, no domain is available for anonymous addresses yet |
| 409 | `prefix_reserved` | The prefix is reserved, such as `admin` or `postmaster` |
| 409 | `address_taken` | The address is in use |
| 409 | `address_used` | The address was used before and is never handed out again |
| 429 | `rate_limited` | Too many requests |
| 429 | `new_address_limit` | The key has created as many addresses as allowed this hour |

When a key with a limited scope asks about an address outside its scope, it gets exactly the same `404` as for an address that doesn't exist, so it can't find out which addresses exist. For a key with all addresses in scope, an address that doesn't exist gives `{"found": false}` from the latest endpoint and an empty list from the mail list.

## Rate limits

Both limits can be changed under “Settings → Open API → Limits”, and each key is counted on its own:

- **Requests per minute**: 60 by default, 1–600.
- **New addresses per hour**: 30 by default, 1–1000, counting the addresses created in the last hour.

Beyond a limit the API returns `429`; the `Retry-After` header and the `retryAfter` field give the number of seconds to wait.

## Sites behind Cloudflare Access

Cloudflare Access stops requests that haven't signed in to Access before they reach the app, so scripts get blocked. Pick one of these:

- **Let the open API path through**: in Access, add a separate application for the path `<your site>/api/open/` with a policy whose action is **Bypass** and that includes Everyone. The open API checks its own keys, and the rest of the site stays behind Access.
- **Use a service token**: create a service token in Access and add a policy with the action **Service Auth** to the site's Access application. Besides `Authorization`, the script then sends the `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers.
