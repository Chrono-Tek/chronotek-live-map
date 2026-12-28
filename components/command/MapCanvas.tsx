"use client";

import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CommandSnapshot } from "@/lib/command/snapshot";
import { regionalHour } from "@/lib/command/time";
import { formatTime } from "@/lib/format";
import { MAP_COLORS } from "@/lib/command/map-colors";
import { filterJobsitesForMap } from "@/lib/command/roster";

type Props = {
  snapshot: CommandSnapshot;
  lens: string;
  selectedKey: string | null;
  flyTo: { latitude: number; longitude: number } | null;
  scrubHour: number | null;
  activeOnly: boolean;
  onSelect: (target: { key: string; latitude: number | null; longitude: number | null }) => void;
};

const TONE: Record<string, string> = MAP_COLORS;

function hourVisible(timeZone: string, utc: string | null | undefined, scrubHour: number | null): boolean {
  if (scrubHour == null || !utc) return true;
  const hour = regionalHour(timeZone, utc);
  return hour == null || hour <= scrubHour;
}

export function MapCanvas({ snapshot, lens, selectedKey, flyTo, scrubHour, activeOnly, onSelect }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import("maplibre-gl").Map | null>(null);
  const markersRef = useRef<import("maplibre-gl").Marker[]>([]);
  const fittedRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let map: import("maplibre-gl").Map | null = null;

    async function setup() {
      const maplibregl = await import("maplibre-gl");
      maplibregl.setWorkerUrl("/vendor/maplibre/maplibre-gl-worker.mjs");
      if (cancelled || !containerRef.current) return;
      map = new maplibregl.Map({
        container: containerRef.current,
        style: "https://tiles.openfreemap.org/styles/dark",
        center: [-80.8, 35.2],
        zoom: 6,
        attributionControl: { compact: true },
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
      map.on("error", () => {
        if (!map || map.getStyle()?.name === "fallback-dark") return;
        map.setStyle({
          version: 8,
          name: "fallback-dark",
          sources: {
            openfreemap: {
              type: "raster",
              tiles: ["https://tiles.openfreemap.org/natural_earth/ne2sr/{z}/{x}/{y}.png"],
              tileSize: 256,
              attribution: "OpenFreeMap © OpenMapTiles © OpenStreetMap",
            },
          },
          layers: [
            { id: "background", type: "background", paint: { "background-color": "#0b101b" } },
            { id: "openfreemap", type: "raster", source: "openfreemap", paint: { "raster-opacity": 0.72 } },
          ],
        });
      });
      map.on("load", () => {
        map?.resize();
        if (!cancelled) setMapReady(true);
      });
      if (map.loaded() && !cancelled) setMapReady(true);
      mapRef.current = map;
      requestAnimationFrame(() => map?.resize());
    }

    const onResize = () => mapRef.current?.resize();
    window.addEventListener("resize", onResize);
    void setup();
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onResize);
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      map?.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const render = async () => {
      const maplibregl = await import("maplibre-gl");
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];

      const bounds = new maplibregl.LngLatBounds();
      const addMarker = (
        longitude: number,
        latitude: number,
        color: string,
        pulse: boolean,
        key: string,
        label: string,
        size = 14,
        extraClass = "",
        zIndex = 1,
        badge?: string,
      ) => {
        const el = document.createElement("button");
        el.className = `map-pin${pulse ? " pulse" : ""}${selectedKey === key ? " selected" : ""}${extraClass ? ` ${extraClass}` : ""}`;
        el.style.setProperty("--pin", color);
        el.style.width = `${size}px`;
        el.style.height = `${size}px`;
        el.style.zIndex = String(zIndex);
        el.title = label;
        el.setAttribute("aria-label", label);
        if (badge) {
          const count = document.createElement("span");
          count.className = "map-pin-badge";
          count.textContent = badge;
          el.appendChild(count);
        }
        el.addEventListener("click", (event) => {
          event.stopPropagation();
          onSelect({ key, latitude, longitude });
        });
        const marker = new maplibregl.Marker({ element: el }).setLngLat([longitude, latitude]).addTo(map);
        markersRef.current.push(marker);
        bounds.extend([longitude, latitude]);
      };

      for (const site of filterJobsitesForMap(snapshot.jobsites, activeOnly)) {
        const worked = site.isBeingWorked || site.activeCrewCount > 0;
        if (worked) {
          addMarker(
            site.longitude,
            site.latitude,
            MAP_COLORS.calm,
            true,
            site.key,
            `${site.displayName} · ${site.activeCrewCount} on site`,
            18,
            "jobsite-active",
            4,
            String(site.activeCrewCount),
          );
        } else {
          addMarker(
            site.longitude,
            site.latitude,
            TONE[site.tone] ?? TONE.calm,
            false,
            site.key,
            `${site.displayName} · idle`,
            9,
            "jobsite-idle",
            1,
          );
        }
      }

      if (lens === "command" || lens === "gps" || lens === "overtime") {
        for (const employee of snapshot.employees) {
          if (!hourVisible(snapshot.profile.timeZone, employee.clockInUtc, scrubHour)) continue;
          addMarker(
            employee.longitude,
            employee.latitude,
            TONE[employee.tone] ?? TONE.calm,
            employee.tone !== "calm",
            employee.key,
            employee.schematic ? `${employee.name} · schematic in-fence slot` : employee.name,
          );
        }
      }

      if (lens === "gps") {
        for (const punch of snapshot.punches) {
          if (!hourVisible(snapshot.profile.timeZone, punch.atUtc, scrubHour)) continue;
          addMarker(
            punch.longitude,
            punch.latitude,
            MAP_COLORS.critical,
            true,
            punch.key,
            [
              formatTime(punch.atUtc, { timeZone: snapshot.profile.timeZone }),
              punch.name,
              punch.siteName,
            ]
              .filter(Boolean)
              .join(" · "),
          );
        }
        for (const badge of snapshot.calibration) {
          if (badge.latitude == null || badge.longitude == null) continue;
          addMarker(badge.longitude, badge.latitude, MAP_COLORS.warning, true, badge.key, `Site calibration · ${badge.siteName}`, 18);
        }
      }

      if (lens === "coverage") {
        for (const item of snapshot.coverage) {
          if (item.latitude == null || item.longitude == null) continue;
          addMarker(item.longitude, item.latitude, TONE.coverage, true, item.key, `${item.label} · ${item.displayName}`);
        }
      }

      if (lens === "overtime") {
        for (const row of snapshot.overtime) {
          if (row.latitude == null || row.longitude == null) continue;
          addMarker(row.longitude, row.latitude, row.unresolved ? MAP_COLORS.warning : MAP_COLORS.travel, row.unresolved, row.key, `${row.name} · ${row.source}`);
        }
      }

      if (lens === "break") {
        for (const row of snapshot.breakCompliance ?? []) {
          if (row.latitude == null || row.longitude == null) continue;
          addMarker(row.longitude, row.latitude, MAP_COLORS.coverage, true, row.key, `${row.name} · ${row.label}`);
        }
      }

      if (lens === "travel" || lens === "command") {
        for (const arc of snapshot.travelArcs) {
          if (!hourVisible(snapshot.profile.timeZone, arc.startUtc, scrubHour)) continue;
          const mid = arc.coordinates[Math.floor(arc.coordinates.length / 2)];
          if (!mid) continue;
          addMarker(mid[0], mid[1], TONE.travel, lens === "travel", arc.key, `${arc.name} · ${arc.fromName} → ${arc.toName}`);
        }
      }

      const drawLines = () => {
        const ensureSource = (id: string) => {
          if (!map.getSource(id)) {
            map.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
          }
        };
        ensureSource("travel-arcs");
        if (!map.getLayer("travel-arcs")) {
          map.addLayer({
            id: "travel-arcs",
            type: "line",
            source: "travel-arcs",
            paint: { "line-color": MAP_COLORS.travel, "line-width": 2.5, "line-opacity": 0.85 },
          });
        }
        ensureSource("geofences");
        if (!map.getLayer("geofences")) {
          map.addLayer({
            id: "geofences",
            type: "fill",
            source: "geofences",
            paint: { "fill-color": MAP_COLORS.calm, "fill-opacity": 0.08 },
          });
        }
        if (!map.getLayer("geofence-rings")) {
          map.addLayer({
            id: "geofence-rings",
            type: "line",
            source: "geofences",
            paint: {
              "line-color": MAP_COLORS.calm,
              "line-width": 1.5,
              "line-opacity": 0.55,
              "line-dasharray": [2, 2],
            },
          });
        }
        ensureSource("accuracy-halos");
        if (!map.getLayer("accuracy-halos")) {
          map.addLayer({
            id: "accuracy-halos",
            type: "fill",
            source: "accuracy-halos",
            paint: { "fill-color": MAP_COLORS.critical, "fill-opacity": 0.12 },
          });
        }

        const travelSource = map.getSource("travel-arcs") as import("maplibre-gl").GeoJSONSource;
        travelSource.setData({
          type: "FeatureCollection",
          features:
            lens === "travel" || lens === "command"
              ? snapshot.travelArcs
                  .filter((arc) => hourVisible(snapshot.profile.timeZone, arc.startUtc, scrubHour))
                  .map((arc) => ({
                    type: "Feature",
                    properties: { key: arc.key },
                    geometry: { type: "LineString", coordinates: arc.coordinates },
                  }))
              : [],
        });

        const fenceSource = map.getSource("geofences") as import("maplibre-gl").GeoJSONSource;
        fenceSource.setData({
          type: "FeatureCollection",
          features:
            lens === "gps"
              ? snapshot.jobsites
                  .filter((site) => site.radiusMeters)
                  .map((site) => ({
                    type: "Feature",
                    properties: {},
                    geometry: circlePolygon(site.longitude, site.latitude, site.radiusMeters ?? 0),
                  }))
              : [],
        });

        const haloSource = map.getSource("accuracy-halos") as import("maplibre-gl").GeoJSONSource;
        haloSource.setData({
          type: "FeatureCollection",
          features:
            lens === "gps"
              ? snapshot.punches
                  .filter((punch) => punch.accuracyMeters && hourVisible(snapshot.profile.timeZone, punch.atUtc, scrubHour))
                  .map((punch) => ({
                    type: "Feature",
                    properties: {},
                    geometry: circlePolygon(punch.longitude, punch.latitude, punch.accuracyMeters ?? 0),
                  }))
              : [],
        });
      };

      if (map.isStyleLoaded()) drawLines();
      else map.once("load", drawLines);

      if (!bounds.isEmpty() && !fittedRef.current && !selectedKey) {
        map.fitBounds(bounds, {
          padding: { top: 140, bottom: 180, left: 360, right: 80 },
          maxZoom: 11,
          duration: 800,
        });
        fittedRef.current = true;
      }
    };

    if (map.isStyleLoaded()) void render();
    else map.once("load", () => void render());
  }, [mapReady, snapshot, lens, selectedKey, scrubHour, activeOnly, onSelect]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyTo) return;
    map.flyTo({
      center: [flyTo.longitude, flyTo.latitude],
      zoom: 13,
      offset: [40, 20],
      duration: 900,
    });
  }, [flyTo]);

  return <div ref={containerRef} className="map-canvas" />;
}

function circlePolygon(longitude: number, latitude: number, radiusMeters: number) {
  const points: Array<[number, number]> = [];
  for (let i = 0; i <= 64; i += 1) {
    const angle = (i / 64) * Math.PI * 2;
    const lat = latitude + (radiusMeters * Math.cos(angle)) / 111320;
    const lng =
      longitude + (radiusMeters * Math.sin(angle)) / (111320 * Math.cos((latitude * Math.PI) / 180) || 1);
    points.push([lng, lat]);
  }
  return { type: "Polygon" as const, coordinates: [points] };
}
