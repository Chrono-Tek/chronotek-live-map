import { sealDeviceToken } from "@/lib/device-session";
import { startDeviceAuthorization } from "@/lib/oauth";
import { resolveOrigin } from "@/lib/origin";
import { trustedMutation } from "@/lib/request-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const origin = resolveOrigin(request);
  if (!trustedMutation(request, origin)) {
    return Response.json({ error: "untrusted_origin" }, { status: 403 });
  }

  const started = await startDeviceAuthorization(origin);
  if (!started.ok) {
    return Response.json(
      {
        error: started.error.error,
        message: started.error.errorDescription || "Device sign-in could not start.",
      },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }

  const deviceToken = sealDeviceToken({
    device_code: started.device.deviceCode,
    expires_at: Date.now() + started.device.expiresIn * 1000,
    interval: started.device.interval,
    origin,
  });

  return Response.json(
    {
      user_code: started.device.userCode,
      verification_uri: started.device.verificationUri,
      verification_uri_complete: started.device.verificationUriComplete,
      expires_in: started.device.expiresIn,
      interval: started.device.interval,
      device_token: deviceToken,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
