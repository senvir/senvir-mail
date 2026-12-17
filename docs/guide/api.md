# 开放 API

简体中文 | [English](api.en.md)

开放 API 供你自己的脚本使用：不需要登录管理后台，带上密钥就能取验证码或链接、读邮件，或者新建地址。常见用法是自动化注册测试：脚本先新建一个地址，用它在目标网站注册，再取回验证码。

- [创建密钥](#创建密钥)
- [调用方式](#调用方式)
- [取最新的验证码或链接](#取最新的验证码或链接)
- [列出某个地址的邮件](#列出某个地址的邮件)
- [读一封邮件](#读一封邮件)
- [在分类里新建地址](#在分类里新建地址)
- [错误码](#错误码)
- [次数限制](#次数限制)
- [站点放在 Cloudflare Access 后面时](#站点放在-cloudflare-access-后面时)

## 创建密钥

在管理后台打开“设置 → 开放 API”，点击“创建密钥”，填写名称并选择：

- **权限**：“只读”只能取验证码和读邮件；“读 + 新建地址”还能新建地址。
- **范围**：“全部地址”；“只限选定的地址”（最多 100 个）；“只限它自己新建的地址”，适合只用脚本新建的地址做事的场景。不管选哪种范围，密钥都能读它自己新建的地址。

创建和重新生成密钥都需要再输入一次管理员密码。完整密钥只显示一次，请当场复制保存；丢失后只能重新生成，旧密钥随即失效。

## 调用方式

所有接口都在 `https://<你的站点>/api/open/` 下，把密钥放进请求头：

```
Authorization: Bearer smk_…
```

返回的都是 JSON，时间是 ISO 8601 格式的 UTC 时间。这些接口只读取邮件，不会把邮件标为已读。

## 取最新的验证码或链接

```
GET /api/open/latest?address=<地址>&minutes=<分钟数>
```

| 参数 | 说明 |
| --- | --- |
| `address` | 要查的地址，必填 |
| `minutes` | 只看最近多少分钟收到的邮件，可不填，默认 10，最大 1440 |

返回这段时间里最新一封带验证码或验证链接的邮件：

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

没有符合条件的邮件时返回 `{"found": false}`，不算出错。时间按服务器收到邮件的时间计算。

## 列出某个地址的邮件

```
GET /api/open/messages?address=<地址>&before=<翻页游标>
```

新的在前，一页 50 封；回收站里的邮件不列出。`nextBefore` 不为 `null` 时还有下一页，把它原样填进 `before` 参数即可接着翻。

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

## 读一封邮件

```
GET /api/open/messages/<id>
```

`id` 来自邮件列表。返回纯文本正文和附件信息：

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

- `text` 是纯文本正文；只有 HTML 正文的邮件，会转成纯文本。
- `truncated` 为 `true` 表示正文过长，只保存了前一部分。
- `attachments` 只列出文件名和大小（字节），不提供下载；嵌在正文里的图片不算附件。

## 在分类里新建地址

需要权限为“读 + 新建地址”的密钥。

```
POST /api/open/addresses
```

请求体是 JSON，各项都可以不填：

| 字段 | 说明 |
| --- | --- |
| `prefix` | 地址 `@` 前面的部分。不填时按“设置 → 域名与转发 → 新建邮箱”里的地址样式随机生成 |
| `domain` | 用哪个域名（任何已添加的域名都可以）。不填时用设置的默认域名 |
| `category` | 放进哪个分类：分类名（字符串）或分类编号（数字）。不填就放进收件箱 |
| `memo` | 备注，最多 200 字，方便在邮箱管理里找到它 |

```bash
curl -H "Authorization: Bearer smk_…" \
  -d '{"memo": "signup test"}' \
  "https://mail.example.com/api/open/addresses"
```

成功时返回 `201`：

```json
{
  "id": 57,
  "address": "sunny-maple@example.com",
  "memo": "signup test",
  "createdAt": "2026-12-15T09:20:41.000Z"
}
```

新地址可以在邮箱管理里看到和删除；它放进指定的分类（不指定就是收件箱），收到的邮件按所属分类的保留天数清理。脚本新建地址受[每小时新建数](#次数限制)限制。

## 错误码

出错时返回对应的 HTTP 状态码，以及 `{"error": "<错误码>"}`：

| 状态码 | 错误码 | 含义 |
| --- | --- | --- |
| 400 | `invalid_input` | 参数或请求体不合格，例如缺少 `address`、`prefix` 含有不允许的字符、请求体不是 JSON |
| 401 | `invalid_key` | 没带密钥、密钥格式不对，或密钥已被删除、重新生成 |
| 403 | `read_only_key` | 只读密钥调用了新建地址 |
| 404 | `not_found` | 地址或邮件不存在、在回收站里，或不在这把密钥的范围内 |
| 404 | `category_not_found` | 指定的分类不存在 |
| 404 | `domain_not_found` | 指定的域名不存在；没指定时表示还没有添加任何域名 |
| 409 | `prefix_reserved` | 前缀是保留的，例如 `admin`、`postmaster` |
| 409 | `address_taken` | 这个地址正在使用中 |
| 409 | `address_used` | 这个地址以前用过，不再分配 |
| 429 | `rate_limited` | 请求太频繁 |
| 429 | `new_address_limit` | 这一小时新建的地址已达上限 |

范围受限的密钥查询范围外的地址时，返回的是和地址不存在时完全一样的 `404`，无法借此探知有哪些地址。全部地址范围的密钥查询不存在的地址时，取验证码返回 `{"found": false}`，列邮件返回空列表。

## 次数限制

两项限制都可在“设置 → 开放 API → 限制”中调整，每把密钥各自计数：

- **每分钟请求数**：默认 60 次，可设为 1–600。
- **每小时新建地址数**：默认 30 个，可设为 1–1000，按最近一小时内新建的地址计算。

超出时返回 `429`，响应头 `Retry-After` 和返回体中的 `retryAfter` 给出还需等待的秒数。

## 站点放在 Cloudflare Access 后面时

Cloudflare Access 会在请求到达应用之前拦下没有登录 Access 的请求，脚本因此会被挡在外面。可任选一种处理方式：

- **放行开放 API 的路径**：在 Access 中为 `<你的站点>/api/open/` 这一路径单独添加一个应用，策略的操作选 **Bypass**、包含 Everyone。开放 API 自己会校验密钥，放行后其余页面仍受 Access 保护。
- **使用服务令牌（Service Token）**：在 Access 中创建服务令牌，并在站点的 Access 应用里添加一条操作为 **Service Auth** 的策略。脚本请求时除了 `Authorization`，还要带上 `CF-Access-Client-Id` 和 `CF-Access-Client-Secret` 两个请求头。
