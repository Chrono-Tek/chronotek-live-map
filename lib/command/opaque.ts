import { openJson, sealJson } from "../crypto";

export type OpaqueRef = {
  kind: string;
  id: string;
  extra?: string;
};

export function sealRef(ref: OpaqueRef): string {
  return sealJson(ref);
}

export function openRef(token: string | null | undefined): OpaqueRef | null {
  if (!token) return null;
  const value = openJson<OpaqueRef>(token);
  if (!value?.kind || !value.id) return null;
  return value;
}
