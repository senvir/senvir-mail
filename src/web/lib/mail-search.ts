/** 网址参数里的正整数（一般是编号）：写得对就是 { 参数名: 编号 }，不对（缺了、不是整数、不大于 0）就是 {}，让这个参数不生效 */
export function positiveParam<K extends string>(search: Record<string, unknown>, key: K): { [P in K]?: number } {
  const id = Number(search[key]);
  return (Number.isInteger(id) && id > 0 ? { [key]: id } : {}) as { [P in K]?: number };
}

/** 网址里"正在看哪封信"的参数，比如 /admin?mail=12。收件箱、单个邮箱、回收站三个页面共用。 */
export interface MailSearch {
  mail?: number;
}

export function validateMailSearch(search: Record<string, unknown>): MailSearch {
  return positiveParam(search, "mail");
}

/** 要看某一封信（或者哪封都不看）时，网址参数该写成什么 */
export const mailSearch = (id: number | null): MailSearch => (id === null ? {} : { mail: id });
