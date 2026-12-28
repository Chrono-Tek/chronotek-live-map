import { createHash } from "node:crypto";
import { StreamableHttpMcpClient, unwrapToolResult } from "../mcp";
import { cacheTelemetry } from "./cache";
import { runDetectors, type CepFinding } from "./cep";
import { CommandGateway, mapPool } from "./gateway";
import {
  curvedArc,
  fanInFenceSlot,
  isGeocoded,
  isInsideFence,
} from "./geo";
import {
  flattenSchedules,
  flattenShiftBoard,
  isLateUncovered,
  isOnClock,
  parseJobs,
  parseRoster,
  parseThresholds,
  parseTracks,
  type Assignment,
  type JobSite,
} from "./model";
import { sealRef } from "./opaque";
import {
  asArray,
  asRecord,
  asString,
  capabilityIds,
  hasCapability,
  unwrapChronotekPayload,
} from "./parse";
import { formatDuration, formatTime, formatWorkDate } from "../format";
import { isStandInEmployee, safeVisibleText, stripSensitive } from "./privacy";
import {
  clockInLabelFor,
  elapsedLabelFor,
  isActiveTravel,
  jobsiteActivity,
  personStatus,
  selectActiveRoster,
  selectTrackLookupAssignments,
  upcomingTodayShifts,
  type ActivePerson,
  type UpcomingShift,
} from "./roster";
import { commandCacheScope, operatorCachePrefix } from "./scope";
import {
  addDays,
  endOfRegionalDateUtc,
  formatRegionalClock,
  hoursUntilDateEnd,
  regionalToday,
} from "./time";

export type CommandSnapshot = {
  generatedAtUtc: string;
  workdayDate: string;
  sync: {
    status: "live" | "stale";
    label: string;
    timeZone: string;
    retryAfterSeconds: number | null;
  };
  profile: {
    operatorName: string | null;
    companyName: string | null;
    regionName: string | null;
    timeZone: string;
    role: string | null;
  };
  capabilities: string[];
  canReadRegions: boolean;
  canSwitchRegion: boolean;
  lenses: string[];
  teams: Array<{ key: string; name: string }>;
  regions: Array<{ key: string; name: string; current: boolean }>;
  payPeriod: { label: string; remaining: string } | null;
  pulse: { onClock: number; uncovered: number; exceptions: number; unresolvedIssues: number };
  jobsites: Array<{
    key: string;
    displayName: string;
    latitude: number;
    longitude: number;
    tone: "calm" | "critical" | "warning" | "travel" | "coverage";
    radiusMeters: number | null;
    activeCrewCount: number;
    isBeingWorked: boolean;
  }>;
  unmapped: Array<{ key: string; displayName: string }>;
  employees: Array<{
    key: string;
    name: string;
    siteName: string;
    latitude: number;
    longitude: number;
    schematic: boolean;
    accuracyMeters: number | null;
    tone: "calm" | "critical" | "warning";
    clockInUtc: string | null;
    clockOutUtc: string | null;
  }>;
  activePeople: ActivePerson[];
  upcomingToday: UpcomingShift[];
  travelArcs: Array<{
    key: string;
    name: string;
    fromName: string;
    toName: string;
    coordinates: Array<[number, number]>;
    elapsedMinutes: number;
    estimatedMinutes: number | null;
    mileage: number | null;
    startUtc: string | null;
    endUtc: string | null;
  }>;
  punches: Array<{
    key: string;
    name: string;
    siteName: string;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    outside: boolean;
    atUtc: string | null;
  }>;
  coverage: Array<{
    key: string;
    displayName: string;
    label: string;
    latitude: number | null;
    longitude: number | null;
  }>;
  overtime: Array<{
    key: string;
    name: string;
    minutes: number;
    unresolved: boolean;
    source: "Live" | "Closed Report";
    latitude: number | null;
    longitude: number | null;
    siteName: string | null;
  }>;
  breakCompliance: Array<{
    key: string;
    name: string;
    label: string;
    latitude: number | null;
    longitude: number | null;
  }> | null;
  calibration: Array<{
    key: string;
    siteName: string;
    detail: string;
    latitude: number | null;
    longitude: number | null;
  }>;
  actionQueue: Array<{
    key: string;
    severity: CepFinding["severity"];
    title: string;
    detail: string;
    personName: string | null;
    siteName: string | null;
    impact: string | null;
    targetKey: string | null;
    latitude: number | null;
    longitude: number | null;
    bench: Array<{ name: string; distanceLabel: string; reason: string }>;
  }>;
  timeline: Array<{
    key: string;
    label: string;
    atUtc: string;
    kind: string;
  }>;
  cache: ReturnType<typeof cacheTelemetry>;
  warnings: Array<{ tool: string; message: string; stale: boolean }>;
  footer: string;
};

