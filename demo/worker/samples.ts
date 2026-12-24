import type { MimeInput } from "./mime";

/**
 * 演示版的样例数据：分类、邮箱、常用搜索、设置页里的样例，以及 48 封样例信。
 * 地址只用保留的示例域名（example.com、example.net、*.example），发件服务的名字全是虚构的。
 */

const MIN = 60_000;
const HOUR = 60 * MIN;

interface Domain {
  name: string;
  /** 发给没建过的地址的信收进"未认领"（不写就是拒收） */
  unclaimed?: true;
}

export const DOMAINS: readonly Domain[] = [
  { name: "example.com", unclaimed: true },
  { name: "example.net" },
  { name: "mail.example" },
];

/** 内置的收件箱不在这里；保留天数各不相同（邮件要比它新，不然就该被清理了） */
export const CATEGORIES = [
  { name: "注册", retentionDays: 30 },
  { name: "购物", retentionDays: 90 },
  { name: "测试", retentionDays: 7 },
] as const;

/** 收件箱的名字：和上面的分类一起用来指定邮箱放在哪 */
export const INBOX = "收件箱";

interface Mailbox {
  address: string;
  category: typeof INBOX | (typeof CATEGORIES)[number]["name"];
  memo?: string;
  /** 转发到哪个目标 */
  forward?: (typeof FORWARD_TARGETS)[number]["email"];
  /** 暂停收信（信放完以后再暂停） */
  paused?: true;
}

/** 手动建的、随机字符的、单词组合的前缀都有；有的带备注，有的设了转发 */
const mailboxes = [
  { address: "hello@example.com", category: INBOX, memo: "日常主邮箱" },
  { address: "billing@example.com", category: INBOX, memo: "账单、发票和订阅扣费", forward: "me@personal.example" },
  { address: "team@example.net", category: INBOX, memo: "团队公共邮箱", forward: "ops@team.example" },
  { address: "old-project@example.net", category: INBOX, memo: "旧项目，已暂停收信", paused: true },
  { address: "k7m2xq9p@example.com", category: "注册" },
  { address: "amber-falcon-47@example.com", category: "注册", memo: "写作平台注册" },
  { address: "quiet-river-82@example.net", category: "注册" },
  { address: "shop@example.com", category: "购物", memo: "购物网站专用" },
  { address: "r9pq3zkn@example.net", category: "购物", memo: "比价和优惠订阅" },
  { address: "t4h8wqmc@example.com", category: "测试", memo: "自动化测试脚本" },
  { address: "plain-otter-19@mail.example", category: "测试", memo: "接口调试" },
] as const satisfies readonly Mailbox[];
export const MAILBOXES: readonly Mailbox[] = mailboxes;

interface SavedSearch {
  name: string;
  terms: {
    unread?: true;
    attachment?: true;
    /** 在哪个分类里（分类的名字） */
    place?: Mailbox["category"];
  };
}

/** 侧栏「常用搜索」里的两个样例 */
export const SAVED_SEARCHES: readonly SavedSearch[] = [
  { name: "收件箱未读", terms: { unread: true, place: INBOX } },
  { name: "带附件的邮件", terms: { attachment: true } },
];

/** 设置页里的转发目标：两个已验证，一个还没验证（没有邮箱在转发到它） */
export const FORWARD_TARGETS = [
  { email: "me@personal.example", verified: true },
  { email: "ops@team.example", verified: true },
  { email: "partner@family.example", verified: false },
] as const;

interface ApiKey {
  name: string;
  permission: "read" | "write";
  scope: "all" | "selected" | "own";
  /** 范围是"选定的地址"时选了哪几个 */
  addresses?: readonly string[];
  /** 最近一次使用是几小时前；不写就是从没用过 */
  usedHoursAgo?: number;
}

export const API_KEYS: readonly ApiKey[] = [
  { name: "daily-digest-script", permission: "read", scope: "all", usedHoursAgo: 2 },
  { name: "验证码机器人", permission: "write", scope: "own" },
  {
    name: "测试环境（只读）",
    permission: "read",
    scope: "selected",
    addresses: ["t4h8wqmc@example.com", "plain-otter-19@mail.example"],
  },
];

