import { describe, expect, it } from "vitest";

import { ApiError, isPermanentError } from "./api";

describe("isPermanentError", () => {
  it("接口回 4xx（比如 category_not_found）是重试也不会成功的错", () => {
    expect(isPermanentError(new ApiError(404, "category_not_found"))).toBe(true);
    expect(isPermanentError(new ApiError(400, "invalid_input"))).toBe(true);
    expect(isPermanentError(new ApiError(401, "unauthorized"))).toBe(true);
  });

  it("网络不通、5xx、超时和限流过一会儿再试可能就好了；不是接口报的错也不算", () => {
    expect(isPermanentError(new ApiError(0, "network"))).toBe(false);
    expect(isPermanentError(new ApiError(500, "internal"))).toBe(false);
    expect(isPermanentError(new ApiError(502, "http_502"))).toBe(false);
    expect(isPermanentError(new ApiError(408, "http_408"))).toBe(false);
    expect(isPermanentError(new ApiError(429, "http_429"))).toBe(false);
    expect(isPermanentError(new TypeError("fetch failed"))).toBe(false);
  });
});
