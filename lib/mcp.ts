import { APP_NAME, APP_VERSION, MCP_ENDPOINT } from "./constants";

type JsonRpcId = number | string;

type JsonRpcResponse = {
  jsonrpc?: string;
  id?: JsonRpcId;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

export type McpTool = {
  name: string;
  description?: string;
};

export class McpClientError extends Error {
  status: number;
  retryAfterSeconds: number | null;
  constructor(message: string, status = 502, retryAfterSeconds: number | null = null) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function retryAfterSeconds(response: Response): number | null {
  const raw = response.headers.get("retry-after");
  if (!raw) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function parseSseMessages(raw: string): unknown[] {
  const messages: unknown[] = [];
  const events = raw.split(/\r?\n\r?\n/);
  for (const event of events) {
    const dataLines = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const data = dataLines.join("\n");
    if (!data || data === "[DONE]") continue;
    try {
      messages.push(JSON.parse(data));
    } catch {
      // Ignore keep-alives and non-JSON frames.
    }
  }
  return messages;
}

async function readMcpPayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "";
  const raw = await response.text();
  if (!raw) return null;

  if (contentType.includes("text/event-stream") || raw.includes("data:")) {
    const messages = parseSseMessages(raw);
    return messages.length === 1 ? messages[0] : messages;
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new McpClientError("MCP server returned a response that was neither JSON nor SSE.");
  }
}

function pickRpcResponse(payload: unknown, id: JsonRpcId): JsonRpcResponse | null {
  const candidates = Array.isArray(payload) ? payload : [payload];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const message = candidate as JsonRpcResponse;
    if (message.id === id) return message;
  }
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const message = candidate as JsonRpcResponse;
    if (message.result !== undefined || message.error) return message;
  }
  return null;
}

export class StreamableHttpMcpClient {
  private sessionId: string | null = null;
  private protocolVersion = "2025-03-26";
  private nextId = 1;
  serverName: string | null = null;
  serverVersion: string | null = null;

  constructor(private readonly accessToken: string) {}

  private headers(): Headers {
    const headers = new Headers({
      Authorization: `Bearer ${this.accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    });
    if (this.sessionId) headers.set("Mcp-Session-Id", this.sessionId);
    if (this.protocolVersion) headers.set("MCP-Protocol-Version", this.protocolVersion);
    return headers;
  }

  private captureSession(response: Response): void {
    const sessionId = response.headers.get("mcp-session-id");
    if (sessionId) this.sessionId = sessionId;
  }

  private async post(body: unknown): Promise<Response> {
    const response = await fetch(MCP_ENDPOINT, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    this.captureSession(response);
    return response;
  }

  async initialize(): Promise<void> {
    const id = this.nextId++;
    const response = await this.post({
      jsonrpc: "2.0",
      id,
      method: "initialize",
      params: {
        protocolVersion: this.protocolVersion,
        capabilities: {},
        clientInfo: { name: APP_NAME, version: APP_VERSION },
      },
    });

    if (response.status === 401 || response.status === 403) {
      throw new McpClientError("Chronotek MCP rejected the access token.", response.status);
    }
    if (response.status === 429) {
      throw new McpClientError(
        "Chronotek MCP rate-limited initialize.",
        429,
        retryAfterSeconds(response),
      );
    }
    if (!response.ok) {
      throw new McpClientError(`MCP initialize failed with HTTP ${response.status}.`, 502);
    }

    const payload = await readMcpPayload(response);
    const rpc = pickRpcResponse(payload, id);
    if (!rpc) throw new McpClientError("MCP initialize returned no JSON-RPC result.");
    if (rpc.error) {
      throw new McpClientError(rpc.error.message || "MCP initialize returned an error.");
    }

    const result = (rpc.result ?? {}) as {
      protocolVersion?: string;
      serverInfo?: { name?: string; version?: string };
    };
    if (result.protocolVersion) this.protocolVersion = result.protocolVersion;
    this.serverName = result.serverInfo?.name ?? "Chronotek Pro Agent MCP";
    this.serverVersion = result.serverInfo?.version ?? null;

    const initialized = await this.post({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    if (!initialized.ok && initialized.status !== 202) {
      throw new McpClientError(
        `MCP notifications/initialized failed with HTTP ${initialized.status}.`,
      );
    }
  }

  async request(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++;
    const response = await this.post({
      jsonrpc: "2.0",
      id,
      method,
      params: params ?? {},
    });

    if (response.status === 401 || response.status === 403) {
      throw new McpClientError("Chronotek MCP rejected the access token.", response.status);
    }
    if (response.status === 404) {
      throw new McpClientError("MCP session expired.", 404);
    }
    if (response.status === 429) {
      throw new McpClientError(
        `Chronotek MCP rate-limited ${method}.`,
        429,
        retryAfterSeconds(response),
      );
    }
    if (!response.ok) {
      throw new McpClientError(`MCP ${method} failed with HTTP ${response.status}.`);
    }

    const payload = await readMcpPayload(response);
    const rpc = pickRpcResponse(payload, id);
    if (!rpc) throw new McpClientError(`MCP ${method} returned no JSON-RPC result.`);
    if (rpc.error) {
      throw new McpClientError(rpc.error.message || `MCP ${method} returned an error.`);
    }
    return rpc.result;
  }

  async listTools(): Promise<McpTool[]> {
    const result = (await this.request("tools/list")) as { tools?: McpTool[] };
    return Array.isArray(result?.tools) ? result.tools : [];
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    return this.request("tools/call", { name, arguments: args });
  }
}

export function unwrapToolResult(result: unknown): unknown {
  if (!result || typeof result !== "object") return result;
  const record = result as {
    structuredContent?: unknown;
    content?: Array<{ type?: string; text?: string }>;
    isError?: boolean;
  };
  if (record.isError) {
    const text = record.content?.map((item) => item.text).filter(Boolean).join("\n");
    throw new McpClientError(text || "MCP tool returned an error.");
  }
  if (record.structuredContent !== undefined) return record.structuredContent;
  const text = record.content?.find((item) => item.type === "text" && item.text)?.text;
  if (text) {
    try {
      return JSON.parse(text);
    } catch {
      return { text };
    }
  }
  return result;
}
