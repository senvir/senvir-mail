import { describe, expect, it } from "vitest";

import { externalOptions } from "./external-options";

const account = (addressId: number, address: string, extra: Record<string, unknown> = {}) => ({
  addressId,
  address,
  memo: "",
  status: "ok" as const,
  statusReason: null,
  unread: 0,
  categoryId: 1,
  ...extra,
});

describe("externalOptions 头部下拉的外部邮箱", () => {
  const accounts = [
    account(10, "b@outlook.com", { memo: "买的第一批" }),
    account(11, "a@outlook.com", { status: "reauth", statusReason: "invalid_grant" }),
    account(12, "c@outlook.com", { unread: 2 }),
    account(13, "other@outlook.com", { categoryId: 7, status: "paused" }),
  ];

  it("只列这个分类里的号：有未读的在前，再按地址；带上状态和原因，选中用的是地址编号", () => {
    expect(externalOptions(accounts, 1, "")).toEqual([
      { id: 12, address: "c@outlook.com", memo: "", status: "ok", reason: null, unread: 2 },
      { id: 11, address: "a@outlook.com", memo: "", status: "reauth", reason: "invalid_grant", unread: 0 },
      { id: 10, address: "b@outlook.com", memo: "买的第一批", status: "ok", reason: null, unread: 0 },
    ]);
    expect(externalOptions(accounts, 7, "").map((option) => [option.id, option.status])).toEqual([[13, "paused"]]);
    expect(externalOptions(accounts, 99, "")).toEqual([]);
  });

  it("搜地址或备注，不分大小写，前后空格不算", () => {
    expect(externalOptions(accounts, 1, "  A@OUTLOOK ").map((option) => option.id)).toEqual([11]);
    expect(externalOptions(accounts, 1, "第一批").map((option) => option.id)).toEqual([10]);
    expect(externalOptions(accounts, 1, "没有这个")).toEqual([]);
  });
});
