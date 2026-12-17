/** 新建邮箱时用哪个域名：这次选的优先，其次设置里的默认域名，最后退回第一个 */
export function pickDomain<T extends { id: number }>(
  domains: readonly T[],
  selectedId: number | null | undefined,
  defaultId: number | null | undefined,
): T | undefined {
  return (
    domains.find((domain) => domain.id === selectedId) ??
    domains.find((domain) => domain.id === defaultId) ??
    domains[0]
  );
}
