import { randomBytes } from "node:crypto";
import { sessionCookies, readSessionSeal } from "../lib/cookies";
import { resetEncryptionKeyCache } from "../lib/crypto";
import { inspectSessionCookie, sealSession, type TokenSession } from "../lib/session";

const ORIGIN = "https://live-command-map.apps.grok.bot";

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
  return {
    accessToken: jwtLikeToken("access", 1800),
    refreshToken: jwtLikeToken("refresh", 1600),
    expiresAt: Date.now() + 60 * 60 * 1000,
    origin: ORIGIN,
    scope: "agent.read offline_access",
    tokenType: "Bearer",
  };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  delete process.env.TOKEN_ENCRYPTION_KEY;
  resetEncryptionKeyCache();

  const mode = process.argv[2];
  if (mode === "seal") {
    const session = largeSession();
    const sealed = sealSession(session);
    const cookies = sessionCookies(sealed, ORIGIN);
    const liveCookie = cookies.find((cookie) => !cookie.includes("Max-Age=0")) ?? "";
    process.stdout.write(
      JSON.stringify({
        sealedLength: sealed.length,
        cookieHeader: cookieHeaderFromSetCookie(cookies),
        setCookieCount: cookies.filter((cookie) => !cookie.includes("Max-Age=0")).length,
        setCookieBytes: liveCookie.length,
        accessTokenLength: session.accessToken.length,
        refreshTokenLength: session.refreshToken?.length ?? 0,
      }),
    );
    return;
  }

  if (mode === "open") {
    const cookieHeader = (await readStdin()).trim();
    const inspection = inspectSessionCookie(cookieHeader);
    const sealed = readSessionSeal(cookieHeader);
    process.stdout.write(
      JSON.stringify({
        status: inspection.status,
        chunkCount: inspection.chunkCount,
        sealedLength: sealed?.length ?? 0,
        accessTokenLength: inspection.session?.accessToken.length ?? 0,
        refreshTokenLength: inspection.session?.refreshToken?.length ?? 0,
        origin: inspection.session?.origin ?? null,
      }),
    );
    return;
  }

  throw new Error(`Unknown mode: ${mode}`);
}

void main();
