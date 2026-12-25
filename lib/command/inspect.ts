import { StreamableHttpMcpClient, unwrapToolResult } from "../mcp";
import { CommandGateway } from "./gateway";
import { haversineMeters, isGeocoded, isInsideFence } from "./geo";
import { parseTracks } from "./model";
import { openRef } from "./opaque";
import {
  asArray,
  asNumber,
  asRecord,
  asString,
  capabilityIds,
  hasCapability,
  jobLabel,
  unwrapChronotekPayload,
} from "./parse";
import {
  formatDateTime,
  formatDuration,
  formatEventLine,
  formatTime,
  formatTimeRange,
  formatWorkDate,
} from "../format";
import { safeVisibleText, stripSensitive } from "./privacy";
import { operatorCachePrefix } from "./scope";

function parseExtra(extra: string | undefined): Record<string, unknown> {
  if (!extra) return {};
  try {
    const value = JSON.parse(extra);
    return asRecord(value) ?? { value: extra };
  } catch {
    return { value: extra };
  }
}

export async function inspectCommandEntity(input: {
  accessToken: string;
  targetKey: string;
}): Promise<Record<string, unknown>> {
  const ref = openRef(input.targetKey);
  if (!ref) {
    return { error: "That selection is no longer available. Refresh the map and try again." };
  }

  const client = new StreamableHttpMcpClient(input.accessToken);
  await client.initialize();
  const context = unwrapChronotekPayload(unwrapToolResult(await client.callTool("get_agent_context")));
  const capabilities = capabilityIds(context);
  const profile = asRecord(asRecord(context)?.profile) ?? asRecord(context);
  const timeZone = asString(asRecord(profile?.region)?.ianaTimeZone) ?? "UTC";
  const formatContext = { timeZone };
  const gateway = new CommandGateway(
    client,
    `${operatorCachePrefix(input.accessToken)}:inspect:${ref.kind}`,
  );
  const extra = parseExtra(ref.extra);

  if (ref.kind === "job" || ref.kind === "jobsite") {
    if (hasCapability(capabilities, "supervisor.job.read")) {
      const detail = await gateway.call("get_job", { section: "detail", request: { job_id: ref.id } }, "ondemand", ref.id);
      const record = asRecord(detail);
      const job = asRecord(record?.job) ?? record;
      const jobsite = asRecord(job?.jobsite);
      return stripSensitive({
        title: asString(record?.jobDisplayName) ?? jobLabel(job),
        kind: "Jobsite",
        siteName: asString(record?.jobDisplayName) ?? jobLabel(job),
        lines: [
          asString(asRecord(job?.customer)?.name) ? `Customer ${asString(asRecord(job?.customer)?.name)}` : null,
          asString(jobsite?.name) ? `Location ${asString(jobsite?.name)}` : null,
          record?.jobDaysRemaining != null ? `${String(record.jobDaysRemaining)} job days remaining` : null,
          "Jobsite pin is the trusted Location center.",
        ].filter(Boolean),
      });
    }
    return { title: "Jobsite", kind: "Jobsite", lines: ["Jobsite detail is limited to the current map selection."] };
  }

  if (ref.kind === "shift" || ref.kind === "travel") {
    const plannedTravel = ref.kind === "travel" && extra.status === "scheduled";
    const detail =
      !plannedTravel && hasCapability(capabilities, "supervisor.shift_detail.read")
        ? await gateway.call("get_shift_detail", { timecard_id: ref.id }, "ondemand", ref.id)
        : null;
    const tracks =
      !plannedTravel && hasCapability(capabilities, "supervisor.timecard_location_tracks.read")
        ? await gateway.call("get_timecard_location_tracks", { timecard_id: ref.id }, "ondemand", `tracks:${ref.id}`)
        : null;
    const record = asRecord(detail) ?? {};
    const employee = asRecord(record.employee);
    const employeeName = [asString(employee?.firstName), asString(employee?.lastName)].filter(Boolean).join(" ");
    const events = asArray(record.timecardEvents ?? record.events ?? record.timeline).map((item) => {
      const event = asRecord(item);
      const when = asString(event?.eventTimeDisplay) ?? asString(event?.eventTimeUtc);
      const name = asString(event?.name) ?? asString(event?.eventTypeName) ?? "Event";
      const category = asString(event?.category) ?? asString(event?.eventTypeKey) ?? asString(event?.source);
      return {
        time: formatTime(when, formatContext) ?? formatDateTime(when, formatContext),
        name: safeVisibleText(name, "Event"),
        category: category ? safeVisibleText(category, category) : null,
        label: safeVisibleText(formatEventLine(when, name, formatContext), "Event"),
      };
    });
    const parsedTracks = tracks ? parseTracks(tracks) : null;
    const fence = parsedTracks?.geofence;
    const latestOutside = parsedTracks?.tracks
      .slice()
      .reverse()
      .find((track) => {
        if (!fence || !isGeocoded(track.latitude, track.longitude) || !isGeocoded(fence.latitude, fence.longitude)) {
          return false;
        }
        if (fence.continuousTrackingRadiusMeters == null) return false;
        return !isInsideFence(
          { latitude: track.latitude!, longitude: track.longitude! },
          { latitude: fence.latitude!, longitude: fence.longitude! },
          fence.continuousTrackingRadiusMeters,
        );
      });
    const distanceOutsideMeters =
      latestOutside && fence && isGeocoded(fence.latitude, fence.longitude)
        ? Math.max(
            0,
            Math.round(
              haversineMeters(
                { latitude: latestOutside.latitude!, longitude: latestOutside.longitude! },
                { latitude: fence.latitude!, longitude: fence.longitude! },
              ) - (fence.continuousTrackingRadiusMeters ?? 0),
            ),
          )
        : null;

    let tripLines: string[] = [];
    if (
      ref.kind === "travel" &&
      hasCapability(capabilities, "admin.trip_settings.read") &&
      asString(extra.fromJobId) &&
      asString(extra.toJobId)
    ) {
      const trip = await gateway.call(
        "get_trip_settings",
        { from_job_id: extra.fromJobId, to_job_id: extra.toJobId },
        "ondemand",
        `${extra.fromJobId}:${extra.toJobId}`,
      );
      const tripRecord = asRecord(trip);
      const defaults = asRecord(tripRecord?.defaults);
      const estimate = asRecord(tripRecord?.googleEstimate);
      tripLines = [
        defaults?.autoApprovalEnabled === true ? "Route auto-approval is enabled" : "Route auto-approval is off",
        asNumber(defaults?.maximumTimeMinutes) != null
          ? `Auto-approval time limit ${formatDuration(asNumber(defaults?.maximumTimeMinutes))}`
          : null,
        asNumber(defaults?.maximumMileage) != null
          ? `Auto-approval mileage limit ${asNumber(defaults?.maximumMileage)}`
          : null,
        asNumber(estimate?.timeMinutes) != null
          ? `Stored estimate ${formatDuration(asNumber(estimate?.timeMinutes))}`
          : null,
        asNumber(tripRecord?.autoApprovalBufferMinutes) != null
          ? `Region buffer ${formatDuration(asNumber(tripRecord?.autoApprovalBufferMinutes))}`
          : null,
      ].filter((line): line is string => Boolean(line));
    }

    const workDate = asString(record.workDate) ?? asString(extra.workDate) ?? asString(extra.value);
    let adminLines: string[] = [];
    if (
      workDate &&
      hasCapability(capabilities, "admin.infractions.detail") &&
      !plannedTravel
    ) {
      const adminDetail = await gateway.call(
        "get_admin_infraction",
        { view: "detail", request: { timecard_id: ref.id, work_date: workDate } },
        "ondemand",
        `admin:${ref.id}:${workDate}`,
      );
      const adminRecord = asRecord(adminDetail);
      const issues = asArray(adminRecord?.infractions ?? adminRecord?.issues);
      if (issues.length) {
        adminLines = issues.slice(0, 6).map((item) => {
          const issue = asRecord(item);
          return safeVisibleText(
            [asString(issue?.name), asString(issue?.severity), asString(issue?.category)].filter(Boolean).join(" · "),
            "Infraction",
          );
        });
      } else if (asString(adminRecord?.name) || asString(adminRecord?.category)) {
        adminLines = [
          safeVisibleText(
            [asString(adminRecord?.name), asString(adminRecord?.severity)].filter(Boolean).join(" · "),
            "Infraction",
          ),
        ];
      }
    }

    const durationOnly = record.isDurationOnly === true;
    const scheduled = durationOnly
      ? record.isMergeDay === true
        ? "Any Day"
        : "Any Time"
      : formatTimeRange(
          asString(record.scheduledStartDisplay) ?? asString(record.scheduledStartUtc),
          asString(record.scheduledEndDisplay) ?? asString(record.scheduledEndUtc),
          formatContext,
        );

    const rawStatus = asString(record.status);
    const statusLabel =
      rawStatus === "in_progress"
        ? "On the Clock"
        : rawStatus === "completed"
          ? "Completed"
          : rawStatus === "scheduled" && record.clockInUtc == null
            ? "Scheduled"
            : rawStatus
              ? rawStatus.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
              : null;

    return stripSensitive({
      title: employeeName || jobLabel(record.job) || (ref.kind === "travel" ? "Travel" : "Shift"),
      kind: ref.kind === "travel" ? "Travel" : "Shift",
      siteName: jobLabel(record.job),
      status: statusLabel,
      statusTone:
        statusLabel === "On the Clock"
          ? "live"
          : statusLabel === "Completed"
            ? "calm"
            : statusLabel === "Scheduled"
              ? "coverage"
              : "warning",
      scheduled,
      workDate: formatWorkDate(workDate, formatContext),
      liveMinutes: typeof record.elapsedMinutes === "number" ? record.elapsedMinutes : null,
      scheduledMinutes: typeof record.scheduledPaidMinutes === "number" ? record.scheduledPaidMinutes : null,
      liveDuration: formatDuration(typeof record.elapsedMinutes === "number" ? record.elapsedMinutes : null),
      scheduledDuration: formatDuration(
        typeof record.scheduledPaidMinutes === "number" ? record.scheduledPaidMinutes : null,
      ),
      clockIn: formatDateTime(
        asString(record.clockInDisplay) ?? asString(record.clockInUtc),
        formatContext,
      ),
      clockOut: formatDateTime(
        asString(record.clockOutDisplay) ?? asString(record.clockOutUtc),
        formatContext,
      ),
      fenceRadiusMeters: fence?.continuousTrackingRadiusMeters ?? null,
      distanceOutsideMeters,
      events,
      lines: [
        distanceOutsideMeters != null ? `Latest outside observation is about ${distanceOutsideMeters} m beyond the tracking radius` : null,
        ...tripLines,
        ...adminLines,
      ].filter(Boolean),
    });
  }

  if (ref.kind === "cac" && hasCapability(capabilities, "admin.break_compliance.detail")) {
    const workDate = asString(extra.workDate) ?? asString(extra.value);
    if (!workDate) {
      return {
        title: "Break compliance",
        kind: "Break Compliance",
        lines: ["This ledger item is missing a work date for detail lookup."],
      };
    }
    const detail = await gateway.call(
      "get_break_compliance",
      { view: "detail", request: { ledger_id: ref.id, work_date: workDate } },
      "ondemand",
      `${ref.id}:${workDate}`,
    );
    const record = asRecord(detail);
    const employee = asRecord(record?.employee);
    return stripSensitive({
      title: asString(employee?.name) ?? "Break compliance",
      kind: "Break Compliance",
      status: asString(record?.statusDescription) ?? asString(record?.status),
      workDate: formatWorkDate(workDate, formatContext),
      lines: [
        record?.restBreaks != null ? `Rest breaks ${String(record.restBreaks)}` : null,
        record?.mealBreaks != null ? `Meal breaks ${String(record.mealBreaks)}` : null,
        record?.totalPaidMinutes != null
          ? `Paid time ${formatDuration(Number(record.totalPaidMinutes))}`
          : null,
        ...asArray(record?.timeline).slice(0, 6).map((item) => {
          const event = asRecord(item);
          return safeVisibleText(
            [
              formatDateTime(
                asString(event?.eventTimeDisplay) ?? asString(event?.atUtc) ?? asString(event?.timeDisplay),
                formatContext,
              ),
              asString(event?.name),
              asString(event?.message),
            ]
              .filter(Boolean)
              .join(" · "),
            "Ledger event",
          );
        }),
      ].filter(Boolean),
    });
  }

  if (ref.kind === "employee") {
    return {
      title: "Team member",
      kind: "Overtime",
      lines: ["Open the matching shift from the map or Action Queue for live detail."],
    };
  }

  return stripSensitive({
    title: "Selection",
    kind: "Detail",
    lines: ["Detail is available for jobsites, shifts, travel arcs, and break-compliance items."],
  });
}
