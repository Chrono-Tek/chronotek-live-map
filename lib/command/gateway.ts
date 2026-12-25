import { McpClientError, StreamableHttpMcpClient, unwrapToolResult } from "../mcp";
import {
  cacheKey,
  isFresh,
  readCache,
  writeCache,
  type CacheTier,
} from "./cache";
import { takeMcpSlot } from "./limit";
import { unwrapChronotekPayload } from "./parse";
import { redactInternalIds } from "./privacy";

export type ToolWarning = {
  tool: string;
  message: string;
  stale: boolean;
};

export class CommandGateway {
  warnings: ToolWarning[] = [];
  retryAfterSeconds: number | null = null;

  constructor(
    private readonly client: StreamableHttpMcpClient,
    private readonly scopePrefix: string,
    private readonly force = false,
  ) {}

  async call<T = unknown>(
    tool: string,
    args: Record<string, unknown>,
    tier: CacheTier,
    extraKey = "",
  ): Promise<T | null> {
    const key = cacheKey([this.scopePrefix, tool, extraKey || JSON.stringify(args)]);
    const cached = readCache<T>(key);
    if (!this.force && isFresh(cached)) return cached!.value;

    try {
      await takeMcpSlot();
      const raw = unwrapToolResult(await this.client.callTool(tool, args));
      const value = unwrapChronotekPayload(raw) as T;
      writeCache(key, value, tier);
      return value;
    } catch (error) {
      const message = redactInternalIds(
        error instanceof Error ? error.message : `${tool} failed`,
      ) ?? `${tool} failed`;
      if (error instanceof McpClientError && error.status === 429) {
        this.retryAfterSeconds = error.retryAfterSeconds ?? this.retryAfterSeconds ?? 2;
      }
      if (cached) {
        this.warnings.push({ tool, message, stale: true });
        return cached.value;
      }
      this.warnings.push({ tool, message, stale: false });
      return null;
    }
  }
}

export async function mapPool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  }
  const runners = Array.from({ length: Math.min(limit, items.length) }, () => run());
  await Promise.all(runners);
  return results;
}
