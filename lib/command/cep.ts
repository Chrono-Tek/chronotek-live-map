import { formatDuration, formatWorkDate } from "../format";
import { haversineMeters, isGeocoded } from "./geo";
import {
  durationOnlyLabel,
  isDurationOnlyPlaceholder,
  isLateUncovered,
  isOnClock,
  type Assignment,
  type GpsThreshold,
  type LocationTrack,
  type RosterEmployee,
} from "./model";

export type CepSeverity = "critical" | "warning" | "coverage" | "calibration" | "cac";

export type CepFinding = {
  id: string;
  detector:
    | "ripple"
    | "bench"
    | "miss-cluster"
    | "open-cliff"
    | "zombie"
    | "route-cac";
  severity: CepSeverity;
  title: string;
  detail: string;
  personName: string | null;
  siteName: string | null;
  impact: string | null;
  targetKind: "assignment" | "jobsite" | "employee" | "travel" | "cac";
  targetId: string | null;
  workDate?: string | null;
  latitude: number | null;
  longitude: number | null;
  bench?: Array<{ name: string; distanceMeters: number | null; reason: string }>;
};

const SEVERITY_ORDER: Record<CepSeverity, number> = {
  critical: 0,
  warning: 1,
  coverage: 2,
  calibration: 3,
  cac: 4,
};

