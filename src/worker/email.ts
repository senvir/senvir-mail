/**
 * 收信入口（第三步实现：查收件地址、按大小分流解析、入库、提取验证码）。
 * 在那之前一律拒收，避免域名接过来后邮件被静默丢掉。
 */
export async function handleEmail(message: ForwardableEmailMessage, _env: Env, _ctx: ExecutionContext): Promise<void> {
  message.setReject("senvir-mail is not set up to receive mail yet");
}
