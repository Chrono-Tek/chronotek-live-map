import type { CommandSnapshot } from "./snapshot";

const SAMPLE_SITES = {
  foothills: {
    key: "preview-job-foothills",
    displayName: "Foothills - Canyon View",
    latitude: 35.227,
    longitude: -80.843,
  },
  bank: {
    key: "preview-job-bank",
    displayName: "E&M Bank - Admin Office",
    latitude: 35.198,
    longitude: -80.876,
  },
  warehouse: {
    key: "preview-job-warehouse",
    displayName: "Northline - Warehouse",
    latitude: 35.312,
    longitude: -80.734,
  },
  clinic: {
    key: "preview-job-clinic",
    displayName: "Riverbend - Clinic",
    latitude: 35.149,
    longitude: -80.912,
  },
} as const;

export const SAMPLE_COMMAND_SNAPSHOT: CommandSnapshot = {
  generatedAtUtc: "2026-12-28T16:00:00.000Z",
  workdayDate: "2026-12-28",
  sync: {
    status: "live",
    label: "Preview · sample workday",
    timeZone: "America/New_York",
    retryAfterSeconds: null,
  },
  profile: {
    operatorName: "Preview visitor",
    companyName: "Chronotek",
    regionName: "Nationwide",
    timeZone: "America/New_York",
    role: "preview",
  },
  capabilities: [],
  canReadRegions: false,
  canSwitchRegion: false,
  lenses: ["command", "coverage", "gps", "travel", "overtime"],
  teams: [{ key: "preview-team-north", name: "North" }],
  regions: [],
  payPeriod: { label: "Pay period ends Fri, Jan 2", remaining: "5d left" },
  pulse: { onClock: 6, uncovered: 1, exceptions: 3, unresolvedIssues: 2 },
  jobsites: [
    {
      ...SAMPLE_SITES.foothills,
      tone: "calm",
      radiusMeters: 120,
      activeCrewCount: 3,
      isBeingWorked: true,
    },
    {
      ...SAMPLE_SITES.bank,
      tone: "warning",
      radiusMeters: 90,
      activeCrewCount: 1,
      isBeingWorked: true,
    },
    {
      ...SAMPLE_SITES.warehouse,
      tone: "calm",
      radiusMeters: 140,
      activeCrewCount: 0,
      isBeingWorked: false,
    },
    {
      ...SAMPLE_SITES.clinic,
      tone: "coverage",
      radiusMeters: 80,
      activeCrewCount: 0,
      isBeingWorked: false,
    },
  ],
  unmapped: [{ key: "preview-job-unmapped", displayName: "Lakeside - Annex" }],
  employees: [
    {
      key: "preview-shift-alex",
      name: "Alex Rivera",
      siteName: SAMPLE_SITES.foothills.displayName,
      latitude: 35.2274,
      longitude: -80.8424,
      schematic: true,
      accuracyMeters: null,
      tone: "calm",
      clockInUtc: "2026-12-28T12:05:00.000Z",
      clockOutUtc: null,
    },
    {
      key: "preview-shift-jordan",
      name: "Jordan Hale",
      siteName: SAMPLE_SITES.foothills.displayName,
      latitude: 35.2266,
      longitude: -80.8436,
      schematic: true,
      accuracyMeters: null,
      tone: "calm",
      clockInUtc: "2026-12-28T12:12:00.000Z",
      clockOutUtc: null,
    },
    {
      key: "preview-shift-sam",
      name: "Sam Okonkwo",
      siteName: SAMPLE_SITES.foothills.displayName,
      latitude: 35.2278,
      longitude: -80.8431,
      schematic: true,
      accuracyMeters: null,
      tone: "warning",
      clockInUtc: "2026-12-28T11:40:00.000Z",
      clockOutUtc: null,
    },
    {
      key: "preview-shift-riley",
      name: "Riley Chen",
      siteName: SAMPLE_SITES.bank.displayName,
      latitude: 35.2018,
      longitude: -80.8694,
      schematic: false,
      accuracyMeters: 18,
      tone: "warning",
      clockInUtc: "2026-12-28T13:02:00.000Z",
      clockOutUtc: null,
    },
  ],
  activePeople: [
    {
      key: "preview-shift-alex",
      name: "Alex Rivera",
      siteName: SAMPLE_SITES.foothills.displayName,
      siteKey: SAMPLE_SITES.foothills.key,
      clockInLabel: "7:05 AM",
      elapsedLabel: "4h 55m",
      status: "on-site",
      travelDestination: null,
      hasMapPin: true,
      latitude: 35.2274,
      longitude: -80.8424,
    },
    {
      key: "preview-shift-jordan",
      name: "Jordan Hale",
      siteName: SAMPLE_SITES.foothills.displayName,
      siteKey: SAMPLE_SITES.foothills.key,
      clockInLabel: "7:12 AM",
      elapsedLabel: "4h 48m",
      status: "on-site",
      travelDestination: null,
      hasMapPin: true,
      latitude: 35.2266,
      longitude: -80.8436,
    },
    {
      key: "preview-shift-sam",
      name: "Sam Okonkwo",
      siteName: SAMPLE_SITES.foothills.displayName,
      siteKey: SAMPLE_SITES.foothills.key,
      clockInLabel: "6:40 AM",
      elapsedLabel: "5h 20m",
      status: "overtime",
      travelDestination: null,
      hasMapPin: true,
      latitude: 35.2278,
      longitude: -80.8431,
    },
    {
      key: "preview-shift-riley",
      name: "Riley Chen",
      siteName: SAMPLE_SITES.bank.displayName,
      siteKey: SAMPLE_SITES.bank.key,
      clockInLabel: "8:02 AM",
      elapsedLabel: "3h 58m",
      status: "off-site",
      travelDestination: null,
      hasMapPin: true,
      latitude: 35.2018,
      longitude: -80.8694,
    },
    {
      key: "preview-travel-morgan",
      name: "Morgan Ellis",
      siteName: SAMPLE_SITES.warehouse.displayName,
      siteKey: SAMPLE_SITES.warehouse.key,
      clockInLabel: "11:18 AM",
      elapsedLabel: "42m",
      status: "traveling",
      travelDestination: SAMPLE_SITES.clinic.displayName,
      hasMapPin: true,
      latitude: 35.23,
      longitude: -80.82,
    },
    {
      key: "preview-shift-casey",
      name: "Casey Nguyen",
      siteName: "Lakeside - Annex",
      siteKey: null,
      clockInLabel: "5:50 AM",
      elapsedLabel: "6h 10m",
      status: "long-shift",
      travelDestination: null,
      hasMapPin: false,
      latitude: null,
      longitude: null,
    },
  ],
  upcomingToday: [],
  travelArcs: [
    {
      key: "preview-travel-morgan",
      name: "Morgan Ellis",
      fromName: SAMPLE_SITES.warehouse.displayName,
      toName: SAMPLE_SITES.clinic.displayName,
      coordinates: [
        [-80.734, 35.312],
        [-80.79, 35.26],
        [-80.85, 35.2],
        [-80.912, 35.149],
      ],
      elapsedMinutes: 42,
      estimatedMinutes: 35,
      mileage: 14.2,
      startUtc: "2026-12-28T16:18:00.000Z",
      endUtc: null,
    },
  ],
  punches: [
    {
      key: "preview-shift-riley",
      name: "Clock In",
      siteName: SAMPLE_SITES.bank.displayName,
      latitude: 35.2018,
      longitude: -80.8694,
      accuracyMeters: 18,
      outside: true,
      atUtc: "2026-12-28T13:02:00.000Z",
    },
  ],
  coverage: [
    {
      key: "preview-coverage-clinic",
      displayName: SAMPLE_SITES.clinic.displayName,
      label: "*Any Employee",
      latitude: SAMPLE_SITES.clinic.latitude,
      longitude: SAMPLE_SITES.clinic.longitude,
    },
  ],
  overtime: [
    {
      key: "preview-ot-sam",
      name: "Sam Okonkwo",
      minutes: 35,
      unresolved: false,
      source: "Live",
      latitude: SAMPLE_SITES.foothills.latitude,
      longitude: SAMPLE_SITES.foothills.longitude,
      siteName: SAMPLE_SITES.foothills.displayName,
    },
  ],
  breakCompliance: null,
  calibration: [],
  actionQueue: [
    {
      key: "preview-issue-riley",
      severity: "critical",
      title: "Off-site clock-in",
      detail: "Riley Chen clocked in outside the tracking radius at E&M Bank - Admin Office.",
      personName: "Riley Chen",
      siteName: SAMPLE_SITES.bank.displayName,
      impact: "About 40 m beyond the tracking radius",
      targetKey: "preview-shift-riley",
      latitude: 35.2018,
      longitude: -80.8694,
      bench: [],
    },
    {
      key: "preview-issue-sam",
      severity: "warning",
      title: "Downstream shift at risk",
      detail: "Sam Okonkwo is still running long at Foothills - Canyon View.",
      personName: "Sam Okonkwo",
      siteName: SAMPLE_SITES.foothills.displayName,
      impact: "35m over schedule",
      targetKey: "preview-shift-sam",
      latitude: SAMPLE_SITES.foothills.latitude,
      longitude: SAMPLE_SITES.foothills.longitude,
      bench: [],
    },
    {
      key: "preview-issue-clinic",
      severity: "coverage",
      title: "*Any Employee needs a person",
      detail: "Riverbend - Clinic still needs coverage.",
      personName: "*Any Employee",
      siteName: SAMPLE_SITES.clinic.displayName,
      impact: "Unassigned coverage",
      targetKey: SAMPLE_SITES.clinic.key,
      latitude: SAMPLE_SITES.clinic.latitude,
      longitude: SAMPLE_SITES.clinic.longitude,
      bench: [{ name: "Alex Rivera", distanceLabel: "8.4 km away", reason: "Nearby shift completing" }],
    },
  ],
  timeline: [
    {
      key: "preview-shift-alex",
      label: "Alex Rivera · Foothills - Canyon View",
      atUtc: "2026-12-28T12:05:00.000Z",
      kind: "work",
    },
    {
      key: "preview-travel-morgan",
      label: "Morgan Ellis · Northline - Warehouse",
      atUtc: "2026-12-28T16:18:00.000Z",
      kind: "travel",
    },
  ],
  cache: [],
  warnings: [],
  footer: "Preview sample · not live Chronotek data · not certified payroll",
};

