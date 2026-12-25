import {
  asArray,
  asBoolean,
  asNumber,
  asRecord,
  asString,
  jobLabel,
  nested,
  personName,
  unwrapChronotekPayload,
} from "./parse";
import { isStandInEmployee, standInLabel } from "./privacy";

export type TravelEndpoint = {
  displayName: string;
  jobsiteId: string | null;
  jobId: string | null;
  latitude: number | null;
  longitude: number | null;
};

export type TravelInfo = {
  from: TravelEndpoint;
  to: TravelEndpoint;
  mileage: number | null;
  estimatedMinutes: number | null;
  destinationPending: boolean;
};

export type Assignment = {
  timecardId: string | null;
  shiftId: string | null;
  kind: string;
  status: string;
  employeeId: string | null;
  employeeName: string;
  standIn: boolean;
  standInLabel: string | null;
  teamIds: string[];
  teamNames: string[];
  jobId: string | null;
  jobsiteId: string | null;
  customerId: string | null;
  displayName: string;
  workDate: string | null;
  scheduledStartUtc: string | null;
  scheduledEndUtc: string | null;
  scheduledStartDisplay: string | null;
  scheduledEndDisplay: string | null;
  clockInUtc: string | null;
  clockOutUtc: string | null;
  clockInDisplay: string | null;
  clockOutDisplay: string | null;
  overScheduledMinutes: number;
  elapsedMinutes: number;
  remainingMinutes: number;
  scheduledPaidMinutes: number | null;
  actualPaidMinutes: number | null;
  isDurationOnly: boolean;
  isMergeDay: boolean;
  wasDurationOnlySchedule: boolean;
  hasCriticalIssues: boolean;
  hasWarningIssues: boolean;
  hasUnresolvedIssues: boolean;
  latitude: number | null;
  longitude: number | null;
  travel: TravelInfo | null;
};

export type JobSite = {
  jobId: string;
  jobsiteId: string | null;
  customerId: string | null;
  displayName: string;
  latitude: number | null;
  longitude: number | null;
};

export type RosterEmployee = {
  employeeId: string;
  name: string;
  teamIds: string[];
  standIn: boolean;
};

export type LocationTrack = {
  timecardId: string;
  employeeId: string | null;
  jobsiteId: string | null;
  jobId: string | null;
  displayName: string;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  trackType: string | null;
  trackResult: string | null;
  locationTimeUtc: string | null;
  locationTimeDisplay: string | null;
};

export type Geofence = {
  timecardId: string;
  jobId: string | null;
  jobsiteId: string | null;
  displayName: string;
  latitude: number | null;
  longitude: number | null;
  continuousTrackingRadiusMeters: number | null;
};

export type GpsThreshold = {
  customerId: string | null;
  jobsiteId: string | null;
  thresholdMeters: number | null;
  sharedLocationEffect: string | null;
};

function jobsiteOf(job: Record<string, unknown> | null) {
  return nested(job, "jobsite");
}

function parseTravelEndpoint(value: unknown): TravelEndpoint {
  const record = asRecord(value);
  const jobsite = nested(record, "jobsite");
  const snapshot = nested(record, "templateJobSnapshot");
  return {
    displayName:
      asString(record?.displayName) ??
      asString(jobsite?.name) ??
      "Location unavailable",
    jobsiteId: asString(jobsite?.jobsiteId),
    jobId: asString(snapshot?.jobId),
    latitude: asNumber(jobsite?.latitude),
    longitude: asNumber(jobsite?.longitude),
  };
}

export function parseTravel(value: unknown): TravelInfo | null {
  const record = asRecord(value);
  if (!record) return null;
  return {
    from: parseTravelEndpoint(record.from),
    to: parseTravelEndpoint(record.to),
    mileage: asNumber(record.mileage),
    estimatedMinutes: asNumber(record.estimatedMinutes),
    destinationPending: asBoolean(record.destinationPending),
  };
}

