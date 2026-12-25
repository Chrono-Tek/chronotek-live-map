import { appendSetCookies, clearSessionCookies } from "@/lib/cookies";
import { revokeToken } from "@/lib/oauth";
import { resolveOrigin } from "@/lib/origin";
import { readSessionFromCookieHeader } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const origin = resolveOrigin(request);
  const session = readSessionFromCookieHeader(request.headers.get("cookie"));

  if (session?.refreshToken) {
    await revokeToken({
      origin: session.origin,
      token: session.refreshToken,
      hint: "refresh_token",
    });
  }
  if (session?.accessToken) {
    await revokeToken({
      origin: session.origin,
      token: session.accessToken,
      hint: "access_token",
    });
  }

  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  appendSetCookies(headers, clearSessionCookies(origin, request.headers.get("cookie")));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