interface External {
  address: string;
  category: Mailbox["category"];
  memo: string;
  /** 状态是"需要重新授权" */
  reauth?: true;
}

/** 接进来的 Outlook 账号：一个正常，一个"需要重新授权"。令牌是假的，演示版也不会去连微软 */
const external = [
  { address: "demo.user@outlook.example", category: INBOX, memo: "微软邮箱，日常收信" },
  { address: "old.account@oldmail.example", category: "注册", memo: "旧账号，授权已过期", reauth: true },
] as const satisfies readonly External[];
export const EXTERNAL: readonly External[] = external;

/** 发件服务：名字和地址 */
export const SENDERS = {
  brightloop: ["Brightloop", "no-reply@brightloop.example"],
  notefold: ["Notefold", "hello@notefold.example"],
  qinghe: ["青禾商城", "service@qinghe-shop.example"],
  kitesail: ["Kitesail Travel", "bookings@kitesail.example"],
  quillbird: ["Quillbird", "digest@quillbird.example"],
  loomstack: ["Loomstack", "notifications@loomstack.example"],
  pixelmoss: ["Pixelmoss", "team@pixelmoss.example"],
  xingqiao: ["星桥票务", "ticket@xingqiao-tix.example"],
  yunjian: ["云笺笔记", "hello@yunjian-notes.example"],
  tidepay: ["Tidepay", "receipts@tidepay.example"],
  wuling: ["雾岭云服务", "billing@wuling-cloud.example"],
  zhiliao: ["知了课堂", "edu@zhiliao-class.example"],
  datapier: ["Datapier", "welcome@datapier.example"],
  reelhouse: ["Reelhouse", "no-reply@reelhouse.example"],
  lizi: ["栗子音乐", "no-reply@lizi-music.example"],
  ridefern: ["Ridefern", "no-reply@ridefern.example"],
  lumenbox: ["Lumenbox", "security@lumenbox.example"],
  mumian: ["木棉书店", "news@mumian-books.example"],
  mintbasket: ["Mintbasket", "orders@mintbasket.example"],
  pricewatch: ["Pricewatch", "alerts@pricewatch.example"],
  growthly: ["Growthly", "sales@growthly.example"],
  hireloop: ["Hireloop", "recruiting@hireloop.example"],
  prize: ["Prize Center", "winner@prize-center.example"],
} as const satisfies Record<string, readonly [string, string]>;

type Unclaimed = "info@example.com" | "jobs@example.com" | "kai-2019@example.com";

export interface Sample {
  to: (typeof mailboxes)[number]["address"] | (typeof external)[number]["address"] | Unclaimed;
  from: keyof typeof SENDERS;
  subject: string;
  /** 收信时间（毫秒时间戳） */
  at: number;
  text?: string;
  html?: string;
  attachments?: MimeInput["attachments"];
  /** 已读。不写就是未读 */
  read?: true;
  star?: true;
  archive?: true;
  /** 稍后提醒到点的时间 */
  snooze?: number;
  /** 进回收站的时间 */
  trashed?: number;
  /** 外部邮箱的信：在 Outlook 里是从垃圾箱收到的 */
  junk?: true;
}

/**
 * 48 封样例信。时间都按"现在"倒推；链接和图片的网址按页面所在的网址拼（本机、demo.senvir.org 都能用）。
 * 验证码和验证链接由后台自己识别，所以这里只管把信写得像真的。
 */
