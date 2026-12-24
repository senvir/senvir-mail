import { SAVED_SEARCH_NAME_MAX } from "../../shared/rules";
import { type PlaceCategory, termsToText } from "./search-query";
import { type SearchTerms, searchKey } from "./search-terms";

/** 网址里的 saved=编号：这次搜索是从哪个常用搜索打开的，改了条件之后才能"更新"它 */
export function validateSaved(search: Record<string, unknown>): { saved?: number } {
  const id = Number(search.saved);
  return Number.isInteger(id) && id > 0 ? { saved: id } : {};
}

/** 条件和 terms 完全一样的常用搜索；有几个一样的，先给 preferred（网址里 saved 指的那个） */
export function sameSavedSearch<T extends { id: number; terms: SearchTerms }>(
  list: readonly T[],
  terms: SearchTerms,
  preferred?: number,
) {
  const key = searchKey(terms);
  const same = list.filter((item) => searchKey(item.terms) === key);
  return same.find((item) => item.id === preferred) ?? same[0];
}

/** 新存的常用搜索默认叫什么：条件拼出来的写法，截到名字的长度上限 */
export const defaultSavedName = (terms: SearchTerms, categories: readonly PlaceCategory[], inboxLabel: string) =>
  termsToText(terms, categories, inboxLabel).slice(0, SAVED_SEARCH_NAME_MAX).trim();
