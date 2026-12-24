import { splitAddress } from "@/lib/format";

/** 邮箱地址的写法：@ 前面是正常颜色，@ 和域名淡一档。放进有 meta-text 之类样式的外层里用 */
export function AddressText({ address }: { address: string }) {
  const [local, domain] = splitAddress(address);
  return (
    <>
      {local}
      <span className="font-normal text-muted-foreground">{domain}</span>
    </>
  );
}
