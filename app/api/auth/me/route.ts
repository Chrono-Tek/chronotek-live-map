import { loadFreshSession } from "@/lib/auth-session";
import { appendSetCookies, sessionCookies } from "@/lib/cookies";
import { resolveOAuthClientId } from "@/lib/oauth";
import { callbackUrl, resolveOrigin } from "@/lib/origin";
import {
  inspectSessionCookie,
  sealSession,
  sessionIsAuthenticated,
  type SessionStatusCode,
} from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = resolveOrigin(request);
  const cookieHeader = request.headers.get("cookie");
  const inspection = inspectSessionCookie(cookieHeader);
  const loaded = inspection.status === "ok" ? await loadFreshSession(cookieHeader) : null;
  const authenticated = sessionIsAuthenticated(loaded?.session ?? null);

  let sessionStatus: SessionStatusCode = inspection.status;
  if (inspection.status === "ok" && !authenticated) {
    sessionStatus = "expired";
  } else if (authenticated) {
    sessionStatus = "ok";
  }

  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "private, no-store",
  });

  if (loaded?.rotated) {
    appendSetCookies(
      headers,
      sessionCookies(sealSession(loaded.session), loaded.session.origin, cookieHeader),
    );
  }

  return new Response(
    JSON.stringify({
      authenticated,
      session_status: sessionStatus,
      cookie_chunk_count: inspection.chunkCount,
      origin,
      clientId: resolveOAuthClientId(origin),
      redirectUri: callbackUrl(origin),
    }),
    { status: 200, headers },
  );
}
