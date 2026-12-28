"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CommandSnapshot } from "@/lib/command/snapshot";
import { regionalHour } from "@/lib/command/time";
import {
  dismissQuietHint,
  markTourDone,
  quietHintDismissed,
  resetTourDone,
  tourIsDone,
} from "@/lib/command/tour";
import { formatDuration, formatHourLabel, formatWorkDate } from "@/lib/format";
import { MAP_LEGEND } from "@/lib/command/map-colors";
import { issueSeverityTone } from "@/lib/command/roster";
import { inspectSampleTarget, SAMPLE_COMMAND_SNAPSHOT } from "@/lib/command/sample-snapshot";
import { CommandTour } from "./CommandTour";
import { MapCanvas } from "./MapCanvas";

type Props = {
  onSignOut: () => void;
  preview?: boolean;
};

type InspectorEvent = {
  time?: string;
  name?: string;
  category?: string | null;
  label?: string;
};

type InspectorState = {
  title?: string;
  kind?: string;
  siteName?: string;
  status?: string | null;
  statusTone?: string;
  scheduled?: string | null;
  workDate?: string | null;
  liveMinutes?: number | null;
  scheduledMinutes?: number | null;
  liveDuration?: string | null;
  scheduledDuration?: string | null;
  clockIn?: string | null;
  clockOut?: string | null;
  fenceRadiusMeters?: number | null;
  distanceOutsideMeters?: number | null;
  events?: Array<InspectorEvent | string>;
  lines?: string[];
  bench?: Array<{ name: string; distanceLabel: string; reason: string }>;
  error?: string;
};

const LENS_LABELS: Record<string, string> = {
  command: "Command",
  coverage: "Coverage Radar",
  gps: "GPS & Geofence",
  travel: "Travel & Routes",
  overtime: "Overtime & Hours",
  break: "Break Compliance",
};

const EMPTY_SNAPSHOT: CommandSnapshot = {
  generatedAtUtc: new Date().toISOString(),
  workdayDate: "",
  sync: { status: "stale", label: "Connecting", timeZone: "UTC", retryAfterSeconds: null },
  profile: { operatorName: null, companyName: null, regionName: null, timeZone: "UTC", role: null },
  capabilities: [],
  canReadRegions: false,
  canSwitchRegion: false,
  lenses: ["command"],
  teams: [],
  regions: [],
  payPeriod: null,
  pulse: { onClock: 0, uncovered: 0, exceptions: 0, unresolvedIssues: 0 },
  jobsites: [],
  unmapped: [],
  employees: [],
  activePeople: [],
  upcomingToday: [],
  travelArcs: [],
  punches: [],
  coverage: [],
  overtime: [],
  breakCompliance: null,
  calibration: [],
  actionQueue: [],
  timeline: [],
  cache: [],
  warnings: [],
  footer: "Operational management view — not certified payroll",
};

