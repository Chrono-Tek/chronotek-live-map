import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectBench,
  detectMissCluster,
  detectOpenCliff,
  detectRipple,
  detectRouteAndCac,
  detectZombie,
} from "../lib/command/cep";
import { fanInFenceSlot, haversineMeters, isInsideFence } from "../lib/command/geo";
import {
  dedupeAssignments,
  durationOnlyLabel,
  isLateUncovered,
  parseAssignment,
  type Assignment,
} from "../lib/command/model";
import { containsSensitiveLeak, isStandInEmployee, stripSensitive } from "../lib/command/privacy";
import { regionalHour, regionalToday } from "../lib/command/time";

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
    workDate: "2026-12-23",
    scheduledStartUtc: "2026-12-23T13:00:00Z",
    scheduledEndUtc: "2026-12-23T17:00:00Z",
    scheduledStartDisplay: "2026-12-23T08:00:00",
    scheduledEndDisplay: "2026-12-23T12:00:00",
    clockInUtc: "2026-12-23T13:05:00Z",
    clockOutUtc: null,
    clockInDisplay: "2026-12-23T08:05:00",
    clockOutDisplay: null,
    overScheduledMinutes: 0,
    elapsedMinutes: 200,
    remainingMinutes: 20,
    scheduledPaidMinutes: 240,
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

describe("CEP detectors", () => {
  it("flags a downstream shift when the current assignment is running late", () => {
    const now = Date.parse("2026-12-23T17:20:00Z");
    const findings = detectRipple(
      [
        assignment({ overScheduledMinutes: 25 }),
        assignment({
          timecardId: "card-2",
          status: "scheduled",
          clockInUtc: null,
          scheduledStartUtc: "2026-12-23T18:00:00Z",
          scheduledEndUtc: "2026-12-23T21:00:00Z",
          displayName: "E&M Bank - Admin Office",
          jobId: "job-2",
        }),
      ],
      now,
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0].detector, "ripple");
    assert.match(findings[0].detail, /E&M Bank - Admin Office/);
  });

  it("does not flag a downstream shift after the upstream shift is already completed", () => {
    const findings = detectRipple(
      [
        assignment({
          status: "completed",
          clockOutUtc: "2026-12-22T18:00:00Z",
          overScheduledMinutes: 25,
          workDate: "2026-12-22",
        }),
        assignment({
          timecardId: "card-2",
          status: "scheduled",
          clockInUtc: null,
          workDate: "2026-12-22",
          scheduledStartUtc: "2026-12-22T18:00:00Z",
          scheduledEndUtc: "2026-12-22T21:00:00Z",
          displayName: "E&M Bank - Admin Office",
          jobId: "job-2",
        }),
      ],
      Date.parse("2026-12-23T17:20:00Z"),
    );
    assert.equal(findings.length, 0);
  });

  it("ranks bench candidates for an uncovered geocoded shift", () => {
    const findings = detectBench({
      nowMs: Date.parse("2026-12-23T18:00:00Z"),
      assignments: [
        assignment({
          status: "scheduled",
          clockInUtc: null,
          scheduledEndUtc: "2026-12-23T16:00:00Z",
        }),
      ],
      roster: [
        { employeeId: "emp-2", name: "Jordan Lee", teamIds: ["team-1"], standIn: false },
        { employeeId: "anyemployee", name: "*Any Employee", teamIds: ["team-1"], standIn: true },
      ],
    });
    assert.equal(findings.length, 1);
    assert.equal(findings[0].bench?.[0]?.name, "Jordan Lee");
  });

  it("emits a jobsite calibration observation for clustered misses", () => {
    const findings = detectMissCluster(
      [
        {
          timecardId: "a",
          employeeId: "emp-1",
          jobsiteId: "site-1",
          jobId: "job-1",
          displayName: "Foothills - Canyon View",
          latitude: 35.2,
          longitude: -80.8,
          accuracy: 12,
          trackType: "clockin",
          trackResult: "notlocatedatjob",
          locationTimeUtc: "2026-12-23T13:00:00Z",
          locationTimeDisplay: "2026-12-23T08:00:00",
        },
        {
          timecardId: "b",
          employeeId: "emp-2",
          jobsiteId: "site-1",
          jobId: "job-1",
          displayName: "Foothills - Canyon View",
          latitude: 35.2002,
          longitude: -80.8002,
          accuracy: 10,
          trackType: "clockin",
          trackResult: "notlocatedatjob",
          locationTimeUtc: "2026-12-23T13:10:00Z",
          locationTimeDisplay: "2026-12-23T08:10:00",
        },
      ],
      [{ customerId: "cust-1", jobsiteId: "site-1", thresholdMeters: 200, sharedLocationEffect: "Shared by 2 jobs" }],
    );
    assert.equal(findings.length, 1);
    assert.match(findings[0].detail, /site-level observation/);
    assert.doesNotMatch(findings[0].detail, /Alex|Jordan/);
  });

  it("surfaces silent *Open Schedule and *Any Employee gaps", () => {
    const findings = detectOpenCliff(
      [
        assignment({
          employeeId: "openschedules",
          employeeName: "*Open Schedule",
          standIn: true,
          status: "scheduled",
          clockInUtc: null,
          scheduledStartUtc: "2026-12-24T13:00:00Z",
        }),
        assignment({
          timecardId: "card-any",
          employeeId: "anyemployee",
          employeeName: "*Any Employee",
          standIn: true,
          status: "scheduled",
          clockInUtc: null,
          scheduledStartUtc: "2026-12-24T15:00:00Z",
        }),
      ],
      Date.parse("2026-12-23T18:00:00Z"),
      "2026-12-26",
    );
    assert.equal(findings.length, 2);
    assert.ok(findings.some((finding) => finding.title.includes("*Open Schedule")));
  });

  it("flags forgotten clock-outs and ignores Any Time placeholders", () => {
    const now = Date.parse("2026-12-23T19:30:00Z");
    const findings = detectZombie(
      [
        assignment({ scheduledEndUtc: "2026-12-23T17:00:00Z" }),
        assignment({
          timecardId: "any-time",
          isDurationOnly: true,
          clockInUtc: null,
          status: "scheduled",
        }),
      ],
      now,
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0].detector, "zombie");
  });

  it("flags travel overruns and CAC aging when enabled", () => {
    const findings = detectRouteAndCac({
      cacEnabled: true,
      assignments: [
        assignment({
          kind: "travel",
          elapsedMinutes: 20,
          travel: {
            from: { displayName: "Artemis Fitness", jobsiteId: "a", jobId: "ja", latitude: 35, longitude: -80.8 },
            to: { displayName: "E&M Bank - Admin Office", jobsiteId: "b", jobId: "jb", latitude: 35.1, longitude: -80.7 },
            mileage: 3.4,
            estimatedMinutes: 8,
            destinationPending: false,
          },
        }),
      ],
      breakCompliance: {
        employeeWorkWeeks: [
          {
            employee: { id: "emp-9", name: "Casey Ng" },
            days: [{ workDate: "2026-12-22", status: "Pending Employee Review", ledgerId: "led-1" }],
          },
        ],
      },
    });
    assert.ok(findings.some((finding) => finding.title === "Travel route hotspot"));
    assert.ok(findings.some((finding) => finding.severity === "cac"));
  });
});

