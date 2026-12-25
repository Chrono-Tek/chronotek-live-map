import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  clearSessionCookies,
  countSessionCookieChunks,
  readSessionId,
  readSessionSeal,
  sessionCookies,
} from "../lib/cookies";
import { deriveDeploymentEncryptionKey, resetEncryptionKeyCache, sealJson } from "../lib/crypto";
import { inspectSessionCookie, sealSession, type TokenSession } from "../lib/session";
import {
  hashSessionId,
  loadSealedSession,
  resetSessionMemoryCache,
  storedSessionExistsInMemory,
  storedSessionExistsOnDisk,
} from "../lib/session-store";

const ORIGIN = "https://live-command-map.apps.grok.bot";
const CHILD = fileURLToPath(new URL("./session-roundtrip-child.ts", import.meta.url));
const STORE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "clcm-session-test-"));

before(() => {
  process.env.SESSION_STORE_DIR = STORE_DIR;
});

after(() => {
  fs.rmSync(STORE_DIR, { recursive: true, force: true });
});

function cookieHeaderFromSetCookie(setCookies: string[]): string {
  return setCookies
    .map((cookie) => cookie.split(";", 1)[0] ?? "")
    .filter((pair) => {
      const index = pair.indexOf("=");
      return index > 0 && pair.slice(index + 1).length > 0;
    })
    .join("; ");
}

