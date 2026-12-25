export type TeamSummary = {
  name: string;
  relationship: string | null;
  memberCount: number | null;
};

export type AgentContextSummary = {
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nested(record: Record<string, unknown> | null, key: string): Record<string, unknown> | null {
  return record ? asRecord(record[key]) : null;
}

export function formatRole(role: string | null): string | null {
  if (!role) return null;
  return role
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function summarizeAgentContext(input: {
  context: unknown;
  roster: unknown;
  tools: Array<{ name: string }>;
  serverName: string | null;
  serverVersion: string | null;
}): AgentContextSummary {
  const root = asRecord(input.context);
  const profile = nested(root, "profile") ?? root;
  const company = nested(profile, "company") ?? nested(root, "company");
  const region = nested(profile, "region") ?? nested(root, "region");
  const connection = nested(profile, "connection");
  const permissions = nested(root, "permissions");

  const scopes = Array.isArray(connection?.scopes)
    ? connection.scopes.filter((scope): scope is string => typeof scope === "string")
    : [];

  const teams = extractTeams(input.roster) ?? extractTeams(input.context) ?? [];

  return {
    operatorName: asString(profile?.name) ?? asString(root?.name),
    role: formatRole(asString(profile?.role) ?? asString(permissions?.role) ?? asString(root?.role)),
    companyName: asString(company?.name) ?? asString(profile?.companyName),
    regionName: asString(region?.name) ?? asString(profile?.regionName),
    regionTimeZone: asString(region?.ianaTimeZone),
    teams,
    teamCount: teams.length,
    toolCount: input.tools.length,
    toolNames: input.tools.map((tool) => tool.name).filter(Boolean).sort(),
    serverStatus: "live",
    serverName: input.serverName,
    serverVersion: input.serverVersion ?? asString(root?.serverVersion),
    scopes,
  };
}

function extractTeams(source: unknown): TeamSummary[] | null {
  const root = asRecord(source);
  if (!root) return null;

  const data = nested(root, "data") ?? root;
  const candidates = [data.teams, root.teams, nested(root, "profile")?.teams];

  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue;
    const teams: TeamSummary[] = [];
    for (const item of candidate) {
      const record = asRecord(item);
      if (!record) continue;
      const team = nested(record, "team") ?? record;
      const name = asString(team.teamName) ?? asString(team.name) ?? asString(record.teamName);
      if (!name) continue;
      teams.push({
        name,
        relationship: asString(team.relationship) ?? asString(record.relationship),
        memberCount:
          asNumber(team.totalMembers) ??
          asNumber(team.memberCount) ??
          (Array.isArray(record.employees) ? record.employees.length : null),
      });
    }
    if (teams.length > 0) {
      teams.sort((a, b) => a.name.localeCompare(b.name));
      return teams;
    }
  }

  return null;
}
