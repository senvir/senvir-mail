/** 网址里"正在看哪封信"的参数，比如 /admin?mail=12。收件箱、单个邮箱、回收站三个页面共用。 */
export interface MailSearch {
  mail?: number;
}

export function validateMailSearch(search: Record<string, unknown>): MailSearch {
  const id = Number(search.mail);
  return Number.isInteger(id) && id > 0 ? { mail: id } : {};
}

/** 要看某一封信（或者哪封都不看）时，网址参数该写成什么 */
export const mailSearch = (id: number | null): MailSearch => (id === null ? {} : { mail: id });