function teamScopeHash(teamIds: string[] | null): string {
  if (!teamIds || teamIds.length === 0) return "all";
  return createHash("sha256").update([...teamIds].sort().join(",")).digest("hex").slice(0, 12);
}

function payPeriodSummary(payload: unknown, timeZone: string): { label: string; remaining: string } | null {
  const data = asRecord(unwrapChronotekPayload(payload)) ?? asRecord(payload);
  const periods = asArray(data?.payPeriods);
  const current = periods
    .map((item) => asRecord(item))
    .find((item) => asString(item?.status) === "current");
  if (!current) return null;
  const endDisplay = asString(current.endDateDisplay)?.slice(0, 10) ?? asString(current.endDateUtc);
  const prettyEnd = formatWorkDate(endDisplay, { timeZone }) ?? "current period";
  const endMs =
    (endDisplay ? endOfRegionalDateUtc(endDisplay.slice(0, 10), timeZone) : null) ??
    Date.parse(asString(current.endDateUtc) ?? "");
  if (!Number.isFinite(endMs)) return { label: `Pay period ends ${prettyEnd}`, remaining: "Open" };
  const remainingMs = Math.max(0, endMs - Date.now());
  const hours = Math.round(remainingMs / 36e5);
  const days = Math.floor(hours / 24);
  return {
    label: `Pay period ends ${prettyEnd}`,
    remaining:
      days > 0
        ? `${formatDuration(days * 24 * 60 + (hours % 24) * 60)} left`
        : `${formatDuration(hours * 60)} left`,
  };
}

function toneForSite(assignments: Assignment[], findings: CepFinding[], displayName: string) {
  const related = findings.filter((finding) => finding.siteName === displayName);
  if (related.some((finding) => finding.severity === "critical")) return "critical" as const;
  if (related.some((finding) => finding.severity === "warning")) return "warning" as const;
  if (related.some((finding) => finding.severity === "coverage")) return "coverage" as const;
  if (assignments.some((assignment) => assignment.displayName === displayName && assignment.kind === "travel")) {
    return "travel" as const;
  }
  return "calm" as const;
}

function siteForEmployee(assignments: Assignment[], employeeId: string | null, name: string) {
  return (
    assignments.find((assignment) => employeeId && assignment.employeeId === employeeId && isOnClock(assignment)) ??
    assignments.find((assignment) => employeeId && assignment.employeeId === employeeId) ??
    assignments.find((assignment) => assignment.employeeName === name)
  );
}

async function loadThresholds(gateway: CommandGateway): Promise<unknown> {
  const pages: unknown[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 6; page += 1) {
    const payload = await gateway.call<Record<string, unknown>>(
      "get_location_gps_thresholds",
      cursor ? { page_size: 100, cursor } : { page_size: 100 },
      "cold",
      cursor ?? "page-1",
    );
    if (!payload) break;
    pages.push(payload);
    cursor = asString(payload.nextCursor);
    if (!cursor) break;
  }
  return {
    locations: pages.flatMap((page) => asArray(asRecord(page)?.locations)),
  };
}

