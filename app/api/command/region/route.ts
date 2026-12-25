import { loadFreshSession } from "@/lib/auth-session";
import { appendSetCookies, sessionCookies } from "@/lib/cookies";
import { clearCachePrefix } from "@/lib/command/cache";
import { operatorCachePrefix } from "@/lib/command/scope";
import { openRef } from "@/lib/command/opaque";
import { capabilityIds, hasCapability, unwrapChronotekPayload } from "@/lib/command/parse";
import { StreamableHttpMcpClient, unwrapToolResult } from "@/lib/mcp";
import { sealSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const loaded = await loadFreshSession(request.headers.get("cookie"));
  if (!loaded) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as { regionKey?: string } | null;
  const region = openRef(body?.regionKey);
  if (!region || region.kind !== "region") {
    return Response.json({ error: "invalid_region" }, { status: 400 });
  }

  try {
    const client = new StreamableHttpMcpClient(loaded.session.accessToken);
    await client.initialize();
    const context = unwrapChronotekPayload(unwrapToolResult(await client.callTool("get_agent_context")));
    const capabilities = capabilityIds(context);
    if (!hasCapability(capabilities, "agent.region.switch")) {
      return Response.json({ error: "region_switch_unavailable" }, { status: 403 });
    }
    unwrapToolResult(await client.callTool("switch_region", { region_id: region.id }));
    clearCachePrefix(operatorCachePrefix(loaded.session.accessToken));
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
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  } catch (error) {
    return Response.json(
      {
        error: "region_switch_failed",
        message: error instanceof Error ? error.message : "The viewing region could not be changed.",
      },
      { status: 502 },
    );
  }
}
