export type LatLng = { latitude: number; longitude: number };

const EARTH_METERS = 6371000;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function isGeocoded(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): latitude is number {
  return (
    typeof latitude === "number" &&
    Number.isFinite(latitude) &&
    typeof longitude === "number" &&
    Number.isFinite(longitude)
  );
}

export function isInsideFence(
  point: LatLng,
  center: LatLng,
  radiusMeters: number | null,
): boolean {
  if (radiusMeters == null || radiusMeters <= 0) return false;
  return haversineMeters(point, center) <= radiusMeters;
}

function hashKey(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function fanInFenceSlot(
  center: LatLng,
  slotKey: string,
  index: number,
  count: number,
  radiusMeters: number | null,
): LatLng {
  const fence = radiusMeters && radiusMeters > 0 ? radiusMeters : 80;
  const ring = Math.min(fence * 0.42, 55);
  const slots = Math.max(count, 1);
  const base = (hashKey(slotKey) % 360) * (Math.PI / 180);
  const angle = base + (index / slots) * Math.PI * 2;
  const metersNorth = Math.cos(angle) * ring;
  const metersEast = Math.sin(angle) * ring;
  const latitude = center.latitude + metersNorth / 111320;
  const longitude =
    center.longitude + metersEast / (111320 * Math.cos((center.latitude * Math.PI) / 180) || 1);
  return { latitude, longitude };
}

export function destinationPoint(from: LatLng, to: LatLng, t: number): LatLng {
  return {
    latitude: from.latitude + (to.latitude - from.latitude) * t,
    longitude: from.longitude + (to.longitude - from.longitude) * t,
  };
}

export function curvedArc(from: LatLng, to: LatLng, steps = 24): LatLng[] {
  const mid = destinationPoint(from, to, 0.5);
  const dx = to.longitude - from.longitude;
  const dy = to.latitude - from.latitude;
  const curve = {
    latitude: mid.latitude + dx * 0.18,
    longitude: mid.longitude - dy * 0.18,
  };
  const points: LatLng[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const a = destinationPoint(from, curve, t);
    const b = destinationPoint(curve, to, t);
    points.push(destinationPoint(a, b, t));
  }
  return points;
}
