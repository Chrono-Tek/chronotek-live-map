import { formatDuration, formatTime } from "../format";
import { isGeocoded } from "./geo";
import {
  durationOnlyLabel,
  isOnClock,
  type Assignment,
} from "./model";

export const TRACK_LOOKUP_CAP = 24;
export const LONG_SHIFT_MINUTES = 10 * 60;

export type ActivePersonStatus = "on-site" | "off-site" | "traveling" | "overtime" | "long-shift";

export type ActivePerson = {
  key: string;
  name: string;
  siteName: string;
  siteKey: string | null;
  clockInLabel: string;
  elapsedLabel: string;
  status: ActivePersonStatus;
  travelDestination: string | null;
  hasMapPin: boolean;
  latitude: number | null;
  longitude: number | null;
};

export type UpcomingShift = {
  key: string;
  name: string;
  siteName: string;
  siteKey: string | null;
  startLabel: string;
  latitude: number | null;
  longitude: number | null;
};

export type JobsiteActivity = {
  activeCrewCount: number;
  isBeingWorked: boolean;
};

export function isActiveTravel(assignment: Assignment): boolean {
  return (
    assignment.kind === "travel" &&
    !assignment.standIn &&
    Boolean(assignment.clockInUtc) &&
    !assignment.clockOutUtc
  );
}

export function isActiveRosterMember(assignment: Assignment): boolean {
  return isOnClock(assignment) || isActiveTravel(assignment);
}

export function selectActiveRoster(assignments: Assignment[]): Assignment[] {
  return assignments.filter(isActiveRosterMember);
}

export function selectTrackLookupAssignments(assignments: Assignment[]): Assignment[] {
  return assignments.filter(isOnClock).slice(0, TRACK_LOOKUP_CAP);
}

export function elapsedMinutesFor(assignment: Assignment, nowMs: number): number {
  if (assignment.elapsedMinutes > 0) return assignment.elapsedMinutes;
  if (!assignment.clockInUtc) return 0;
  const start = Date.parse(assignment.clockInUtc);
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, Math.round((nowMs - start) / 60_000));
}

export function clockInLabelFor(assignment: Assignment, timeZone: string): string {
  const durationLabel = durationOnlyLabel(assignment);
  if (durationLabel && !assignment.clockInUtc) return durationLabel;
  return (
    formatTime(assignment.clockInDisplay ?? assignment.clockInUtc, { timeZone }) ??
    durationLabel ??
    "Clocked in"
  );
}

export function personStatus(input: {
  assignment: Assignment;
  offSite: boolean;
  overtime: boolean;
  nowMs: number;
}): ActivePersonStatus {
  if (isActiveTravel(input.assignment) || input.assignment.kind === "travel") return "traveling";
  if (input.overtime || input.assignment.overScheduledMinutes > 0) return "overtime";
  if (elapsedMinutesFor(input.assignment, input.nowMs) >= LONG_SHIFT_MINUTES) return "long-shift";
  if (input.offSite) return "off-site";
  return "on-site";
}

export function assignmentMatchesSite(
  assignment: Assignment,
  site: { jobId?: string | null; displayName: string },
): boolean {
  if (site.jobId && assignment.jobId && assignment.jobId === site.jobId) return true;
  return assignment.displayName === site.displayName;
}

export function jobsiteActivity(
  assignments: Assignment[],
  site: { jobId?: string | null; displayName: string },
): JobsiteActivity {
  const crew = new Set<string>();
  for (const assignment of assignments) {
    if (!isOnClock(assignment)) continue;
    if (!assignmentMatchesSite(assignment, site)) continue;
    crew.add(assignment.employeeId ?? assignment.employeeName);
  }
  return {
    activeCrewCount: crew.size,
    isBeingWorked: crew.size > 0,
  };
}

export function upcomingTodayShifts(
  assignments: Assignment[],
  workdayDate: string,
  timeZone: string,
  siteKeyFor: (assignment: Assignment) => string | null,
  keyFor: (assignment: Assignment) => string,
): UpcomingShift[] {
  return assignments
    .filter((assignment) => {
      if (assignment.standIn) return false;
      if (assignment.kind === "travel") return false;
      if (assignment.clockInUtc) return false;
      if (assignment.workDate && assignment.workDate !== workdayDate) return false;
      return assignment.status === "scheduled" || Boolean(assignment.scheduledStartUtc);
    })
    .map((assignment) => {
      const durationLabel = durationOnlyLabel(assignment);
      const startLabel =
        durationLabel ??
        formatTime(assignment.scheduledStartDisplay ?? assignment.scheduledStartUtc, { timeZone }) ??
        "Scheduled today";
      return {
        key: keyFor(assignment),
        name: assignment.employeeName,
        siteName: assignment.displayName,
        siteKey: siteKeyFor(assignment),
        startLabel,
        latitude: isGeocoded(assignment.latitude, assignment.longitude) ? assignment.latitude : null,
        longitude: isGeocoded(assignment.latitude, assignment.longitude) ? assignment.longitude : null,
      };
    })
    .sort((a, b) => a.startLabel.localeCompare(b.startLabel) || a.name.localeCompare(b.name));
}

export function elapsedLabelFor(assignment: Assignment, nowMs: number): string {
  return formatDuration(elapsedMinutesFor(assignment, nowMs)) ?? "0m";
}

export function filterJobsitesForMap<T extends { activeCrewCount: number; isBeingWorked: boolean }>(
  jobsites: T[],
  activeOnly: boolean,
): T[] {
  if (!activeOnly) return jobsites;
  return jobsites.filter((site) => site.isBeingWorked || site.activeCrewCount > 0);
}

export function issueSeverityTone(
  severities: Array<"critical" | "warning" | "coverage" | "calibration" | "cac">,
): "critical" | "warning" | "coverage" | "calm" {
  if (severities.includes("critical")) return "critical";
  if (severities.includes("warning") || severities.includes("calibration")) return "warning";
  if (severities.includes("coverage") || severities.includes("cac")) return "coverage";
  return "calm";
}
