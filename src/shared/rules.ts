/**
 * 前后端共用的输入规则。后端拿它们做真正的校验，页面拿它们在提交前先拦一道，
 * 两边用同一份，就不会出现"页面放行了、后端却拒绝"或者反过来的情况。
 * 这个文件不能引用前端或后端各自的东西（两边都要打包它）。
 */

/** 管理员密码至少几位 */
export const PASSWORD_MIN = 8;

/** 重置密码时，在 Cloudflare 后台填的那串字（RESET_ADMIN 的值）至少几位。再短的不认 */
export const RESET_CODE_MIN = 8;

/** 地址 @ 前面的部分：字母、数字、点、短横线、下划线；不能以符号开头或结尾，不能有连续的点，最长 64 位 */
export const LOCAL_PART = /^(?!.*\.\.)[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

/** 只收 ASCII 写法的域名（中文域名要填它的 xn-- 形式），和 Cloudflare 后台显示的一致；至少两段 */
export const DOMAIN_NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/** 邮箱备注最长多少字 */
export const MEMO_MAX = 200;

/**
 * 匿名页不让用的前缀。这些地址是给域名的管理者留的：
 * 签发网站证书的机构会往 admin@、postmaster@ 这类地址发确认信，谁收得到谁就能给这个域名申请证书。
 */
export const RESERVED_LOCAL_PARTS: ReadonlySet<string> = new Set([
  "admin",
  "administrator",
  "hostmaster",
  "postmaster",
  "webmaster",
  "root",
  "abuse",
  "security",
  "mailer-daemon",
  "noreply",
  "no-reply",
  "ssladmin",
  "ssl-admin",
  "ssladministrator",
  "sslwebmaster",
]);

/** 匿名页随机前缀的长度：可设范围和默认值 */
export const ANON_PREFIX_LENGTH = { min: 6, max: 20, fallback: 8 } as const;

/** 匿名页每个 IP 每小时最多生成几个地址：可设范围和默认值 */
export const ANON_HOURLY_LIMIT = { min: 1, max: 1000, fallback: 10 } as const;

/** 匿名页生成地址的样式：random 是随机字符，words 是易记单词（按下面的格式拼） */
export const ANON_STYLES = ["random", "words"] as const;
export type AnonStyle = (typeof ANON_STYLES)[number];

/**
 * 易记单词样式的地址格式。{word} 是一个单词，{num} 是一位数字，{rand} 是一个随机字母或数字，
 * 其余只能写小写字母、数字和 . - _ 。内置这几种，设置页里点一下就用；第一个是默认格式。
 */
export const WORD_FORMATS = [
  "{word}-{word}-{num}{num}",
  "{word}{word}{num}{num}",
  "{word}.{word}",
  "{word}-{num}{num}{num}{num}",
] as const;
export const DEFAULT_WORD_FORMAT = WORD_FORMATS[0];

/** 地址格式最多写多少个字符 */
export const WORD_FORMAT_MAX = 100;

/** 一种格式能拼出的地址少于这么多种，设置页就提醒"容易重名"（只提醒，不拦着保存） */
export const WORD_COMBINATIONS_WARN = 10_000;

/** 匿名页访问口令最长多少字 */
export const PASSPHRASE_MAX = 100;

/** 设备钥匙：浏览器自己生成的一串随机字符（22 个以上的字母、数字、短横线、下划线） */
export const ANON_KEY = /^[A-Za-z0-9_-]{22,64}$/;

/** 一台设备最多带几把钥匙（自己的一把，加上从找回链接带进来的） */
export const ANON_KEYS_MAX = 8;

/** 从一串候选里挑出格式对的设备钥匙，去重，最多留 ANON_KEYS_MAX 把（排在前面的优先） */
export const cleanAnonKeys = (list: readonly unknown[]): string[] =>
  [...new Set(list.filter((key): key is string => typeof key === "string" && ANON_KEY.test(key)))].slice(
    0,
    ANON_KEYS_MAX,
  );

/** 首次引导一共几步 */
export const SETUP_STEPS = 8;

/** 定时任务多久向上游问一次有没有新版本。距上次问成功不到这么久就不问；问失败了不算，下一轮（每小时）接着问 */
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** 点了"更新"之后等多久：到时候还没升到新版本，页面就说"没成功"，让用户重试或取消。构建一般几分钟，免费套餐排队时更久 */
export const UPDATE_TIMEOUT_MS = 30 * 60 * 1000;

/** Cloudflare "部署钩子"的网址。只认 Cloudflare 官方的这个格式：别的网址不存，更不会去请求它 */
export const DEPLOY_HOOK =
  /^https:\/\/api\.cloudflare\.com\/client\/v4\/workers\/builds\/deploy_hooks\/[A-Za-z0-9_-]{8,128}$/;

/** 引导里"测试收信"用的专用地址前缀：发到 setup-check@你的域名 的信只用来确认收信通了，不进收件箱 */
export const SETUP_CHECK_LOCAL = "setup-check";

/** 两步验证码：6 位数字 */
export const TOTP_CODE = /^\d{6}$/;

/** Cloudflare 密钥（API token）：一串不带空白的字符。只粗查格式，能不能用要去 Cloudflare 问 */
export const CF_TOKEN = /^[A-Za-z0-9_-]{20,200}$/;

/** Cloudflare 里一个域名的编号：32 位十六进制 */
export const CF_ZONE_ID = /^[0-9a-f]{32}$/;

/** 存储用到多少算"快满了"（提醒），多少算"写满了"（拒收新邮件）。写满留一点余量，免得最后一封写到一半失败 */
export const STORAGE_WARN_RATIO = 0.8;
export const STORAGE_FULL_RATIO = 0.98;
export type StorageLevel = "ok" | "warn" | "full";

/** 用了百分之几（0–100，封顶 100）。数据库和附件存储的用量条都用它，取整的办法只此一份 */
export const percentOf = (used: number, limit: number) => Math.min(100, Math.round((used / limit) * 100));

/** 回收站里的邮件放满几天后清空：可设范围和默认值 */
export const TRASH_DAYS = { min: 1, max: 365, fallback: 30 } as const;

/**
 * 附件存储给这个程序用多少 GB：可设范围和默认值。默认就是 R2 每月免费的量；
 * 这个免费量是整个 Cloudflare 账号共用的，别的程序也在用时可以调小。只用来显示和提醒，超过了不会停。
 */
export const FILES_LIMIT_GB = { min: 1, max: 1000, fallback: 10 } as const;

/**
 * 自动清理的四条规则，和各自满多少天才删（回收站的天数可以在设置里改，这里是默认值；另外三条第一版固定）：
 * - trash：回收站里的邮件，从进回收站那天算；
 * - anon / unclaimed：匿名地址、未认领地址的邮件，从收到那天算；
 * - longRead：长期邮箱里已读、没加星标的邮件，从收到那天算。
 */
export const CLEANUP_RULES = ["trash", "anon", "unclaimed", "longRead"] as const;
export type CleanupRule = (typeof CLEANUP_RULES)[number];
export const CLEANUP_DAYS: Record<CleanupRule, number> = {
  trash: TRASH_DAYS.fallback,
  anon: 30,
  unclaimed: 30,
  longRead: 180,
};
/** 每条规则开没开。默认前三条开着，"长期邮箱的已读旧邮件"关着 */
export type CleanupSwitches = Record<CleanupRule, boolean>;
export const CLEANUP_DEFAULTS: CleanupSwitches = { trash: true, anon: true, unclaimed: true, longRead: false };

/** 正文里能直接显示的内嵌图片类型。SVG 不在里面：它里面能藏脚本 */
export const INLINE_IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
]);

