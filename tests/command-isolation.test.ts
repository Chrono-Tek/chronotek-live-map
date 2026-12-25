import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cacheKey, readCache, writeCache } from "../lib/command/cache";
import { takeOperatorSlot } from "../lib/command/limit";
import { commandCacheScope, operatorCachePrefix } from "../lib/command/scope";
import { validateCallbackIssuer } from "../lib/oauth";
import { resolveOrigin } from "../lib/origin";

describe("command cache isolation", () => {
  it("keeps the same company and region cache separate for each signed-in operator", () => {
    const shared = {
      companyId: "company-nationwide",
      regionId: "region-nationwide",
      teamScope: "all",
    };
    const first = commandCacheScope("token-operator-a", shared.companyId, shared.regionId, shared.teamScope);
    const second = commandCacheScope("token-operator-b", shared.companyId, shared.regionId, shared.teamScope);
    assert.notEqual(first, second);
    assert.notEqual(operatorCachePrefix("token-operator-a"), operatorCachePrefix("token-operator-b"));

    writeCache(cacheKey([first, "get_shift_board"]), { owner: "a" }, "live");
    writeCache(cacheKey([second, "get_shift_board"]), { owner: "b" }, "live");

    assert.deepEqual(readCache(cacheKey([first, "get_shift_board"]))?.value, { owner: "a" });
    assert.deepEqual(readCache(cacheKey([second, "get_shift_board"]))?.value, { owner: "b" });
    assert.equal(readCache(cacheKey([first, "inspect:job", "get_job"])), null);
  });
});

describe("auth and origin hardening", () => {
  it("requires the Chronotek issuer on the OAuth callback", () => {
    assert.equal(validateCallbackIssuer(null), false);
    assert.equal(validateCallbackIssuer(""), false);
    assert.equal(validateCallbackIssuer("https://evil.example/"), false);
    assert.equal(validateCallbackIssuer("https://auth.mychronotek.com"), true);
    assert.equal(validateCallbackIssuer("https://auth.mychronotek.com/"), true);
  });

  it("does not take the login origin from Referer or Origin when env origin is unset", () => {
    const previous = {
      APP_ORIGIN: process.env.APP_ORIGIN,
      VITE_PUBLIC_HOSTNAME: process.env.VITE_PUBLIC_HOSTNAME,
      PUBLIC_HOSTNAME: process.env.PUBLIC_HOSTNAME,
      PUBLIC_APP_HOST: process.env.PUBLIC_APP_HOST,
      NEXT_PUBLIC_APP_ORIGIN: process.env.NEXT_PUBLIC_APP_ORIGIN,
      VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    };
    delete process.env.APP_ORIGIN;
    delete process.env.VITE_PUBLIC_HOSTNAME;
    delete process.env.PUBLIC_HOSTNAME;
    delete process.env.PUBLIC_APP_HOST;
    delete process.env.NEXT_PUBLIC_APP_ORIGIN;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;

    try {
      const request = new Request("http://127.0.0.1:3009/api/auth/login", {
        headers: {
          host: "127.0.0.1:3009",
          referer: "https://attacker.example/login",
          origin: "https://attacker.example",
        },
      });
      assert.equal(resolveOrigin(request), "http://127.0.0.1:3009");
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value == null) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("rate-limits snapshot loads per operator", () => {
    const operator = `test-${Date.now()}`;
    for (let i = 0; i < 8; i += 1) {
      assert.equal(takeOperatorSlot(operator, 8, 10_000, 1_000).ok, true);
    }
    const blocked = takeOperatorSlot(operator, 8, 10_000, 1_000);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.ok(blocked.retryAfterSeconds >= 1);
    assert.equal(takeOperatorSlot(`${operator}-other`, 8, 10_000, 1_000).ok, true);
  });
});
