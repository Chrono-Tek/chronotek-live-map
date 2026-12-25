import { loadFreshSession } from "@/lib/auth-session";
import { appendSetCookies, clearSessionCookies, sessionCookies } from "@/lib/cookies";
import { McpClientError, StreamableHttpMcpClient, unwrapToolResult } from "@/lib/mcp";
import { resolveOrigin } from "@/lib/origin";
import { summarizeAgentContext } from "@/lib/sanitize";
import { sealSession } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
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

  try {
    const client = new StreamableHttpMcpClient(loaded.session.accessToken);
    await client.initialize();
    const tools = await client.listTools();
    const contextResult = unwrapToolResult(await client.callTool("get_agent_context"));

    let roster: unknown = null;
    if (tools.some((tool) => tool.name === "get_employees")) {
      try {
        roster = unwrapToolResult(
          await client.callTool("get_employees", { operation: "roster", request: {} }),
        );
      } catch {
        roster = null;
      }
    }

    const summary = summarizeAgentContext({
      context: contextResult,
      roster,
      tools,
      serverName: client.serverName,
      serverVersion: client.serverVersion,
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

    return new Response(JSON.stringify(summary), { status: 200, headers });
  } catch (error) {
    const status = error instanceof McpClientError ? error.status : 502;
    const message = error instanceof Error ? error.message : "MCP request failed.";
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
    });
    if (status === 401 || status === 403) {
      appendSetCookies(headers, clearSessionCookies(origin, request.headers.get("cookie")));
    } else if (loaded.rotated) {
      appendSetCookies(
        headers,
        sessionCookies(sealSession(loaded.session), loaded.session.origin, request.headers.get("cookie")),
      );
    }
    return new Response(JSON.stringify({ error: "mcp_failed", message }), {
      status: status === 401 || status === 403 ? 401 : 502,
      headers,
    });
  }
}
