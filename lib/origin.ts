const HOST_PATTERN = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/;
const APPS_GROK_VERCEL_HOST =
  /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)-apps-grok-[a-z0-9]+\.vercel\.app$/i;

const PUBLIC_HOST_HEADERS = [
  "x-forwarded-host",
  "x-original-host",
  "x-forwarded-server",
  "x-host",
  "host",
] as const;

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first || null;
}

function hostnameOf(host: string): string {
  return host.replace(/:\d+$/, "").toLowerCase();
}

function isLocalHost(host: string): boolean {
  const hostname = hostnameOf(host);
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function isInternalHost(host: string): boolean {
  const hostname = hostnameOf(host);
  return (
    hostname === "vercel.app" ||
    hostname.endsWith(".vercel.app") ||
    hostname === "vercel.com" ||
    hostname.endsWith(".vercel.com")
  );
}

function isPublicAppHost(host: string): boolean {
  return hostnameOf(host).endsWith(".apps.grok.bot");
}

function splitHostPort(host: string): { hostname: string; port: string } {
  const match = host.match(/^(.*?)(?::(\d{1,5}))?$/);
  return {
    hostname: (match?.[1] ?? host).toLowerCase(),
    port: match?.[2] ?? "",
  };
}

function mappedPublicHost(host: string): string | null {
  const { hostname } = splitHostPort(host);
  const match = hostname.match(APPS_GROK_VERCEL_HOST);
  if (!match?.[1]) return null;
  return `${match[1]}.apps.grok.bot`;
}

function originFromHost(host: string, protoHint: string | null): string | null {
  if (!HOST_PATTERN.test(host)) return null;

  const mapped = mappedPublicHost(host);
  if (mapped) return `https://${mapped}`;

  if (isInternalHost(host)) return null;

  const proto =
    protoHint === "http" || protoHint === "https"
      ? protoHint
      : isLocalHost(host)
        ? "http"
        : "https";
  const { hostname, port } = splitHostPort(host);
  const portSuffix = port && (isLocalHost(host) || (proto === "http" && port !== "80") || (proto === "https" && port !== "443"))
    ? `:${port}`
    : "";
  return `${proto}://${hostname}${portSuffix}`;
}

function originFromEnvValue(raw: string | undefined): string | null {
  const trimmed = raw?.trim().replace(/\/$/, "");
  if (!trimmed) return null;

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const url = new URL(trimmed);
      return originFromHost(url.host, url.protocol.replace(":", ""));
    } catch {
      return null;
    }
  }

  return originFromHost(trimmed, "https");
}

function originFromUrlHeader(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return originFromHost(url.host, url.protocol.replace(":", ""));
  } catch {
    return null;
  }
}

function hostsFromForwardedHeader(value: string | null): string[] {
  if (!value) return [];
  const hosts: string[] = [];
  for (const part of value.split(",")) {
    for (const directive of part.split(";")) {
      const [rawKey, rawVal] = directive.split("=", 2);
      if (!rawKey || !rawVal) continue;
      if (rawKey.trim().toLowerCase() !== "host") continue;
      const host = rawVal.trim().replace(/^"|"$/g, "");
      if (host) hosts.push(host);
    }
  }
  return hosts;
}

function protoFromForwardedHeader(value: string | null): string | null {
  if (!value) return null;
  for (const part of value.split(",")) {
    for (const directive of part.split(";")) {
      const [rawKey, rawVal] = directive.split("=", 2);
      if (!rawKey || !rawVal) continue;
      if (rawKey.trim().toLowerCase() !== "proto") continue;
      const proto = rawVal.trim().replace(/^"|"$/g, "").toLowerCase();
      if (proto === "http" || proto === "https") return proto;
    }
  }
  return null;
}

function collectProxyHosts(request: Request): string[] {
  const hosts: string[] = [];
  for (const header of PUBLIC_HOST_HEADERS) {
    const value = request.headers.get(header);
    if (!value) continue;
    for (const part of value.split(",")) {
      const host = part.trim();
      if (host) hosts.push(host);
    }
  }
  hosts.push(...hostsFromForwardedHeader(request.headers.get("forwarded")));
  return hosts;
}

function preferPublicOrigin(hosts: string[], protoHint: string | null): string | null {
  const origins = hosts
    .map((host) => originFromHost(host, protoHint))
    .filter((origin): origin is string => Boolean(origin));

  const publicApp = origins.find((origin) => {
    try {
      return isPublicAppHost(new URL(origin).host);
    } catch {
      return false;
    }
  });
  if (publicApp) return publicApp;

  const nonLocal = origins.find((origin) => {
    try {
      return !isLocalHost(new URL(origin).host);
    } catch {
      return false;
    }
  });
  return nonLocal ?? origins[0] ?? null;
}

export function resolveOrigin(request: Request): string {
  const appOrigin = originFromEnvValue(process.env.APP_ORIGIN);
  if (appOrigin) return appOrigin;

  const envOrigin =
    originFromEnvValue(process.env.VITE_PUBLIC_HOSTNAME) ||
    originFromEnvValue(process.env.PUBLIC_HOSTNAME) ||
    originFromEnvValue(process.env.PUBLIC_APP_HOST) ||
    originFromEnvValue(process.env.NEXT_PUBLIC_APP_ORIGIN);
  if (envOrigin) return envOrigin;

  const productionHost = originFromEnvValue(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (productionHost) return productionHost;

  const forwardedProto =
    firstHeaderValue(request.headers.get("x-forwarded-proto")) ||
    protoFromForwardedHeader(request.headers.get("forwarded"));

  const fromProxy = preferPublicOrigin(collectProxyHosts(request), forwardedProto);
  if (fromProxy) return fromProxy;

  const hostHeader = firstHeaderValue(request.headers.get("host"));
  if (hostHeader && isLocalHost(hostHeader)) {
    return `http://${hostHeader}`;
  }

  return "http://localhost:3000";
}

export function clientMetadataUrl(origin: string): string {
  return `${origin}/oauth-client.json`;
}

export function callbackUrl(origin: string): string {
  return `${origin}/api/auth/callback`;
}
