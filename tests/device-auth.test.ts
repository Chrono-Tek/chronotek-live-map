import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { POST as pollDevice } from "../app/api/auth/device/poll/route";
import { POST as startDevice } from "../app/api/auth/device/start/route";
import { readSessionId, readSessionSeal } from "../lib/cookies";
import { sealDeviceToken } from "../lib/device-session";
import { inspectSessionCookie } from "../lib/session";

const STORE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "clcm-device-session-test-"));

before(() => {
  process.env.SESSION_STORE_DIR = STORE_DIR;
});

after(() => {
  fs.rmSync(STORE_DIR, { recursive: true, force: true });
});

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function startRequest(): Request {
  return new Request("https://live-command-map.apps.grok.bot/api/auth/device/start", {
    method: "POST",
    headers: {
      host: "live-command-map.apps.grok.bot",
      "sec-fetch-site": "same-origin",
    },
  });
}

function pollRequest(deviceToken: string): Request {
  return new Request("https://live-command-map.apps.grok.bot/api/auth/device/poll", {
    method: "POST",
    headers: {
      host: "live-command-map.apps.grok.bot",
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify({ device_token: deviceToken }),
  });
}

describe("device authorization routes", () => {
  it("starts device flow and returns a sealed token without the device code", async () => {
    globalThis.fetch = async (input) => {
      assert.equal(String(input), "https://auth.mychronotek.com/connect/device");
      return jsonResponse(200, {
        device_code: "device-secret",
        user_code: "3264-7309-5770",
        verification_uri: "https://auth.mychronotek.com/connect/verify",
        verification_uri_complete: "https://auth.mychronotek.com/connect/verify?user_code=3264-7309-5770",
        expires_in: 600,
      });
    };

    const response = await startDevice(startRequest());
    const body = (await response.json()) as Record<string, unknown>;
    assert.equal(response.status, 200);
    assert.equal(body.user_code, "3264-7309-5770");
    assert.equal(body.verification_uri, "https://auth.mychronotek.com/connect/verify");
    assert.equal(body.interval, 5);
    assert.equal(typeof body.device_token, "string");
    assert.equal("device_code" in body, false);
    assert.doesNotMatch(JSON.stringify(body), /device-secret/);
  });

  it("maps poll states and sets partitioned session cookies after approval", async () => {
    const deviceToken = sealDeviceToken({
      device_code: "device-secret",
      expires_at: Date.now() + 60_000,
      interval: 5,
      origin: "https://live-command-map.apps.grok.bot",
    });

    const cases: Array<{ error?: string; status: number; expected: string }> = [
      { error: "authorization_pending", status: 400, expected: "pending" },
      { error: "slow_down", status: 400, expected: "slow_down" },
      { error: "expired_token", status: 400, expected: "expired" },
      { error: "access_denied", status: 400, expected: "denied" },
    ];

    for (const item of cases) {
      globalThis.fetch = async () => jsonResponse(item.status, { error: item.error });
      const response = await pollDevice(pollRequest(deviceToken));
      const body = (await response.json()) as { status: string };
      assert.equal(response.status, 200);
      assert.equal(body.status, item.expected);
    }

    globalThis.fetch = async () =>
      jsonResponse(200, {
        access_token: "access-token-value",
        refresh_token: "refresh-token-value",
        expires_in: 3600,
        token_type: "Bearer",
        scope: "agent.read offline_access",
      });

    const approved = await pollDevice(pollRequest(deviceToken));
    const approvedBody = (await approved.json()) as { status: string };
    assert.equal(approved.status, 200);
    assert.equal(approvedBody.status, "authenticated");
    assert.equal("access_token" in approvedBody, false);

    const setCookies = approved.headers.getSetCookie();
    assert.ok(setCookies.length >= 1);
    for (const cookie of setCookies.filter((value) => !value.includes("Max-Age=0"))) {
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/);
      assert.match(cookie, /SameSite=None/);
      assert.match(cookie, /Partitioned/);
      assert.match(cookie, /Path=\//);
    }

    const liveCookies = setCookies.filter((cookie) => !cookie.includes("Max-Age=0"));
    assert.equal(liveCookies.length, 1);
    assert.ok((liveCookies[0] ?? "").length < 200);

    const cookieHeader = setCookies
      .map((cookie) => cookie.split(";", 1)[0] ?? "")
      .filter((pair) => {
        const index = pair.indexOf("=");
        return index > 0 && pair.slice(index + 1).length > 0;
      })
      .join("; ");
    assert.ok(readSessionId(cookieHeader));
    assert.ok(readSessionSeal(cookieHeader));
    assert.equal(inspectSessionCookie(cookieHeader).status, "ok");
  });

  it("treats an unreadable or expired device token as expired", async () => {
    const expired = sealDeviceToken({
      device_code: "device-secret",
      expires_at: Date.now() - 1000,
      interval: 5,
      origin: "https://live-command-map.apps.grok.bot",
    });
    const expiredResponse = await pollDevice(pollRequest(expired));
    assert.equal(((await expiredResponse.json()) as { status: string }).status, "expired");

    const invalidResponse = await pollDevice(pollRequest("not-a-token"));
    assert.equal(((await invalidResponse.json()) as { status: string }).status, "expired");
  });
});