/** "查看原始邮件"最多显示开头这么多字节，再长的请下载 .eml 看 */
export const RAW_VIEW_BYTES = 512 * 1024;

/** 邮箱管理里一次请求最多批量处理多少个地址；页面上选得更多时分几次发 */
export const ADDRESS_BATCH_MAX = 200;

/** 开放 API 的密钥都以它开头，一眼能认出是 SenvirMail 的密钥 */
export const API_KEY_PREFIX = "smk_";

/** 开放 API 密钥的权限：read 只读；write 读，加上新建匿名地址 */
export const API_KEY_PERMISSIONS = ["read", "write"] as const;
export type ApiKeyPermission = (typeof API_KEY_PERMISSIONS)[number];

/** 开放 API 密钥能碰哪些地址：全部 / 选定的几个 / 只限它自己新建的（只有 write 能选） */
export const API_KEY_SCOPES = ["all", "selected", "own"] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

/** 开放 API 密钥的名称最长多少字 */
export const API_KEY_NAME_MAX = 40;

/** 一把"只限选定的地址"的密钥最多选几个地址 */
export const API_KEY_ADDRESSES_MAX = 100;

/** 开放 API 每把密钥每分钟最多几次请求：可设范围和默认值 */
export const API_PER_MINUTE = { min: 1, max: 600, fallback: 60 } as const;

/** "取最新验证码"看最近几分钟的邮件：可传范围和默认值 */
export const LATEST_MINUTES = { min: 1, max: 1440, fallback: 10 } as const;

/** 开放 API 每把密钥每小时最多新建几个地址：可设范围和默认值 */
export const API_NEW_ADDRESSES_PER_HOUR = { min: 1, max: 1000, fallback: 30 } as const;
