import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { API_KEY_PERMISSIONS, API_KEY_SCOPES } from "../../shared/rules";

/** 全局设置（键值对，值是 JSON 字符串）：管理员密码的哈希、阅读设置等。 */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** 没建过的地址来信时怎么办：拒收，或者收进"未认领"。每个域名都看这一项。 */
export const UNKNOWN_POLICIES = ["reject", "unclaimed"] as const;
export type UnknownPolicy = (typeof UNKNOWN_POLICIES)[number];

export const domains = sqliteTable("domains", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** 小写的域名，比如 example.com */
  name: text("name").notNull().unique(),
  unknownPolicy: text("unknown_policy", { enum: UNKNOWN_POLICIES }).notNull().default("reject"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * 转发目标：长期邮箱可以把来信转发到这里的邮箱。
 * 目标要先在 Cloudflare 那边通过验证邮件（平台规定只能转给验证过的地址），这里记着它验证过没有。
 */
export const forwardTargets = sqliteTable("forward_targets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** 小写的邮箱地址 */
  email: text("email").notNull().unique(),
  /** 在 Cloudflare 那边通过验证的时间；还没验证是 null */
  verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * 邮箱分类：按邮箱划分，每个正式邮箱只属于一个。内置的「收件箱」id 固定为 1（不能改名、不能删）；
 * 其余是自建的，按 position 排序。retentionDays 是信保留多少天，null 表示不自动删。
 */
export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  /** 自建分类的名字；收件箱那一行不用这个名字（界面上按语言显示） */
  name: text("name").notNull(),
  /** 信保留多少天，null = 不删 */
  retentionDays: integer("retention_days"),
  position: integer("position").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * 常用搜索：存下来的一次搜索，侧栏里点一下就打开。terms 是搜索结果页网址里那串条件（JSON，只留认识的项，
 * 日期、大小按网址里的写法）；分类按编号记，分类改名不受影响。按 position 排序，名字可以重复。
 */
export const savedSearches = sqliteTable("saved_searches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  terms: text("terms").notNull(),
  position: integer("position").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * 地址的类型：正式邮箱（属于某个分类）/ 未认领（没建过、但域名设成了"收进未认领"）/
 * 外部邮箱（接进来的 Outlook 号，挂在占位域下，由适配器定时收取，不走 Cloudflare 收信）。
 */
export const ADDRESS_KINDS = ["mailbox", "unclaimed", "external"] as const;
export type AddressKind = (typeof ADDRESS_KINDS)[number];

/** 能收信的地址。正式邮箱、未认领地址都在这一张表里，靠 kind 区分，认领只改 kind 和所属分类。 */
export const addresses = sqliteTable(
  "addresses",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** 小写的完整地址，比如 hello@example.com */
    address: text("address").notNull().unique(),
    domainId: integer("domain_id")
      .notNull()
      .references(() => domains.id),
    kind: text("kind", { enum: ADDRESS_KINDS }).notNull(),
    /** 正式邮箱属于哪个分类；未认领地址是 null */
    categoryId: integer("category_id").references(() => categories.id),
    memo: text("memo").notNull().default(""),
    /** 暂停收信：来信直接拒收，发件人会收到退信 */
    paused: integer("paused", { mode: "boolean" }).notNull().default(false),
    /** 邮箱：来信转发到哪个目标；不转发是 null。目标被移除时自动变回不转发 */
    forwardTargetId: integer("forward_target_id").references(() => forwardTargets.id, { onDelete: "set null" }),
    /** 邮箱：转发后站内还留不留一份。不留的话信只转走、不进收件箱 */
    forwardKeep: integer("forward_keep", { mode: "boolean" }).notNull().default(true),
    /** 脚本用开放 API 密钥建的，记下是哪把；密钥删了就变回 null */
    createdByKey: integer("created_by_key").references(() => apiKeys.id, { onDelete: "set null" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index("addresses_kind_idx").on(t.kind),
    index("addresses_category_idx").on(t.categoryId),
    index("addresses_domain_idx").on(t.domainId),
    // 数"这把密钥最近一小时建了几个"，也用来认"只限它自己新建的"
    index("addresses_created_by_key_idx").on(t.createdByKey, t.createdAt),
  ],
);

/** 用过的地址名单：删掉的地址记在这里，永不再分配，来信一律拒收。 */
export const usedAddresses = sqliteTable("used_addresses", {
  address: text("address").primaryKey(),
  usedAt: integer("used_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** 附件的说明。数据库里只存这些；内容在原始邮件里，开了附件存储才取得到。 */
export interface AttachmentMeta {
  filename: string;
  mimeType: string;
  size: number;
  /** 嵌在正文里的图片（cid:）不算"附件"，列表里不显示回形针 */
  inline: boolean;
  /** 正文里用 cid: 引用它时写的那个名字（不带尖括号）。早期版本收的邮件没有这一项 */
  cid?: string;
}

export const messages = sqliteTable(
  "messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    addressId: integer("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
    /** 收件地址（小写）。地址被删后邮件也没了，这里留一份是为了列表不用每次连表 */
    toAddr: text("to_addr").notNull(),
    fromAddr: text("from_addr").notNull(),
    fromName: text("from_name").notNull().default(""),
    subject: text("subject").notNull().default(""),
    /** 列表里主题后面那一小段摘要 */
    preview: text("preview").notNull().default(""),
    /** 提取到的验证码，没有就是 null */
    code: text("code"),
    /** 认出来的"点击验证 / 登录"链接（只有 http / https），没有就是 null。早期版本收的邮件都没有 */
    link: text("link"),
    /** 纯文本正文；邮件只有 HTML 时是从 HTML 里取出的文字。可能被截断 */
    textBody: text("text_body").notNull().default(""),
    /** HTML 正文，没有就是 null。可能被截断 */
    htmlBody: text("html_body"),
    attachments: text("attachments", { mode: "json" }).$type<AttachmentMeta[]>().notNull().default([]),
    /** 原始邮件的大小（字节） */
    rawSize: integer("raw_size").notNull(),
    /** 原始邮件在附件存储（R2）里的位置；收信时没开附件存储就是 null */
    r2Key: text("r2_key"),
    /** 正文太大、超过数据库单行上限，只存了前一部分 */
    truncated: integer("truncated", { mode: "boolean" }).notNull().default(false),
    isRead: integer("is_read", { mode: "boolean" }).notNull().default(false),
    isStarred: integer("is_starred", { mode: "boolean" }).notNull().default(false),
    receivedAt: integer("received_at", { mode: "timestamp_ms" }).notNull(),
    /** 进回收站的时间；不在回收站时是 null */
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
    /** 归档的时间；没归档是 null。归档的信不在分类和邮箱的列表里、不算未读，只在"已归档"页（和星标页）里出现 */
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    /**
     * 稍后提醒：设了它，邮件先从分类、邮箱的列表里藏起来、不算未读、不被自动清理，只在"稍后提醒"页（和星标页）里出现；
     * 到点由 wakeDue 放回去。没设提醒是 null。
     */
    snoozedUntil: integer("snoozed_until", { mode: "timestamp_ms" }),
    /**
     * 提醒到点放回去的邮件，这里留着它真正的收信时间（那时 receivedAt 被改成了到点的时间，好让它排到最上面）。
     * 从没被提醒唤醒过是 null。
     */
    originalReceivedAt: integer("original_received_at", { mode: "timestamp_ms" }),
    /** 从外部邮箱收进来时，对方那封信的编号（Graph 的不可变 ID），用来去重；普通来信是 null */
    externalId: text("external_id"),
    /** 在 Outlook 里是从垃圾箱收到的；普通来信和没进垃圾箱的是 null */
    fromJunk: integer("from_junk", { mode: "boolean" }),
  },
  (t) => [
    // 单个邮箱的列表：按邮箱取、分"在不在回收站"、按时间倒序
    index("messages_address_idx").on(t.addressId, t.deletedAt, t.receivedAt),
    // 全部邮箱和回收站的列表
    index("messages_time_idx").on(t.deletedAt, t.receivedAt),
    // 未读数：只给"未读、不在回收站、没归档、没在提醒中"的邮件建索引，数的时候只读这条索引，不用扫全表也不用回表。
    // 下面的条件要和 mail/kind.ts 的 unreadActiveMail 一模一样，改一边就要改另一边
    index("messages_unread_active_idx")
      .on(t.addressId)
      .where(sql`${t.isRead} = 0 AND ${t.deletedAt} IS NULL AND ${t.archivedAt} IS NULL AND ${t.snoozedUntil} IS NULL`),
    // 星标页：只给"加了星标、不在回收站"的邮件建索引，按时间倒序翻页不用扫全表
    index("messages_starred_idx").on(t.receivedAt, t.id).where(sql`${t.isStarred} = 1 AND ${t.deletedAt} IS NULL`),
    // 已归档页：只给"归档了、不在回收站"的邮件建索引。新增的列都是空的，建这条索引不用动已有的邮件
    index("messages_archived_idx")
      .on(t.receivedAt, t.id)
      .where(sql`${t.archivedAt} IS NOT NULL AND ${t.deletedAt} IS NULL`),
    // 稍后提醒页和"到点了没"：只给设了提醒的邮件建索引。新增的列都是空的，建这条索引不用动已有的邮件
    index("messages_snoozed_idx").on(t.snoozedUntil, t.id).where(sql`${t.snoozedUntil} IS NOT NULL`),
    // 存储页"每个邮箱占了多少"：只读这条索引就能算出来，不用把每封邮件的正文翻一遍
    index("messages_size_idx").on(t.addressId, t.rawSize, t.r2Key),
    // 外部邮箱去重：同一封外来的信只收一份（推送和检查同时拿到也一样）。只给有外部编号的行建索引
    uniqueIndex("messages_external_id_idx").on(t.externalId).where(sql`${t.externalId} IS NOT NULL`),
  ],
);

/**
 * 等着从附件存储（R2）里删掉的原始邮件。
 * 邮件不管是怎么没的（彻底删除、清空回收站、删邮箱时连带删掉、自动清理），数据库里的触发器都会把它的原文位置记到这里
 * （触发器写在迁移 0004 里，Drizzle 的表定义表达不了）；之后由 sweepRawOrphans 去 R2 删文件，删成了才从这里划掉。
 */
export const rawOrphans = sqliteTable("raw_orphans", {
  key: text("key").primaryKey(),
});

/** 管理员的登录会话。库里只存令牌的 SHA-256，拿到数据库也冒充不了。 */
export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

/** 开放 API 的密钥：给管理员自己的脚本用。库里只存完整密钥的 SHA-256，拿到数据库也冒充不了。 */
export const apiKeys = sqliteTable("api_keys", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  /** 完整密钥的开头几位（smk_ 加 4 位），列表里用来辨认是哪一把 */
  prefix: text("prefix").notNull(),
  hash: text("hash").notNull().unique(),
  permission: text("permission", { enum: API_KEY_PERMISSIONS }).notNull(),
  scope: text("scope", { enum: API_KEY_SCOPES }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  /** 最近一次用它请求的时间（隔一分钟以上才更新一次）；从没用过是 null */
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
});

/** 范围不是"全部地址"的密钥能碰哪些地址。密钥或地址删了，这里跟着删 */
export const apiKeyAddresses = sqliteTable(
  "api_key_addresses",
  {
    keyId: integer("key_id")
      .notNull()
      .references(() => apiKeys.id, { onDelete: "cascade" }),
    addressId: integer("address_id")
      .notNull()
      .references(() => addresses.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.keyId, t.addressId] }), index("api_key_addresses_address_idx").on(t.addressId)],
);

/** 外部邮箱的邮箱类型：现在只有 Outlook；以后加 Gmail、QQ 这些只加适配器 */
export const EXTERNAL_PROVIDERS = ["outlook"] as const;
export type ExternalProvider = (typeof EXTERNAL_PROVIDERS)[number];

/**
 * 外部邮箱的状态：正常 / 需要重新授权 / 已暂停 / 出错。
 * 只有"需要重新授权"要提醒；"出错"会自己重试，不提醒。
 */
export const EXTERNAL_STATUSES = ["ok", "reauth", "paused", "error"] as const;
export type ExternalStatus = (typeof EXTERNAL_STATUSES)[number];

/**
 * 接进来的外部邮箱（现在只有 Outlook）。对应的地址在 addresses 里也占一行（kind = external），挂在占位域下：
 * 这样分类、未读数、开放 API 取验证码、保留天数、删除时级联删信都能直接用。
 * 令牌只存加密后的密文，钥匙在 ExternalHub 自己的存储里（数据库被导出也拿不到令牌）。
 */
export const externalAccounts = sqliteTable(
  "external_accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** 对应的地址（一对一）：addresses 里 kind = external 的那一行 */
    addressId: integer("address_id")
      .notNull()
      .unique()
      .references(() => addresses.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: EXTERNAL_PROVIDERS }).notNull(),
    /** 微软账号 ID（id_token 里的 oid）：同一个邮箱有别名时靠它认出是同一个号；导入的号没有是 null */
    accountId: text("account_id"),
    /** 接入时用的微软应用编号（默认借 Thunderbird 的） */
    clientId: text("client_id").notNull(),
    /** 令牌（访问令牌、刷新令牌和到期时间）加密后的密文 */
    tokenCipher: text("token_cipher").notNull(),
    /** 收件箱、垃圾箱各自的增量同步位置（Graph 的 deltaLink）；还没同步过是 null */
    inboxDelta: text("inbox_delta"),
    junkDelta: text("junk_delta"),
    status: text("status", { enum: EXTERNAL_STATUSES }).notNull().default("ok"),
    /** 状态不是正常时的原因代码（界面按语言翻成白话）；正常是 null */
    statusReason: text("status_reason"),
    /** 最近一次收进新信的时间（用 Outlook 收到那封信的时间）；还没收到过是 null */
    lastMailAt: integer("last_mail_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    /** 下次兜底检查的时间；null 表示马上就该查（刚接入，或者升级前接入的号） */
    nextCheckAt: integer("next_check_at", { mode: "timestamp_ms" }),
    /** 微软那边的新信订阅（推送）：订阅编号、clientState 的哈希（原文只在建订阅时发给微软，不存）、到期时间 */
    subscriptionId: text("subscription_id"),
    subscriptionSecret: text("subscription_secret"),
    subscriptionExpiresAt: integer("subscription_expires_at", { mode: "timestamp_ms" }),
    /** 建订阅时用的站点地址（取自管理员的请求）；变了就要删掉重建 */
    pushOrigin: text("push_origin"),
    /** 收不到推送的原因代码（local / not_https / access / unreachable / failed）；推送正常或还没试过是 null */
    pushReason: text("push_reason"),
    /** 上一次尝试建订阅的时间：失败后隔一阵再试 */
    pushTriedAt: integer("push_tried_at", { mode: "timestamp_ms" }),
    /** 微软说请求太多（429、503）时要等到什么时候：到这个时间之前，闹钟、通知、立即检查都不碰这个号 */
    backoffUntil: integer("backoff_until", { mode: "timestamp_ms" }),
    /** 从什么时候起收信：恢复收信（暂停期间的信不补）、增量位置失效后从现在起收时更新；null 表示从接入时间起 */
    sinceAt: integer("since_at", { mode: "timestamp_ms" }),
    /** 上一次把收件箱和垃圾箱都查完（没有因为额度中断）并存下增量位置的时间：某个文件夹的增量位置失效时，从这里往前一点重新收 */
    syncedAt: integer("synced_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("external_accounts_account_id_idx").on(t.accountId),
    index("external_accounts_subscription_idx").on(t.subscriptionId),
    index("external_accounts_next_check_idx").on(t.nextCheckAt),
  ],
);

/** 登录失败的计数（按 IP），用来限制连续输错密码。 */
export const loginThrottle = sqliteTable("login_throttle", {
  ip: text("ip").primaryKey(),
  fails: integer("fails").notNull().default(0),
  windowStart: integer("window_start", { mode: "timestamp_ms" }).notNull(),
  lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
});
