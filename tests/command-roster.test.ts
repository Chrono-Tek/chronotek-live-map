import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { type Assignment } from "../lib/command/model";
import {
  TRACK_LOOKUP_CAP,
  clockInLabelFor,
  filterJobsitesForMap,
  issueSeverityTone,
  jobsiteActivity,
  personStatus,
  selectActiveRoster,
  selectTrackLookupAssignments,
  upcomingTodayShifts,
} from "../lib/command/roster";
import {
  SAMPLE_COMMAND_SNAPSHOT,
  SAMPLE_QUIET_SNAPSHOT,
} from "../lib/command/sample-snapshot";

function assignment(overrides: Partial<Assignment> = {}): Assignment {
  return {
    timecardId: "card-1",
    shiftId: "shift-1",
    kind: "work",
    status: "in_progress",
    employeeId: "emp-1",
    employeeName: "Alex Rivera",
    standIn: false,
    standInLabel: null,
    teamIds: ["team-1"],
    teamNames: ["North"],
    jobId: "job-1",
    jobsiteId: "site-1",
    customerId: "cust-1",
    displayName: "Foothills - Canyon View",
    workDate: "2026-12-28",
    scheduledStartUtc: "2026-12-28T12:00:00Z",
    scheduledEndUtc: "2026-12-28T20:00:00Z",
    scheduledStartDisplay: "2026-12-28T07:00:00",
    scheduledEndDisplay: "2026-12-28T15:00:00",
    clockInUtc: "2026-12-28T12:05:00Z",
    clockOutUtc: null,
    clockInDisplay: "2026-12-28T07:05:00",
    clockOutDisplay: null,
    overScheduledMinutes: 0,
    elapsedMinutes: 200,
    remainingMinutes: 20,
    scheduledPaidMinutes: 480,
    actualPaidMinutes: 200,
    isDurationOnly: false,
    isMergeDay: false,
    wasDurationOnlySchedule: false,
    hasCriticalIssues: false,
    hasWarningIssues: false,
    hasUnresolvedIssues: false,
    latitude: 35.2,
    longitude: -80.8,
    travel: null,
    ...overrides,
  };
}

describe("active roster snapshot helpers", () => {
  it("returns the full on-clock roster and active travelers without a 24-item cap", () => {
    const crew = Array.from({ length: 30 }, (_, index) =>
      assignment({
        timecardId: `card-${index}`,
        employeeId: `emp-${index}`,
        employeeName: `Crew ${index}`,
      }),
    );
    const travelers = [
      assignment({
        timecardId: "travel-1",
        employeeId: "emp-travel",
        employeeName: "Morgan Ellis",
        kind: "travel",
        displayName: "Northline - Warehouse",
        travel: {
          from: {
            displayName: "Northline - Warehouse",
            jobsiteId: "site-w",
            jobId: "job-w",
            latitude: 35.3,
            longitude: -80.7,
          },
          to: {
            displayName: "Riverbend - Clinic",
            jobsiteId: "site-c",
            jobId: "job-c",
            latitude: 35.1,
            longitude: -80.9,
          },
          mileage: 12,
          estimatedMinutes: 30,
          destinationPending: false,
        },
      }),
    ];
    const roster = selectActiveRoster([...crew, ...travelers]);
    assert.equal(roster.length, 31);
    assert.equal(selectTrackLookupAssignments([...crew, ...travelers]).length, TRACK_LOOKUP_CAP);
    assert.equal(TRACK_LOOKUP_CAP, 24);
  });

  it("counts active crew per jobsite and marks idle jobs as unworked", () => {
    const assignments = [
      assignment({ employeeId: "emp-1", employeeName: "Alex Rivera" }),
      assignment({
        timecardId: "card-2",
        employeeId: "emp-2",
        employeeName: "Jordan Hale",
      }),
      assignment({
        timecardId: "card-3",
        employeeId: "emp-3",
        employeeName: "Riley Chen",
        jobId: "job-2",
        displayName: "E&M Bank - Admin Office",
      }),
    ];
    assert.deepEqual(jobsiteActivity(assignments, { jobId: "job-1", displayName: "Foothills - Canyon View" }), {
      activeCrewCount: 2,
      isBeingWorked: true,
    });
    assert.deepEqual(jobsiteActivity(assignments, { jobId: "job-idle", displayName: "Northline - Warehouse" }), {
      activeCrewCount: 0,
      isBeingWorked: false,
    });
  });

  it("builds Upcoming Today rows for quiet hours", () => {
    const upcoming = upcomingTodayShifts(
      [
        assignment({
          clockInUtc: null,
          clockInDisplay: null,
          status: "scheduled",
          employeeName: "Alex Rivera",
        }),
        assignment({
          timecardId: "card-any",
          employeeId: "emp-2",
          employeeName: "Jordan Hale",
          clockInUtc: null,
          status: "scheduled",
          isDurationOnly: true,
          displayName: "Northline - Warehouse",
          jobId: "job-w",
        }),
        assignment({
          timecardId: "card-live",
          employeeId: "emp-3",
          employeeName: "Sam Okonkwo",
        }),
      ],
      "2026-12-28",
      "America/New_York",
      () => "site-key",
      (item) => item.timecardId ?? item.employeeName,
    );
    assert.equal(upcoming.length, 2);
    assert.equal(upcoming[0]?.startLabel, "7:00 AM");
    assert.equal(upcoming.find((item) => item.name === "Jordan Hale")?.startLabel, "Any Time");
    assert.equal(clockInLabelFor(assignment(), "America/New_York"), "7:05 AM");
  });

  it("hides idle jobsite pins when Active only is on", () => {
    const jobsites = [
      { key: "worked", activeCrewCount: 3, isBeingWorked: true },
      { key: "idle", activeCrewCount: 0, isBeingWorked: false },
    ];
    assert.deepEqual(
      filterJobsitesForMap(jobsites, false).map((site) => site.key),
      ["worked", "idle"],
    );
    assert.deepEqual(
      filterJobsitesForMap(jobsites, true).map((site) => site.key),
      ["worked"],
    );
  });

  it("classifies traveling, overtime, long-shift, and off-site statuses", () => {
    const nowMs = Date.parse("2026-12-28T17:00:00Z");
    assert.equal(
      personStatus({
        assignment: assignment({ kind: "travel", clockInUtc: "2026-12-28T16:00:00Z" }),
        offSite: false,
        overtime: false,
        nowMs,
      }),
      "traveling",
    );
    assert.equal(
      personStatus({
        assignment: assignment({ overScheduledMinutes: 20 }),
        offSite: false,
        overtime: false,
        nowMs,
      }),
      "overtime",
    );
    assert.equal(
      personStatus({
        assignment: assignment({ elapsedMinutes: 11 * 60 }),
        offSite: false,
        overtime: false,
        nowMs,
      }),
      "long-shift",
    );
    assert.equal(
      personStatus({
        assignment: assignment(),
        offSite: true,
        overtime: false,
        nowMs,
      }),
      "off-site",
    );
  });
});

