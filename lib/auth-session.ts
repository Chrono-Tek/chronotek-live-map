import { refreshAccessToken, sessionFromTokens } from "./oauth";
import { inspectSessionCookie, type TokenSession } from "./session";

export async function loadFreshSession(
  cookieHeader: string | null,
): Promise<{ session: TokenSession; rotated: boolean } | null> {
  const inspection = inspectSessionCookie(cookieHeader);
  const session = inspection.status === "ok" ? inspection.session : null;
  if (!session) return null;

  if (session.expiresAt > Date.now() + 30_000) {
    return { session, rotated: false };
  }

  if (!session.refreshToken) return null;

  const refreshed = await refreshAccessToken({
    origin: session.origin,
    refreshToken: session.refreshToken,
  });
  if (!refreshed.ok) return null;

  return {
    session: sessionFromTokens(refreshed.tokens, session.origin, session.refreshToken),
    rotated: true,
  };
}
