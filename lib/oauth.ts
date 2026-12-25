import {
  AUTH_ISSUER,
  AUTHORIZE_ENDPOINT,
  DEFAULT_OAUTH_CLIENT_ID,
  DEVICE_ENDPOINT,
  DEVICE_GRANT_TYPE,
  DEVICE_POLL_INTERVAL_SECONDS,
  MCP_RESOURCE,
  OAUTH_SCOPES,
  REVOCATION_ENDPOINT,
  TOKEN_ENDPOINT,
} from "./constants";
import { callbackUrl, clientMetadataUrl } from "./origin";
import type { TokenSession } from "./session";

export function resolveOAuthClientId(origin: string): string {
  const configured = process.env.CHRONOTEK_OAUTH_CLIENT_ID?.trim();
  if (!configured) return DEFAULT_OAUTH_CLIENT_ID;
  if (configured.toLowerCase() === "cimd") return clientMetadataUrl(origin);
  return configured;
}

export type OAuthErrorPayload = {
  error: string;
  errorDescription: string;
};

export type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string;
};

function issuerMatches(iss: string | null): boolean {
  if (!iss) return false;
  const normalized = iss.endsWith("/") ? iss : `${iss}/`;
  return normalized === AUTH_ISSUER;
}

export function buildAuthorizeUrl(origin: string, challenge: string, state: string): string {
  const url = new URL(AUTHORIZE_ENDPOINT);
  url.searchParams.set("client_id", resolveOAuthClientId(origin));
  url.searchParams.set("redirect_uri", callbackUrl(origin));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", OAUTH_SCOPES);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", state);
  url.searchParams.set("resource", MCP_RESOURCE);
  return url.toString();
}

async function readOAuthBody(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    const params = new URLSearchParams(text);
    const parsed: Record<string, unknown> = {};
    for (const [key, value] of params.entries()) parsed[key] = value;
    return parsed;
  }
}

export function oauthErrorFromUnknown(
  payload: Record<string, unknown>,
  fallback: string,
): OAuthErrorPayload {
  const error = typeof payload.error === "string" && payload.error ? payload.error : fallback;
  const description =
    typeof payload.error_description === "string" && payload.error_description
      ? payload.error_description
      : typeof payload.errorDescription === "string"
        ? payload.errorDescription
        : "";
  return { error, errorDescription: description };
}

export async function exchangeAuthorizationCode(input: {
  origin: string;
  code: string;
  verifier: string;
}): Promise<{ ok: true; tokens: TokenResponse } | { ok: false; error: OAuthErrorPayload }> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: callbackUrl(input.origin),
    client_id: resolveOAuthClientId(input.origin),
    code_verifier: input.verifier,
    resource: MCP_RESOURCE,
  });

  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });

  const payload = await readOAuthBody(response);
  if (!response.ok || typeof payload.access_token !== "string") {
    return {
      ok: false,
      error: oauthErrorFromUnknown(payload, `token_exchange_failed_${response.status}`),
    };
  }

  return { ok: true, tokens: payload as TokenResponse };
}

export async function refreshAccessToken(input: {
  origin: string;
  refreshToken: string;
}): Promise<{ ok: true; tokens: TokenResponse } | { ok: false; error: OAuthErrorPayload }> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
    client_id: resolveOAuthClientId(input.origin),
    resource: MCP_RESOURCE,
  });

  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });

  const payload = await readOAuthBody(response);
  if (!response.ok || typeof payload.access_token !== "string") {
    return {
      ok: false,
      error: oauthErrorFromUnknown(payload, `token_refresh_failed_${response.status}`),
    };
  }

  return { ok: true, tokens: payload as TokenResponse };
}

export function sessionFromTokens(
  tokens: TokenResponse,
  origin: string,
  previousRefreshToken: string | null,
): TokenSession {
  const expiresIn = typeof tokens.expires_in === "number" ? tokens.expires_in : 3600;
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? previousRefreshToken,
    expiresAt: Date.now() + Math.max(expiresIn, 30) * 1000,
    origin,
    scope: typeof tokens.scope === "string" ? tokens.scope : null,
    tokenType: typeof tokens.token_type === "string" ? tokens.token_type : null,
  };
}

export async function revokeToken(input: {
  origin: string;
  token: string;
  hint: "access_token" | "refresh_token";
}): Promise<void> {
  const body = new URLSearchParams({
    token: input.token,
    token_type_hint: input.hint,
    client_id: resolveOAuthClientId(input.origin),
  });

  try {
    await fetch(REVOCATION_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
    });
  } catch {
    // Best-effort revoke: sign-out still clears the local session.
  }
}

export function validateCallbackIssuer(iss: string | null): boolean {
  return issuerMatches(iss);
}

export type DeviceAuthorization = {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string | null;
  expiresIn: number;
  interval: number;
};

export type DevicePollResult =
  | { status: "authenticated"; tokens: TokenResponse }
  | { status: "pending" }
  | { status: "slow_down" }
  | { status: "expired" }
  | { status: "denied" }
  | { status: "error"; error: OAuthErrorPayload };

export async function startDeviceAuthorization(origin: string): Promise<
  { ok: true; device: DeviceAuthorization } | { ok: false; error: OAuthErrorPayload }
> {
  const body = new URLSearchParams({
    client_id: resolveOAuthClientId(origin),
    scope: OAUTH_SCOPES,
    resource: MCP_RESOURCE,
  });

  const response = await fetch(DEVICE_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });

  const payload = await readOAuthBody(response);
  if (
    !response.ok ||
    typeof payload.device_code !== "string" ||
    typeof payload.user_code !== "string" ||
    typeof payload.verification_uri !== "string"
  ) {
    return {
      ok: false,
      error: oauthErrorFromUnknown(payload, `device_start_failed_${response.status}`),
    };
  }

  const expiresIn =
    typeof payload.expires_in === "number" && payload.expires_in > 0 ? payload.expires_in : 600;
  const interval =
    typeof payload.interval === "number" && payload.interval > 0
      ? payload.interval
      : DEVICE_POLL_INTERVAL_SECONDS;

  return {
    ok: true,
    device: {
      deviceCode: payload.device_code,
      userCode: payload.user_code,
      verificationUri: payload.verification_uri,
      verificationUriComplete:
        typeof payload.verification_uri_complete === "string"
          ? payload.verification_uri_complete
          : null,
      expiresIn,
      interval,
    },
  };
}

export async function pollDeviceAuthorization(input: {
  origin: string;
  deviceCode: string;
}): Promise<DevicePollResult> {
  const body = new URLSearchParams({
    grant_type: DEVICE_GRANT_TYPE,
    device_code: input.deviceCode,
    client_id: resolveOAuthClientId(input.origin),
    resource: MCP_RESOURCE,
  });

  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });

  const payload = await readOAuthBody(response);
  if (response.ok && typeof payload.access_token === "string") {
    return { status: "authenticated", tokens: payload as TokenResponse };
  }

  const error = typeof payload.error === "string" ? payload.error : "";
  if (error === "authorization_pending") return { status: "pending" };
  if (error === "slow_down") return { status: "slow_down" };
  if (error === "expired_token") return { status: "expired" };
  if (error === "access_denied") return { status: "denied" };
  return {
    status: "error",
    error: oauthErrorFromUnknown(payload, `device_poll_failed_${response.status}`),
  };
}