describe("sample preview snapshot", () => {
  it("shows active crews, idle jobs, travelers, and issues before sign-in", () => {
    assert.ok(SAMPLE_COMMAND_SNAPSHOT.activePeople.length >= 4);
    assert.ok(SAMPLE_COMMAND_SNAPSHOT.jobsites.some((site) => site.isBeingWorked && site.activeCrewCount > 0));
    assert.ok(SAMPLE_COMMAND_SNAPSHOT.jobsites.some((site) => !site.isBeingWorked && site.activeCrewCount === 0));
    assert.ok(SAMPLE_COMMAND_SNAPSHOT.activePeople.some((person) => person.status === "traveling"));
    assert.ok(SAMPLE_COMMAND_SNAPSHOT.actionQueue.length > 0);
    assert.equal(SAMPLE_QUIET_SNAPSHOT.pulse.onClock, 0);
    assert.ok(SAMPLE_QUIET_SNAPSHOT.upcomingToday.length > 0);
    assert.equal(issueSeverityTone(SAMPLE_COMMAND_SNAPSHOT.actionQueue.map((item) => item.severity)), "critical");
  });
});

describe("command rail and map source", () => {
  it("keeps the tabbed left rail, Active only chip, and active vs idle pin classes", () => {
    const map = readFileSync(new URL("../components/command/CommandMap.tsx", import.meta.url), "utf8");
    const canvas = readFileSync(new URL("../components/command/MapCanvas.tsx", import.meta.url), "utf8");
    const center = readFileSync(new URL("../components/CommandCenter.tsx", import.meta.url), "utf8");
    const snapshot = readFileSync(new URL("../lib/command/snapshot.ts", import.meta.url), "utf8");
    assert.match(map, /On the Clock/);
    assert.match(map, /Issues/);
    assert.match(map, /People/);
    assert.match(map, /Jobs/);
    assert.match(map, /Upcoming Today/);
    assert.match(map, /Active only/);
    assert.match(canvas, /filterJobsitesForMap/);
    assert.match(canvas, /jobsite-active/);
    assert.match(canvas, /jobsite-idle/);
    assert.match(canvas, /map-pin-badge/);
    assert.match(center, /CommandMap preview/);
    assert.doesNotMatch(snapshot, /filter\(isOnClock\)\.slice\(0,\s*24\)/);
    assert.match(snapshot, /selectTrackLookupAssignments/);
  });
});
