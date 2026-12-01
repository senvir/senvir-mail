import { splitAddress } from "@/lib/format";

/** 前缀最多这么多个字符时摆成键帽；再长（自己填的前缀可以很长）一行放不下，退回普通的等宽字 */
const KEYS_MAX = 10;

/**
 * 匿名页上"你的临时地址"的样子：前缀的每个字符是一个键帽，后面接普通文字的 @域名。
 * 和验证码一样，这是键帽主题的招牌细节，做成独立的小部件：以后加别的主题，只换这一个文件。
 * 读屏软件念的是整个地址，不是一个个键。
 */
export function AddressKeys({ address }: { address: string }) {
  const [local, domain] = splitAddress(address);
  const chars = [...local];

  if (chars.length > KEYS_MAX) {
    return (
      <p className="meta-text min-w-0 select-all break-all font-medium text-xl leading-8 md:text-2xl">
        {local}
        <span className="font-normal text-foreground-2">{domain}</span>
      </p>
    );
  }

  return (
    <div role="img" aria-label={address} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <span aria-hidden="true" className="flex gap-1">
        {chars.map((char, index) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: 地址的每个字符就是按位置排的，不会重排
            key={index}
            className="keycap keycap-lg h-9 w-7 rounded-md text-base md:h-11 md:w-9 md:text-lg"
          >
            {char}
          </span>
        ))}
      </span>
      <span aria-hidden="true" className="meta-text min-w-0 break-all text-base text-foreground-2 leading-7 md:text-lg">
        {domain}
      </span>
    </div>
  );
}
