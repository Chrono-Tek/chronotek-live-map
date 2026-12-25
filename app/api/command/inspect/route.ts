import { loadFreshSession } from "@/lib/auth-session";
import { appendSetCookies, clearSessionCookies, sessionCookies } from "@/lib/cookies";
import { inspectCommandEntity } from "@/lib/command/inspect";
import { takeOperatorSlot } from "@/lib/command/limit";
import { operatorScope } from "@/lib/command/scope";
import { McpClientError } from "@/lib/mcp";
import { resolveOrigin } from "@/lib/origin";
import { sealSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const origin = resolveOrigin(request);
  const loaded = await loadFreshSession(request.headers.get("cookie"));
  if (!loaded) {
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
    });
    appendSetCookies(headers, clearSessionCookies(origin, request.headers.get("cookie")));
    return new Response(JSON.stringify({ error: "unauthenticated" }), { status: 401, headers });
  }

  const body = (await request.json().catch(() => null)) as { targetKey?: string } | null;
  if (!body?.targetKey) {
    return Response.json({ error: "missing_target" }, { status: 400 });
  }

  const slot = takeOperatorSlot(`inspect:${operatorScope(loaded.session.accessToken)}`, 12);
  if (!slot.ok) {
    return new Response(
      JSON.stringify({
        error: "rate_limited",
        message: "Detail is being requested too quickly. Try again in a moment.",
      }),
      {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "private, no-store",
          "Retry-After": String(slot.retryAfterSeconds),
        },
      },
    );
  }

  try {
    const detail = await inspectCommandEntity({
      accessToken: loaded.session.accessToken,
      targetKey: body.targetKey,
    });
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
    });
    if (loaded.rotated) {
      appendSetCookies(
        headers,
        sessionCookies(sealSession(loaded.session), loaded.session.origin, request.headers.get("cookie")),
      );
    }
    return new Response(JSON.stringify(detail), { status: 200, headers });
  } catch (error) {
    const status = error instanceof McpClientError ? error.status : 502;
    return Response.json(
      {
        error: "inspect_failed",
        message: error instanceof Error ? error.message : "Detail could not be loaded.",
      },
      { status: status === 401 || status === 403 ? 401 : 502 },
    );
  }
}
