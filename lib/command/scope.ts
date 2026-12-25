import { createHash } from "node:crypto";

export function operatorScope(accessToken: string): string {
  return createHash("sha256").update(accessToken).digest("hex").slice(0, 24);
}

export function operatorCachePrefix(accessToken: string): string {
  return `op:${operatorScope(accessToken)}`;
}

export function commandCacheScope(
  accessToken: string,
  companyId: string,
  regionId: string,
  teamScope: string,
): string {
  return [operatorCachePrefix(accessToken), companyId || "-", regionId || "-", teamScope || "all"].join(
    ":",
  );
}