function liveSetCookies(setCookies: string[]): string[] {
  return setCookies.filter((cookie) => !cookie.includes("Max-Age=0"));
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

function largeSession(overrides: Partial<TokenSession> = {}): TokenSession {
  return {
    accessToken: jwtLikeToken("access", 1800),
    refreshToken: jwtLikeToken("refresh", 1600),
    expiresAt: Date.now() + 60 * 60 * 1000,
    origin: ORIGIN,
    scope: "agent.read offline_access",
    tokenType: "Bearer",
    ...overrides,
  };
}

function runChild(mode: "seal" | "open", input?: string) {
  const result = spawnSync(process.execPath, ["--import", "tsx", CHILD, mode], {
    input,
    encoding: "utf8",
    env: {
      ...process.env,
      TOKEN_ENCRYPTION_KEY: "",
      SESSION_STORE_DIR: STORE_DIR,
    },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

describe("session cookies", () => {
  it("stores large OAuth tokens server-side and emits a single tiny session cookie", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
    resetSessionMemoryCache();

    const session = largeSession({
      accessToken: "a".repeat(4000),
      refreshToken: "r".repeat(4000),
    });
    assert.equal(session.accessToken.length, 4000);
    assert.equal(session.refreshToken?.length, 4000);

    const sealed = sealSession(session);
    const setCookies = sessionCookies(sealed, ORIGIN);
    const liveCookies = liveSetCookies(setCookies);

    assert.equal(liveCookies.length, 1, "expected a single live Set-Cookie header");
    assert.equal(setCookies.length, 1, "expected no legacy clearing headers without an incoming Cookie");
    const setCookie = liveCookies[0] ?? "";
    assert.ok(setCookie.length < 200, `Set-Cookie header exceeded 200 bytes: ${setCookie.length}`);
    assert.match(setCookie, /^clcm_session=sid\.[A-Za-z0-9_-]+=?/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=None/);
    assert.match(setCookie, /Partitioned/);
    assert.match(setCookie, /Path=\//);

    const header = cookieHeaderFromSetCookie(setCookies);
    assert.ok(header.length < 100, `Cookie header exceeded 100 bytes: ${header.length}`);
    const sessionId = readSessionId(header);
    assert.ok(sessionId);
    assert.equal(readSessionSeal(header), sealed);

    const inspection = inspectSessionCookie(header);
    assert.equal(inspection.status, "ok");
    assert.equal(inspection.session?.accessToken, session.accessToken);
    assert.equal(inspection.session?.refreshToken, session.refreshToken);
    assert.equal(countSessionCookieChunks(header), 1);
    assert.equal(inspection.chunkCount, 1);

    const diskPath = path.join(STORE_DIR, hashSessionId(sessionId!));
    const diskRaw = fs.readFileSync(diskPath, "utf8");
    assert.doesNotMatch(diskRaw, /a{32}/);
    assert.doesNotMatch(diskRaw, /r{32}/);
    const diskRecord = JSON.parse(diskRaw) as { sealed?: string };
    assert.equal(typeof diskRecord.sealed, "string");
    assert.notEqual(diskRecord.sealed, session.accessToken);
  });

  it("reads a cold in-memory cache from the encrypted disk store", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
    resetSessionMemoryCache();

    const session = largeSession();
    const sealed = sealSession(session);
    const header = cookieHeaderFromSetCookie(sessionCookies(sealed, ORIGIN));
    const sessionId = readSessionId(header);
    assert.ok(sessionId);
    assert.equal(storedSessionExistsInMemory(sessionId!), true);
    assert.equal(storedSessionExistsOnDisk(sessionId!), true);

    resetSessionMemoryCache();
    assert.equal(storedSessionExistsInMemory(sessionId!), false);

    const inspection = inspectSessionCookie(header);
    assert.equal(inspection.status, "ok");
    assert.equal(inspection.session?.accessToken, session.accessToken);
    assert.equal(inspection.session?.refreshToken, session.refreshToken);
    assert.equal(storedSessionExistsInMemory(sessionId!), true);
    assert.equal(loadSealedSession(sessionId!), sealed);
  });

  it("updates the stored session when tokens refresh", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
    resetSessionMemoryCache();

    const original = largeSession({ accessToken: "original-access-token" });
    const header = cookieHeaderFromSetCookie(sessionCookies(sealSession(original), ORIGIN));
    const sessionId = readSessionId(header);
    assert.ok(sessionId);

    const refreshed = largeSession({
      accessToken: "refreshed-access-token",
      refreshToken: original.refreshToken,
    });
    const refreshedCookies = sessionCookies(sealSession(refreshed), ORIGIN, header);
    const refreshedHeader = cookieHeaderFromSetCookie(refreshedCookies);
    assert.equal(readSessionId(refreshedHeader), sessionId);

    const inspection = inspectSessionCookie(refreshedHeader);
    assert.equal(inspection.status, "ok");
    assert.equal(inspection.session?.accessToken, "refreshed-access-token");
    assert.equal(inspection.session?.refreshToken, original.refreshToken);
    assert.ok(loadSealedSession(sessionId!));
  });

  it("deletes the stored session from memory and disk on logout", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
    resetSessionMemoryCache();

    const session = largeSession();
    const header = cookieHeaderFromSetCookie(sessionCookies(sealSession(session), ORIGIN));
    const sessionId = readSessionId(header);
    assert.ok(sessionId);
    assert.equal(storedSessionExistsInMemory(sessionId!), true);
    assert.equal(storedSessionExistsOnDisk(sessionId!), true);

    const cleared = clearSessionCookies(ORIGIN, header);
    assert.ok(cleared.some((cookie) => cookie.startsWith("clcm_session=") && cookie.includes("Max-Age=0")));
    assert.equal(
      cleared.some((cookie) => cookie.startsWith("clcm_session.")),
      false,
      "logout should not emit unused legacy chunk clears",
    );
    assert.equal(storedSessionExistsInMemory(sessionId!), false);
    assert.equal(storedSessionExistsOnDisk(sessionId!), false);
    assert.equal(inspectSessionCookie(header).status, "decrypt_failed");
  });

  it("clears legacy chunked cookies only when they are present on the request", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
    resetSessionMemoryCache();

    const sealed = sealSession(largeSession());
    const withoutLegacy = sessionCookies(sealed, ORIGIN, "clcm_pkce=abc");
    assert.equal(withoutLegacy.length, 1);
    assert.equal(
      withoutLegacy.some((cookie) => /clcm_session[._]/.test(cookie.split(";", 1)[0] ?? "")),
      false,
    );

    const incoming =
      "clcm_session.0=aaa; clcm_session.2=ccc; clcm_session_1=bbb; clcm_session_count=2; other=1";
    const withLegacy = sessionCookies(sealed, ORIGIN, incoming);
    const clearedNames = withLegacy
      .filter((cookie) => cookie.includes("Max-Age=0"))
      .map((cookie) => cookie.split("=", 1)[0]);
    assert.deepEqual(clearedNames.sort(), [
      "clcm_session.0",
      "clcm_session.2",
      "clcm_session_1",
      "clcm_session_count",
    ]);
    assert.equal(
      withLegacy.some((cookie) => cookie.startsWith("clcm_session.1=")),
      false,
    );
    assert.equal(
      withLegacy.some((cookie) => cookie.startsWith("clcm_session_0=")),
      false,
    );

    const logoutClears = clearSessionCookies(ORIGIN, incoming);
    const logoutNames = logoutClears.map((cookie) => cookie.split("=", 1)[0]).sort();
    assert.deepEqual(logoutNames, [
      "clcm_session",
      "clcm_session.0",
      "clcm_session.2",
      "clcm_session_1",
      "clcm_session_count",
    ]);
  });

  it("reads a legacy inline sealed cookie without crashing", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
    resetSessionMemoryCache();

    const session = largeSession({
      accessToken: "legacy-access",
      refreshToken: "legacy-refresh",
    });
    const sealed = sealSession(session);
    const inspection = inspectSessionCookie(`clcm_session=${sealed}`);
    assert.equal(inspection.status, "ok");
    assert.equal(inspection.session?.accessToken, "legacy-access");
    assert.equal(inspection.session?.refreshToken, "legacy-refresh");
  });

  it("derives the same key and opens sessions across separate process reloads", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
    const firstKey = deriveDeploymentEncryptionKey().toString("hex");
    resetEncryptionKeyCache();
    const secondKey = deriveDeploymentEncryptionKey().toString("hex");
    assert.equal(firstKey, secondKey);

    const sealed = runChild("seal");
    assert.ok(Number(sealed.accessTokenLength) + Number(sealed.refreshTokenLength) >= 6000);
    assert.ok(Number(sealed.setCookieBytes) < 200);
    const opened = runChild("open", String(sealed.cookieHeader));
    assert.equal(opened.status, "ok");
    assert.equal(opened.origin, ORIGIN);
    assert.equal(opened.accessTokenLength, sealed.accessTokenLength);
    assert.equal(opened.refreshTokenLength, sealed.refreshTokenLength);
    assert.equal(Number(opened.chunkCount), 1);
  });

  it("reports missing and unreadable session cookies without token values", () => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
    resetEncryptionKeyCache();
    resetSessionMemoryCache();

    assert.equal(inspectSessionCookie(null).status, "missing_cookie");
    assert.equal(inspectSessionCookie("clcm_session=not-a-valid-seal").status, "decrypt_failed");
    assert.equal(
      inspectSessionCookie("clcm_session=sid.not-a-real-session-id-value-0123456789abcd").status,
      "decrypt_failed",
    );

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

  it("keeps localhost cookies on SameSite=Lax without Secure", () => {
    const setCookie = sessionCookies(sealSession(largeSession()), "http://localhost:3000")[0] ?? "";
    assert.match(setCookie, /SameSite=Lax/);
    assert.doesNotMatch(setCookie, /(?:^|; )Secure(?:;|$)/);
    assert.doesNotMatch(setCookie, /Partitioned/);
    assert.ok(setCookie.length < 200);
  });
});