export function sampleMails(origin: string, now: number): Sample[] {
  /** 从今天起第 days 天（-1 是昨天）的几点几分 */
  const on = (days: number, hour: number, minute = 0) => {
    const date = new Date(now);
    date.setDate(date.getDate() + days);
    return date.setHours(hour, minute, 0, 0);
  };
  const link = (name: string, value: string) => `${origin}/sample/link.html?${name}=${value}`;
  const img = (name: string, width: number, height: number, alt = "") =>
    `<img src="${origin}/sample/images/${name}.svg" width="${width}" height="${height}" alt="${alt}">`;
  // 信里写到的日期、星期、月份都从"现在"推出来，不管哪天打开，都和信的收信时间对得上
  const dayEn = (days: number) =>
    new Date(on(days, 12)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const dayZh = (days: number) =>
    new Date(on(days, 12)).toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "short" });
  const weekdayZh = (days: number) => new Date(on(days, 12)).toLocaleDateString("zh-CN", { weekday: "short" });
  /** 某个时间所在月份的上一个月（账单、发票写的是上个月） */
  const lastMonth = (ms: number) => {
    const date = new Date(ms);
    return new Date(date.getFullYear(), date.getMonth() - 1, 1);
  };
  const two = (n: number) => String(n).padStart(2, "0");
  const billMonth = lastMonth(on(-21, 9));
  const invoiceMonth = lastMonth(on(-1, 9, 15)).toLocaleDateString("en-US", { month: "long" });
  const shippedOn = new Date(now - 4 * HOUR);
  const icsTime = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const ics = (summary: string, start: number) =>
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//SenvirMail demo//EN",
      "BEGIN:VEVENT",
      `UID:${start}@sample.example`,
      `DTSTAMP:${icsTime(now)}`,
      `DTSTART:${icsTime(start)}`,
      `SUMMARY:${summary}`,
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
  const footer = (word: string) =>
    `<p style="color:#888;font-size:12px"><a href="${link("ref", "unsubscribe")}">${word}</a></p>`;

  return [
    // —— hello@example.com
    {
      to: "hello@example.com",
      from: "brightloop",
      subject: "Your Brightloop verification code",
      at: now - 3 * MIN,
      text: "Your Brightloop verification code is 482915.\n\nIt expires in 10 minutes. If you didn't try to sign in, you can safely ignore this email.",
    },
    {
      to: "hello@example.com",
      from: "notefold",
      subject: "Confirm your email address",
      at: now - 42 * MIN,
      text: `Welcome to Notefold!\n\nPlease confirm your email address by opening the link below:\n${link("token", "3f9a1c7e")}\n\nIf you didn't create a Notefold account, no action is needed.`,
    },
    {
      to: "hello@example.com",
      from: "qinghe",
      subject: "【青禾商城】登录验证码",
      at: now - 2 * HOUR,
      text: "【青禾商城】您的登录验证码是 5719，5 分钟内有效。请勿将验证码告诉任何人，工作人员不会向您索取。",
    },
    {
      to: "hello@example.com",
      from: "kitesail",
      subject: "Your trip to Lisbon is confirmed",
      at: now - 5 * HOUR,
      read: true,
      html: `<h2>You're going to Lisbon</h2>
<p>Your booking is confirmed. Here is a summary of your trip.</p>
<table>
<tr><td>Outbound</td><td>${dayEn(5)}, 09:40 · KS 218 · Amsterdam to Lisbon</td></tr>
<tr><td>Return</td><td>${dayEn(9)}, 18:15 · KS 219</td></tr>
<tr><td>Booking reference</td><td>KS8F2Q</td></tr>
</table>
<p>The itinerary is attached as a calendar file, so you can add it to your calendar.</p>
<p><a href="${link("ref", "trip")}">View your booking</a></p>`,
      attachments: [
        { filename: "itinerary.ics", type: "text/calendar", content: ics("Flight KS 218 to Lisbon", on(5, 9, 40)) },
      ],
    },
    {
      to: "hello@example.com",
      from: "quillbird",
      subject: "Weekly digest: five reads worth your time",
      at: on(-1, 8, 30),
      read: true,
      text: `Weekly digest: five reads worth your time\n\n1. The quiet comeback of the paper notebook\n2. How small teams ship every week\n3. A field guide to better email habits\n4. Why your side project needs a deadline\n5. Three recipes for a lazy Sunday\n\nRead online: ${link("ref", "digest")}`,
      html: `<div style="max-width:560px;margin:0 auto;font-family:sans-serif">
${img("banner-forest", 560, 180, "Weekly digest")}
<h2>Weekly digest</h2>
<p>Five reads worth your time this week.</p>
<table>
<tr><td>${img("tile-a", 120, 120)}</td><td><b>The quiet comeback of the paper notebook</b><br>Why more people are going back to pen and paper.</td></tr>
<tr><td>${img("tile-b", 120, 120)}</td><td><b>How small teams ship every week</b><br>A look at the habits behind steady releases.</td></tr>
</table>
<p><a href="${link("ref", "digest")}">Read all five stories</a></p>
${footer("Unsubscribe")}
</div>`,
    },
    {
      to: "hello@example.com",
      from: "loomstack",
      subject: "[Loomstack] Build #2841 failed on main",
      at: on(-2, 17, 5),
      read: true,
      star: true,
      text: `Build #2841 failed on main\n\nCommit 3e9c1a7 "Update dependencies" · 2 failed jobs, 14 passed\n\n  - test (node 22): 3 tests failed\n  - lint: exit code 1\n\nOpen the build log: ${link("ref", "build-2841")}`,
    },
    {
      to: "hello@example.com",
      from: "pixelmoss",
      subject: "Sign in to Pixelmoss",
      at: on(-4, 10, 20),
      read: true,
      archive: true,
      text: `Click the link below to sign in to Pixelmoss. No password needed:\n${link("magic", "8d41c0b6")}\n\nThis magic link expires in 15 minutes and can only be used once.`,
    },
    {
      to: "hello@example.com",
      from: "xingqiao",
      subject: "您的演出票已出票，请查收",
      at: on(-1, 20, 12),
      read: true,
      snooze: on(1, 8),
      text: `您好，\n\n您购买的《夜航船》音乐会门票已出票，电子票见附件，入场时出示附件中的取票号即可。\n\n场次：${dayZh(6)} 19:30\n地点：滨江大剧院 · 小剧场\n座位：B 区 6 排 11 座、12 座\n订单金额：¥ 360.00\n\n演出前一天我们会再提醒您一次。祝观演愉快！\n星桥票务`,
      attachments: [
        {
          filename: "ticket.txt",
          type: "text/plain",
          content: `星桥票务 电子票\n演出：《夜航船》音乐会\n场次：${dayZh(6)} 19:30\n座位：B 区 6 排 11 座、12 座\n取票号：QX-7741-0092\n`,
        },
      ],
    },
    {
      to: "hello@example.com",
      from: "yunjian",
      subject: "欢迎来到云笺笔记，这是你的快速上手指南",
      at: on(-8, 9, 40),
      read: true,
      html: `<div style="max-width:560px;margin:0 auto;font-family:sans-serif">
${img("banner-ocean", 560, 180, "云笺笔记")}
<h2>欢迎来到云笺笔记</h2>
<p>很高兴认识你。三步上手：</p>
<ol><li>新建第一篇笔记，随手记下今天的想法</li><li>给笔记加上标签，之后一搜就到</li><li>在手机和电脑之间同步，随时接着写</li></ol>
<p><a href="${link("ref", "start")}">查看上手指南</a></p>
${footer("退订")}
</div>`,
    },

    // —— billing@example.com
    {
      to: "billing@example.com",
      from: "tidepay",
      subject: "Your receipt from Tidepay (#TP-20817)",
      at: on(-3, 14, 5),
      read: true,
      html: `<h2>Receipt from Tidepay</h2>
<p>Thanks for your payment. Here are the details.</p>
<table>
<tr><td>Receipt</td><td>TP-20817</td></tr>
<tr><td>Merchant</td><td>Brightloop</td></tr>
<tr><td>Amount</td><td>$18.00</td></tr>
<tr><td>Paid with</td><td>Card ending 4242</td></tr>
</table>
<p>A copy of the receipt is attached.</p>`,
      attachments: [
        {
          filename: "receipt-TP-20817.txt",
          type: "text/plain",
          content:
            "Tidepay receipt\nReceipt: TP-20817\nMerchant: Brightloop\nAmount: $18.00\nPaid with: card ending 4242\n",
        },
      ],
    },
    {
      to: "billing@example.com",
      from: "tidepay",
      subject: "Payment failed: please update your card",
      at: now - 6 * HOUR,
      text: `We couldn't process your payment of $18.00 to Brightloop.\n\nYour card was declined. To keep your subscription active, please update your payment method before the next attempt.\n\nUpdate payment method: ${link("ref", "billing")}`,
    },
    {
      to: "billing@example.com",
      from: "wuling",
      subject: `【雾岭云】${billMonth.getMonth() + 1} 月账单已生成`,
      at: on(-21, 9),
      read: true,
      star: true,
      text: `您好，\n\n您的 ${billMonth.getMonth() + 1} 月云服务账单已生成，明细见附件。\n\n应付金额：¥ 126.40\n扣款方式：账户余额，账单生成后 3 天内自动扣款\n\n如对账单有疑问，请在账号后台提交工单。\n雾岭云服务`,
      attachments: [
        {
          filename: `bill-${billMonth.getFullYear()}-${two(billMonth.getMonth() + 1)}.csv`,
          type: "text/csv",
          content: "item,usage,amount\nCompute,720 h,86.40\nStorage,250 GB,25.00\nTraffic,120 GB,15.00\n",
        },
      ],
    },
    {
      to: "billing@example.com",
      from: "brightloop",
      subject: `Your Brightloop invoice for ${invoiceMonth} is ready`,
      at: on(-1, 9, 15),
      snooze: on(3, 9),
      text: `Hi,\n\nYour invoice for ${invoiceMonth} is ready. The total is $18.00 and will be charged to your card in a few days.\n\nView invoice: ${link("ref", "invoice-dec")}`,
    },

    // —— team@example.net
    {
      to: "team@example.net",
      from: "loomstack",
      subject: "Weekly CI summary: 94% pass rate",
      at: on(-7, 9),
      read: true,
      html: `<h2>Weekly CI summary</h2>
<p>Here is how your pipelines did over the last 7 days.</p>
<table>
<tr><td>Builds</td><td>128</td></tr>
<tr><td>Pass rate</td><td>94%</td></tr>
<tr><td>Median duration</td><td>4m 12s</td></tr>
<tr><td>Slowest job</td><td>integration-tests</td></tr>
</table>
<p><a href="${link("ref", "ci-weekly")}">Open the dashboard</a></p>`,
    },
    {
      to: "team@example.net",
      from: "zhiliao",
      subject: `邀请：${weekdayZh(4)} 14:00 产品评审会`,
      at: on(-1, 18, 30),
      text: `你好，\n\n邀请你参加产品评审会：\n\n时间：${dayZh(4)} 14:00–15:00\n地点：线上会议室 A\n议题：下个版本的功能取舍\n\n日程文件见附件，点开即可加入日历。\n知了课堂 · 团队空间`,
      attachments: [{ filename: "invite.ics", type: "text/calendar", content: ics("产品评审会", on(4, 14)) }],
    },
    {
      to: "team@example.net",
      from: "notefold",
      subject: "Maya joined your workspace",
      at: on(-9, 15, 45),
      read: true,
      text: 'Maya Chen joined your Notefold workspace "Team Handbook".\n\nShe can now view and edit the shared notes. You can manage members from the workspace settings.',
    },

    // —— old-project@example.net
    {
      to: "old-project@example.net",
      from: "datapier",
      subject: "Your free trial ends in 3 days",
      at: on(-12, 11),
      read: true,
      text: `Hi there,\n\nYour Datapier free trial ends in 3 days. Add a plan now to keep your dashboards and saved queries.\n\nChoose a plan: ${link("ref", "plans")}`,
    },
    {
      // 超过 30 天的回收站邮件：演示版不会自动清理它
      to: "old-project@example.net",
      from: "datapier",
      subject: "Welcome to Datapier",
      at: on(-45, 10),
      read: true,
      trashed: on(-38, 9),
      text: `Welcome to Datapier!\n\nYour workspace is ready. Start by connecting your first data source:\n${link("ref", "connect")}`,
    },

    // —— 注册
    {
      to: "k7m2xq9p@example.com",
      from: "reelhouse",
      subject: "Your Reelhouse sign-in code",
      at: now - 18 * MIN,
      html: `<p>Hi,</p>
<p>Your Reelhouse verification code is:</p>
<p style="font-size:28px;letter-spacing:6px;font-weight:bold">X7K9Q2</p>
<p>The code expires in 10 minutes. If this wasn't you, you can ignore this email.</p>`,
    },
    {
      to: "k7m2xq9p@example.com",
      from: "lizi",
      subject: "欢迎加入栗子音乐，请验证邮箱",
      at: on(-1, 12, 40),
      read: true,
      text: `欢迎加入栗子音乐！\n\n请点击下面的链接验证邮箱：\n${link("token", "b27e5d4a")}\n\n链接 24 小时内有效。如果这不是你本人的操作，请忽略这封邮件。`,
    },
    {
      to: "k7m2xq9p@example.com",
      from: "ridefern",
      subject: "Your Ridefern verification code",
      at: on(-2, 8, 5),
      read: true,
      text: "Your verification code is 314 159.\n\nEnter it in the app to continue. Don't share this code with anyone.",
    },
    {
      to: "amber-falcon-47@example.com",
      from: "quillbird",
      subject: "Welcome to Quillbird: verify your email",
      at: now - 3 * HOUR,
      text: `Welcome to Quillbird, a quiet place to write.\n\nVerify your email address to start publishing:\n${link("token", "c41d8e02")}\n\nOr enter this verification code in the app: 417283`,
      html: `<div style="max-width:520px;margin:0 auto;font-family:sans-serif">
${img("tile-a", 64, 64, "Quillbird")}
<h2>Welcome to Quillbird</h2>
<p>A quiet place to write. Please verify your email address to start publishing.</p>
<p><a href="${link("token", "c41d8e02")}" style="display:inline-block;padding:10px 18px;background:#2f6f4f;color:#fff;border-radius:6px;text-decoration:none">Verify email</a></p>
<p>Or enter this verification code in the app: <b>417283</b></p>
</div>`,
    },
    {
      to: "amber-falcon-47@example.com",
      from: "notefold",
      subject: "Your Notefold sign-in code",
      at: on(-5, 21, 10),
      read: true,
      text: "Your one-time sign-in code is 9XK4P7.\n\nIt works for the next 10 minutes. Never share it with anyone.",
    },
    {
      to: "quiet-river-82@example.net",
      from: "lumenbox",
      subject: "Lumenbox: verification code for your new device",
      at: on(-6, 16, 20),
      read: true,
      text: "Your Lumenbox verification code is 82913746.\n\nEnter it to finish setting up your new device. If you didn't request this, change your password.",
    },
    {
      to: "quiet-river-82@example.net",
      from: "mumian",
      subject: "欢迎注册木棉书店，新人券已到账",
      at: on(-12, 10, 5),
      read: true,
      archive: true,
      html: `<div style="max-width:560px;margin:0 auto;font-family:sans-serif">
${img("banner-ocean", 560, 180, "木棉书店")}
<h2>欢迎注册木棉书店</h2>
<p>新注册的朋友可以领取一张 5 元新人券，下单时自动抵扣。</p>
<p>本周编辑推荐：《城市里的鸟》《慢一点的早餐》《夜航船》。</p>
<p><a href="${link("ref", "welcome-books")}">去逛逛</a></p>
${footer("退订")}
</div>`,
    },

    // —— 外部邮箱：old.account@oldmail.example（需要重新授权）
    {
      to: "old.account@oldmail.example",
      from: "kitesail",
      subject: "Check in now: your flight leaves tomorrow",
      at: on(-12, 7, 30),
      read: true,
      text: `Check-in is open for your flight KS 361 to Porto tomorrow at 07:55.\n\nCheck in online and get your boarding pass: ${link("ref", "checkin")}\n\nPlease arrive at the airport at least 2 hours before departure.`,
    },
    {
      to: "old.account@oldmail.example",
      from: "notefold",
      subject: "Your week in Notefold",
      at: on(-14, 8),
      read: true,
      text: `Your week in Notefold\n\n12 notes created · 3 shared · 2 reminders due.\n\nSee the full summary: ${link("ref", "weekly")}`,
    },

    // —— 外部邮箱：demo.user@outlook.example
    {
      to: "demo.user@outlook.example",
      from: "loomstack",
      subject: "New sign-in to your Loomstack account",
      at: now - 75 * MIN,
      text: `We noticed a new sign-in to your Loomstack account.\n\nWhere: Berlin, Germany\nDevice: Desktop browser\n\nIf this was you, no action is needed. If not, review your account activity: ${link("ref", "activity")}`,
    },
    {
      to: "demo.user@outlook.example",
      from: "wuling",
      subject: "您的实例 web-01 即将到期",
      at: on(-1, 10),
      read: true,
      text: `您的云服务器实例 web-01 将于 3 天后到期，到期后会被自动释放，数据保留 7 天。\n\n续费链接：${link("ref", "renew")}`,
    },
    {
      to: "demo.user@outlook.example",
      from: "prize",
      subject: "You've been selected: claim your reward today",
      at: now - 330 * MIN,
      junk: true,
      text: `Congratulations!\n\nYou have been selected to receive a free reward. Claim it before the offer ends.\n\nClaim now: ${link("ref", "reward")}`,
    },

    // —— 购物
    {
      to: "shop@example.com",
      from: "mintbasket",
      subject: "Your order #MB-30418 has shipped",
      at: on(-1, 15, 10),
      read: true,
      html: `<h2>Your order is on its way</h2>
<p>Order MB-30418 has shipped and should arrive in 2 to 3 days.</p>
<ul><li>Oat milk × 6</li><li>Ground coffee 500 g</li><li>Sea salt crackers × 3</li></ul>
<p><a href="${link("ref", "track-MB30418")}">Track your package</a></p>`,
    },
    {
      to: "shop@example.com",
      from: "qinghe",
      subject: "您的订单已发货",
      at: now - 4 * HOUR,
      text: `您好，您在青禾商城购买的 3 件商品已经发货。\n\n快递公司：小橘快递\n运单号：XJ${shippedOn.getFullYear()}${two(shippedOn.getMonth() + 1)}${two(shippedOn.getDate())}008\n预计送达：1–2 天内\n\n查看物流：${link("ref", "track-qh")}`,
    },
    {
      to: "shop@example.com",
      from: "mintbasket",
      subject: "Big pantry sale: up to 40% off staples",
      at: on(-1, 8),
      html: `<div style="max-width:560px;margin:0 auto;font-family:sans-serif">
${img("banner-sunrise", 560, 200, "Pantry sale")}
<h2>Big pantry sale</h2>
<p>Up to 40% off pantry staples, fresh bakery and more. The sale ends in 3 days.</p>
<p><a href="${link("ref", "sale")}">Shop the sale</a></p>
${footer("Unsubscribe")}
</div>`,
    },
    {
      to: "shop@example.com",
      from: "qinghe",
      subject: "【青禾商城】会员日大促：满 299 减 60",
      at: on(-9, 10),
      read: true,
      html: `<div style="max-width:560px;margin:0 auto;font-family:sans-serif">
${img("banner-sunrise", 560, 200, "会员日大促")}
<h2>会员日大促开始啦</h2>
<p>全场满 299 减 60，部分商品 5 折起。活动仅限 3 天，先到先得。</p>
<table><tr><td>${img("tile-a", 120, 120)}</td><td>${img("tile-b", 120, 120)}</td></tr></table>
<p><a href="${link("ref", "promo-qh")}">马上抢购</a></p>
${footer("退订")}
</div>`,
    },
    {
      to: "shop@example.com",
      from: "mintbasket",
      subject: "How was your order?",
      at: on(-22, 19, 30),
      read: true,
      archive: true,
      text: `Hi,\n\nWe'd love to hear how your last order went. It takes less than a minute.\n\nShare your feedback: ${link("ref", "review")}`,
    },
    {
      to: "shop@example.com",
      from: "qinghe",
      subject: "退款已到账",
      at: on(-15, 13, 20),
      read: true,
      star: true,
      text: "您好，您申请的退款 ¥ 59.00 已原路退回，预计 1–3 个工作日内到账，请留意银行通知。",
    },
    {
      to: "r9pq3zkn@example.net",
      from: "pricewatch",
      subject: "Price drop: Larkspur 40L backpack is now $64",
      at: now - 7 * HOUR,
      html: `<div style="max-width:480px;margin:0 auto;font-family:sans-serif">
${img("tile-b", 160, 160, "Larkspur 40L backpack")}
<h2>Price drop</h2>
<p>The Larkspur 40L backpack you're watching dropped from $89 to <b>$64</b>.</p>
<p><a href="${link("ref", "item-trailhead")}">View the deal</a></p>
</div>`,
    },
    {
      to: "r9pq3zkn@example.net",
      from: "pricewatch",
      subject: "Your weekly price report",
      at: on(-8, 7),
      read: true,
      text: `Your weekly price report\n\n3 items dropped in price, 1 is back in stock, 2 are unchanged.\n\nSee the details: ${link("ref", "report")}`,
    },
    {
      to: "r9pq3zkn@example.net",
      from: "pricewatch",
      subject: "Your price alert has expired",
      at: on(-3, 7),
      read: true,
      trashed: on(-2, 18),
      text: "The price alert for the Larkspur 40L backpack has expired. Set a new one any time from your watch list.",
    },

    // —— 测试
    {
      to: "t4h8wqmc@example.com",
      from: "brightloop",
      subject: "Your Brightloop verification code",
      at: now - 11 * MIN,
      text: "Verification code: 601278\nThis code is valid for 10 minutes.",
    },
    {
      to: "t4h8wqmc@example.com",
      from: "notefold",
      subject: "Verify your email to finish signing up",
      at: on(-2, 15),
      read: true,
      text: `Thanks for signing up for Notefold.\n\nVerify your email address to finish setting up your account:\n${link("token", "7be20a95")}`,
    },
    {
      to: "t4h8wqmc@example.com",
      from: "brightloop",
      subject: "Your Brightloop sign-in code",
      at: on(-4, 9, 30),
      read: true,
      text: "Your verification code is a7k2xq.\n\nIt expires in 5 minutes.",
    },
    {
      to: "plain-otter-19@mail.example",
      from: "loomstack",
      subject: "Your Loomstack one-time passcode",
      at: on(-4, 14),
      read: true,
      text: "Your one-time passcode is 775204.\nIt is valid for 5 minutes.",
    },
    {
      to: "plain-otter-19@mail.example",
      from: "reelhouse",
      subject: "Confirm your Reelhouse account",
      at: on(-6, 11, 25),
      read: true,
      html: `<h2>Almost there</h2>
<p>Please confirm your account to start booking tickets.</p>
<p><a href="${link("activate", "a93f6c10")}" style="display:inline-block;padding:10px 18px;background:#b4452c;color:#fff;border-radius:6px;text-decoration:none">Confirm account</a></p>`,
    },

    // —— 未认领：发给没建过的地址
    {
      to: "info@example.com",
      from: "growthly",
      subject: "Quick idea to grow your site traffic",
      at: now - 3 * HOUR,
      text: `Hi,\n\nI had a quick look at your website and found a few easy wins that could multiply your traffic. I'd love to send you a free audit.\n\nWould you be open to a 15-minute call this week?\n\nBest,\nDylan from Growthly\n${link("ref", "audit")}`,
    },
    {
      to: "info@example.com",
      from: "mumian",
      subject: `您订阅的 ${new Date(on(-2, 9)).getMonth() + 1} 月书单来了`,
      at: on(-2, 9),
      text: `您订阅的 ${new Date(on(-2, 9)).getMonth() + 1} 月书单来了：\n\n1.《城市里的鸟》\n2.《慢一点的早餐》\n3.《夜航船》\n\n查看完整书单：${link("ref", "booklist")}`,
    },
    {
      to: "jobs@example.com",
      from: "hireloop",
      subject: "Quick question about a role at your company",
      at: on(-1, 16, 45),
      text: "Hello,\n\nI'm a recruiter at Hireloop. We're working with a fast-growing team that is hiring a senior backend engineer, and your name came up. Are you open to a quick chat?\n\nBest regards,\nAlex Morgan",
    },
    {
      to: "kai-2019@example.com",
      from: "pixelmoss",
      subject: "We miss you!",
      at: on(-10, 12),
      text: `Hi,\n\nIt's been a while since you last opened Pixelmoss. Your projects are still waiting for you.\n\nPick up where you left off: ${link("ref", "return")}`,
    },
  ];
}
