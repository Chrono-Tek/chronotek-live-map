import { addDays, regionalToday } from "./command/time";

const DISPLAY_STAMP =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/;
const DATE_ONLY = /^(\d{4}-\d{2}-\d{2})$/;

export type FormatContext = {
  timeZone: string;
  today?: string;
};

function padHour12(hour24: number): { hour: number; period: "AM" | "PM" } {
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return { hour, period };
}

function formatClock(hour24: number, minute: number, zoneLabel?: string | null): string {
  const { hour, period } = padHour12(hour24);
  const clock = `${hour}:${String(minute).padStart(2, "0")} ${period}`;
  return zoneLabel ? `${clock} ${zoneLabel}` : clock;
}

export function parseDisplayStamp(value: string | null | undefined): {
  date: string;
  hour: number | null;
  minute: number | null;
} | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match = trimmed.match(DISPLAY_STAMP);
  if (!match) return null;
  return {
    date: match[1],
    hour: match[2] != null ? Number(match[2]) : null,
    minute: match[3] != null ? Number(match[3]) : null,
  };
}

function isUtcStamp(value: string): boolean {
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim());
}

function zonedParts(utcIso: string, timeZone: string): {
  date: string;
  hour: number;
  minute: number;
  zone: string | null;
} | null {
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  }).formatToParts(new Date(ms));
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const hourRaw = Number(read("hour"));
  return {
    date: `${read("year")}-${read("month")}-${read("day")}`,
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: Number(read("minute")),
    zone: read("timeZoneName") || null,
  };
}

function resolveStamp(
  value: string | null | undefined,
  timeZone: string,
): { date: string; hour: number | null; minute: number | null; zone: string | null } | null {
  if (!value) return null;
  if (isUtcStamp(value)) {
    const zoned = zonedParts(value, timeZone);
    return zoned;
  }
  const display = parseDisplayStamp(value);
  if (!display) return null;
  return { ...display, zone: null };
}

export function formatWorkDate(
  value: string | null | undefined,
  context: FormatContext,
): string | null {
  const stamp = value ? parseDisplayStamp(value) ?? (DATE_ONLY.test(value) ? { date: value, hour: null, minute: null } : null) : null;
  const date = stamp?.date ?? (value && isUtcStamp(value) ? zonedParts(value, context.timeZone)?.date : null);
  if (!date) return null;
  const today = context.today ?? regionalToday(context.timeZone);
  const pretty = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
  const monthDay = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return `Tomorrow · ${monthDay}`;
  return pretty;
}

export function formatTime(
  value: string | null | undefined,
  context: FormatContext,
  withZone = false,
): string | null {
  const stamp = resolveStamp(value, context.timeZone);
  if (!stamp || stamp.hour == null || stamp.minute == null) return null;
  return formatClock(stamp.hour, stamp.minute, withZone ? stamp.zone : null);
}

export function formatDateTime(
  value: string | null | undefined,
  context: FormatContext,
): string | null {
  const stamp = resolveStamp(value, context.timeZone);
  if (!stamp) return null;
  const dateLabel = formatWorkDate(stamp.date, context);
  if (stamp.hour == null || stamp.minute == null) return dateLabel;
  const timeLabel = formatClock(stamp.hour, stamp.minute);
  return dateLabel ? `${dateLabel} · ${timeLabel}` : timeLabel;
}

export function formatTimeRange(
  start: string | null | undefined,
  end: string | null | undefined,
  context: FormatContext,
): string | null {
  const startStamp = resolveStamp(start, context.timeZone);
  const endStamp = resolveStamp(end, context.timeZone);
  if (!startStamp && !endStamp) return null;
  if (!startStamp || startStamp.hour == null || startStamp.minute == null) {
    return formatDateTime(end, context);
  }
  if (!endStamp || endStamp.hour == null || endStamp.minute == null) {
    return formatDateTime(start, context);
  }
  const startPeriod = padHour12(startStamp.hour).period;
  const endPeriod = padHour12(endStamp.hour).period;
  const startClock = formatClock(startStamp.hour, startStamp.minute);
  const endClock = formatClock(endStamp.hour, endStamp.minute);
  const range =
    startStamp.date === endStamp.date && startPeriod === endPeriod
      ? `${startClock.replace(` ${startPeriod}`, "")} – ${endClock}`
      : `${startClock} – ${endClock}`;
  const dateLabel = formatWorkDate(startStamp.date, context);
  if (startStamp.date !== endStamp.date) {
    return `${formatDateTime(start, context)} – ${formatDateTime(end, context)}`;
  }
  return dateLabel ? `${dateLabel} · ${range}` : range;
}

export function formatDuration(minutes: number | null | undefined): string | null {
  if (minutes == null || !Number.isFinite(minutes)) return null;
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

export function formatHourLabel(hour24: number): string {
  return formatClock(((hour24 % 24) + 24) % 24, 0);
}

export function formatSyncClock(timeZone: string, now = new Date()): string {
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

export function formatEventLine(
  when: string | null | undefined,
  name: string,
  context: FormatContext,
): string {
  const time = formatTime(when, context) ?? formatDateTime(when, context);
  return time ? `${time} · ${name}` : name;
}

export function looksLikeRawTimestamp(text: string): boolean {
  return /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) || /\b\d{2}:\d{2}:location\b/.test(text);
}
