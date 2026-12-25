export type CacheTier = "live" | "warm" | "cold" | "ondemand";

export const TIER_TTL_MS: Record<CacheTier, number> = {
  live: 45_000,
  warm: 10 * 60_000,
  cold: 45 * 60_000,
  ondemand: 3 * 60_000,
};

export type CacheRecord<T> = {
  value: T;
  storedAt: number;
  expiresAt: number;
  staleUntil: number;
  tier: CacheTier;
};

export type CacheTelemetryEntry = {
  key: string;
  label: string;
  tier: CacheTier;
  ageMs: number;
  fresh: boolean;
  stale: boolean;
};

type Store = Map<string, CacheRecord<unknown>>;

const globalStore = globalThis as typeof globalThis & { __clcmCommandCache?: Store };

function store(): Store {
  if (!globalStore.__clcmCommandCache) globalStore.__clcmCommandCache = new Map();
  return globalStore.__clcmCommandCache;
}

export function cacheKey(parts: Array<string | null | undefined>): string {
  return parts.map((part) => part || "-").join(":");
}

export function readCache<T>(key: string, now = Date.now()): CacheRecord<T> | null {
  const record = store().get(key) as CacheRecord<T> | undefined;
  if (!record) return null;
  if (now > record.staleUntil) {
    store().delete(key);
    return null;
  }
  return record;
}

export function writeCache<T>(key: string, value: T, tier: CacheTier, now = Date.now()): CacheRecord<T> {
  const ttl = TIER_TTL_MS[tier];
  const record: CacheRecord<T> = {
    value,
    storedAt: now,
    expiresAt: now + ttl,
    staleUntil: now + ttl * 4,
    tier,
  };
  store().set(key, record);
  return record;
}

export function isFresh<T>(record: CacheRecord<T> | null, now = Date.now()): boolean {
  return Boolean(record && now <= record.expiresAt);
}

export function cacheTelemetry(prefix: string, now = Date.now()): CacheTelemetryEntry[] {
  const entries: CacheTelemetryEntry[] = [];
  for (const [key, record] of store().entries()) {
    if (!key.startsWith(prefix)) continue;
    const raw = key.slice(prefix.length).replace(/^:/, "") || key;
    const tool = raw.split(":")[0] || raw;
    entries.push({
      key: `${tool}:${record.tier}:${record.storedAt}`,
      label: tool,
      tier: record.tier,
      ageMs: now - record.storedAt,
      fresh: now <= record.expiresAt,
      stale: now > record.expiresAt && now <= record.staleUntil,
    });
  }
  return entries.sort((a, b) => a.key.localeCompare(b.key));
}

export function clearCachePrefix(prefix: string): void {
  for (const key of [...store().keys()]) {
    if (key.startsWith(prefix)) store().delete(key);
  }
}
