type LimiterState = {
  stamps: number[];
};

type OperatorLimiterState = {
  windows: Map<string, number[]>;
};

const globalLimiter = globalThis as typeof globalThis & {
  __clcmMcpLimiter?: LimiterState;
  __clcmOperatorLimiter?: OperatorLimiterState;
};

function state(): LimiterState {
  if (!globalLimiter.__clcmMcpLimiter) globalLimiter.__clcmMcpLimiter = { stamps: [] };
  return globalLimiter.__clcmMcpLimiter;
}

function operatorState(): OperatorLimiterState {
  if (!globalLimiter.__clcmOperatorLimiter) {
    globalLimiter.__clcmOperatorLimiter = { windows: new Map() };
  }
  return globalLimiter.__clcmOperatorLimiter;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function takeMcpSlot(budget = 12, windowMs = 10_000): Promise<void> {
  while (true) {
    const now = Date.now();
    const limiter = state();
    limiter.stamps = limiter.stamps.filter((stamp) => now - stamp < windowMs);
    if (limiter.stamps.length < budget) {
      limiter.stamps.push(now);
      return;
    }
    const wait = windowMs - (now - limiter.stamps[0]) + 25;
    await sleep(Math.max(25, wait));
  }
}

export function takeOperatorSlot(
  operator: string,
  budget = 8,
  windowMs = 10_000,
  now = Date.now(),
): { ok: true } | { ok: false; retryAfterSeconds: number } {
  const limiter = operatorState();
  const stamps = (limiter.windows.get(operator) ?? []).filter((stamp) => now - stamp < windowMs);
  if (stamps.length >= budget) {
    limiter.windows.set(operator, stamps);
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - stamps[0])) / 1000));
    return { ok: false, retryAfterSeconds };
  }
  stamps.push(now);
  limiter.windows.set(operator, stamps);
  return { ok: true };
}
