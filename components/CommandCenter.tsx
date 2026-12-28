"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CommandMap } from "@/components/command/CommandMap";

type ClientMetadata = {
  client_id: string;
  redirect_uris: string[];
};

type SessionStatus = {
  authenticated: boolean;
  session_status: "ok" | "missing_cookie" | "decrypt_failed" | "expired";
  cookie_chunk_count: number;
  origin: string;
  clientId: string;
  redirectUri: string;
};

type TeamSummary = {
  name: string;
  relationship: string | null;
  memberCount: number | null;
};

type ContextSummary = {
  operatorName: string | null;
  role: string | null;
  companyName: string | null;
  regionName: string | null;
  regionTimeZone: string | null;
  teams: TeamSummary[];
  teamCount: number;
  toolCount: number;
  toolNames: string[];
  serverStatus: "live" | "degraded";
  serverName: string | null;
  serverVersion: string | null;
  scopes: string[];
};

type DeviceStart = {
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string | null;
  expires_in: number;
  interval: number;
  device_token: string;
};

type DevicePhase = "idle" | "starting" | "waiting" | "denied" | "expired" | "error";

type Props = {
  initialAuthenticated: boolean;
  oauthError: string | null;
  oauthErrorDescription: string | null;
  authOk: boolean;
};

export function CommandCenter({
  initialAuthenticated,
  oauthError,
  oauthErrorDescription,
  authOk,
}: Props) {
  const [authenticated, setAuthenticated] = useState(initialAuthenticated);
  const [metadata, setMetadata] = useState<ClientMetadata | null>(null);
  const [sessionStatus, setSessionStatus] = useState<SessionStatus | null>(null);
  const [context, setContext] = useState<ContextSummary | null>(null);
  const [loading, setLoading] = useState(initialAuthenticated);
  const [refreshing, setRefreshing] = useState(false);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [embedded, setEmbedded] = useState(false);
  const [devicePhase, setDevicePhase] = useState<DevicePhase>("idle");
  const [device, setDevice] = useState<DeviceStart | null>(null);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const deviceStarted = useRef(false);

  useEffect(() => {
    setEmbedded(window.self !== window.top);
  }, []);

  useEffect(() => {
    fetch("/oauth-client.json", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: ClientMetadata) => setMetadata(body))
      .catch(() => setMetadata(null));
    fetch("/api/auth/me", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: SessionStatus) => {
        setSessionStatus(body);
        if (body.authenticated) setAuthenticated(true);
      })
      .catch(() => setSessionStatus(null));
  }, []);

  useEffect(() => {
    if (!authenticated || !authOk) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("auth")) return;
    url.searchParams.delete("auth");
    const next = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState({}, "", next || "/");
  }, [authenticated, authOk]);

  const loadContext = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setMcpError(null);
    try {
      const response = await fetch("/api/mcp/context", { cache: "no-store" });
      if (response.status === 401) {
        setAuthenticated(false);
        setContext(null);
        return;
      }
      const body = await response.json();
      if (!response.ok) {
        setMcpError(body.message || "Live MCP verification failed.");
        setContext(null);
        return;
      }
      setContext(body as ContextSummary);
      setAuthenticated(true);
    } catch {
      setMcpError("The command surface could not reach the MCP verification route.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    setLoading(false);
  }, [authenticated]);

  const signOut = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthenticated(false);
    setContext(null);
  };

  const statusClass = mcpError ? "alert" : authenticated ? "live" : "";
  const statusLabel = mcpError ? "MCP fault" : authenticated ? "Live link" : "Auth gate";

  const callbackUrl = sessionStatus?.redirectUri || metadata?.redirect_uris?.[0] || "";
  const activeClientId = sessionStatus?.clientId ?? "";
  const errorText = useMemo(() => {
    if (!oauthError) return null;
    return oauthErrorDescription
      ? `${oauthError}: ${oauthErrorDescription}`
      : oauthError;
  }, [oauthError, oauthErrorDescription]);

  const sessionDropText = useMemo(() => {
    if (!authOk || authenticated) return null;
    if (!sessionStatus) return "Sign-in returned, but the session status is still loading.";
    if (sessionStatus.authenticated) return null;
    return `Sign-in completed, but the session cookie could not be read. session_status=${sessionStatus.session_status}; cookie_chunk_count=${sessionStatus.cookie_chunk_count}.`;
  }, [authOk, authenticated, sessionStatus]);

  const startDeviceSignIn = useCallback(async () => {
    setDevicePhase("starting");
    setDeviceError(null);
    try {
      const response = await fetch("/api/auth/device/start", { method: "POST" });
      const body = (await response.json()) as DeviceStart & { message?: string };
      if (!response.ok || !body.device_token || !body.user_code) {
        setDevicePhase("error");
        setDeviceError(body.message || "Device sign-in could not start.");
        return;
      }
      setDevice(body);
      setDevicePhase("waiting");
    } catch {
      setDevicePhase("error");
      setDeviceError("Device sign-in could not reach Chronotek.");
    }
  }, []);

  useEffect(() => {
    if (!embedded || authenticated || deviceStarted.current) return;
    deviceStarted.current = true;
    void startDeviceSignIn();
  }, [authenticated, embedded, startDeviceSignIn]);

  useEffect(() => {
    if (devicePhase !== "waiting" || !device) return;
    let cancelled = false;
    let intervalMs = Math.max(device.interval, 5) * 1000;
    let timer = 0;

    const schedule = () => {
      timer = window.setTimeout(() => void poll(), intervalMs);
    };

    const poll = async () => {
      try {
        const response = await fetch("/api/auth/device/poll", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ device_token: device.device_token }),
        });
        const body = (await response.json()) as { status?: string; message?: string };
        if (cancelled) return;
        if (body.status === "authenticated") {
          setAuthenticated(true);
          setDevicePhase("idle");
          return;
        }
        if (body.status === "slow_down") {
          intervalMs += 5000;
          schedule();
          return;
        }
        if (body.status === "denied") {
          setDevicePhase("denied");
          return;
        }
        if (body.status === "expired") {
          setDevicePhase("expired");
          return;
        }
        if (!response.ok || body.status === "error") {
          setDevicePhase("error");
          setDeviceError(body.message || "Device sign-in could not be completed.");
          return;
        }
        schedule();
      } catch {
        if (!cancelled) {
          setDevicePhase("error");
          setDeviceError("Device sign-in lost contact while waiting for approval.");
        }
      }
    };

    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [device, devicePhase]);

  if (authenticated) {
    return <CommandMap onSignOut={() => void signOut()} />;
  }

  if (!oauthError && !sessionDropText && !embedded) {
    return <CommandMap preview onSignOut={() => undefined} />;
  }

  return (
    <div className="shell">
      <div className="grid" />
      <div className="radar" />
      <div className="scan" />
      <div className="frame">
        <header className="topbar">
          <div className="brand">
            <div className="mark">CT</div>
            <div>
              <h1>Chronotek Pro</h1>
              <p>Live Command Map</p>
            </div>
          </div>
          <div className={`status-pill ${statusClass}`}>
            <span className="dot" />
            {statusLabel}
          </div>
        </header>

        {!authenticated ? (
          <section className="hero">
            <article className="panel intro">
              <div className="kicker">High-integrity operational data</div>
              <h2>Chronotek Live Command Map</h2>
              <p className="lede">
                This surface is the front of a deeper system. Chronotek Pro already
                captures the relationships, permissions, and live field state that
                make a command map trustworthy. Sign in with PKCE or a device
                code so an authorized operator can open that graph.
              </p>
              <div className="pipeline">
                <div className="step">
                  <div className="n">1</div>
                  <div>
                    <strong>Public PKCE client</strong>
                    <span>Sign-in uses the Chronotek client chronotek-grok. The CIMD document stays published for a later switch.</span>
                  </div>
                </div>
                <div className="step">
                  <div className="n">2</div>
                  <div>
                    <strong>PKCE or Device Code</strong>
                    <span>Read-only agent.read access, sealed in an HttpOnly cookie. Access tokens never enter browser JavaScript.</span>
                  </div>
                </div>
                <div className="step">
                  <div className="n">3</div>
                  <div>
                    <strong>Streamable HTTP MCP</strong>
                    <span>The server opens a live session to Chronotek Pro and reads the signed-in operator context.</span>
                  </div>
                </div>
              </div>
            </article>

            <article className="panel signin">
              <div className="badge-row">
                <span className="badge">Read-only · agent.read</span>
                <span className="badge amber">PKCE · S256</span>
              </div>
              <h3>Sign in to verify the live link</h3>
              <p className="sub">
                Chronotek Pro authenticates the operator. This app only receives a
                scoped token for the MCP resource, then confirms company, region,
                teams, and discovered tools.
              </p>

              {errorText ? (
                <div className="error-box">
                  <strong>Chronotek authorization error</strong>
                  <p>{errorText}</p>
                </div>
              ) : null}

              {sessionDropText ? (
                <div className="error-box" role="alert">
                  <strong>Session cookie unreadable</strong>
                  <p>{sessionDropText}</p>
                </div>
              ) : null}

              {devicePhase === "waiting" && device ? (
                <div className="device-panel">
                  <div className="kicker">Device code</div>
                  <div className="device-code">{device.user_code}</div>
                  <a
                    className="cta"
                    href={device.verification_uri_complete || device.verification_uri}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Approve in Chronotek
                  </a>
                  <p className="device-wait">
                    <span className="dot pulse" />
                    Waiting for approval…
                  </p>
                </div>
              ) : null}

              {devicePhase === "starting" ? (
                <p className="device-wait">
                  <span className="dot pulse" />
                  Starting device sign-in…
                </p>
              ) : null}

              {devicePhase === "denied" || devicePhase === "expired" || devicePhase === "error" ? (
                <div className="error-box" role="alert">
                  <strong>
                    {devicePhase === "denied"
                      ? "Chronotek denied this device sign-in"
                      : devicePhase === "expired"
                        ? "Device code expired"
                        : "Device sign-in failed"}
                  </strong>
                  <p>{deviceError || "Start a new device code and approve it in Chronotek."}</p>
                </div>
              ) : null}

              {embedded ? (
                devicePhase !== "waiting" && devicePhase !== "starting" ? (
                  <button className="cta" type="button" onClick={() => void startDeviceSignIn()}>
                    Sign in with Device Code
                  </button>
                ) : null
              ) : (
                <>
                  <a className="cta" href="/api/auth/login">
                    Sign in with Chronotek Pro
                  </a>
                  {devicePhase !== "waiting" && devicePhase !== "starting" ? (
                    <button
                      className="cta secondary device-secondary"
                      type="button"
                      onClick={() => void startDeviceSignIn()}
                    >
                      Sign in with Device Code (Wallboard / Embedded)
                    </button>
                  ) : null}
                </>
              )}

              <details className="drawer">
                <summary>Technical verification</summary>
                <dl className="meta">
                  <div>
                    <dt>Active OAuth client ID</dt>
                    <dd>{activeClientId || "Resolving client ID…"}</dd>
                  </div>
                  <div>
                    <dt>Client metadata document</dt>
                    <dd>{metadata?.client_id ?? "Resolving public origin…"}</dd>
                  </div>
                  <div>
                    <dt>Redirect URI</dt>
                    <dd>{callbackUrl || "Resolving callback URL…"}</dd>
                  </div>
                  <div>
                    <dt>Authorization server</dt>
                    <dd>https://auth.mychronotek.com</dd>
                  </div>
                  <div>
                    <dt>MCP resource</dt>
                    <dd>https://admin.mychronotek.com/mcp</dd>
                  </div>
                </dl>
              </details>
            </article>
          </section>
        ) : (
          <section className="panel dash">
            <div className="dash-head">
              <div>
                <div className="kicker">Live connection verification</div>
                <h2>{context?.companyName ?? "Chronotek Pro session"}</h2>
                <p className="lede">
                  {context?.operatorName
                    ? `${context.operatorName} is connected through the sealed OAuth session.`
                    : "The sealed session is opening a live MCP context."}
                </p>
              </div>
              <div className="actions">
                <button className="cta secondary" onClick={() => void loadContext(true)} disabled={refreshing}>
                  {refreshing ? "Refreshing…" : "Refresh"}
                </button>
                <button className="cta secondary" onClick={() => void signOut()}>
                  Sign out
                </button>
              </div>
            </div>

            {loading ? <div className="loading">Opening Streamable HTTP MCP session…</div> : null}

            {mcpError ? (
              <div className="error-box" style={{ margin: "0 18px 18px" }}>
                <strong>MCP verification error</strong>
                <p>{mcpError}</p>
              </div>
            ) : null}

            {context ? (
              <>
                <div className="metrics">
                  <div className="metric">
                    <label>Role</label>
                    <strong>{context.role ?? "Unavailable"}</strong>
                    <span>{context.scopes.join(" · ") || "agent.read"}</span>
                  </div>
                  <div className="metric">
                    <label>Region</label>
                    <strong>{context.regionName ?? "Unavailable"}</strong>
                    <span>{context.regionTimeZone ?? "Viewing region"}</span>
                  </div>
                  <div className="metric">
                    <label>Visible teams</label>
                    <strong>{context.teamCount}</strong>
                    <span>Authorized managed or observed teams</span>
                  </div>
                  <div className="metric">
                    <label>MCP tools</label>
                    <strong>{context.toolCount}</strong>
                    <span>
                      {context.serverName ?? "Chronotek MCP"}
                      {context.serverVersion ? ` · ${context.serverVersion}` : ""}
                    </span>
                  </div>
                </div>

                <div className="split" style={{ padding: "0 18px 18px" }}>
                  <article className="panel block">
                    <h3>Visible teams</h3>
                    <div className="teams">
                      {context.teams.length === 0 ? (
                        <span className="chip">No team names returned for this role</span>
                      ) : (
                        context.teams.map((team) => (
                          <span className="chip" key={team.name}>
                            {team.name}
                            {team.memberCount != null ? <em>{team.memberCount}</em> : null}
                          </span>
                        ))
                      )}
                    </div>
                  </article>
                  <article className="panel block">
                    <h3>Discovered tools</h3>
                    <div className="tools">
                      {context.toolNames.map((name) => (
                        <div key={name}>{name}</div>
                      ))}
                    </div>
                  </article>
                </div>

                <div style={{ padding: "0 18px 22px" }}>
                  <div className="map-stage">
                    <div>
                      <div className="kicker">Phase 2 surface</div>
                      <h3 style={{ margin: "10px 0 0" }}>MapLibre GL command map</h3>
                      <p>
                        The live identity and MCP session proven here become the
                        data plane for the full map: jobs, crews, and field state
                        rendered from the same high-integrity Chronotek graph.
                      </p>
                    </div>
                  </div>
                </div>
              </>
            ) : null}
          </section>
        )}

        <p className="footer">
          OAuth 2.0 · PKCE S256 · Device Code · Streamable HTTP MCP · tokens remain server-side
        </p>
      </div>
    </div>
  );
}