export function parseAssignment(value: unknown, teamName?: string | null): Assignment | null {
  const record = asRecord(value);
  if (!record) return null;
  const job = nested(record, "job");
  const jobsite = jobsiteOf(job);
  const employeeId = asString(record.employeeId);
  const employeeName = personName(record.employeeFirstName, record.employeeLastName, "");
  const standIn = isStandInEmployee(employeeId, employeeName);
  const grantingTeams = asArray(record.grantingTeams)
    .map((item) => asRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item));
  const teamIds = [
    ...asArray(record.grantingTeamIds).filter((id): id is string => typeof id === "string"),
    ...grantingTeams.map((team) => asString(team.teamId)).filter((id): id is string => Boolean(id)),
  ];
  const teamNames = [
    ...(teamName ? [teamName] : []),
    ...grantingTeams.map((team) => asString(team.teamName)).filter((name): name is string => Boolean(name)),
  ];

  return {
    timecardId: asString(record.timecardId),
    shiftId: asString(record.shiftId),
    kind: asString(record.kind) ?? "work",
    status: asString(record.status) ?? "scheduled",
    employeeId,
    employeeName: standInLabel(employeeId, employeeName) ?? (employeeName || "Unassigned"),
    standIn,
    standInLabel: standInLabel(employeeId, employeeName),
    teamIds: [...new Set(teamIds)],
    teamNames: [...new Set(teamNames)],
    jobId: asString(job?.jobId),
    jobsiteId: asString(jobsite?.jobsiteId),
    customerId: asString(nested(job, "customer")?.customerId),
    displayName: jobLabel(job),
    workDate: asString(record.workDate),
    scheduledStartUtc: asString(record.scheduledStartUtc),
    scheduledEndUtc: asString(record.scheduledEndUtc),
    scheduledStartDisplay: asString(record.scheduledStartDisplay),
    scheduledEndDisplay: asString(record.scheduledEndDisplay),
    clockInUtc: asString(record.clockInUtc),
    clockOutUtc: asString(record.clockOutUtc),
    clockInDisplay: asString(record.clockInDisplay),
    clockOutDisplay: asString(record.clockOutDisplay),
    overScheduledMinutes: asNumber(record.overScheduledMinutes) ?? 0,
    elapsedMinutes: asNumber(record.elapsedMinutes) ?? 0,
    remainingMinutes: asNumber(record.remainingMinutes) ?? 0,
    scheduledPaidMinutes: asNumber(record.scheduledPaidMinutes),
    actualPaidMinutes: asNumber(record.actualPaidMinutes),
    isDurationOnly: asBoolean(record.isDurationOnly),
    isMergeDay: asBoolean(record.isMergeDay),
    wasDurationOnlySchedule: asBoolean(record.wasDurationOnlySchedule),
    hasCriticalIssues: asBoolean(record.hasCriticalIssues),
    hasWarningIssues: asBoolean(record.hasWarningIssues),
    hasUnresolvedIssues: asBoolean(record.hasUnresolvedIssues),
    latitude: asNumber(jobsite?.latitude),
    longitude: asNumber(jobsite?.longitude),
    travel: parseTravel(record.travel),
  };
}