describe("privacy, fanning, and Chronotek semantics", () => {
  it("strips financial, phone, payroll, and address fields", () => {
    const cleaned = stripSensitive({
      name: "Alex Rivera",
      phoneNumber: "555-0100",
      payrollId: "P-1",
      payrollIds: ["P-1"],
      address: "1 Main Street",
      financial: { rate: 20 },
      job: { displayName: "Foothills - Canyon View", address: "hidden", latitude: 35.2, longitude: -80.8 },
      totalCost: 120,
    });
    assert.equal(containsSensitiveLeak(cleaned), false);
    assert.equal(cleaned.name, "Alex Rivera");
    assert.equal(cleaned.job.latitude, 35.2);
    assert.equal(cleaned.job.longitude, -80.8);
  });

  it("fans in-fence display slots around the jobsite instead of using raw points", () => {
    const center = { latitude: 35.2, longitude: -80.8 };
    const slot = fanInFenceSlot(center, "emp-1", 0, 3, 120);
    assert.equal(isInsideFence(slot, center, 120), true);
    assert.ok(haversineMeters(slot, center) > 1);
  });

  it("treats stand-ins and duration-only placeholders correctly", () => {
    assert.equal(isStandInEmployee("anyemployee", "*Any Employee"), true);
    assert.equal(isStandInEmployee("openschedules", "*Open Schedule"), true);
    assert.equal(isStandInEmployee("emp-1", "*Open Shift"), true);
    const anyTime = parseAssignment({
      kind: "work",
      status: "scheduled",
      employeeId: "emp-1",
      employeeFirstName: "Alex",
      employeeLastName: "Rivera",
      isDurationOnly: true,
      isMergeDay: false,
      job: { jobId: "job-1", displayName: "Foothills - Canyon View", jobsite: { latitude: 35.2, longitude: -80.8 } },
    });
    assert.equal(durationOnlyLabel(anyTime!), "Any Time");
    assert.equal(isLateUncovered(anyTime!, Date.parse("2026-12-23T23:00:00Z")), false);

    const merged = dedupeAssignments([
      assignment({ timecardId: "day-card", isDurationOnly: true, isMergeDay: true, workDate: "2026-12-23" }),
      assignment({ timecardId: "day-card", isDurationOnly: true, isMergeDay: true, workDate: "2026-12-24" }),
    ]);
    assert.equal(merged.length, 1);
    assert.equal(durationOnlyLabel(merged[0]), "Any Day");
  });

  it("computes the regional workday and hour from UTC", () => {
    assert.equal(regionalToday("America/New_York", new Date("2026-12-24T00:31:00Z")), "2026-12-23");
    assert.equal(regionalHour("America/New_York", "2026-12-23T13:05:00Z"), 8);
  });
});
