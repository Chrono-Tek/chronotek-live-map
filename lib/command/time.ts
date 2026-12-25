export function regionalToday(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function regionalHour(timeZone: string, utcIso: string): number | null {
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return null;
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    hour12: false,
  }).format(new Date(ms));
  const parsed = Number(hour);
  return Number.isFinite(parsed) ? parsed % 24 : null;
}

export function addDays(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

export function hoursUntilDateEnd(isoDate: string, nowMs = Date.now()): number {
  const end = Date.parse(`${isoDate}T23:59:59Z`);
  if (!Number.isFinite(end)) return Number.POSITIVE_INFINITY;
  return (end - nowMs) / 3_600_000;
}

export function formatRegionalClock(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${read("hour")}:${read("minute")} ${read("dayPeriod")} ${read("timeZoneName")}`.trim();
}

export function endOfRegionalDateUtc(isoDate: string, timeZone: string): number | null {
  const guess = Date.parse(`${isoDate}T23:59:59Z`);
  if (!Number.isFinite(guess)) return null;
  for (let offset = -14; offset <= 14; offset += 1) {
    const candidate = guess + offset * 3_600_000;
    const localDate = regionalToday(timeZone, new Date(candidate));
    const localHour = regionalHour(timeZone, new Date(candidate).toISOString());
    if (localDate === isoDate && localHour === 23) {
      return candidate + 59 * 60_000 + 59_000;
    }
  }
  return Date.parse(`${isoDate}T23:59:59Z`);
}
