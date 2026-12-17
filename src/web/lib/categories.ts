/** 分类显示的名字：收件箱按界面语言显示，自建分类用自己起的名字 */
export function categoryLabel(category: { inbox: boolean; name: string }, inboxLabel: string) {
  return category.inbox ? inboxLabel : category.name;
}

/** 一个分类的未读数：把里面各邮箱的未读加起来（邮箱列表本来就一直在拉，不用再问服务器） */
export function categoryUnread(
  mailboxes: readonly { categoryId: number | null; unread: number }[],
  categoryId: number,
) {
  return mailboxes.reduce((sum, mailbox) => sum + (mailbox.categoryId === categoryId ? mailbox.unread : 0), 0);
}