export const SAMPLE_QUIET_SNAPSHOT: CommandSnapshot = {
  ...SAMPLE_COMMAND_SNAPSHOT,
  pulse: { onClock: 0, uncovered: 1, exceptions: 1, unresolvedIssues: 1 },
  jobsites: SAMPLE_COMMAND_SNAPSHOT.jobsites.map((site) => ({
    ...site,
    activeCrewCount: 0,
    isBeingWorked: false,
    tone: site.displayName === SAMPLE_SITES.clinic.displayName ? "coverage" : "calm",
  })),
  employees: [],
  activePeople: [],
  upcomingToday: [
    {
      key: "preview-upcoming-alex",
      name: "Alex Rivera",
      siteName: SAMPLE_SITES.foothills.displayName,
      siteKey: SAMPLE_SITES.foothills.key,
      startLabel: "7:00 AM",
      latitude: SAMPLE_SITES.foothills.latitude,
      longitude: SAMPLE_SITES.foothills.longitude,
    },
    {
      key: "preview-upcoming-riley",
      name: "Riley Chen",
      siteName: SAMPLE_SITES.bank.displayName,
      siteKey: SAMPLE_SITES.bank.key,
      startLabel: "8:00 AM",
      latitude: SAMPLE_SITES.bank.latitude,
      longitude: SAMPLE_SITES.bank.longitude,
    },
    {
      key: "preview-upcoming-any-time",
      name: "Jordan Hale",
      siteName: SAMPLE_SITES.warehouse.displayName,
      siteKey: SAMPLE_SITES.warehouse.key,
      startLabel: "Any Time",
      latitude: SAMPLE_SITES.warehouse.latitude,
      longitude: SAMPLE_SITES.warehouse.longitude,
    },
  ],
  travelArcs: [],
  punches: [],
  overtime: [],
  actionQueue: SAMPLE_COMMAND_SNAPSHOT.actionQueue.filter((item) => item.severity === "coverage"),
  timeline: [],
};

