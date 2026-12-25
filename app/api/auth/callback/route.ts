import {
  appendSetCookies,
  clearPkceCookie,
  parseCookies,
  sessionCookies,
} from "@/lib/cookies";
import { PKCE_COOKIE } from "@/lib/constants";
import {
  exchangeAuthorizationCode,
  sessionFromTokens,
  validateCallbackIssuer,
} from "@/lib/oauth";
import { resolveOrigin } from "@/lib/origin";
import { readPkce, sealSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function redirectHome(origin: string, params?: Record<string, string>, cookies: string[] = []) {
  const url = new URL("/", origin);
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value) url.searchParams.set(key, value);
    }
  }
  const headers = new Headers({
    Location: url.toString(),
    "Cache-Control": "no-store",
  });
  appendSetCookies(headers, cookies);
  return new Response(null, { status: 302, headers });
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const origin = resolveOrigin(request);
  const cookies = parseCookies(request.headers.get("cookie"));
  const pkce = readPkce(cookies[PKCE_COOKIE]);
  const clearPkce = [clearPkceCookie(pkce?.origin ?? origin)];

  const oauthError = requestUrl.searchParams.get("error");
  if (oauthError) {
    return redirectHome(
      origin,
      {
        oauth_error: oauthError,
        oauth_error_description: requestUrl.searchParams.get("error_description") ?? "",
      },
      clearPkce,
    );
  }

  const code = requestUrl.searchParams.get("code");
  const state = requestUrl.searchParams.get("state");
  const iss = requestUrl.searchParams.get("iss");

  if (!validateCallbackIssuer(iss)) {
    return redirectHome(
      origin,
      {
        oauth_error: "invalid_issuer",
        oauth_error_description: `Authorization response issuer did not match Chronotek: ${iss}`,
      },
      clearPkce,
    );
  }

  if (!pkce) {
    return redirectHome(
      origin,
      {
        oauth_error: "missing_pkce_session",
        oauth_error_description:
          "The PKCE login cookie was missing or expired. Start sign-in again from this app.",
      },
      clearPkce,
    );
  }

  if (!state || state !== pkce.state) {
    return redirectHome(
      origin,
      {
        oauth_error: "invalid_state",
        oauth_error_description: "OAuth state did not match the value stored for this browser.",
      },
      clearPkce,
    );
  }

  if (!code) {
    return redirectHome(
      origin,
      {
        oauth_error: "missing_code",
        oauth_error_description: "Authorization callback did not include an authorization code.",
      },
      clearPkce,
    );
  }

  const exchanged = await exchangeAuthorizationCode({
    origin: pkce.origin,
    code,
    verifier: pkce.verifier,
  });

  if (!exchanged.ok) {
    return redirectHome(
      origin,
      {
        oauth_error: exchanged.error.error,
        oauth_error_description: exchanged.error.errorDescription,
      },
      clearPkce,
    );
  }

  const session = sessionFromTokens(exchanged.tokens, pkce.origin, null);
  return redirectHome(origin, { auth: "ok" }, [
    ...clearPkce,
    ...sessionCookies(sealSession(session), pkce.origin, request.headers.get("cookie")),
  ]);
}
