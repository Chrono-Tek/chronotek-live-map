import {
  countSessionCookieChunks,
  hasSessionCookieMaterial,
  readSessionSeal,
} from "./cookies";
import { openJson, sealJson } from "./crypto";

export type PkceState = {
  verifier: string;
  state: string;
  origin: string;
  createdAt: number;
};

export type TokenSession = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  origin: string;
  scope: string | null;
  tokenType: string | null;
};

export type SessionStatusCode = "ok" | "missing_cookie" | "decrypt_failed" | "expired";

export type SessionInspection = {
  status: SessionStatusCode;
  chunkCount: number;
  session: TokenSession | null;
};

type SealedSessionPayload = {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_at?: unknown;
  origin?: unknown;
  scope?: unknown;
  token_type?: unknown;
  accessToken?: unknown;
  refreshToken?: unknown;
  expiresAt?: unknown;
  tokenType?: unknown;
};

export function sealPkce(state: PkceState): string {
  return sealJson(state);
}

export function readPkce(sealed: string | undefined): PkceState | null {
  if (!sealed) return null;
  const value = openJson<PkceState>(sealed);
  if (!value?.verifier || !value.state || !value.origin) return null;
  if (Date.now() - value.createdAt > 10 * 60 * 1000) return null;
  return value;
}

function compactSession(session: TokenSession): Record<string, string | number | null> {
  return {
    access_token: session.accessToken,
    refresh_token: session.refreshToken,
    expires_at: session.expiresAt,
    origin: session.origin,
    scope: session.scope,
    token_type: session.tokenType,
  };
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function normalizeSession(value: unknown): TokenSession | null {
  if (!value || typeof value !== "object") return null;
  const payload = value as SealedSessionPayload;
  const accessToken = asString(payload.access_token) ?? asString(payload.accessToken);
  const origin = asString(payload.origin);
  const expiresAt = asNumber(payload.expires_at) ?? asNumber(payload.expiresAt);
  if (!accessToken || !origin || expiresAt == null) return null;

  const refreshToken = asString(payload.refresh_token) ?? asString(payload.refreshToken);
  return {
    accessToken,
    refreshToken,
    expiresAt,
    origin,
    scope: asString(payload.scope),
    tokenType: asString(payload.token_type) ?? asString(payload.tokenType),
  };
}

export function sealSession(session: TokenSession): string {
  return sealJson(compactSession(session));
}

export function inspectSessionCookie(cookieHeader: string | null): SessionInspection {
  const chunkCount = countSessionCookieChunks(cookieHeader);
  if (!hasSessionCookieMaterial(cookieHeader)) {
    return { status: "missing_cookie", chunkCount: 0, session: null };
  }

  let sealed: string | null = null;
  try {
    sealed = readSessionSeal(cookieHeader);
  } catch {
    return { status: "decrypt_failed", chunkCount, session: null };
  }
  if (!sealed) {
    return { status: "decrypt_failed", chunkCount, session: null };
  }

  let session: TokenSession | null = null;
  try {
    session = normalizeSession(openJson(sealed));
  } catch {
    return { status: "decrypt_failed", chunkCount, session: null };
  }
  if (!session) {
    return { status: "decrypt_failed", chunkCount, session: null };
  }

  if (session.expiresAt <= Date.now() && !session.refreshToken) {
    return { status: "expired", chunkCount, session };
  }

  return { status: "ok", chunkCount, session };
}

export function readSessionFromCookieHeader(cookieHeader: string | null): TokenSession | null {
  const inspection = inspectSessionCookie(cookieHeader);
  if (inspection.status === "ok") return inspection.session;
  return null;
}

export function sessionIsAuthenticated(session: TokenSession | null): boolean {
  if (!session) return false;
  if (session.expiresAt > Date.now() + 5_000) return true;
  return Boolean(session.refreshToken);
}
