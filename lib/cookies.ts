import {
  PKCE_COOKIE,
  PKCE_MAX_AGE_SECONDS,
  SESSION_CHUNK_SIZE,
  SESSION_CLEAR_CHUNK_COUNT,
  SESSION_COOKIE,
  SESSION_COOKIE_PREFIX,
  SESSION_MAX_AGE_SECONDS,
} from "./constants";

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

function chunkSessionValue(sealed: string): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < sealed.length; i += SESSION_CHUNK_SIZE) {
    chunks.push(sealed.slice(i, i + SESSION_CHUNK_SIZE));
  }
  return chunks;
}

function clearCookie(name: string, origin: string): string {
  return serializeCookie(name, "", sessionCookieOptions(origin, 0));
}

function collectSessionCookieNames(cookieHeader: string | null): Set<string> {
  const names = new Set<string>([SESSION_COOKIE, `${SESSION_COOKIE_PREFIX}count`]);
  for (let i = 0; i < SESSION_CLEAR_CHUNK_COUNT; i += 1) {
    names.add(sessionChunkName(i));
    names.add(legacyChunkName(i));
  }
  const cookies = parseCookies(cookieHeader);
  for (const name of Object.keys(cookies)) {
    if (
      name === SESSION_COOKIE ||
      name.startsWith(`${SESSION_COOKIE}.`) ||
      name.startsWith(SESSION_COOKIE_PREFIX)
    ) {
      names.add(name);
    }
  }
  return names;
}

export function sessionCookies(sealed: string, origin: string): string[] {
  const options = sessionCookieOptions(origin, SESSION_MAX_AGE_SECONDS);
  const clearNames = collectSessionCookieNames(null);
  const writes: string[] = [];

  if (sealed.length <= SESSION_CHUNK_SIZE) {
    writes.push(serializeCookie(SESSION_COOKIE, sealed, options));
    for (const name of clearNames) {
      if (name !== SESSION_COOKIE) writes.push(clearCookie(name, origin));
    }
    return writes;
  }

  const chunks = chunkSessionValue(sealed);
  writes.push(clearCookie(SESSION_COOKIE, origin));
  writes.push(clearCookie(`${SESSION_COOKIE_PREFIX}count`, origin));
  chunks.forEach((chunk, index) => {
    writes.push(serializeCookie(sessionChunkName(index), chunk, options));
  });
  for (const name of clearNames) {
    if (name === SESSION_COOKIE || name === `${SESSION_COOKIE_PREFIX}count`) continue;
    const match = name.match(new RegExp(`^${SESSION_COOKIE}\\.(\\d+)$`));
    const index = match ? Number(match[1]) : -1;
    if (index >= 0 && index < chunks.length) continue;
    writes.push(clearCookie(name, origin));
  }
  return writes;
}

export function clearSessionCookies(origin: string, requestCookieHeader: string | null): string[] {
  return [...collectSessionCookieNames(requestCookieHeader)].map((name) => clearCookie(name, origin));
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

export function readSessionSeal(cookieHeader: string | null): string | null {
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

  return cookies[SESSION_COOKIE] || null;
}

export function appendSetCookies(headers: Headers, cookies: string[]): void {
  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }
}
