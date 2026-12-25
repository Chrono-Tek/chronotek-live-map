import { openJson, sealJson } from "./crypto";

export type DeviceTokenPayload = {
  device_code: string;
  expires_at: number;
  interval: number;
  origin: string;
};

export function sealDeviceToken(payload: DeviceTokenPayload): string {
  return sealJson(payload);
}

export function readDeviceToken(token: string | null | undefined): DeviceTokenPayload | null {
  if (!token) return null;
  const value = openJson<DeviceTokenPayload>(token);
  if (!value?.device_code || !value.origin || typeof value.expires_at !== "number") return null;
  if (typeof value.interval !== "number" || value.interval <= 0) return null;
  return value;
}