export function CommandMap({ onSignOut, preview = false }: Props) {
  const [snapshot, setSnapshot] = useState<CommandSnapshot | null>(preview ? SAMPLE_COMMAND_SNAPSHOT : null);
  const [error, setError] = useState<string | null>(null);
  const [lens, setLens] = useState("command");
  const [teamKey, setTeamKey] = useState("");
  const [queueOpen, setQueueOpen] = useState(true);
  const [railTab, setRailTab] = useState<"clock" | "issues">("clock");
  const [clockView, setClockView] = useState<"people" | "jobs">("people");
  const [activeOnly, setActiveOnly] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [flyTo, setFlyTo] = useState<{ latitude: number; longitude: number } | null>(null);
  const [inspector, setInspector] = useState<InspectorState | null>(null);
  const [cacheOpen, setCacheOpen] = useState(false);
  const [unmappedOpen, setUnmappedOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [scrubHour, setScrubHour] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [phase1, setPhase1] = useState<Record<string, unknown> | null>(null);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [quietHint, setQuietHint] = useState(false);
  const tourStartedRef = useRef(false);
  const queueBeforeTourRef = useRef<boolean | null>(null);

  const loadSnapshot = useCallback(async (manual = false) => {
    if (preview) {
      setSnapshot(SAMPLE_COMMAND_SNAPSHOT);
      setError(null);
      setRefreshing(false);
      return;
    }
    if (manual) setRefreshing(true);
    try {
      const params = new URLSearchParams();
      if (teamKey) params.set("team", teamKey);
      if (manual) params.set("refresh", "1");
      const query = params.toString() ? `?${params.toString()}` : "";
      const response = await fetch(`/api/command/snapshot${query}`, { cache: "no-store" });
      if (response.status === 401) {
        onSignOut();
        return;
      }
      const body = await response.json();
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get("Retry-After") || body.retryAfterSeconds || 2);
        setError(body.message || "The command map is refreshing too quickly.");
        window.setTimeout(() => void loadSnapshot(), Math.max(1, retryAfter) * 1000);
        return;
      }
      if (!response.ok) {
        setError(body.message || "The command map could not refresh.");
        return;
      }
      setSnapshot(body as CommandSnapshot);
      setError(null);
    } catch {
      setError("The command map could not reach the live BFF.");
    } finally {
      setRefreshing(false);
    }
  }, [onSignOut, preview, teamKey]);

  useEffect(() => {
    if (window.innerWidth < 920) setQueueOpen(false);
  }, []);

  const finishTour = useCallback(() => {
    markTourDone(window.localStorage);
    setTourStep(null);
    if (queueBeforeTourRef.current != null) {
      setQueueOpen(queueBeforeTourRef.current);
      queueBeforeTourRef.current = null;
    }
  }, []);

  const startTour = useCallback(() => {
    resetTourDone(window.localStorage);
    setQuietHint(false);
    setTourStep(0);
  }, []);

  useEffect(() => {
    if (!snapshot || tourStartedRef.current) return;
    tourStartedRef.current = true;
    if (!tourIsDone(window.localStorage)) setTourStep(0);
  }, [snapshot]);

  useEffect(() => {
    if (tourStep === 1) {
      setQueueOpen((open) => {
        if (queueBeforeTourRef.current == null) queueBeforeTourRef.current = open;
        return true;
      });
      return;
    }
    if (tourStep != null && queueBeforeTourRef.current != null && tourStep !== 1) {
      setQueueOpen(queueBeforeTourRef.current);
      queueBeforeTourRef.current = null;
    }
  }, [tourStep]);

  useEffect(() => {
    if (!snapshot || tourStep != null) {
      setQuietHint(false);
      return;
    }
    if (snapshot.pulse.onClock !== 0) {
      setQuietHint(false);
      return;
    }
    setQuietHint(!quietHintDismissed(window.sessionStorage));
  }, [snapshot, tourStep]);

  const hideQuietHint = useCallback(() => {
    dismissQuietHint(window.sessionStorage);
    setQuietHint(false);
  }, []);

  useEffect(() => {
    void loadSnapshot();
    const timer = window.setInterval(() => void loadSnapshot(), 45_000);
    return () => window.clearInterval(timer);
  }, [loadSnapshot]);

  useEffect(() => {
    const retry = snapshot?.sync.retryAfterSeconds;
    if (!retry) return;
    const timer = window.setTimeout(() => void loadSnapshot(), retry * 1000);
    return () => window.clearTimeout(timer);
  }, [loadSnapshot, snapshot?.sync.retryAfterSeconds]);

  const openInspector = useCallback(async (
    targetKey: string,
    latitude: number | null,
    longitude: number | null,
    bench: InspectorState["bench"] = [],
  ) => {
    setSelectedKey(targetKey);
    if (window.innerWidth < 920) setLegendOpen(false);
    if (latitude != null && longitude != null) setFlyTo({ latitude, longitude });
    if (preview) {
      setInspector(inspectSampleTarget(targetKey));
      return;
    }
    try {
      const response = await fetch("/api/command/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetKey }),
      });
      const body = (await response.json()) as InspectorState & { message?: string };
      if (response.status === 429) {
        setInspector({
          title: "Detail paused",
          lines: [body.message || "Detail is being requested too quickly. Try again in a moment."],
        });
        return;
      }
      setInspector({ ...body, bench: bench?.length ? bench : body.bench });
    } catch {
      setInspector({ title: "Detail unavailable", lines: ["The inspector could not load this selection."] });
    }
  }, [preview]);

  const hours = useMemo(() => Array.from({ length: 24 }, (_, hour) => hour), []);
  const liveHour = snapshot ? regionalHour(snapshot.profile.timeZone, new Date().toISOString()) ?? 0 : 0;
  const visibleTimeline = (snapshot?.timeline ?? []).filter((event) => {
    if (scrubHour == null) return true;
    const hour = regionalHour(snapshot?.profile.timeZone ?? "UTC", event.atUtc);
    return hour == null || hour <= scrubHour;
  });

  const switchRegion = async (regionKey: string) => {
    await fetch("/api/command/region", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ regionKey }),
    });
    await loadSnapshot(true);
  };

  const openCache = async () => {
    setCacheOpen(true);
    const response = await fetch("/api/mcp/context", { cache: "no-store" });
    if (response.ok) setPhase1(await response.json());
    else {
      setPhase1({
        serverName: "Chronotek MCP",
        operatorName: snapshot?.profile.operatorName,
        role: snapshot?.profile.role,
        toolCount: snapshot?.capabilities.length ?? 0,
      });
    }
  };

  const view = snapshot ?? EMPTY_SNAPSHOT;
  const panelOpen = Boolean(inspector) || lens === "overtime" || lens === "break" || lens === "travel";

  return (
    <div className="command-shell">
      <MapCanvas
        snapshot={view}
        lens={lens}
        selectedKey={selectedKey}
        flyTo={flyTo}
        scrubHour={scrubHour}
        activeOnly={activeOnly}
        onSelect={(target) => void openInspector(target.key, target.latitude, target.longitude)}
      />

      <header className="command-top glass" data-tour="scope">
        <div className="command-brand">
          <div className="mark">CT</div>
          <div>
            <strong>Chronotek Live Command Map</strong>
            <span>
              {view.profile.companyName ?? "Chronotek"} · {view.profile.regionName ?? "Region"}
            </span>
          </div>
        </div>
        {view.canReadRegions ? (
          view.canSwitchRegion && view.regions.length > 0 ? (
            <select
              value={view.regions.find((region) => region.current)?.key ?? view.regions[0]?.key ?? ""}
              onChange={(event) => void switchRegion(event.target.value)}
              aria-label="Viewing region"
            >
              {view.regions.map((region) => (
                <option key={region.key} value={region.key}>
                  {region.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="pill">{view.profile.regionName ?? "Region"}</span>
          )
        ) : null}
        <select value={teamKey} onChange={(event) => setTeamKey(event.target.value)} aria-label="Team scope">
          <option value="">All teams</option>
          {view.teams.map((team) => (
            <option key={team.key} value={team.key}>
              {team.name}
            </option>
          ))}
        </select>
        {view.payPeriod ? (
          <span className="pill" title={view.payPeriod.label}>
            {view.payPeriod.remaining}
          </span>
        ) : null}
        <span className="pill">{view.pulse.onClock} on clock</span>
        <span className={`pill ${view.sync.status === "stale" ? "stale" : "live"}`}>
          {view.sync.label}
        </span>
        <button className="ghost" onClick={() => void loadSnapshot(true)} disabled={refreshing}>
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
        <button className="ghost" onClick={() => void openCache()}>
          Connection & Cache
        </button>
        <button
          className="tour-help"
          type="button"
          title="Guided tour"
          aria-label="Guided tour"
          data-tour="help"
          onClick={startTour}
        >
          ?
        </button>
        {preview ? (
          <a className="ghost preview-signin" href="/api/auth/login">
            Sign in
          </a>
        ) : (
          <button className="ghost" onClick={onSignOut}>
            Sign out
          </button>
        )}
      </header>

      <aside className={`command-rail glass ${queueOpen ? "" : "collapsed"}`} data-tour="queue">
        <button
          className="rail-toggle"
          onClick={() =>
            setQueueOpen((value) => {
              const next = !value;
              if (next && window.innerWidth < 920) setLegendOpen(false);
              return next;
            })
          }
        >
          {queueOpen ? "Hide rail" : `On the Clock (${view.activePeople.length})`}
        </button>
        {queueOpen ? (
          <>
            <div className="rail-tabs" role="tablist" aria-label="Command rail">
              <button
                type="button"
                role="tab"
                aria-selected={railTab === "clock"}
                className={railTab === "clock" ? "active" : ""}
                onClick={() => setRailTab("clock")}
              >
                On the Clock ({view.activePeople.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={railTab === "issues"}
                className={railTab === "issues" ? "active" : ""}
                onClick={() => setRailTab("issues")}
              >
                Issues ({view.actionQueue.length})
                <span
                  className={`issue-badge ${issueSeverityTone(view.actionQueue.map((item) => item.severity))}`}
                >
                  {view.actionQueue.length}
                </span>
              </button>
            </div>
            {railTab === "clock" ? (
              <div className="queue-list">
                <div className="rail-subtoggle" role="group" aria-label="On the Clock view">
                  <button
                    type="button"
                    className={clockView === "people" ? "active" : ""}
                    onClick={() => setClockView("people")}
                  >
                    People
                  </button>
                  <button
                    type="button"
                    className={clockView === "jobs" ? "active" : ""}
                    onClick={() => setClockView("jobs")}
                  >
                    Jobs
                  </button>
                </div>
                {view.pulse.onClock === 0 ? (
                  <>
                    <p className="quiet">Upcoming Today</p>
                    {view.upcomingToday.length === 0 ? (
                      <p className="quiet">No one is on the clock, and nothing else is scheduled today.</p>
                    ) : (
                      view.upcomingToday.map((item) => (
                        <button
                          key={item.key}
                          className="queue-card"
                          onClick={() => void openInspector(item.key, item.latitude, item.longitude)}
                        >
                          <strong>{item.name}</strong>
                          <span>{item.siteName}</span>
                          <em>{item.startLabel}</em>
                        </button>
                      ))
                    )}
                  </>
                ) : clockView === "people" ? (
                  view.activePeople.map((person) => (
                    <button
                      key={person.key}
                      className={`queue-card ${person.status === "off-site" || person.status === "overtime" || person.status === "long-shift" ? "warning" : ""}`}
                      onClick={() => void openInspector(person.key, person.latitude, person.longitude)}
                    >
                      <strong>{person.name}</strong>
                      <span>
                        {person.status === "traveling" && person.travelDestination
                          ? `Traveling to ${person.travelDestination}`
                          : person.siteName}
                      </span>
                      <em>
                        {person.clockInLabel} · {person.elapsedLabel} · {person.status}
                        {person.hasMapPin ? "" : " · no map pin"}
                      </em>
                    </button>
                  ))
                ) : (
                  view.jobsites.map((site) => (
                    <button
                      key={site.key}
                      className={`queue-card ${site.isBeingWorked ? "" : "idle-job"}`}
                      onClick={() => void openInspector(site.key, site.latitude, site.longitude)}
                    >
                      <strong>{site.displayName}</strong>
                      <span>
                        {site.isBeingWorked
                          ? `${site.activeCrewCount} on site`
                          : "Idle · no crew clocked in"}
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : (
              <div className="queue-list">
                {view.actionQueue.length === 0 ? (
                  <p className="quiet">No active exceptions. The map stays calm.</p>
                ) : (
                  view.actionQueue.map((item) => (
                    <button
                      key={item.key}
                      className={`queue-card ${item.severity}`}
                      onClick={() => item.targetKey && void openInspector(item.targetKey, item.latitude, item.longitude, item.bench)}
                    >
                      <strong>{item.title}</strong>
                      <span>{item.detail}</span>
                      <em>
                        {[item.personName, item.siteName, item.impact].filter(Boolean).join(" · ")}
                      </em>
                    </button>
                  ))
                )}
              </div>
            )}
          </>
        ) : null}
      </aside>

      <button
        type="button"
        className={`filter-chip glass ${activeOnly ? "active" : ""} ${inspector ? "shifted" : ""}`}
        aria-pressed={activeOnly}
        onClick={() => setActiveOnly((value) => !value)}
      >
        Active only
      </button>

      {view.unmapped.length ? (
        <div className={`unmapped glass ${inspector ? "shifted" : ""}`}>
          <button onClick={() => setUnmappedOpen((value) => !value)}>
            Unmapped Sites · {view.unmapped.length}
          </button>
          {unmappedOpen ? (
            <ul>
              {view.unmapped.map((site) => (
                <li key={site.key}>
                  <button onClick={() => void openInspector(site.key, null, null)}>{site.displayName}</button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {lens === "overtime" ? (
        <aside className="lens-panel glass">
          <h3>Overtime & Hours</h3>
          {view.overtime.length === 0 ? <p className="quiet">No overtime rows in the current scope.</p> : null}
          {view.overtime.map((row) => (
            <button key={row.key} className="queue-card" onClick={() => void openInspector(row.key, row.latitude, row.longitude)}>
              <strong>{row.name}</strong>
              <span>
                {formatDuration(row.minutes)} OT · {row.source}
                {row.unresolved ? " · unresolved time" : ""}
              </span>
              <em>{row.siteName ?? "Site unavailable"}</em>
            </button>
          ))}
        </aside>
      ) : null}

      {lens === "break" ? (
        <aside className="lens-panel glass">
          <h3>Break Compliance</h3>
          {(view.breakCompliance ?? []).length === 0 ? <p className="quiet">No aging break-compliance items.</p> : null}
          {(view.breakCompliance ?? []).map((row) => (
            <button key={row.key} className="queue-card" onClick={() => void openInspector(row.key, row.latitude, row.longitude)}>
              <strong>{row.name}</strong>
              <span>{row.label}</span>
            </button>
          ))}
        </aside>
      ) : null}

      {lens === "travel" ? (
        <aside className="lens-panel glass">
          <h3>Travel & Routes</h3>
          {view.travelArcs.length === 0 ? <p className="quiet">No geocoded travel arcs in the current scope.</p> : null}
          {view.travelArcs.map((arc) => (
            <button
              key={arc.key}
              className="queue-card"
              onClick={() => {
                const mid = arc.coordinates[Math.floor(arc.coordinates.length / 2)];
                void openInspector(arc.key, mid?.[1] ?? null, mid?.[0] ?? null);
              }}
            >
              <strong>{arc.name}</strong>
              <span>
                {arc.fromName} → {arc.toName}
              </span>
              <em>
                {formatDuration(arc.elapsedMinutes)} elapsed
                {arc.estimatedMinutes != null ? ` vs ${formatDuration(arc.estimatedMinutes)} estimated` : ""}
                {arc.mileage != null ? ` · ${arc.mileage.toFixed(1)} mi` : ""}
              </em>
            </button>
          ))}
        </aside>
      ) : null}

      <nav className="lens-bar glass" data-tour="lenses">
        {view.lenses.map((item) => (
          <button
            key={item}
            className={lens === item ? "active" : ""}
            onClick={() => {
              setLens(item);
              if (window.innerWidth < 920 && (item === "overtime" || item === "break" || item === "travel")) {
                setLegendOpen(false);
              }
            }}
          >
            {LENS_LABELS[item] ?? item}
          </button>
        ))}
      </nav>

      {quietHint ? (
        <div className="quiet-hint glass" role="status">
          <span>Quiet right now — slide the scrubber to replay today&apos;s shifts</span>
          <button type="button" className="quiet-hint-close" aria-label="Dismiss quiet hours hint" onClick={hideQuietHint}>
            ×
          </button>
        </div>
      ) : null}

      <div className="scrubber glass" data-tour="scrubber">
        <span>
          Workday {formatWorkDate(view.workdayDate, { timeZone: view.profile.timeZone }) ?? "Today"}
        </span>
        <input
          type="range"
          min={0}
          max={23}
          value={scrubHour ?? liveHour}
          onChange={(event) => {
            hideQuietHint();
            setScrubHour(Number(event.target.value));
          }}
          aria-label="Workday hour"
        />
        <strong>
          {scrubHour == null
            ? "Live"
            : formatHourLabel(scrubHour)}
        </strong>
        <button
          className="ghost"
          onClick={() => {
            hideQuietHint();
            setScrubHour(null);
          }}
        >
          Live
        </button>
        <span className="quiet">
          {visibleTimeline.length} {visibleTimeline.length === 1 ? "event" : "events"}
        </span>
      </div>
      <div className="hour-ticks" aria-hidden="true">
        {hours.map((hour) => (
          <span key={hour} className={scrubHour != null && hour <= scrubHour ? "on" : ""} />
        ))}
      </div>

      {inspector ? (
        <aside className="inspector glass">
          <button className="ghost" onClick={() => setInspector(null)}>
            Close
          </button>
          <h2>{inspector.title ?? "Inspector"}</h2>
          <p className="inspector-kind">{inspector.kind ?? ""}</p>
          {inspector.status ? (
            <span className={`status-badge ${inspector.statusTone ?? "calm"}`}>{inspector.status}</span>
          ) : null}
          <dl className="inspector-meta">
            {inspector.siteName ? (
              <div>
                <dt>Site</dt>
                <dd>{inspector.siteName}</dd>
              </div>
            ) : null}
            {inspector.workDate ? (
              <div>
                <dt>Work date</dt>
                <dd>{inspector.workDate}</dd>
              </div>
            ) : null}
            {inspector.scheduled ? (
              <div>
                <dt>Schedule</dt>
                <dd>{inspector.scheduled}</dd>
              </div>
            ) : null}
            {inspector.clockIn ? (
              <div>
                <dt>Clock in</dt>
                <dd>{inspector.clockIn}</dd>
              </div>
            ) : null}
            {inspector.clockOut ? (
              <div>
                <dt>Clock out</dt>
                <dd>{inspector.clockOut}</dd>
              </div>
            ) : null}
            {inspector.liveDuration || inspector.liveMinutes != null ? (
              <div>
                <dt>Live</dt>
                <dd>{inspector.liveDuration ?? formatDuration(inspector.liveMinutes)}</dd>
              </div>
            ) : null}
            {inspector.scheduledDuration || inspector.scheduledMinutes != null ? (
              <div>
                <dt>Scheduled</dt>
                <dd>{inspector.scheduledDuration ?? formatDuration(inspector.scheduledMinutes)}</dd>
              </div>
            ) : null}
            {inspector.fenceRadiusMeters != null ? (
              <div>
                <dt>Tracking radius</dt>
                <dd>{inspector.fenceRadiusMeters} m</dd>
              </div>
            ) : null}
            {inspector.distanceOutsideMeters != null ? (
              <div>
                <dt>Outside radius</dt>
                <dd>About {inspector.distanceOutsideMeters} m</dd>
              </div>
            ) : null}
          </dl>
          {inspector.events?.length ? (
            <ol className="inspector-timeline">
              {inspector.events.map((event, index) => {
                const row = typeof event === "string" ? { label: event } : event;
                return (
                  <li key={`${row.label ?? row.name ?? "event"}:${index}`}>
                    <strong>{row.time && row.name ? `${row.time} · ${row.name}` : row.label ?? row.name}</strong>
                    {row.category ? <span className="event-pill">{row.category}</span> : null}
                  </li>
                );
              })}
            </ol>
          ) : null}
          {inspector.lines?.map((line) => <p key={line}>{line}</p>)}
          {inspector.bench?.length ? (
            <div>
              <h3>Nearest bench</h3>
              {inspector.bench.map((candidate) => (
                <p key={`${candidate.name}:${candidate.reason}`}>
                  {candidate.name} · {candidate.distanceLabel} · {candidate.reason}
                </p>
              ))}
            </div>
          ) : null}
          {inspector.error ? <p>{inspector.error}</p> : null}
        </aside>
      ) : null}

      {cacheOpen ? (
        <div className="modal glass">
          <button className="ghost" onClick={() => setCacheOpen(false)}>
            Close
          </button>
          <h2>Connection & Cache</h2>
          <p>
            {String(phase1?.serverName ?? "Chronotek MCP")}
            {phase1?.serverVersion ? ` · ${String(phase1.serverVersion)}` : ""}
          </p>
          <p>{String(phase1?.toolCount ?? 0)} tools discovered</p>
          <p>
            {String(phase1?.operatorName ?? view.profile.operatorName ?? "Operator")} ·{" "}
            {String(phase1?.role ?? view.profile.role ?? "Role")}
          </p>
          <ul>
            {view.cache.map((entry) => (
              <li key={entry.key}>
                {entry.label} · {entry.tier} · {Math.round(entry.ageMs / 1000)}s · {entry.fresh ? "fresh" : entry.stale ? "stale" : "expired"}
              </li>
            ))}
          </ul>
          {view.warnings.map((warning) => (
            <p key={`${warning.tool}:${warning.message}`}>
              {warning.tool}: {warning.message}
              {warning.stale ? " · serving stale cache" : ""}
            </p>
          ))}
        </div>
      ) : null}

      {error ? <div className="command-error glass">{error}</div> : null}
      <div
        className={`map-legend glass ${queueOpen ? "queue-open" : ""} ${panelOpen ? "panel-open" : ""}`}
        data-tour="legend"
      >
        <button
          type="button"
          className="legend-toggle"
          aria-expanded={legendOpen}
          aria-controls="map-legend-list"
          onClick={() =>
            setLegendOpen((value) => {
              const next = !value;
              if (next && window.innerWidth < 920) {
                setQueueOpen(false);
                setInspector(null);
              }
              return next;
            })
          }
        >
          Legend
        </button>
        {legendOpen ? (
          <ul className="legend-list" id="map-legend-list">
            {MAP_LEGEND.map((item) => (
              <li key={item.id}>
                <span
                  className={`legend-swatch ${item.swatch}`}
                  style={{
                    ["--legend" as string]: item.color,
                    ["--legend-halo" as string]: "halo" in item ? item.halo : item.color,
                  }}
                />
                <span>{item.label}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <p className="command-footer">{view.footer}</p>
      {tourStep != null ? (
        <CommandTour
          step={tourStep}
          onBack={() => setTourStep((step) => (step == null ? step : Math.max(0, step - 1)))}
          onNext={() => {
            if (tourStep >= 3) finishTour();
            else setTourStep(tourStep + 1);
          }}
          onSkip={finishTour}
        />
      ) : null}
    </div>
  );
}
