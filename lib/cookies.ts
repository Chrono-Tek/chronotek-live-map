import {
  PKCE_COOKIE,
  PKCE_MAX_AGE_SECONDS,
  SESSION_COOKIE,
  SESSION_COOKIE_PREFIX,
  SESSION_ID_BYTES,
  SESSION_ID_PREFIX,
  SESSION_MAX_AGE_SECONDS,
} from "./constants";
import { randomUrlToken } from "./crypto";
import { deleteStoredSession, loadSealedSession, saveSealedSession } from "./session-store";

export type CookieOptions = {
  maxAge: number;
  secure: boolean;
  sameSite?: "Lax" | "None";
  partitioned?: boolean;
};

function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const sameSite = options.sameSite ?? "Lax";
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    `SameSite=${sameSite}`,
    `Max-Age=${options.maxAge}`,
  ];
  if (options.secure) parts.push("Secure");
  if (options.partitioned && options.secure && sameSite === "None") parts.push("Partitioned");
  return parts.join("; ");
}

function sessionCookieOptions(origin: string, maxAge: number): CookieOptions {
  const secure = cookieSecureForOrigin(origin);
  if (secure) {
    return { maxAge, secure: true, sameSite: "None", partitioned: true };
  }
  return { maxAge, secure: false, sameSite: "Lax" };
}

export function parseCookies(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name) cookies[name] = value;
  }
  return cookies;
}

export function cookieSecureForOrigin(origin: string): boolean {
  return origin.startsWith("https://");
}

export function pkceCookie(value: string, origin: string): string {
  return serializeCookie(PKCE_COOKIE, value, {
    maxAge: PKCE_MAX_AGE_SECONDS,
    secure: cookieSecureForOrigin(origin),
  });
}

export function clearPkceCookie(origin: string): string {
  return serializeCookie(PKCE_COOKIE, "", {
    maxAge: 0,
    secure: cookieSecureForOrigin(origin),
  });
}

export function sessionChunkName(index: number): string {
  return `${SESSION_COOKIE}.${index}`;
}

function legacyChunkName(index: number): string {
  return `${SESSION_COOKIE_PREFIX}${index}`;
}

function clearCookie(name: string, origin: string): string {
  return serializeCookie(name, "", sessionCookieOptions(origin, 0));
}

export function createSessionId(): string {
  return `${SESSION_ID_PREFIX}${randomUrlToken(SESSION_ID_BYTES)}`;
}

export function isServerSessionId(value: string | null | undefined): value is string {
  if (!value || !value.startsWith(SESSION_ID_PREFIX)) return false;
  const token = value.slice(SESSION_ID_PREFIX.length);
  return token.length >= 32 && /^[A-Za-z0-9_-]+$/.test(token);
}

export function readSessionId(cookieHeader: string | null): string | null {
  const value = parseCookies(cookieHeader)[SESSION_COOKIE];
  return isServerSessionId(value) ? value : null;
}

function isLegacyChunkedCookieName(name: string): boolean {
  if (name === `${SESSION_COOKIE_PREFIX}count`) return true;
  if (new RegExp(`^${SESSION_COOKIE}\\.\\d+$`).test(name)) return true;
  if (new RegExp(`^${SESSION_COOKIE_PREFIX}\\d+$`).test(name)) return true;
  return false;
}

export function legacySessionCookieNames(cookieHeader: string | null): string[] {
  const cookies = parseCookies(cookieHeader);
  return Object.keys(cookies).filter((name) => isLegacyChunkedCookieName(name));
}

function clearLegacySessionCookies(origin: string, requestCookieHeader: string | null): string[] {
  return legacySessionCookieNames(requestCookieHeader).map((name) => clearCookie(name, origin));
}

export function sessionCookies(
  sealed: string,
  origin: string,
  requestCookieHeader: string | null = null,
): string[] {
  const existingId = readSessionId(requestCookieHeader);
  const sessionId = existingId ?? createSessionId();
  saveSealedSession(sessionId, sealed);

  const writes = [
    serializeCookie(SESSION_COOKIE, sessionId, sessionCookieOptions(origin, SESSION_MAX_AGE_SECONDS)),
    ...clearLegacySessionCookies(origin, requestCookieHeader),
  ];
  return writes;
}

export function clearSessionCookies(origin: string, requestCookieHeader: string | null): string[] {
  const sessionId = readSessionId(requestCookieHeader);
  if (sessionId) deleteStoredSession(sessionId);

  return [
    clearCookie(SESSION_COOKIE, origin),
    ...clearLegacySessionCookies(origin, requestCookieHeader),
  ];
}

function readIndexedChunks(
  cookies: Record<string, string>,
  nameForIndex: (index: number) => string,
): string | null {
  if (!cookies[nameForIndex(0)]) return null;
  let sealed = "";
  for (let i = 0; i < 20; i += 1) {
    const chunk = cookies[nameForIndex(i)];
    if (!chunk) break;
    sealed += chunk;
  }
  return sealed || null;
}

export function countSessionCookieChunks(cookieHeader: string | null): number {
  const cookies = parseCookies(cookieHeader);
  if (isServerSessionId(cookies[SESSION_COOKIE])) return 1;

  let dotted = 0;
  while (cookies[sessionChunkName(dotted)]) dotted += 1;
  if (dotted > 0) return dotted;

  let legacy = 0;
  while (cookies[legacyChunkName(legacy)]) legacy += 1;
  if (legacy > 0) return legacy;

  return cookies[SESSION_COOKIE] ? 1 : 0;
}

export function hasSessionCookieMaterial(cookieHeader: string | null): boolean {
  return countSessionCookieChunks(cookieHeader) > 0;
}

function readLegacySessionSeal(cookieHeader: string | null): string | null {
  const cookies = parseCookies(cookieHeader);
  const dotted = readIndexedChunks(cookies, sessionChunkName);
  if (dotted) return dotted;

  const legacyCount = Number(cookies[`${SESSION_COOKIE_PREFIX}count`] ?? "0");
  if (Number.isInteger(legacyCount) && legacyCount > 0 && legacyCount <= 20) {
    let sealed = "";
    for (let i = 0; i < legacyCount; i += 1) {
      const chunk = cookies[legacyChunkName(i)];
      if (!chunk) return null;
      sealed += chunk;
    }
    if (sealed) return sealed;
  }

  const legacy = readIndexedChunks(cookies, legacyChunkName);
  if (legacy) return legacy;

  const inline = cookies[SESSION_COOKIE] || null;
  if (!inline || isServerSessionId(inline)) return null;
  return inline;
}

export function readSessionSeal(cookieHeader: string | null): string | null {
  const sessionId = readSessionId(cookieHeader);
  if (sessionId) return loadSealedSession(sessionId);
  return readLegacySessionSeal(cookieHeader);
}

export function appendSetCookies(headers: Headers, cookies: string[]): void {
  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }
}