export function flattenShiftBoard(payload: unknown): {
  selectedDate: string | null;
  weekStart: string | null;
  weekEnd: string | null;
  assignments: Assignment[];
  teams: Array<{ teamId: string; teamName: string }>;
} {
  const data = asRecord(unwrapChronotekPayload(payload)) ?? {};
  const assignments: Assignment[] = [];
  const teams: Array<{ teamId: string; teamName: string }> = [];

  const collectJobs = (jobs: unknown, teamName?: string | null) => {
    for (const jobWrap of asArray(jobs)) {
      const wrap = asRecord(jobWrap);
      if (!wrap) continue;
      for (const shift of asArray(wrap.shifts)) {
        const shiftRecord = asRecord(shift);
        for (const assignment of asArray(shiftRecord?.assignments)) {
          const parsed = parseAssignment(assignment, teamName);
          if (parsed) assignments.push(parsed);
        }
      }
      for (const assignment of asArray(wrap.assignments)) {
        const parsed = parseAssignment(assignment, teamName);
        if (parsed) assignments.push(parsed);
      }
    }
  };

  for (const team of asArray(data.teams)) {
    const record = asRecord(team);
    const teamId = asString(record?.teamId);
    const teamName = asString(record?.teamName);
    if (teamId && teamName) teams.push({ teamId, teamName });
    collectJobs(record?.jobs, teamName);
  }
  collectJobs(data.unassignedToTeam);

  return {
    selectedDate: asString(data.selectedDate),
    weekStart: asString(data.workWeekStartDate),
    weekEnd: asString(data.workWeekEndDate),
    assignments: dedupeAssignments(assignments),
    teams,
  };
}

export function flattenSchedules(payload: unknown): Assignment[] {
  const data = asRecord(unwrapChronotekPayload(payload)) ?? {};
  const assignments: Assignment[] = [];
  for (const group of asArray(data.groups)) {
    const record = asRecord(group);
    for (const item of asArray(record?.assignments)) {
      const wrap = asRecord(item);
      const parsed = parseAssignment(wrap?.assignment ?? item, asString(wrap?.teamName));
      if (parsed) assignments.push(parsed);
    }
  }
  return dedupeAssignments(assignments);
}

