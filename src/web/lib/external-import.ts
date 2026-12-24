import { EMAIL_MAX, EXTERNAL_CLIENT_ID_PATTERN, EXTERNAL_IMPORT_ADDRESS, EXTERNAL_TOKEN_MAX } from "../../shared/rules";

/** 一行能导入的号：只留邮箱、应用编号、令牌。密码在这里就丢了，不会进页面状态，更不会送给服务器 */
export interface ImportRow {
  /** 在粘贴的文字里是第几行（从 1 数，空行也算） */
  line: number;
  address: string;
  clientId: string;
  token: string;
}

/** 格式不对的原因：fields 是段数不对，detail 是实际几段；duplicate 是和前面的行重复，detail 是第几行 */
export interface BadRow {
  line: number;
  reason: "fields" | "address" | "clientId" | "token" | "duplicate";
  detail: number;
}

export interface ImportPreview {
  /** 一共识别到几行（不算空行） */
  lines: number;
  rows: ImportRow[];
  bad: BadRow[];
}

const SEPARATOR = "----";

/**
 * 预检粘贴的文字：一行一个号，格式「邮箱----密码----应用编号----令牌」。
 * 只做格式检查，令牌能不能用要导入时由微软说了算。同一个邮箱出现两次，后面的算格式不对（不导入）
 */
export function parseImport(text: string): ImportPreview {
  const rows: ImportRow[] = [];
  const bad: BadRow[] = [];
  const firstLine = new Map<string, number>();
  let lines = 0;
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const content = raw.trim();
    if (!content) continue;
    lines += 1;
    const line = index + 1;
    const reject = (reason: BadRow["reason"], detail = 0) => bad.push({ line, reason, detail });
    const parts = content.split(SEPARATOR).map((part) => part.trim());
    if (parts.length !== 4) {
      reject("fields", parts.length);
      continue;
    }
    // 第二段是密码：不读、不留
    const [email = "", , clientId = "", token = ""] = parts;
    const address = email.toLowerCase();
    if (address.length > EMAIL_MAX || !EXTERNAL_IMPORT_ADDRESS.test(address)) reject("address");
    else if (!EXTERNAL_CLIENT_ID_PATTERN.test(clientId)) reject("clientId");
    else if (!token || token.length > EXTERNAL_TOKEN_MAX || /\s/.test(token)) reject("token");
    else if (firstLine.has(address)) reject("duplicate", firstLine.get(address));
    else {
      firstLine.set(address, line);
      rows.push({ line, address, clientId: clientId.toLowerCase(), token });
    }
  }
  return { lines, rows, bad };
}
