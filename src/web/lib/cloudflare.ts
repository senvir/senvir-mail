/**
 * 自动配置收信要用到的四项 Cloudflare 权限。key 是 Cloudflare 给每项权限定的固定编号
 * （带编号时 type 其实不起作用，写上是为了让人看得懂）。
 */
const PERMISSIONS = [
  /** 区域 → 区域 → 读取：看到你选中的域名 */
  { key: "c8fed203ed3043cba015a93ad1616f1f", type: "read" },
  /** 区域 → 区域设置 → 编辑：开通邮件路由、加收信要的 DNS 记录 */
  { key: "3030687196b94b638145a3953da2b699", type: "edit" },
  /** 区域 → 电子邮件路由规则 → 编辑：设置"任意前缀都收" */
  { key: "79b3ec0d10ce4148a8f8bdc0cc5f97f2", type: "edit" },
  /** 帐户 → 电子邮件路由地址 → 编辑：添加转发用的目标邮箱 */
  { key: "e4589eb09e63436686cd64252a3aebeb", type: "edit" },
];

/** 打开 Cloudflare 的"创建令牌"页面，上面四项权限和名字已经填好；用户只要选域名、点创建 */
export const CREATE_TOKEN_URL = `https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=${encodeURIComponent(
  JSON.stringify(PERMISSIONS),
)}&name=senvir-mail`;