export function dedupeAssignments(assignments: Assignment[]): Assignment[] {
  const seen = new Set<string>();
  const next: Assignment[] = [];
  for (const assignment of assignments) {
    const durationDay = assignment.isDurationOnly && assignment.isMergeDay;
    const key = durationDay
      ? `anyday:${assignment.timecardId ?? `${assignment.employeeId}:${assignment.jobId}`}`
      : `${assignment.timecardId ?? "none"}:${assignment.workDate ?? ""}:${assignment.kind}:${assignment.employeeId ?? ""}:${assignment.jobId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(assignment);
  }
  return next;
}

export function parseJobs(payload: unknown): JobSite[] {
  const data = asRecord(unwrapChronotekPayload(payload)) ?? {};
  const jobs: JobSite[] = [];
  for (const item of asArray(data.jobs)) {
    const record = asRecord(item);
    const job = nested(record, "job") ?? record;
    if (!job) continue;
    const jobsite = jobsiteOf(job);
    const jobId = asString(job.jobId);
    if (!jobId) continue;
    jobs.push({
      jobId,
      jobsiteId: asString(jobsite?.jobsiteId),
      customerId: asString(nested(job, "customer")?.customerId),
      displayName: asString(record?.jobDisplayName) ?? jobLabel(job),
      latitude: asNumber(jobsite?.latitude),
      longitude: asNumber(jobsite?.longitude),
    });
  }
  return jobs;
}

export function parseRoster(payload: unknown): {
  teams: Array<{ teamId: string; teamName: string }>;
  employees: RosterEmployee[];
} {
  const data = asRecord(unwrapChronotekPayload(payload)) ?? {};
  const teams: Array<{ teamId: string; teamName: string }> = [];
  const employees: RosterEmployee[] = [];
  for (const item of asArray(data.teams)) {
    const record = asRecord(item);
    const team = nested(record, "team") ?? record;
    const teamId = asString(team?.teamId) ?? asString(team?.id);
    const teamName = asString(team?.teamName) ?? asString(team?.name);
    if (teamId && teamName) teams.push({ teamId, teamName });
    for (const employee of asArray(record?.employees)) {
      const person = asRecord(employee);
      const employeeId = asString(person?.employeeId);
      if (!employeeId) continue;
      const name = personName(person?.firstName, person?.lastName);
      employees.push({
        employeeId,
        name,
        teamIds: asArray(person?.teamIds).filter((id): id is string => typeof id === "string"),
        standIn: isStandInEmployee(employeeId, name),
      });
    }
  }
  return { teams, employees };
}

export function parseTracks(payload: unknown, assignment?: Assignment | null): {
  tracks: LocationTrack[];
  geofence: Geofence | null;
} {
  const data = asRecord(unwrapChronotekPayload(payload)) ?? {};
  const geofenceRecord = nested(data, "geofence");
  const jobsite = nested(geofenceRecord, "jobsite");
  const timecardId = asString(data.timecardId) ?? assignment?.timecardId ?? "";
  const geofence: Geofence | null = geofenceRecord
    ? {
        timecardId,
        jobId: asString(geofenceRecord.jobId) ?? assignment?.jobId ?? null,
        jobsiteId: asString(jobsite?.jobsiteId) ?? assignment?.jobsiteId ?? null,
        displayName: assignment?.displayName ?? asString(geofenceRecord.jobName) ?? "Jobsite",
        latitude: asNumber(jobsite?.latitude) ?? assignment?.latitude ?? null,
        longitude: asNumber(jobsite?.longitude) ?? assignment?.longitude ?? null,
        continuousTrackingRadiusMeters: asNumber(geofenceRecord.continuousTrackingRadiusMeters),
      }
    : null;

  const tracks: LocationTrack[] = [];
  for (const item of asArray(data.locationTracks)) {
    const record = asRecord(item);
    if (!record) continue;
    tracks.push({
      timecardId,
      employeeId: assignment?.employeeId ?? null,
      jobsiteId: geofence?.jobsiteId ?? assignment?.jobsiteId ?? null,
      jobId: geofence?.jobId ?? assignment?.jobId ?? null,
      displayName: assignment?.displayName ?? geofence?.displayName ?? "Jobsite",
      latitude: asNumber(record.latitude),
      longitude: asNumber(record.longitude),
      accuracy: asNumber(record.accuracy),
      trackType: asString(nested(record, "trackType")?.key) ?? asString(record.trackType),
      trackResult: asString(nested(record, "trackResult")?.key) ?? asString(record.trackResult),
      locationTimeUtc: asString(record.locationTimeUtc),
      locationTimeDisplay: asString(record.locationTimeDisplay),
    });
  }
  return { tracks, geofence };
}

export function parseThresholds(payload: unknown): GpsThreshold[] {
  const data = asRecord(unwrapChronotekPayload(payload)) ?? {};
  return asArray(data.locations).flatMap((item) => {
    const record = asRecord(item);
    if (!record) return [];
    return [
      {
        customerId: asString(record.customerId),
        jobsiteId: asString(record.jobsiteId),
        thresholdMeters: asNumber(record.thresholdMeters),
        sharedLocationEffect:
          asString(record.sharedLocationEffect) ??
          asString(asRecord(record.sharedLocationEffect)?.summary) ??
          asString(asRecord(record.sharedLocationEffect)?.message),
      },
    ];
  });
}

export function isOnClock(assignment: Assignment): boolean {
  return (
    assignment.kind !== "travel" &&
    !assignment.standIn &&
    Boolean(assignment.clockInUtc) &&
    !assignment.clockOutUtc
  );
}

export function isDurationOnlyPlaceholder(assignment: Assignment): boolean {
  return assignment.isDurationOnly && !assignment.clockInUtc;
}

export function durationOnlyLabel(assignment: Assignment): "Any Time" | "Any Day" | null {
  if (!assignment.isDurationOnly && !assignment.wasDurationOnlySchedule) return null;
  return assignment.isMergeDay ? "Any Day" : "Any Time";
}

export function isLateUncovered(assignment: Assignment, nowMs: number): boolean {
  if (assignment.kind === "travel" || assignment.standIn) return false;
  if (isDurationOnlyPlaceholder(assignment)) return false;
  if (assignment.status !== "scheduled") return false;
  if (!assignment.scheduledEndUtc) return false;
  return Date.parse(assignment.scheduledEndUtc) < nowMs && !assignment.clockInUtc;
}
