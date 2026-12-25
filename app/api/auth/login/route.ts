import { randomUrlToken, sha256Base64Url } from "@/lib/crypto";
import { appendSetCookies, pkceCookie } from "@/lib/cookies";
import { buildAuthorizeUrl } from "@/lib/oauth";
import { resolveOrigin } from "@/lib/origin";
import { sealPkce } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = resolveOrigin(request);
  const verifier = randomUrlToken(32);
  const challenge = sha256Base64Url(verifier);
  const state = randomUrlToken(24);
  const sealed = sealPkce({
    verifier,
    state,
    origin,
    createdAt: Date.now(),
  });

  const headers = new Headers({
    Location: buildAuthorizeUrl(origin, challenge, state),
    "Cache-Control": "no-store",
  });
  appendSetCookies(headers, [pkceCookie(sealed, origin)]);

  return new Response(null, { status: 302, headers });
}
