/** 把框里填的字读成范围内的整数；不是范围内的整数就是 null。设置里的几个数字框都用它 */
export function readNumber(text: string, range: { min: number; max: number }): number | null {
  const value = Number(text.trim());
  return /^\d+$/.test(text.trim()) && value >= range.min && value <= range.max ? value : null;
}