export function inspectSampleTarget(targetKey: string): {
  title: string;
  kind: string;
  siteName?: string;
  status?: string;
  statusTone?: string;
  clockIn?: string;
  liveDuration?: string;
  lines: string[];
} {
  const person = SAMPLE_COMMAND_SNAPSHOT.activePeople.find((item) => item.key === targetKey);
  if (person) {
    return {
      title: person.name,
      kind: person.status === "traveling" ? "Travel" : "Shift",
      siteName: person.siteName,
      status: person.status === "traveling" ? "Traveling" : "On the Clock",
      statusTone: "live",
      clockIn: person.clockInLabel,
      liveDuration: person.elapsedLabel,
      lines: [
        person.travelDestination ? `Traveling to ${person.travelDestination}` : `Status ${person.status}`,
        person.hasMapPin ? "Map pin is available for this selection." : "This person has no map pin yet.",
        "Preview sample — sign in for live Chronotek detail.",
      ],
    };
  }
  const site =
    SAMPLE_COMMAND_SNAPSHOT.jobsites.find((item) => item.key === targetKey) ??
    SAMPLE_QUIET_SNAPSHOT.jobsites.find((item) => item.key === targetKey);
  if (site) {
    return {
      title: site.displayName,
      kind: "Jobsite",
      siteName: site.displayName,
      status: site.isBeingWorked ? `${site.activeCrewCount} on site` : "Idle",
      statusTone: site.isBeingWorked ? "live" : "calm",
      lines: [
        site.isBeingWorked
          ? `${site.activeCrewCount} ${site.activeCrewCount === 1 ? "person is" : "people are"} currently working this jobsite.`
          : "No crew is clocked in at this jobsite right now.",
        "Preview sample — sign in for live Chronotek detail.",
      ],
    };
  }
  const upcoming = SAMPLE_QUIET_SNAPSHOT.upcomingToday.find((item) => item.key === targetKey);
  if (upcoming) {
    return {
      title: upcoming.name,
      kind: "Upcoming",
      siteName: upcoming.siteName,
      status: "Scheduled",
      statusTone: "coverage",
      lines: [`Starts ${upcoming.startLabel}`, "Preview sample — sign in for live Chronotek detail."],
    };
  }
  const issue = SAMPLE_COMMAND_SNAPSHOT.actionQueue.find((item) => item.key === targetKey);
  if (issue) {
    return {
      title: issue.title,
      kind: "Issue",
      siteName: issue.siteName ?? undefined,
      status: issue.severity,
      statusTone: issue.severity === "critical" ? "warning" : issue.severity,
      lines: [issue.detail, issue.impact ?? "Preview sample"].filter(Boolean),
    };
  }
  return {
    title: "Preview selection",
    kind: "Detail",
    lines: ["Sign in to open live Chronotek inspector detail."],
  };
}
