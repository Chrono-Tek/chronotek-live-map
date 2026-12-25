import { asRecord, asString } from "./parse";

const SENSITIVE_KEYS = new Set([
  "phoneNumber",
  "payrollId",
  "payrollIds",
  "employeePayrollId",
  "employeePayrollIds",
  "jobPayrollId",
  "jobPayrollIds",
  "address",
  "email",
  "financial",
  "totalCost",
  "payTypeCost",
  "oT1Cost",
  "oT2Cost",
  "paidBreakCost",
  "scheduledPaidBreakCost",
  "scheduledTotalCost",
  "scheduledActualCostDifference",
]);

export function isStandInEmployee(employeeId: string | null, name: string | null): boolean {
  if (employeeId === "anyemployee" || employeeId === "openschedules") return true;
  return Boolean(name && name.trim().startsWith("*"));
}

export function standInLabel(employeeId: string | null, name: string | null): string | null {
  if (employeeId === "anyemployee" || name === "*Any Employee") return "*Any Employee";
  if (employeeId === "openschedules") return "*Open Schedule";
  if (name && name.trim().startsWith("*")) return name.trim();
  return null;
}

export function stripSensitive<T>(value: T): T {
  return stripValue(value) as T;
}

function stripValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripValue);
  const record = asRecord(value);
  if (!record) return value;
  const next: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(record)) {
    if (SENSITIVE_KEYS.has(key) || key.startsWith("financial") || /cost$/i.test(key)) continue;
    next[key] = stripValue(child);
  }
  return next;
}

export function containsSensitiveLeak(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsSensitiveLeak);
  const record = asRecord(value);
  if (!record) return false;
  for (const [key, child] of Object.entries(record)) {
    if (SENSITIVE_KEYS.has(key) || key.startsWith("financial") || /cost$/i.test(key)) return true;
    if (containsSensitiveLeak(child)) return true;
  }
  return false;
}

export function looksLikeUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

export function visibleTextHasRawId(text: string): boolean {
  return /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i.test(
    text,
  );
}

export function redactInternalIds(text: string | null): string | null {
  if (!text) return text;
  return text.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
    "record",
  );
}

export function redactCoordinateText(text: string | null): string | null {
  if (!text) return text;
  return text.replace(/(?<![:\d])-?\d{1,3}\.\d{3,}(?!\d)/g, "location");
}

export function safeVisibleText(value: unknown, fallback: string): string {
  const text = asString(value) ?? fallback;
  return redactCoordinateText(redactInternalIds(text)) ?? fallback;
}

export function safeDisplay(value: unknown, fallback: string): string {
  return asString(value) ?? fallback;
}