export async function buildCommandSnapshot(input: {
  accessToken: string;
  teamIds?: string[] | null;
  force?: boolean;
}): Promise<CommandSnapshot> {
  const client = new StreamableHttpMcpClient(input.accessToken);
  await client.initialize();

  const operatorPrefix = operatorCachePrefix(input.accessToken);
  const bootstrap = new CommandGateway(client, `${operatorPrefix}:session`, Boolean(input.force));
  const context = await bootstrap.call("get_agent_context", {}, "warm");
  const contextRecord = asRecord(context) ?? {};
  const profile = asRecord(contextRecord.profile) ?? contextRecord;
  const company = asRecord(profile.company);
  const region = asRecord(profile.region);
  const capabilities = capabilityIds(contextRecord.capabilities ? contextRecord : context);
  const companyId = asString(company?.id) ?? "company";
  const regionId = asString(region?.id) ?? "region";
  const timeZone = asString(region?.ianaTimeZone) ?? "UTC";
  const today = regionalToday(timeZone);
  const scope = commandCacheScope(
    input.accessToken,
    companyId,
    regionId,
    teamScopeHash(input.teamIds ?? null),
  );
  const gateway = new CommandGateway(client, scope, Boolean(input.force));
  gateway.warnings.push(...bootstrap.warnings);
  gateway.retryAfterSeconds = bootstrap.retryAfterSeconds;
  const teamArgs = input.teamIds && input.teamIds.length > 0 ? { team_ids: input.teamIds } : {};
  const datedTeamArgs = { selected_date: today, ...teamArgs };

  const shiftBoard = hasCapability(capabilities, "supervisor.shift_board.read")
    ? await gateway.call("get_shift_board", datedTeamArgs, "live")
    : null;
  const activity = hasCapability(capabilities, "supervisor.activity_feed.read")
    ? await gateway.call("get_activity_feed", { max_items: 50 }, "live")
    : null;
  const schedules = hasCapability(capabilities, "supervisor.schedules.read")
    ? await gateway.call("get_schedules", { group_by: "job", selected_date: today, ...teamArgs }, "warm")
    : null;
  const infractions = hasCapability(capabilities, "supervisor.infractions.read")
    ? await gateway.call("get_infractions", { selected_date: today, resolution_state: "all", ...teamArgs }, "warm")
    : null;
  const workforce = hasCapability(capabilities, "supervisor.workforce_summary.read")
    ? await gateway.call("get_workforce_summary", datedTeamArgs, "warm")
    : null;
  const overtime = hasCapability(capabilities, "supervisor.reports.read")
    ? await gateway.call(
        "get_supervisor_report",
        { report_type: "overtime-watch", filter: input.teamIds ? { teamIds: input.teamIds } : {} },
        "warm",
      )
    : null;
  const jobs = hasCapability(capabilities, "supervisor.jobs.read")
    ? await gateway.call("get_my_jobs", {}, "cold")
    : null;
  const rosterPayload = hasCapability(capabilities, "supervisor.roster.read")
    ? await gateway.call("get_employees", { operation: "roster", request: teamArgs }, "cold")
    : null;

  const week = hasCapability(capabilities, "timekeeping.week_summary.read")
    ? await gateway.call("get_week_at_a_glance", { weekContaining: today }, "warm")
    : null;
  const adminInfractions = hasCapability(capabilities, "admin.infractions.read")
    ? await gateway.call("get_admin_infraction", { view: "list", request: { status: "unresolved" } }, "warm")
    : null;
  const cacEnabled = hasCapability(capabilities, "admin.break_compliance.summary");
  const breakCompliance = cacEnabled
    ? await gateway.call("get_break_compliance", { view: "summary", request: {} }, "warm")
    : null;
  const thresholdsPayload = hasCapability(capabilities, "location.gps_thresholds.read")
    ? await loadThresholds(gateway)
    : null;
  const payPeriods = hasCapability(capabilities, "timekeeping.pay_periods.read")
    ? await gateway.call("get_pay_periods", {}, "cold")
    : null;
  const regionsPayload = hasCapability(capabilities, "agent.regions.read")
    ? await gateway.call("get_available_regions", {}, "cold")
    : null;

  const board = flattenShiftBoard(shiftBoard);
  const scheduled = flattenSchedules(schedules);
  const assignments = [...board.assignments];
  for (const assignment of scheduled) {
    if (!assignments.some((item) => item.timecardId && item.timecardId === assignment.timecardId && item.workDate === assignment.workDate)) {
      assignments.push(assignment);
    }
  }

  if (board.weekEnd && hoursUntilDateEnd(board.weekEnd) < 48 && hasCapability(capabilities, "supervisor.schedules.read")) {
    const nextWeek = await gateway.call(
      "get_schedules",
      { group_by: "job", selected_date: addDays(board.weekEnd, 1), ...teamArgs },
      "warm",
      "next-week",
    );
    for (const assignment of flattenSchedules(nextWeek)) {
      if (!assignments.some((item) => item.timecardId && item.timecardId === assignment.timecardId && item.workDate === assignment.workDate)) {
        assignments.push(assignment);
      }
    }
  }

  const onClock = assignments.filter(isOnClock);
  const activeRoster = selectActiveRoster(assignments);
  const trackLookup = selectTrackLookupAssignments(assignments);
  const trackResults = hasCapability(capabilities, "supervisor.timecard_location_tracks.read")
    ? await mapPool(trackLookup, trackLookup.length > 8 ? 3 : 4, async (assignment) => {
        if (!assignment.timecardId) return null;
        const payload = await gateway.call(
          "get_timecard_location_tracks",
          { timecard_id: assignment.timecardId },
          "live",
          assignment.timecardId,
        );
        return payload ? parseTracks(payload, assignment) : null;
      })
    : [];

  const tracks = trackResults.flatMap((item) => item?.tracks ?? []);
  const geofences = trackResults.flatMap((item) => (item?.geofence ? [item.geofence] : []));
  const roster = parseRoster(rosterPayload);
  const jobsites = parseJobs(jobs);
  const thresholds = parseThresholds(thresholdsPayload);
  const nowMs = Date.now();
  const findings = runDetectors({
    assignments,
    roster: roster.employees,
    tracks,
    thresholds,
    breakCompliance,
    cacEnabled,
    nowMs,
    weekEnd: board.weekEnd,
    timeZone,
  });

  const siteMap = new Map<string, JobSite>();
  for (const job of jobsites) siteMap.set(job.jobId, job);
  for (const assignment of assignments) {
    if (assignment.jobId && !siteMap.has(assignment.jobId)) {
      siteMap.set(assignment.jobId, {
        jobId: assignment.jobId,
        jobsiteId: assignment.jobsiteId,
        customerId: assignment.customerId,
        displayName: assignment.displayName,
        latitude: assignment.latitude,
        longitude: assignment.longitude,
      });
    }
  }

  const mappedSites = [...siteMap.values()].filter((site) => isGeocoded(site.latitude, site.longitude));
  const unmapped = [...siteMap.values()]
    .filter((site) => !isGeocoded(site.latitude, site.longitude))
    .map((site) => ({
      key: sealRef({ kind: "job", id: site.jobId }),
      displayName: site.displayName,
    }));

  const employees = onClock.flatMap((assignment, index) => {
    const latest = [...tracks]
      .reverse()
      .find((track) => track.timecardId === assignment.timecardId && isGeocoded(track.latitude, track.longitude));
    const fence = geofences.find((item) => item.timecardId === assignment.timecardId);
    const center =
      isGeocoded(fence?.latitude, fence?.longitude)
        ? { latitude: fence!.latitude!, longitude: fence!.longitude! }
        : isGeocoded(assignment.latitude, assignment.longitude)
          ? { latitude: assignment.latitude!, longitude: assignment.longitude! }
          : null;
    if (!center) return [];
    const radius = fence?.continuousTrackingRadiusMeters ?? null;
    const outside =
      latest &&
      isGeocoded(latest.latitude, latest.longitude) &&
      radius != null &&
      !isInsideFence(
        { latitude: latest.latitude!, longitude: latest.longitude! },
        center,
        radius,
      );
    const slot = outside
      ? { latitude: latest!.latitude!, longitude: latest!.longitude! }
      : fanInFenceSlot(center, assignment.employeeId ?? assignment.employeeName, index, onClock.length, radius);
    return [
      {
        key: sealRef({
          kind: "shift",
          id: assignment.timecardId ?? assignment.employeeId ?? assignment.employeeName,
          extra: assignment.workDate ?? undefined,
        }),
        name: assignment.employeeName,
        siteName: assignment.displayName,
        latitude: slot.latitude,
        longitude: slot.longitude,
        schematic: !outside,
        accuracyMeters: outside ? latest?.accuracy ?? null : null,
        tone: findings.some((finding) => finding.personName === assignment.employeeName && finding.severity === "critical")
          ? ("critical" as const)
          : findings.some((finding) => finding.personName === assignment.employeeName)
            ? ("warning" as const)
            : ("calm" as const),
        clockInUtc: assignment.clockInUtc,
        clockOutUtc: assignment.clockOutUtc,
      },
    ];
  });

  const punches = tracks.flatMap((track) => {
    if (!isGeocoded(track.latitude, track.longitude)) return [];
    const fence = geofences.find((item) => item.timecardId === track.timecardId);
    const center =
      fence && isGeocoded(fence.latitude, fence.longitude)
        ? { latitude: fence.latitude!, longitude: fence.longitude! }
        : null;
    const outside =
      Boolean(center) &&
      fence?.continuousTrackingRadiusMeters != null &&
      !isInsideFence(
        { latitude: track.latitude!, longitude: track.longitude! },
        center!,
        fence.continuousTrackingRadiusMeters,
      );
    if (!outside) return [];
    return [
      {
        key: sealRef({ kind: "shift", id: track.timecardId }),
        name: track.trackType ?? "Punch",
        siteName: track.displayName,
        latitude: track.latitude!,
        longitude: track.longitude!,
        accuracyMeters: track.accuracy,
        outside: true,
        atUtc: track.locationTimeUtc,
      },
    ];
  });

  const travelArcs = assignments.flatMap((assignment) => {
    if (assignment.kind !== "travel" || !assignment.travel || assignment.standIn) return [];
    const from = assignment.travel.from;
    const to = assignment.travel.to;
    if (!isGeocoded(from.latitude, from.longitude) || !isGeocoded(to.latitude, to.longitude)) return [];
    return [
      {
        key: sealRef({
          kind: "travel",
          id: assignment.timecardId ?? `${assignment.employeeId}:${assignment.workDate}`,
          extra: JSON.stringify({
            status: assignment.status,
            fromJobId: from.jobId,
            toJobId: to.jobId,
            workDate: assignment.workDate,
          }),
        }),
        name: assignment.employeeName,
        fromName: from.displayName,
        toName: to.displayName,
        coordinates: curvedArc(
          { latitude: from.latitude!, longitude: from.longitude! },
          { latitude: to.latitude!, longitude: to.longitude! },
        ).map((point) => [point.longitude, point.latitude] as [number, number]),
        elapsedMinutes: assignment.elapsedMinutes || assignment.actualPaidMinutes || 0,
        estimatedMinutes: assignment.travel.estimatedMinutes,
        mileage: assignment.travel.mileage,
        startUtc: assignment.clockInUtc ?? assignment.scheduledStartUtc,
        endUtc: assignment.clockOutUtc ?? assignment.scheduledEndUtc,
      },
    ];
  });

  const coverage = assignments
    .filter(
      (assignment) =>
        assignment.employeeId === "openschedules" ||
        assignment.employeeId === "anyemployee" ||
        isLateUncovered(assignment, nowMs),
    )
    .map((assignment) => ({
      key: sealRef({
        kind: "shift",
        id: assignment.timecardId ?? assignment.jobId ?? assignment.displayName,
        extra: assignment.workDate ?? undefined,
      }),
      displayName: assignment.displayName,
      label:
        assignment.employeeId === "openschedules"
          ? "*Open Schedule"
          : assignment.employeeId === "anyemployee"
            ? "*Any Employee"
            : "Late / Uncovered",
      latitude: assignment.latitude,
      longitude: assignment.longitude,
    }));

  const overtimeRows = asArray(asRecord(overtime)?.rows).flatMap((row) => {
    const record = asRecord(row);
    const name = asString(record?.employeeName);
    const employeeId = asString(record?.employeeId);
    if (!name || isStandInEmployee(employeeId, name)) return [];
    const minutes = Number(record?.overtime1Minutes ?? 0) + Number(record?.overtime2Minutes ?? 0);
    const unresolved = record?.hasUnresolvedTime === true;
    if (minutes <= 0 && !unresolved) return [];
    const site = siteForEmployee(assignments, employeeId, name);
    return [
      {
        key: sealRef({ kind: "employee", id: employeeId ?? name }),
        name,
        minutes,
        unresolved,
        source: "Closed Report" as "Live" | "Closed Report",
        latitude: site?.latitude ?? null,
        longitude: site?.longitude ?? null,
        siteName: site?.displayName ?? null,
      },
    ];
  });

  const weekEmployees = asArray(asRecord(week)?.employees);
  for (const item of weekEmployees) {
    const record = asRecord(item);
    const employee = asRecord(record?.employee);
    const totals = asRecord(record?.totals);
    const name = [asString(employee?.firstName), asString(employee?.lastName)].filter(Boolean).join(" ");
    const employeeId = asString(employee?.id);
    if (!name || isStandInEmployee(employeeId, name)) continue;
    const minutes = Number(totals?.overtime1Minutes ?? 0) + Number(totals?.overtime2Minutes ?? 0);
    if (minutes <= 0) continue;
    if (overtimeRows.some((row) => row.name === name)) continue;
    const site = siteForEmployee(assignments, employeeId, name);
    overtimeRows.push({
      key: sealRef({ kind: "employee", id: employeeId ?? name }),
      name,
      minutes,
      unresolved: false,
      source: "Live",
      latitude: site?.latitude ?? null,
      longitude: site?.longitude ?? null,
      siteName: site?.displayName ?? null,
    });
  }

  const cacRows = cacEnabled
    ? findings
        .filter((finding) => finding.detector === "route-cac" && finding.severity === "cac")
        .map((finding) => {
          const site = siteForEmployee(assignments, null, finding.personName ?? "");
          return {
            key: sealRef({
              kind: "cac",
              id: finding.targetId ?? finding.personName ?? "cac",
              extra: finding.workDate ?? undefined,
            }),
            name: finding.personName ?? "Team member",
            label: finding.title,
            latitude: site?.latitude ?? null,
            longitude: site?.longitude ?? null,
          };
        })
    : null;

  const regionsSource = Array.isArray(regionsPayload)
    ? regionsPayload
    : asArray(asRecord(regionsPayload)?.regions ?? asRecord(regionsPayload)?.data);
  const regions = regionsSource.flatMap((item) => {
    const record = asRecord(item);
    const id = asString(record?.id);
    const name = asString(record?.name);
    if (!id || !name) return [];
    return [{ key: sealRef({ kind: "region", id }), name, current: record?.isCurrent === true }];
  });

  const teams = (roster.teams.length ? roster.teams : board.teams).map((team) => ({
    key: sealRef({ kind: "team", id: team.teamId }),
    name: team.teamName,
  }));

  const activityEvents = asArray(asRecord(activity)?.activityEvents).flatMap((item) => {
    const record = asRecord(item);
    const atUtc = asString(record?.eventTimeUtc);
    if (!atUtc) return [];
    const person = [asString(record?.firstName), asString(record?.lastName)].filter(Boolean).join(" ");
    if (isStandInEmployee(asString(record?.employeeId), person)) return [];
    const site = asString(record?.jobsiteName) ?? asString(record?.customerName);
    return [
      {
        key: sealRef({
          kind: "shift",
          id: asString(record?.timecardId) ?? asString(record?.timetoken) ?? atUtc,
        }),
        label: safeVisibleText(
          [
            formatTime(asString(record?.eventTimeDisplay) ?? atUtc, { timeZone }),
            person || null,
            asString(record?.eventTypeName),
            site,
          ]
            .filter(Boolean)
            .join(" · "),
          "Activity",
        ),
        atUtc,
        kind: asString(record?.eventTypeKey) ?? "activity",
      },
    ];
  });

  const stale = gateway.warnings.some((warning) => warning.stale);
  const uncovered = coverage.length;
  const snapshot: CommandSnapshot = {
    generatedAtUtc: new Date().toISOString(),
    workdayDate: board.selectedDate ?? today,
    sync: {
      status: stale || gateway.warnings.length > 0 ? "stale" : "live",
      label: stale || gateway.warnings.length > 0 ? "Stale · retrying" : `Live · ${formatRegionalClock(timeZone)}`,
      timeZone,
      retryAfterSeconds: gateway.retryAfterSeconds,
    },
    profile: {
      operatorName: asString(profile.name),
      companyName: asString(company?.name),
      regionName: asString(region?.name),
      timeZone,
      role: asString(profile.role),
    },
    capabilities,
    canReadRegions: hasCapability(capabilities, "agent.regions.read"),
    canSwitchRegion: hasCapability(capabilities, "agent.region.switch"),
    lenses: [
      "command",
      "coverage",
      "gps",
      "travel",
      "overtime",
      ...(cacEnabled ? ["break"] : []),
    ],
    teams,
    regions,
    payPeriod: payPeriodSummary(payPeriods, timeZone),
    pulse: {
      onClock: activeRoster.length,
      uncovered,
      exceptions: findings.length,
      unresolvedIssues:
        Number(asRecord(asRecord(infractions)?.counts)?.needsSupervisorReviewCount ?? 0) +
        Number(asRecord(adminInfractions)?.issueCount ?? 0),
    },
    jobsites: mappedSites.map((site) => {
      const activity = jobsiteActivity(assignments, site);
      return {
        key: sealRef({ kind: "job", id: site.jobId }),
        displayName: site.displayName,
        latitude: site.latitude!,
        longitude: site.longitude!,
        tone: toneForSite(assignments, findings, site.displayName),
        radiusMeters:
          geofences.find((fence) => fence.jobId === site.jobId)?.continuousTrackingRadiusMeters ?? null,
        activeCrewCount: activity.activeCrewCount,
        isBeingWorked: activity.isBeingWorked,
      };
    }),
    unmapped,
    employees,
    activePeople: activeRoster.map((assignment) => {
      const pin = employees.find((employee) => employee.name === assignment.employeeName);
      const travelArc = travelArcs.find((arc) => arc.name === assignment.employeeName);
      const overtime = overtimeRows.some((row) => row.name === assignment.employeeName && row.minutes > 0);
      const offSite = Boolean(pin && !pin.schematic);
      const site = mappedSites.find(
        (item) =>
          (assignment.jobId && item.jobId === assignment.jobId) || item.displayName === assignment.displayName,
      );
      const travelMid = travelArc?.coordinates[Math.floor((travelArc.coordinates.length || 1) / 2)];
      const latitude = pin?.latitude ?? travelMid?.[1] ?? assignment.latitude;
      const longitude = pin?.longitude ?? travelMid?.[0] ?? assignment.longitude;
      const hasMapPin = isGeocoded(latitude, longitude);
      return {
        key: isActiveTravel(assignment)
          ? sealRef({
              kind: "travel",
              id: assignment.timecardId ?? `${assignment.employeeId}:${assignment.workDate}`,
              extra: JSON.stringify({
                status: assignment.status,
                fromJobId: assignment.travel?.from.jobId ?? null,
                toJobId: assignment.travel?.to.jobId ?? null,
                workDate: assignment.workDate,
              }),
            })
          : sealRef({
              kind: "shift",
              id: assignment.timecardId ?? assignment.employeeId ?? assignment.employeeName,
              extra: assignment.workDate ?? undefined,
            }),
        name: assignment.employeeName,
        siteName: assignment.displayName,
        siteKey: site ? sealRef({ kind: "job", id: site.jobId }) : null,
        clockInLabel: clockInLabelFor(assignment, timeZone),
        elapsedLabel: elapsedLabelFor(assignment, nowMs),
        status: personStatus({ assignment, offSite, overtime, nowMs }),
        travelDestination: isActiveTravel(assignment) ? assignment.travel?.to.displayName ?? assignment.displayName : null,
        hasMapPin,
        latitude: hasMapPin ? latitude : null,
        longitude: hasMapPin ? longitude : null,
      };
    }),
    upcomingToday:
      activeRoster.length === 0
        ? upcomingTodayShifts(
            assignments,
            board.selectedDate ?? today,
            timeZone,
            (assignment) => {
              const site = mappedSites.find(
                (item) =>
                  (assignment.jobId && item.jobId === assignment.jobId) ||
                  item.displayName === assignment.displayName,
              );
              return site ? sealRef({ kind: "job", id: site.jobId }) : null;
            },
            (assignment) =>
              sealRef({
                kind: "shift",
                id: assignment.timecardId ?? assignment.employeeId ?? assignment.employeeName,
                extra: assignment.workDate ?? undefined,
              }),
          )
        : [],
    travelArcs,
    punches,
    coverage,
    overtime: overtimeRows,
    breakCompliance: cacRows,
    calibration: findings
      .filter((finding) => finding.detector === "miss-cluster")
      .map((finding) => ({
        key: sealRef({ kind: "job", id: finding.targetId ?? finding.siteName ?? "site" }),
        siteName: finding.siteName ?? "Jobsite",
        detail: finding.detail,
        latitude: finding.latitude,
        longitude: finding.longitude,
      })),
    actionQueue: findings.map((finding) => ({
      key: sealRef({ kind: "finding", id: finding.id }),
      severity: finding.severity,
      title: finding.title,
      detail: finding.detail,
      personName: finding.personName,
      siteName: finding.siteName,
      impact: finding.impact,
      targetKey: finding.targetId
        ? sealRef({
            kind:
              finding.targetKind === "jobsite"
                ? "job"
                : finding.targetKind === "cac"
                  ? "cac"
                  : finding.targetKind === "travel"
                    ? "travel"
                    : "shift",
            id: finding.targetId,
            extra: finding.workDate ?? finding.targetKind,
          })
        : null,
      latitude: finding.latitude,
      longitude: finding.longitude,
      bench: (finding.bench ?? []).map((candidate) => ({
        name: candidate.name,
        distanceLabel:
          candidate.distanceMeters == null
            ? "Distance unavailable"
            : candidate.distanceMeters < 1000
              ? `${Math.round(candidate.distanceMeters)} m away`
              : `${(candidate.distanceMeters / 1000).toFixed(1)} km away`,
        reason: candidate.reason,
      })),
    })),
    timeline: [
      ...activityEvents,
      ...assignments
        .filter((assignment) => assignment.workDate === (board.selectedDate ?? today) && !assignment.standIn)
        .flatMap((assignment) => {
          if (!assignment.clockInUtc) return [];
          if (assignment.isDurationOnly && !assignment.isMergeDay && !assignment.clockInUtc) return [];
          return [
            {
              key: sealRef({ kind: "shift", id: assignment.timecardId ?? assignment.employeeName }),
              label: `${assignment.employeeName} · ${assignment.displayName}`,
              atUtc: assignment.clockInUtc,
              kind: assignment.kind,
            },
          ];
        }),
    ],
    cache: cacheTelemetry(scope),
    warnings: gateway.warnings,
    footer: "Operational management view — not certified payroll",
  };

  void workforce;
  return stripSensitive(snapshot);
}

export { SAMPLE_COMMAND_SNAPSHOT, SAMPLE_QUIET_SNAPSHOT, inspectSampleTarget } from "./sample-snapshot";
