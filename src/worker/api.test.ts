import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("GET /api/health", () => {
  it("returns ok and the applied migrations", async () => {
    const res = await exports.default.fetch("http://localhost/api/health");
    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean; migrations: string[] }>();
    expect(body.ok).toBe(true);
    expect(body.migrations.length).toBeGreaterThan(0);
  });
});
