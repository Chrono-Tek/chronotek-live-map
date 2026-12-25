export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function asBoolean(value: unknown): boolean {
  return value === true;
}

export function nested(record: Record<string, unknown> | null, key: string): Record<string, unknown> | null {
  return record ? asRecord(record[key]) : null;
}

export function unwrapChronotekPayload(value: unknown): unknown {
  const root = asRecord(value);
  if (!root) return value;
  if ("data" in root && (root.context !== undefined || root.semantic !== undefined || root.data !== undefined)) {
    return root.data;
  }
  return value;
}

export function capabilityIds(context: unknown): string[] {
  const root = asRecord(unwrapChronotekPayload(context)) ?? asRecord(context);
  const source = root && Array.isArray(root.capabilities) ? root : asRecord(context);
  const capabilities = asArray(source?.capabilities);
  const ids: string[] = [];
  for (const item of capabilities) {
    if (typeof item === "string" && item) ids.push(item);
    const record = asRecord(item);
    const id = asString(record?.id) ?? asString(record?.capabilityId);
    if (id) ids.push(id);
  }
  return [...new Set(ids)];
}

export function hasCapability(capabilities: string[], id: string): boolean {
  return capabilities.includes(id);
}

export function jobLabel(job: unknown): string {
  const record = asRecord(job);
  return asString(record?.displayName) ?? asString(record?.name) ?? "Unnamed job";
}

export function personName(first: unknown, last: unknown, fallback = "Team member"): string {
  const name = [asString(first), asString(last)].filter(Boolean).join(" ");
  return name || fallback;
}
