/**
 * 前后端共用的输入规则。后端拿它们做真正的校验，页面拿它们在提交前先拦一道，
 * 两边用同一份，就不会出现"页面放行了、后端却拒绝"或者反过来的情况。
 * 这个文件不能引用前端或后端各自的东西（两边都要打包它）。
 */

/** 管理员密码至少几位 */
export const PASSWORD_MIN = 8;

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

/** 匿名页访问口令最长多少字 */
export const PASSPHRASE_MAX = 100;

/** 设备钥匙：浏览器自己生成的一串随机字符（22 个以上的字母、数字、短横线、下划线） */
export const ANON_KEY = /^[A-Za-z0-9_-]{22,64}$/;

/** 一台设备最多带几把钥匙（自己的一把，加上从找回链接带进来的） */
export const ANON_KEYS_MAX = 8;

/** 后台匿名池一次请求最多删多少个地址；页面上选得更多时分几次发 */
export const POOL_DELETE_MAX = 200;
