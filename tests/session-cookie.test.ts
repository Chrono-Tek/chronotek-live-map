import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  clearSessionCookies,
  countSessionCookieChunks,
  readSessionSeal,
  sessionCookies,
} from "../lib/cookies";
import { randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { deriveDeploymentEncryptionKey, resetEncryptionKeyCache, sealJson } from "../lib/crypto";
import { inspectSessionCookie, sealSession, type TokenSession } from "../lib/session";

const ORIGIN = "https://live-command-map.apps.grok.bot";
const CHILD = fileURLToPath(new URL("./session-roundtrip-child.ts", import.meta.url));

function cookieHeaderFromSetCookie(setCookies: string[]): string {
  return setCookies
    .map((cookie) => cookie.split(";", 1)[0] ?? "")
    .filter((pair) => {
      const index = pair.indexOf("=");
      return index > 0 && pair.slice(index + 1).length > 0;
    })
    .join("; ");
}

function jwtLikeToken(kind: string, payloadBytes: number): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: kind })).toString(
    "base64url",
  );
  const payload = Buffer.from(
    JSON.stringify({
      kind,
      scope: "agent.read offline_access",
      jti: randomBytes(16).toString("hex"),
      data: randomBytes(payloadBytes).toString("base64url"),
    }),
  ).toString("base64url");
  const signature = randomBytes(256).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

function largeSession(): TokenSession {
  const accessToken = jwtLikeToken("access", 1800);
  const refreshToken = jwtLikeToken("refresh", 1600);
  return {
    accessToken,
    refreshToken,
    expiresAt: Date.now() + 60 * 60 * 1000,
    origin: ORIGIN,
    scope: "agent.read offline_access",
    tokenType: "Bearer",
  };
}

function runChild(mode: "seal" | "open", input?: string) {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", CHILD, mode],
    {
      input,
      encoding: "utf8",
      env: {
        ...process.env,
        TOKEN_ENCRYPTION_KEY: "",
      },
    },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

describe("session cookies", () => {
  it("compresses, chunks, and round-trips a large token payload", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();

    const session = largeSession();
    const combined = session.accessToken.length + (session.refreshToken?.length ?? 0);
    assert.ok(combined >= 6000, `expected a 6KB token payload, got ${combined}`);

    const uncompressed = Buffer.from(
      JSON.stringify({
        access_token: session.accessToken,
        refresh_token: session.refreshToken,
        expires_at: session.expiresAt,
        origin: session.origin,
        scope: session.scope,
        token_type: session.tokenType,
      }),
      "utf8",
    );
    const compressed = deflateRawSync(uncompressed);
    assert.ok(
      compressed.length <= uncompressed.length,
      `expected deflate not to expand the session payload (${compressed.length} vs ${uncompressed.length})`,
    );
    const sealed = sealSession(session);

    const setCookies = sessionCookies(sealed, ORIGIN);
    for (const cookie of setCookies) {
      assert.ok(
        cookie.length <= 4096,
        `Set-Cookie header exceeded 4096 bytes: ${cookie.length}`,
      );
    }

    assert.ok(sealed.length > 3000, `expected sealed session to exceed 3000 chars, got ${sealed.length}`);
    const liveCookies = setCookies.filter((cookie) => !cookie.includes("Max-Age=0"));
    assert.ok(liveCookies.length >= 2, "expected the sealed session to be chunked");
    assert.ok(liveCookies.every((cookie) => /^clcm_session\.\d+=/.test(cookie)));
    for (const cookie of liveCookies) {
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/);
      assert.match(cookie, /SameSite=None/);
      assert.match(cookie, /Partitioned/);
      assert.match(cookie, /Path=\//);
    }
    for (const cookie of liveCookies) {
      const value = cookie.split(";", 1)[0]?.split("=")[1] ?? "";
      assert.ok(value.length <= 3000, `chunk exceeded 3000 chars: ${value.length}`);
    }

    const header = cookieHeaderFromSetCookie(setCookies);
    assert.equal(readSessionSeal(header), sealed);
    const inspection = inspectSessionCookie(header);
    assert.equal(inspection.status, "ok");
    assert.equal(inspection.session?.accessToken, session.accessToken);
    assert.equal(inspection.session?.refreshToken, session.refreshToken);
    assert.equal(countSessionCookieChunks(header), inspection.chunkCount);

    const cleared = clearSessionCookies(ORIGIN, header);
    for (let i = 0; i < 8; i += 1) {
      assert.ok(cleared.some((cookie) => cookie.startsWith(`clcm_session.${i}=`)));
    }
    assert.ok(cleared.some((cookie) => cookie.startsWith("clcm_session=")));
  });

  it("derives the same key and opens cookies across separate process reloads", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
    const firstKey = deriveDeploymentEncryptionKey().toString("hex");
    resetEncryptionKeyCache();
    const secondKey = deriveDeploymentEncryptionKey().toString("hex");
    assert.equal(firstKey, secondKey);

    const sealed = runChild("seal");
    assert.ok(Number(sealed.accessTokenLength) + Number(sealed.refreshTokenLength) >= 6000);
    const opened = runChild("open", String(sealed.cookieHeader));
    assert.equal(opened.status, "ok");
    assert.equal(opened.origin, ORIGIN);
    assert.equal(opened.accessTokenLength, sealed.accessTokenLength);
    assert.equal(opened.refreshTokenLength, sealed.refreshTokenLength);
    assert.ok(Number(opened.chunkCount) >= 1);
  });

  it("reports missing and unreadable session cookies without token values", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();

    assert.equal(inspectSessionCookie(null).status, "missing_cookie");
    assert.equal(inspectSessionCookie("clcm_session=not-a-valid-seal").status, "decrypt_failed");

    const expired = sealJson({
      access_token: "expired-access",
      refresh_token: null,
      expires_at: Date.now() - 1000,
      origin: ORIGIN,
      scope: "agent.read",
      token_type: "Bearer",
    });
    const inspection = inspectSessionCookie(`clcm_session=${expired}`);
    assert.equal(inspection.status, "expired");
    assert.equal(inspection.session?.accessToken, "expired-access");
  });
});