function utcMs(value: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function laterSameDay(a: Assignment, b: Assignment): boolean {
  if (!a.workDate || a.workDate !== b.workDate) return false;
  const aStart = utcMs(a.scheduledStartUtc) ?? 0;
  const bStart = utcMs(b.scheduledStartUtc) ?? 0;
  return bStart > aStart;
}

export function detectRipple(assignments: Assignment[], nowMs: number): CepFinding[] {
  const findings: CepFinding[] = [];
  const live = assignments.filter((assignment) => !assignment.standIn && assignment.kind !== "travel");
  for (const current of live) {
    if (isDurationOnlyPlaceholder(current) || durationOnlyLabel(current) === "Any Day") continue;
    if (current.status !== "in_progress" || !isOnClock(current) || !current.employeeId) continue;
    const end = utcMs(current.scheduledEndUtc);
    const runningLate =
      current.overScheduledMinutes > 0 || (end != null && nowMs > end);
    if (!runningLate) continue;
    const downstream = live.find(
      (candidate) =>
        candidate.employeeId === current.employeeId &&
        candidate !== current &&
        candidate.status === "scheduled" &&
        !candidate.clockInUtc &&
        laterSameDay(current, candidate) &&
        !isDurationOnlyPlaceholder(candidate),
    );
    if (!downstream) continue;
    findings.push({
      id: `ripple:${current.timecardId ?? current.employeeId}:${downstream.timecardId ?? downstream.jobId}`,
      detector: "ripple",
      severity: "warning",
      title: "Downstream shift at risk",
      detail: `${current.employeeName} is still running long at ${current.displayName}, which puts the later shift at ${downstream.displayName} at risk.`,
      personName: current.employeeName,
      siteName: downstream.displayName,
      impact: current.overScheduledMinutes
        ? `${formatDuration(current.overScheduledMinutes)} over schedule`
        : "Still on the clock past scheduled end",
      targetKind: "assignment",
      targetId: downstream.timecardId,
      latitude: downstream.latitude,
      longitude: downstream.longitude,
    });
  }
  return findings;
}

export function detectBench(input: {
  assignments: Assignment[];
  roster: RosterEmployee[];
  nowMs: number;
}): CepFinding[] {
  const findings: CepFinding[] = [];
  const onClock = new Set(
    input.assignments.filter(isOnClock).map((assignment) => assignment.employeeId).filter(Boolean),
  );
  const uncovered = input.assignments.filter((assignment) => {
    if (assignment.kind === "travel") return false;
    if (!isGeocoded(assignment.latitude, assignment.longitude)) return false;
    if (assignment.employeeId === "anyemployee" || assignment.employeeId === "openschedules") return true;
    return isLateUncovered(assignment, input.nowMs);
  });

  for (const shift of uncovered) {
    const completing = input.assignments.filter(
      (assignment) =>
        isOnClock(assignment) &&
        assignment.employeeId &&
        assignment.remainingMinutes <= 45 &&
        isGeocoded(assignment.latitude, assignment.longitude),
    );
    const eligible = input.roster.filter((employee) => {
      if (employee.standIn) return false;
      if (onClock.has(employee.employeeId)) return false;
      if (shift.teamIds.length > 0 && !employee.teamIds.some((id) => shift.teamIds.includes(id))) {
        return false;
      }
      const doubleBooked = input.assignments.some(
        (assignment) =>
          assignment.employeeId === employee.employeeId &&
          assignment.workDate === shift.workDate &&
          assignment.status === "scheduled" &&
          assignment.timecardId !== shift.timecardId &&
          !assignment.standIn,
      );
      return !doubleBooked;
    });

    const ranked = [
      ...completing.map((assignment) => ({
        name: assignment.employeeName,
        distanceMeters: haversineMeters(
          { latitude: assignment.latitude!, longitude: assignment.longitude! },
          { latitude: shift.latitude!, longitude: shift.longitude! },
        ),
        reason: "Nearby shift completing",
      })),
      ...eligible.map((employee) => {
        const lastSite = [...input.assignments]
          .reverse()
          .find(
            (assignment) =>
              assignment.employeeId === employee.employeeId &&
              isGeocoded(assignment.latitude, assignment.longitude),
          );
        return {
          name: employee.name,
          distanceMeters: lastSite
            ? haversineMeters(
                { latitude: lastSite.latitude!, longitude: lastSite.longitude! },
                { latitude: shift.latitude!, longitude: shift.longitude! },
              )
            : null,
          reason: "Same-team roster, not clocked in",
        };
      }),
    ]
      .sort((a, b) => (a.distanceMeters ?? 9e12) - (b.distanceMeters ?? 9e12))
      .slice(0, 4);

    const label =
      shift.employeeId === "openschedules"
        ? "*Open Schedule"
        : shift.employeeId === "anyemployee"
          ? "*Any Employee"
          : "Late / Uncovered";
    findings.push({
      id: `bench:${shift.timecardId ?? shift.jobId}:${shift.workDate}`,
      detector: "bench",
      severity: "coverage",
      title: `${label} needs a person`,
      detail: `${shift.displayName} still needs coverage. Nearest bench candidates are ranked by distance to the jobsite.`,
      personName: shift.standIn ? shift.standInLabel : shift.employeeName,
      siteName: shift.displayName,
      impact: ranked[0]?.distanceMeters != null ? `Nearest candidate about ${Math.round(ranked[0].distanceMeters)} m away` : "No geocoded bench candidate",
      targetKind: "assignment",
      targetId: shift.timecardId,
      latitude: shift.latitude,
      longitude: shift.longitude,
      bench: ranked,
    });
  }
  return findings;
}

export function detectMissCluster(
  tracks: LocationTrack[],
  thresholds: GpsThreshold[],
): CepFinding[] {
  const misses = tracks.filter(
    (track) =>
      track.employeeId &&
      track.jobsiteId &&
      isGeocoded(track.latitude, track.longitude) &&
      (track.trackResult ?? "").toLowerCase().includes("notlocated"),
  );
  const bySite = new Map<string, LocationTrack[]>();
  for (const track of misses) {
    const list = bySite.get(track.jobsiteId!) ?? [];
    list.push(track);
    bySite.set(track.jobsiteId!, list);
  }

  const findings: CepFinding[] = [];
  for (const [jobsiteId, siteTracks] of bySite) {
    const employees = new Map<string, LocationTrack>();
    for (const track of siteTracks) {
      if (track.employeeId && !employees.has(track.employeeId)) employees.set(track.employeeId, track);
    }
    const points = [...employees.values()];
    if (points.length < 2) continue;
    let clustered = false;
    for (let i = 0; i < points.length; i += 1) {
      for (let j = i + 1; j < points.length; j += 1) {
        const distance = haversineMeters(
          { latitude: points[i].latitude!, longitude: points[i].longitude! },
          { latitude: points[j].latitude!, longitude: points[j].longitude! },
        );
        if (distance <= 75) clustered = true;
      }
    }
    if (!clustered) continue;
    const threshold = thresholds.find((item) => item.jobsiteId === jobsiteId);
    findings.push({
      id: `cluster:${jobsiteId}`,
      detector: "miss-cluster",
      severity: "calibration",
      title: "Jobsite location settings observation",
      detail: `${points.length} people recorded not-at-jobsite punches clustered at ${points[0].displayName}. This is a site-level observation, not an employee finding.`,
      personName: null,
      siteName: points[0].displayName,
      impact:
        threshold?.thresholdMeters != null
          ? `GPS accuracy setting ${threshold.thresholdMeters} m${threshold.sharedLocationEffect ? ` · shared location setting applies` : ""}`
          : "Review shared location settings for this jobsite",
      targetKind: "jobsite",
      targetId: points[0].jobId ?? jobsiteId,
      latitude: points[0].latitude,
      longitude: points[0].longitude,
    });
  }
  return findings;
}

export function detectOpenCliff(
  assignments: Assignment[],
  nowMs: number,
  weekEnd: string | null,
  timeZone = "UTC",
): CepFinding[] {
  const horizon = nowMs + 48 * 60 * 60 * 1000;
  const weekEndMs = weekEnd ? Date.parse(`${weekEnd}T23:59:59Z`) : horizon;
  const limit = Math.max(horizon, Number.isFinite(weekEndMs) ? weekEndMs : horizon);
  return assignments
    .filter((assignment) => {
      if (assignment.employeeId !== "openschedules" && assignment.employeeId !== "anyemployee") {
        return false;
      }
      const start = utcMs(assignment.scheduledStartUtc) ?? (assignment.workDate ? Date.parse(`${assignment.workDate}T00:00:00Z`) : null);
      if (start == null) return false;
      return start >= nowMs - 60 * 60 * 1000 && start <= limit;
    })
    .map((assignment) => {
      const open = assignment.employeeId === "openschedules";
      return {
        id: `cliff:${assignment.timecardId ?? assignment.jobId}:${assignment.workDate}`,
        detector: "open-cliff" as const,
        severity: "coverage" as const,
        title: open ? "Silent *Open Schedule cliff" : "Untaken *Any Employee gap",
        detail: open
          ? `${assignment.displayName} is still on *Open Schedule. No no-show alert will fire until it is reassigned.`
          : `${assignment.displayName} is still on *Any Employee and has not been taken.`,
        personName: open ? "*Open Schedule" : "*Any Employee",
        siteName: assignment.displayName,
        impact: assignment.workDate
          ? formatWorkDate(assignment.workDate, { timeZone }) ?? "Upcoming coverage gap"
          : "Upcoming coverage gap",
        targetKind: "assignment" as const,
        targetId: assignment.timecardId,
        latitude: assignment.latitude,
        longitude: assignment.longitude,
      };
    });
}

export function detectZombie(assignments: Assignment[], nowMs: number): CepFinding[] {
  return assignments.flatMap((assignment) => {
    if (!isOnClock(assignment)) return [];
    if (isDurationOnlyPlaceholder(assignment) || (assignment.isDurationOnly && !assignment.clockInUtc)) {
      return [];
    }
    if (durationOnlyLabel(assignment) && !assignment.clockInUtc) return [];
    const start = utcMs(assignment.clockInUtc);
    const end = utcMs(assignment.scheduledEndUtc);
    const openLong = start != null && nowMs - start >= 12 * 60 * 60 * 1000;
    const pastEnd =
      !assignment.isDurationOnly &&
      end != null &&
      nowMs - end >= 60 * 60 * 1000;
    if (!openLong && !pastEnd) return [];
    return [
      {
        id: `zombie:${assignment.timecardId}`,
        detector: "zombie" as const,
        severity: "critical" as const,
        title: "Probable forgotten clock-out",
        detail: `${assignment.employeeName} is still on the clock at ${assignment.displayName}.`,
        personName: assignment.employeeName,
        siteName: assignment.displayName,
        impact: openLong ? "Open more than 12h" : "More than 1h past scheduled end",
        targetKind: "assignment" as const,
        targetId: assignment.timecardId,
        latitude: assignment.latitude,
        longitude: assignment.longitude,
      },
    ];
  });
}

export function detectRouteAndCac(input: {
  assignments: Assignment[];
  breakCompliance: unknown;
  cacEnabled: boolean;
  timeZone?: string;
}): CepFinding[] {
  const findings: CepFinding[] = [];
  for (const assignment of input.assignments) {
    if (assignment.kind !== "travel" || !assignment.travel) continue;
    const estimated = assignment.travel.estimatedMinutes;
    const elapsed = assignment.elapsedMinutes || assignment.actualPaidMinutes || 0;
    const overrun = estimated && estimated > 0 ? elapsed > estimated * 1.35 : false;
    if (!overrun && !assignment.hasUnresolvedIssues && !assignment.hasWarningIssues && !assignment.hasCriticalIssues) {
      continue;
    }
    findings.push({
      id: `route:${assignment.timecardId ?? assignment.employeeId}`,
      detector: "route-cac",
      severity: assignment.hasCriticalIssues ? "critical" : "warning",
      title: "Travel route hotspot",
      detail: `${assignment.employeeName} travel from ${assignment.travel.from.displayName} to ${assignment.travel.to.displayName} is running long or flagged.`,
      personName: assignment.employeeName,
      siteName: assignment.travel.to.displayName,
      impact:
        estimated != null
          ? `${formatDuration(elapsed)} elapsed vs ${formatDuration(estimated)} estimated`
          : "Travel issue flagged",
      targetKind: "travel",
      targetId: assignment.timecardId,
      latitude: assignment.travel.to.latitude,
      longitude: assignment.travel.to.longitude,
    });
  }

  if (!input.cacEnabled) return findings;
  const root = input.breakCompliance && typeof input.breakCompliance === "object"
    ? (input.breakCompliance as Record<string, unknown>)
    : null;
  const weeks = Array.isArray(root?.employeeWorkWeeks) ? root!.employeeWorkWeeks : [];
  for (const week of weeks) {
    const record = week && typeof week === "object" ? (week as Record<string, unknown>) : null;
    const employee = record?.employee && typeof record.employee === "object"
      ? (record.employee as Record<string, unknown>)
      : null;
    const name = typeof employee?.name === "string" ? employee.name : "Team member";
    const days = Array.isArray(record?.days) ? record!.days : [];
    for (const day of days) {
      const dayRecord = day && typeof day === "object" ? (day as Record<string, unknown>) : null;
      const ledger = dayRecord?.ledger && typeof dayRecord.ledger === "object"
        ? (dayRecord.ledger as Record<string, unknown>)
        : dayRecord;
      const status = String(ledger?.status ?? ledger?.reviewStatus ?? ledger?.employeeReviewStatus ?? "");
      const category = String(ledger?.category ?? ledger?.name ?? "");
      const pending =
        /pending employee review/i.test(status) ||
        /pending employee review/i.test(category) ||
        status === "employee_or_timecard_action_required" ||
        ledger?.employeeReviewEligible === true;
      const aging =
        /aging|overdue|unfinalized|review_required|blocked/i.test(`${status} ${category}`) ||
        status === "review_required" ||
        status === "blocked";
      if (!pending && !aging) continue;
      const workDate = typeof ledger?.workDate === "string"
        ? ledger.workDate
        : typeof dayRecord?.workDate === "string"
          ? dayRecord.workDate
          : "";
      const ledgerId = typeof ledger?.ledgerId === "string" ? ledger.ledgerId : null;
      findings.push({
        id: `cac:${String(employee?.id ?? name)}:${workDate}`,
        detector: "route-cac",
        severity: "cac",
        title: pending ? "Break compliance pending Employee Review" : "Aging break-compliance ledger",
        detail: `${name} has a break-compliance item that still needs review.`,
        personName: name,
        siteName: null,
        impact: workDate
          ? formatWorkDate(workDate, { timeZone: input.timeZone ?? "UTC" }) ?? "Pay-period ledger"
          : "Pay-period ledger",
        targetKind: "cac",
        targetId: ledgerId ?? (typeof employee?.id === "string" ? employee.id : null),
        workDate: workDate || null,
        latitude: null,
        longitude: null,
      });
    }
  }
  return findings;
}

export function runDetectors(input: {
  assignments: Assignment[];
  roster: RosterEmployee[];
  tracks: LocationTrack[];
  thresholds: GpsThreshold[];
  breakCompliance: unknown;
  cacEnabled: boolean;
  nowMs: number;
  weekEnd: string | null;
  timeZone?: string;
}): CepFinding[] {
  const findings = [
    ...detectZombie(input.assignments, input.nowMs),
    ...detectRipple(input.assignments, input.nowMs),
    ...detectRouteAndCac({
      assignments: input.assignments,
      breakCompliance: input.breakCompliance,
      cacEnabled: input.cacEnabled,
      timeZone: input.timeZone,
    }),
    ...detectOpenCliff(input.assignments, input.nowMs, input.weekEnd, input.timeZone ?? "UTC"),
    ...detectBench({
      assignments: input.assignments,
      roster: input.roster,
      nowMs: input.nowMs,
    }),
    ...detectMissCluster(input.tracks, input.thresholds),
  ];
  return findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}
