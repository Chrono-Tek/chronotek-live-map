import { appendSetCookies, sessionCookies } from "@/lib/cookies";
import { readDeviceToken } from "@/lib/device-session";
import { pollDeviceAuthorization, sessionFromTokens } from "@/lib/oauth";
import { resolveOrigin } from "@/lib/origin";
import { trustedMutation } from "@/lib/request-guard";
import { sealSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const origin = resolveOrigin(request);
  if (!trustedMutation(request, origin)) {
    return Response.json({ error: "untrusted_origin" }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as { device_token?: string } | null;
  const device = readDeviceToken(body?.device_token);
  if (!device) {
    return Response.json({ status: "expired" }, { status: 200, headers: { "Cache-Control": "no-store" } });
  }
  if (device.expires_at <= Date.now()) {
    return Response.json({ status: "expired" }, { status: 200, headers: { "Cache-Control": "no-store" } });
  }

  const polled = await pollDeviceAuthorization({
    origin: device.origin || origin,
    deviceCode: device.device_code,
  });

  if (polled.status !== "authenticated") {
    if (polled.status === "error") {
      return Response.json(
        {
          status: "error",
          error: polled.error.error,
          message: polled.error.errorDescription || "Device sign-in could not be completed.",
        },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }
    return Response.json(
      { status: polled.status },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  }

  const session = sessionFromTokens(polled.tokens, device.origin || origin, null);
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "private, no-store",
  });
  appendSetCookies(
    headers,
    sessionCookies(sealSession(session), session.origin, request.headers.get("cookie")),
  );
  return new Response(JSON.stringify({ status: "authenticated" }), { status: 200, headers });
}
